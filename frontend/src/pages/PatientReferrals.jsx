import { useAuth } from '../context/AuthContext';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import { DashboardMessage, dashboardError, statusLabel } from '../components/DashboardParts';
import { matchesReferral } from '../utils/clinicalDashboard';

export function ReferralVisitOptions({ item, doctors }) {
  const { t } = useAuth();
  const eligible = doctors.filter(doctor => matchesReferral(doctor, item));
  return eligible.length ? <ul className="space-y-2">
    {eligible.map(doctor => <li key={doctor.id}><Link className="text-sm font-semibold text-medical-700 underline"
      to={'/book/' + doctor.id + '?referral=' + item.id}>{t("Book with")} {doctor.name}{doctor.hospital_name && ' · ' + doctor.hospital_name}</Link></li>)}
  </ul> : <p className="text-sm text-gray-600">{t("No eligible specialists are currently available.")}</p>;
}

export default function PatientReferrals({ referrals, recommendations }) {
  const { t } = useAuth();
  const [open, setOpen] = useState(null);
  const [doctors, setDoctors] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!open || doctors) return undefined;
    const controller = new AbortController();
    setError('');
    api.get('/doctors', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setDoctors(data.doctors); })
      .catch(failure => { if (!controller.signal.aborted) setError(dashboardError(failure)); });
    return () => controller.abort();
  }, [open, doctors, retry]);

  return <div className="grid gap-4 lg:grid-cols-2">
    <section className="card min-w-0 space-y-3">
      <h2 className="text-lg font-bold">{t("Recommended specialist visits")}</h2>
      {!referrals.length && <p className="text-sm text-gray-600">{t("No specialist visits recommended yet.")}</p>}
      {referrals.map(item => <article key={item.id} className="space-y-2 break-words rounded-lg border p-3 text-sm">
        <h3 className="font-semibold">{item.to_department_name}</h3>
        <p>{t("From")} {item.from_doctor_name}{item.family_member_name && ' · ' + t('For') + ' ' + item.family_member_name}</p>
        {item.to_hospital_name && <p>{item.to_hospital_name}{item.to_doctor_name && ' · ' + item.to_doctor_name}</p>}
        <p className="capitalize">{t(statusLabel(item.priority))} · {t(statusLabel(item.status))}</p>
        <p>{item.notes}</p>
        {item.booked_appointment_id && <Link className="font-semibold text-medical-700 underline" to="/my-appointments">{t("View booked appointment")}</Link>}
        {item.status === 'OPEN' && <button type="button" className="btn-secondary block text-sm" aria-expanded={open === item.id}
          onClick={() => setOpen(open === item.id ? null : item.id)}>{open === item.id ? t("Hide booking options") : t("Show booking options")}</button>}
        {open === item.id && <>
          {error && <><DashboardMessage error={t(error)} /><button type="button" className="underline" onClick={() => setRetry(previous => previous + 1)}>{t("Retry")}</button></>}
          {!doctors && !error && <p role="status">{t("Loading specialists…")}</p>}
          {doctors && <ReferralVisitOptions item={item} doctors={doctors} />}
        </>}
      </article>)}
    </section>
    <section className="card min-w-0 space-y-3">
      <h2 className="text-lg font-bold">{t("Doctor’s instructions")}</h2>
      {!recommendations.length && <p className="text-sm text-gray-600">{t("No instructions from your doctors.")}</p>}
      {recommendations.map(item => <article key={item.id} className="space-y-1 break-words rounded-lg border p-3 text-sm">
        <h3 className="font-semibold">{item.doctor_name} · {item.appointment_date}</h3>
        {item.pre_consultation_instructions && <p>{item.pre_consultation_instructions}</p>}
        {item.required_reports && <p>{t("Reports ·")} {item.required_reports}</p>}
        {item.preparation_notes && <p>{t("Preparation ·")} {item.preparation_notes}</p>}
        {item.follow_up_days && <p>{t("Follow-up in")} {item.follow_up_days} {t("days")}</p>}
        {item.follow_up_notes && <p>{item.follow_up_notes}</p>}
      </article>)}
    </section>
  </div>;
}
