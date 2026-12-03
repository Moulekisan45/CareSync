import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import StatusBadge from '../components/StatusBadge';
import { DashboardMessage, DashboardStats, DashboardTabs, dashboardError, statusLabel } from '../components/DashboardParts';
import { getHospitalTodayDateStr } from '../utils/date';
import { filterClinicAppointments, meanConsultationMinutes } from '../utils/clinicalDashboard';
import DoctorClinicalForms from './DoctorClinicalForms';

const views = [['clinic', 'Daily clinic'], ['leave', 'Leave'], ['referrals', 'Referrals']];
const visitFilters = [['all', 'All appointments'], ['pending', 'Pending and confirmed'], ['completed', 'Completed'],
  ['cancelled', 'Cancelled'], ['no_show', 'No-show'], ['rescheduled', 'Rescheduled']];
const queueIsActive = entry => entry.appointment_id == null || ['checked_in', 'in_consultation'].includes(entry.appointment_status);

export default function DoctorDashboard() {
  const { user } = useAuth();
  const [view, setView] = useState('clinic');
  const [date, setDate] = useState(getHospitalTodayDateStr);
  const [filter, setFilter] = useState('all');
  const [snapshot, setSnapshot] = useState(null);
  const [form, setForm] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState({});
  const [loadError, setLoadError] = useState(null);
  const doctor = user.profile;

  useEffect(() => {
    if (!doctor?.id || (view === 'clinic' && !date)) return undefined;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let loading = false;
    async function load() {
      if (loading || document.hidden || controller.signal.aborted) return;
      loading = true;
      try {
        const requests = view === 'clinic' ? [
          api.get('/appointments', { ...options, params: { date } }),
          api.get('/queue/doctor/' + doctor.id, { ...options, params: { date, include_schedule: true } })
        ] : view === 'leave' ? [api.get('/leave-requests', options), api.get('/leaves', options)]
          : [api.get('/referrals', options)];
        const results = (await Promise.all(requests)).map(response => response.data);
        if (!controller.signal.aborted) {
          setSnapshot({ view, date, results });
          setLoadError(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) setLoadError({ view, date, message: dashboardError(error) });
      } finally {
        loading = false;
      }
    }
    load();
    const timer = view === 'clinic' ? setInterval(load, 15000) : null;
    document.addEventListener('visibilitychange', load);
    return () => { controller.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, [date, doctor?.id, view, refresh]);

  async function perform(work, message) {
    if (pending) return false;
    setPending(true);
    setFeedback({});
    try {
      await work();
      setRefresh(previous => previous + 1);
      setFeedback({ message });
      return true;
    } catch (error) {
      setFeedback({ error: dashboardError(error) });
      return false;
    } finally {
      setPending(false);
    }
  }

  const results = snapshot?.view === view && snapshot.date === date ? snapshot.results : null;
  const error = loadError?.view === view && loadError.date === date ? loadError.message : null;
  const appointments = view === 'clinic' ? results?.[0].appointments || [] : [];
  const queue = view === 'clinic' ? results?.[1] : null;
  const capacity = queue?.schedule?.capacity;
  const waiting = queue?.queue.filter(entry => entry.status === 'WAITING' && queueIsActive(entry)) || [];
  const currentToken = queue?.queue.find(entry => entry.id === queue.current_entry_id);
  const currentVisit = appointments.find(item => item.id === currentToken?.appointment_id) || appointments.find(item => item.status === 'in_consultation');
  const currentName = currentVisit?.family_member_name || currentVisit?.patient_name || currentToken?.patient_name;
  const totalWithStatus = status => appointments.filter(item => item.status === status).length;
  const selected = filterClinicAppointments(appointments, filter);
  const average = meanConsultationMinutes(appointments);

  function changeView(next) { setView(next); setForm(null); setFeedback({}); }

  return <div className="mx-auto max-w-6xl space-y-5 px-4 py-8">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Doctor dashboard</h1><p className="text-sm text-gray-600">{user.name}</p></div>
      <Link className="btn-secondary text-sm" to="/prescriptions">Prescriptions</Link>
    </header>
    {!doctor && <DashboardMessage error="No doctor profile is linked to your account." />}
    {doctor && <DashboardTabs items={views} value={view} onChange={changeView} label="Doctor dashboard views" />}
    <DashboardMessage {...feedback} />
    {doctor && view === 'clinic' && <div className="flex flex-wrap items-end gap-3">
      <label className="block text-sm font-medium">Clinic date (IST)
        <input className="input-field mt-1" value={date} type="date" onChange={event => { if (event.target.value) setDate(event.target.value); setForm(null); setFeedback({}); }} />
      </label>
      <button className="btn-secondary text-sm" type="button" onClick={() => setRefresh(previous => previous + 1)}>Refresh clinic</button>
    </div>}
    {error && <div className="space-y-2"><DashboardMessage error={error} /><button className="btn-secondary text-sm" onClick={() => setRefresh(previous => previous + 1)}>Retry</button></div>}
    {doctor && !results && !error && <p role="status">Loading {view === 'clinic' ? 'daily clinic' : view}…</p>}
    {view === 'clinic' && queue && <>
      <DashboardStats items={[
        ['Appointments', appointments.length], ['Pending and confirmed', totalWithStatus('confirmed') + totalWithStatus('pending')],
        ['Completed', totalWithStatus('completed')], ['Cancelled', totalWithStatus('cancelled')], ['No-show', totalWithStatus('no_show')],
        ['Average consultation', average == null ? null : average + ' min'], ['Remaining slots', capacity?.remaining.total ?? (queue.schedule?.available === false ? 0 : null)],
        ['Daily capacity', capacity?.max_daily_capacity ?? (queue.schedule?.available === false ? 0 : null)], ['Checked in', queue.stats.checked_in],
        ['Waiting tokens', queue.stats.waiting], ['OPD completed', queue.stats.completed]
      ]} />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card min-w-0 space-y-3">
          <h2 className="text-lg font-bold">Live OPD queue</h2>
          {queue.queue_paused && <p className="text-sm text-amber-800">Routine queue paused</p>}
          <div className="rounded-lg bg-medical-50 p-3">
            <h3 className="font-semibold">Current patient</h3>
            {currentName ? <>
              <p className="text-sm">{currentToken?.token_number && currentToken.token_number + ' · '}{currentName}</p>
              <button className="btn-primary mt-2 text-sm" disabled={pending || !!error} onClick={() => perform(
                () => currentVisit ? api.post('/appointments/' + currentVisit.id + '/end') : api.patch('/queue/' + currentToken.id + '/status', { status: 'COMPLETED' }),
                'Consultation completed.'
              )}>Complete consultation</button>
            </> : <p className="text-sm text-gray-600">No consultation in progress.</p>}
          </div>
          <h3 className="font-semibold">Waiting tokens</h3>
          {!waiting.length && <p className="text-sm text-gray-600">No patients are waiting.</p>}
          {waiting.length > 0 && <ol className="space-y-1 text-sm">{waiting.map(entry => <li className="break-words" key={entry.id}>
            <strong>{entry.token_number}</strong> · {appointments.find(item => item.id === entry.appointment_id)?.family_member_name || entry.patient_name}
            {entry.source === 'EMERGENCY' && ' · Emergency'}
          </li>)}</ol>}
          {waiting.length > 0 && <button className="btn-secondary text-sm" type="button" disabled={pending || !!error || Boolean(currentName) || !waiting.some(entry => !queue.queue_paused || entry.source === 'EMERGENCY')}
            onClick={() => perform(() => api.post('/queue/call-next', { doctor_id: doctor.id, queue_date: date }), 'Next token called.')}>Call next</button>}
        </section>
        <section className="card min-w-0 space-y-3">
          <h2 className="text-lg font-bold">Consultation schedule</h2>
          {queue.schedule?.message && <p className="text-sm text-gray-700">{queue.schedule.message}</p>}
          {queue.schedule?.slots?.length ? <ul className="flex flex-wrap gap-2 text-sm">
            {queue.schedule.slots.map(slot => <li key={slot.time} className="rounded border px-2 py-1">{slot.time} · {slot.available ? 'Open' : statusLabel(slot.reason)}</li>)}
          </ul> : <p className="text-sm text-gray-600">No slots scheduled for this date.</p>}
          <form className="space-y-2 border-t pt-3" onSubmit={event => {
            event.preventDefault();
            const [hour, minute] = new FormData(event.currentTarget).get('finish').split(':').map(Number);
            perform(async () => {
              await api.post('/doctors/' + doctor.id + '/recalculate-delays', { date, actual_finish_minute: hour * 60 + minute });
            }, 'Schedule estimates updated. Affected patients receive alerts when the delay threshold is met.');
          }}>
            <label className="block text-sm font-medium">Estimated finish time (IST)
              <input type="time" name="finish" className="input-field mt-1" required />
            </label>
            <button className="btn-secondary text-sm" disabled={pending}>Report consultation delay</button>
          </form>
        </section>
      </div>
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="text-lg font-bold">Daily appointments</h2>
          <label className="block text-sm font-medium">Appointment status
            <select className="input-field mt-1" name="appointment_status" value={filter} onChange={event => { setFilter(event.target.value); setForm(null); }}>
              {visitFilters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
        {!selected.length && <p className="card text-gray-600">No appointments match this date and status.</p>}
        {selected.map(visit => <article className="card min-w-0 space-y-2" key={visit.id}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{visit.family_member_name || visit.patient_name}</h3><StatusBadge status={visit.status} />
          </div>
          <p className="text-sm text-gray-600">{visit.time_slot} IST{visit.delay_mins > 0 && ' · Estimated ' + visit.estimated_time_slot + ' IST'}</p>
          {visit.symptoms && <p className="break-words text-sm text-gray-700">{visit.symptoms}</p>}
          <div className="flex flex-wrap gap-2">
            {['confirmed', 'pending', 'checked_in', 'in_consultation', 'completed'].includes(visit.status) &&
              [['prescription', 'Write prescription'], ['recommendation', 'Clinical instructions'], ['referral', 'Create referral']].map(([type, label]) =>
                <button key={type} className="btn-secondary text-sm" onClick={() => setForm({ type, id: visit.id })}>{label}</button>)}
            {['confirmed', 'pending'].includes(visit.status) && !queue.queue.some(entry => entry.appointment_id === visit.id) &&
              <button className="btn-secondary text-sm" disabled={pending || Boolean(currentName)} onClick={() =>
                perform(() => api.post('/appointments/' + visit.id + '/start'), 'Consultation started.')}>Start consultation</button>}
            {['confirmed', 'pending', 'checked_in'].includes(visit.status) &&
              [['cancelled', 'Cancel visit'], ['no_show', 'Mark no-show']].map(([type, label]) =>
                <button key={type} className="btn-secondary text-sm" disabled={pending} onClick={() => setForm({ type, id: visit.id })}>{label}</button>)}
          </div>
          {form?.id === visit.id && (['cancelled', 'no_show'].includes(form.type) ?
            <div className="rounded-lg bg-gray-50 p-3">
              <p className="mb-2 text-sm">Confirm {form.type === 'cancelled' ? 'cancellation' : 'no-show'} for this visit.</p>
              <button className="btn-danger mr-2 text-sm" disabled={pending} onClick={async () => {
                if (await perform(() => api.patch('/appointments/' + visit.id + '/status', { status: form.type }), 'Appointment updated.')) setForm(null);
              }}>Confirm</button>
              <button className="btn-secondary text-sm" onClick={() => setForm(null)}>Keep visit</button>
            </div> :
            <DoctorClinicalForms key={visit.id + form.type} action={form.type} visit={visit} pending={pending} close={() => setForm(null)}
              save={async (url, body, message) => { if (await perform(() => api.post(url, body), message)) setForm(null); }} />)}
        </article>)}
      </section>
    </>}
    {view === 'leave' && results && <div className="grid gap-4 lg:grid-cols-2">
      <form className="card space-y-3" onSubmit={async event => {
        event.preventDefault();
        const element = event.currentTarget;
        if (await perform(() => api.post('/leaves', Object.fromEntries(new FormData(element))), 'Leave request submitted for review.')) element.reset();
      }}>
        <h2 className="text-lg font-bold">Request leave</h2>
        <label className="block text-sm font-medium">Leave type
          <select className="input-field mt-1" name="leave_type"><option value="PLANNED">Planned</option><option value="UNEXPECTED">Unplanned</option></select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">Start date<input className="input-field mt-1" type="date" name="leave_date" required /></label>
          <label className="block text-sm font-medium">End date (optional)<input className="input-field mt-1" type="date" name="end_date" /></label>
        </div>
        <label className="block text-sm font-medium">Reason<textarea className="input-field mt-1" name="reason" required maxLength="500" /></label>
        <button className="btn-primary" disabled={pending}>Submit leave request</button>
      </form>
      <section className="card space-y-3">
        <h2 className="text-lg font-bold">Leave history</h2>
        {results[0].requests.length === 0 && results[1].leaves.length === 0 && <p className="text-sm text-gray-600">No leave records.</p>}
        {[...results[0].requests, ...results[1].leaves.filter(leave => !results[0].requests.some(request => request.leave_id === leave.id))].map(item =>
          <article className="rounded-lg border p-3 text-sm" key={[item.leave_id, item.id, item.status].join('-')}>
            <h3 className="font-semibold">{item.leave_date} to {item.end_date}</h3>
            <p className="capitalize">{statusLabel(item.leave_type)} · {item.status === 'ACTIVE' ? 'Approved leave' : statusLabel(item.status)}</p>
            {item.reason && <p className="break-words">{item.reason}</p>}{item.review_notes && <p className="break-words">Review notes · {item.review_notes}</p>}
          </article>)}
      </section>
    </div>}
    {view === 'referrals' && results && <section className="card space-y-3">
      <h2 className="text-lg font-bold">Specialist referrals</h2>
      {!results[0].referrals.length && <p className="text-sm text-gray-600">No incoming or outgoing referrals.</p>}
      {results[0].referrals.map(item => <article className="break-words rounded-lg border p-3 text-sm" key={item.id}>
        <h3 className="font-semibold">{item.patient_name} · {item.to_department_name}</h3>
        <p className="capitalize">{item.from_doctor_id === doctor.id ? 'Sent' : 'Received'} · {statusLabel(item.status)}</p><p>{item.notes}</p>
      </article>)}
    </section>}
  </div>;
}
