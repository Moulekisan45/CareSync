import { useEffect, useState } from 'react';
import api from '../api/axios';
import { DashboardMessage, dashboardError } from '../components/DashboardParts';
import { DepartmentOptions } from './AdminAccounts';

export const workingDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function DayOptions({ value }) {
  return <fieldset className="min-w-0">
    <legend className="text-sm font-medium">Working days</legend>
    <div className="mt-1 flex flex-wrap gap-3">{workingDays.map(day => <label key={day} className="day-option">
      <input type="checkbox" name="days" value={day} defaultChecked={String(value || '').split(',').includes(day)} /> {day}
    </label>)}</div>
  </fieldset>;
}

export default function AdminSchedule({ hospital, departments, accounts, holidays, run, pending, refresh, global }) {
  const doctors = accounts.filter(item => item.doctor_id);
  const [selected, setSelected] = useState('');
  const [doctor, setDoctor] = useState(null);
  const [error, setError] = useState('');
  const id = doctors.some(item => String(item.doctor_id) === selected) ? selected : String(doctors[0]?.doctor_id || '');

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    setError('');
    api.get('/doctors/' + id, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setDoctor(data.doctor); })
      .catch(failure => { if (!controller.signal.aborted) setError(dashboardError(failure)); });
    return () => controller.abort();
  }, [id, refresh]);

  const profile = String(doctor?.id) === id ? doctor : null;
  return <div className="grid gap-4 lg:grid-cols-2">
    <section className="card min-w-0 space-y-4">
      <h2 className="text-lg font-bold">Doctor schedules</h2>
      <label className="block text-sm font-medium">Doctor<select className="input-field mt-1" value={id} onChange={event => setSelected(event.target.value)}>
        {!doctors.length && <option value="">No doctors assigned</option>}
        {doctors.map(item => <option key={item.id} value={item.doctor_id}>{item.name}</option>)}
      </select></label>
      <DashboardMessage error={error} />
      {id && !profile && !error && <p role="status">Loading doctor schedule…</p>}
      {profile && <>
        <form className="space-y-3" key={JSON.stringify(profile)} onSubmit={event => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const values = Object.fromEntries(data);
          delete values.days;
          for (const key of ['online_quota', 'walkin_quota', 'referral_quota']) values[key] = values[key] === '' ? null : Number(values[key]);
          run(() => api.patch('/admin/doctors/' + id + '/schedule', {
            ...values, available_days: data.getAll('days').join(','), consultation_duration_mins: Number(values.consultation_duration_mins),
            buffer_mins: Number(values.buffer_mins)
          }), 'Doctor schedule saved.');
        }}>
          <DayOptions value={profile.available_days} />
          <div className="grid gap-3 sm:grid-cols-2">
            {[['start_time', 'Start (IST)'], ['end_time', 'End (IST)']].map(([key, label]) => <label key={key} className="block text-sm font-medium">{label}
              <input className="input-field mt-1" type="time" name={key} defaultValue={profile[key]} required />
            </label>)}
            {[['consultation_duration_mins', 'Consultation minutes', 5], ['buffer_mins', 'Buffer minutes', 0]].map(([key, label, min]) =>
              <label key={key} className="block text-sm font-medium">{label}<input className="input-field mt-1" name={key} type="number" min={min} max="120" defaultValue={profile[key]} required /></label>)}
          </div>
          <fieldset className="space-y-3"><legend className="font-semibold">Channel allocation</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {[['online_quota', 'Online'], ['walkin_quota', 'Walk-in'], ['referral_quota', 'Referral']].map(([key, label]) =>
              <label key={key} className="block text-sm font-medium">{label} quota<input className="input-field mt-1" name={key} type="number" min="0" defaultValue={profile[key] ?? ''} /></label>)}
          </div>
          <p className="text-xs text-gray-600">These are allocation limits. Open slots depend on the date, breaks, holidays and existing bookings. Leave all quotas blank to share capacity.</p>
          </fieldset>
          <button className="btn-primary" disabled={pending}>Save schedule</button>
        </form>
        <form className="space-y-3 border-t pt-4" key={'break' + id} onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          if (await run(() => api.post('/doctors/' + id + '/breaks', Object.fromEntries(new FormData(form))), 'Break added.')) form.reset();
        }}>
          <h3 className="font-bold">Recurring breaks</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium">Break label<input className="input-field mt-1" name="label" defaultValue="Break" required /></label>
            <label className="block text-sm font-medium">Break days<select className="input-field mt-1" name="day_of_week">
              <option value="ALL">Every working day</option>{workingDays.map(day => <option key={day}>{day}</option>)}
            </select></label>
            <label className="block text-sm font-medium">Break starts<input className="input-field mt-1" type="time" name="start_time" required /></label>
            <label className="block text-sm font-medium">Break ends<input className="input-field mt-1" type="time" name="end_time" required /></label>
          </div>
          <button className="btn-secondary" disabled={pending}>Add break</button>
        </form>
        {!profile.breaks.length && <p className="text-sm text-gray-600">No breaks configured.</p>}
        {profile.breaks.map(item => <div className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm" key={item.id}>
          <span>{item.label} · {item.day_of_week} · {item.start_time}–{item.end_time}</span>
          <button className="btn-secondary text-sm" disabled={pending}
            onClick={() => run(() => api.delete('/doctors/' + id + '/breaks/' + item.id), 'Break removed.')}>Remove break</button>
        </div>)}
      </>}
    </section>
    <section className="card min-w-0 space-y-4">
      <h2 className="text-lg font-bold">Holidays</h2>
      <form className="space-y-3" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = Object.fromEntries(new FormData(form));
        if (await run(() => api.post('/admin/holidays', { ...values, hospital_id: hospital, department_id: values.department_id || null }), 'Holiday added.')) form.reset();
      }}>
        <label className="block text-sm font-medium">Holiday title<input className="input-field mt-1" name="title" required /></label>
        <label className="block text-sm font-medium">Holiday date<input className="input-field mt-1" type="date" name="holiday_date" required /></label>
        <label className="block text-sm font-medium">Applies to<select className="input-field mt-1" name="department_id">
          <option value="">Entire hospital</option><DepartmentOptions departments={departments} />
        </select></label>
        <button className="btn-primary" disabled={pending}>Add holiday</button>
      </form>
      {!holidays.length && <p className="text-sm text-gray-600">No holidays configured.</p>}
      {holidays.map(item => <div className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm" key={item.id}>
        <span>{item.holiday_date} · {item.title}{item.hospital_id == null ? ' · All hospitals' : ''}</span>
        {(item.hospital_id != null || global) && <button className="btn-secondary text-sm" disabled={pending}
          onClick={() => run(() => api.delete('/admin/holidays/' + item.id), 'Holiday removed.')}>Remove holiday</button>}
      </div>)}
    </section>
  </div>;
}
