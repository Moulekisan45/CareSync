import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import api from '../api/axios';
import PaymentChoice from '../components/PaymentChoice';
import { useAuth } from '../context/AuthContext';
import { getHospitalTodayDateStr } from '../utils/date';
import { matchesReferral } from '../utils/clinicalDashboard';

export default function BookAppointment() {
  const { t, user } = useAuth();
  const { doctorId } = useParams();
  const [params] = useSearchParams();
  const suggested = params.get('hospital');
  const referralId = params.get('referral');
  const navigate = useNavigate();

  const [doctor, setDoctor] = useState(null);
  const [family, setFamily] = useState([]);
  const [familyMember, setFamilyMember] = useState('');
  const [sandboxOnline, setSandboxOnline] = useState(false);
  const [paymentMode, setPaymentMode] = useState('PAY_AT_HOSPITAL');
  const [date, setDate] = useState(() => !referralId && params.get('date') >= getHospitalTodayDateStr() ? params.get('date') : '');
  const [schedule, setSchedule] = useState(null);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [symptoms, setSymptoms] = useState('');
  const [slotsError, setSlotsError] = useState('');
  const [retry, setRetry] = useState(0);
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState('');
  const [doctorError, setDoctorError] = useState('');
  const [familyError, setFamilyError] = useState(false);
  const [referral, setReferral] = useState(null);
  const [referralError, setReferralError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    api.get('/doctors/' + doctorId, options)
      .then(({ data }) => setDoctor(data.doctor))
      .catch(() => { if (!controller.signal.aborted) setDoctorError('Could not load this doctor.'); });
    api.get('/auth/family', options)
      .then(({ data }) => setFamily(data.family_members))
      .catch(() => { if (!controller.signal.aborted) setFamilyError(true); });
    api.get('/payments/options', options)
      .then(({ data }) => setSandboxOnline(data.sandbox_online))
      .catch(() => { if (!controller.signal.aborted) setSandboxOnline(false); });
    return () => controller.abort();
  }, [doctorId]);

  useEffect(() => {
    if (!referralId) return undefined;
    const controller = new AbortController();
    api.get('/referrals', { signal: controller.signal }).then(({ data }) => {
      const item = data.referrals.find(entry => String(entry.id) === referralId && entry.status === 'OPEN');
      if (item) setReferral(item);
      else setReferralError('This specialist visit is unavailable or already booked.');
    }).catch(error => { if (!controller.signal.aborted) setReferralError(error.response?.data?.error || 'Could not load this specialist visit.'); });
    return () => controller.abort();
  }, [referralId]);

  useEffect(() => {
    if (!date) return undefined;
    const controller = new AbortController();
    api.get('/doctors/' + doctorId + '/slots', { params: { date }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setSchedule(data); })
      .catch(() => { if (!controller.signal.aborted) setSlotsError('Could not load appointment times.'); });
    return () => controller.abort();
  }, [date, doctorId, retry]);

  function changeDate(value) {
    setDate(value);
    setSchedule(null);
    setSelectedSlot(null);
    setSlotsError('');
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    if (!selectedSlot || booking) return;
    setError('');
    setBooking(true);
    const waitlist = !referralId && selectedSlot.waitlist_eligible && !selectedSlot.available;
    try {
      const { data } = await api.post(referralId ? '/referrals/' + referralId + '/book' : waitlist ? '/waitlist' : '/appointments', {
        doctor_id: Number(doctorId),
        appointment_date: date,
        ...(params.has('plan') ? {follow_plan:Number(params.get('plan'))}:{}),
        time_slot: selectedSlot.time,
        family_member_id: familyMember ? Number(familyMember) : null,
        symptoms,
        ...(!waitlist && { payment_mode: !user.fee_exempt && doctor.consultation_fee > 0 ? paymentMode : 'FREE' })
      });
      if (waitlist) {
        navigate('/patient/dashboard?view=offers', {
          state: { message: t('Joined the waiting list. Your position is') + ' ' + data.queue_position + '.' }
        });
      } else if ((data.payment?.payment_mode || data.appointment?.payment_mode) === 'ONLINE') {
        navigate('/patient/dashboard?view=payments', { state: { message: 'Appointment booked. Complete your test payment below.' } });
      } else {
        navigate('/my-appointments', { state: { message: 'Appointment booked.' } });
      }
    } catch (failure) {
      setError(failure.response?.data?.error || 'Could not submit your request.');
      if (failure.response?.status === 409) {
        setSelectedSlot(null);
        setSchedule(null);
        setRetry(previous => previous + 1);
      }
    } finally {
      setBooking(false);
    }
  }

  if (suggested && doctor && String(doctor.hospital_id)!==suggested) return <p role="alert">{t("This clinic has changed. Search again.")} <Link to="/doctors">{t("Find Doctors")}</Link></p>;
  if (doctorError) return <p className="p-8 text-center text-red-700" role="alert">{t(doctorError)}</p>;
  if (referralError) return <p className="p-8 text-center text-red-700" role="alert">{t(referralError)}{' '}
    <Link className="underline" to="/patient/dashboard?view=referrals">{t("Back to specialist visits")}</Link></p>;
  if (!doctor || (referralId && !referral)) return <p className="p-8 text-center" role="status">{t("Loading booking details…")}</p>;
  if (referral && !matchesReferral(doctor, referral)) {
    return <p className="p-8 text-center text-red-700" role="alert">{t("This specialist does not match your doctor’s recommendation.")}</p>;
  }
  const channel = referral ? 'referral' : 'online';

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-8">
      <Link to={referral ? '/patient/dashboard?view=referrals' : '/doctors'} className="text-sm font-semibold text-medical-700 underline">{referral ? t("Back to specialist visits") : t("Back to doctors")}</Link>
      <header className="card visit-card">
        <h1 className="text-2xl font-bold text-gray-900">{t("Book with")} {doctor.name}</h1>
        <p className="mt-1 text-medical-700">{doctor.department_name || doctor.specialization}</p>
        {doctor.hospital_name && <p className="mt-1 text-sm text-gray-600">{doctor.hospital_name}</p>}
      </header>
      <ol className="booking-progress" aria-label={t("Booking progress")}>{["Select doctor", "Choose time", "Confirm visit"].map((step,index)=><li key={step} aria-current={index === (selectedSlot ? 2 : 1) ? "step" : undefined}>{t(step)}</li>)}</ol>
      <form onSubmit={submit} className="card space-y-5">
        <fieldset disabled={booking} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            {referral ? <p className="text-sm font-medium text-gray-700">{t("Specialist visit for")} {referral.family_member_name || t("myself")}</p> : <label className="block text-sm font-medium text-gray-700">
              {t("Booking for")}
              <select className="input-field mt-1" disabled={params.has('plan')} value={familyMember} onChange={event => setFamilyMember(event.target.value)}>
                <option value="">{t("Myself")}</option>
                {family.map(member => <option key={member.id} value={member.id}>{member.name} · {member.relationship}</option>)}
              </select>
              {familyError && <span className="mt-1 block text-red-700">{t("Could not load family members.")}</span>}
            </label>}
            <label className="block text-sm font-medium text-gray-700">
              {t("Appointment date")}
              <input className="input-field mt-1" type="date" min={getHospitalTodayDateStr()} value={date}
                onChange={event => changeDate(event.target.value)} required />
            </label>
          </div>
          {!referral && <Link to="/patient/dashboard?view=family" className="inline-block text-sm font-semibold text-medical-700 underline">{t("Manage family members")}</Link>}
          {date && !schedule && !slotsError && <p role="status">{t("Loading appointment times…")}</p>}
          {slotsError && <p role="alert" className="text-sm text-red-700">{t(slotsError)}{' '}
            <button type="button" className="underline" onClick={() => { setSlotsError(''); setRetry(previous => previous + 1); }}>{t("Retry")}</button>
          </p>}
          {schedule?.message && <p className="text-sm text-gray-600">{t(schedule.message)}</p>}
          {schedule?.slots?.length > 0 && (
            <fieldset className="space-y-3">
              <legend className="font-semibold text-gray-900">{t("Appointment times (IST)")}</legend>
              {schedule.capacity?.remaining?.[channel] === 0 && <p className="text-sm text-amber-800">{t("No more appointments of this type are available on this date.")}</p>}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {schedule.slots.map(slot => {
                  const past = suggested && date===getHospitalTodayDateStr() && slot.start_minute<=Math.floor((Date.now()/60000+330)%1440);
                  const canBook = !past && slot.available && schedule.capacity?.remaining?.[channel] !== 0;
                  const canJoinWaitlist = !params.has('plan') && !past && !referral && slot.waitlist_eligible;
                  const slotStatus = canBook ? t("Available") : canJoinWaitlist ? t("Join waiting list") : t("Unavailable");
                  return (
                    <button type="button" key={slot.time} aria-pressed={selectedSlot?.time === slot.time}
                      disabled={!canBook && !canJoinWaitlist}
                      className={'rounded-lg border px-2 py-2 text-sm disabled:text-gray-400 ' + (selectedSlot?.time === slot.time ? 'border-medical-700 bg-medical-50 text-medical-800' : 'border-gray-300')}
                      onClick={() => { setSelectedSlot(slot); setError(''); }}>
                      <span className="block font-semibold">{slot.time}</span>{slotStatus}{suggested && canBook && params.get('preferred')===slot.time && <span className="block">{t('Suggested time')}</span>}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          {!referral && <label className="block text-sm font-medium text-gray-700">
            {t("Reason for visit (optional)")}
            <textarea className="input-field mt-1" rows="3" value={symptoms} onChange={event => setSymptoms(event.target.value)} />
          </label>}
          {selectedSlot?.available && <PaymentChoice fee={user.fee_exempt ? 0 : doctor.consultation_fee} sandboxOnline={sandboxOnline} value={paymentMode} onChange={setPaymentMode} />}
        </fieldset>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{t(error)}</p>}
        <button className="btn-primary w-full" disabled={!selectedSlot || booking}>
          {booking ? t("Submitting…") : !referral && selectedSlot?.waitlist_eligible && !selectedSlot.available ? t("Join waiting list") : t("Confirm booking")}
        </button>
      </form>
    </div>
  );
}
