import { useState } from 'react';
import api from '../api/axios';

const EMPTY_REGISTRATION = { name: '', email: '', phone: '', date_of_birth: '', password: '' };

export default function StaffOpdIntake({ doctorId, departmentId, hospitalId, date, onAdmission, onChange }) {
  const [mode, setMode] = useState('walk-in');
  const [uid, setUid] = useState('');
  const [patient, setPatient] = useState(null);
  const [registering, setRegistering] = useState(false);
  const [registration, setRegistration] = useState(EMPTY_REGISTRATION);
  const [autoAssign, setAutoAssign] = useState(true);
  const [priority, setPriority] = useState('100');
  const [reason, setReason] = useState('');
  const [pauseRoutine, setPauseRoutine] = useState(true);
  const [identifier, setIdentifier] = useState('');
  const [searchBy, setSearchBy] = useState('patient_uid');
  const [appointments, setAppointments] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  async function perform(action) {
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      setNotice({ error: true, text: error.response?.data?.error || 'The request failed. Try again.' });
    } finally {
      setBusy(false);
    }
  }

  function findPatient(event) {
    event.preventDefault();
    setPatient(null);
    perform(async () => {
      const { data } = await api.get('/queue/patients', { params: { patient_uid: uid.trim() } });
      setPatient(data.patient);
      setRegistering(false);
    });
  }

  function registerPatient(event) {
    event.preventDefault();
    perform(async () => {
      const { data } = await api.post('/admin/staff/register-patient', registration);
      setPatient(data.user);
      setRegistration(EMPTY_REGISTRATION);
      setRegistering(false);
      setNotice({ text: 'Patient registered. Verify the record before issuing a token.' });
    });
  }

  function issueToken(event) {
    event.preventDefault();
    if (!patient) return;
    perform(async () => {
      const isEmergency = mode === 'emergency';
      const details = isEmergency
        ? { doctor_id: doctorId, priority_score: Number(priority), reason: reason.trim(), pause_routine: pauseRoutine }
        : { department_id: departmentId, hospital_id: hospitalId, ...(!autoAssign && { doctor_id: doctorId }) };
      const { data } = await api.post('/queue/' + mode, { ...details, patient_id: patient.id, queue_date: date });
      setNotice({ text: isEmergency
        ? `Emergency priority recorded for token ${data.queue_entry.token_number}.`
        : `Token ${data.queue_entry.token_number} issued for ${data.appointment.doctor_name}.` });
      setPatient(null);
      setUid('');
      setReason('');
      onAdmission(data.queue_entry.doctor_id);
    });
  }

  function findAppointments(event) {
    event.preventDefault();
    setAppointments(null);
    perform(async () => {
      const { data } = await api.get('/queue/appointments', { params: { [searchBy]: identifier.trim(), date } });
      setAppointments(data.appointments);
    });
  }

  function checkIn(appointment) {
    perform(async () => {
      const { data } = await api.post('/queue/check-in', { appointment_id: appointment.id });
      const token = data.queue_entry.token_number;
      setAppointments(previous => previous.map(item => item.id === appointment.id
        ? { ...item, status: 'checked_in', token_number: token }
        : item));
      setNotice({ text: data.already_checked_in ? `Already checked in. Token ${token}.` : `Checked in. Token ${token}.` });
      onChange();
    });
  }

  return (
    <section className="card min-w-0 space-y-5" aria-labelledby="intake-heading">
      <h2 id="intake-heading" className="text-lg font-bold text-gray-900">Patient intake</h2>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Intake workflow">
        {[['walk-in', 'Walk-in'], ['check-in', 'Check-in'], ['emergency', 'Emergency']].map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => { setMode(value); setNotice(null); }}
            disabled={busy}
            aria-pressed={mode === value}
            className={mode === value ? 'btn-primary !px-3 !py-2 text-sm' : 'btn-secondary !px-3 !py-2 text-sm'}
          >
            {label}
          </button>
        ))}
      </div>
      {notice && (
        <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'rounded-lg bg-red-50 p-3 text-sm text-red-800' : 'rounded-lg bg-medical-50 p-3 text-sm text-medical-800'}>
          {notice.text}
        </p>
      )}
      <fieldset disabled={busy} className="space-y-4 disabled:opacity-60">
        {mode === 'check-in' ? (
          <>
            <form onSubmit={findAppointments} className="space-y-3">
              <label className="block text-sm font-medium text-gray-700">
                Find by
                <select className="input-field mt-1" value={searchBy} onChange={event => { setSearchBy(event.target.value); setIdentifier(''); setAppointments(null); }}>
                  <option value="patient_uid">Patient UID</option>
                  <option value="appointment_id">Appointment ID</option>
                </select>
              </label>
              <label className="block text-sm font-medium text-gray-700">
                {searchBy === 'patient_uid' ? 'Patient UID' : 'Appointment ID'}
                <input className="input-field mt-1" required maxLength={64} value={identifier} onChange={event => { setIdentifier(event.target.value); setAppointments(null); }} />
              </label>
              <button className="btn-primary w-full">Find appointments</button>
            </form>
            {appointments?.length === 0 && <p className="text-sm text-gray-600">No matching appointments at this hospital for the selected date.</p>}
            {appointments?.map(item => (
              <article key={item.id} className="rounded-lg border border-gray-200 p-3 text-sm">
                <p className="font-semibold text-gray-900">{item.family_member_name || item.patient_name}</p>
                <p className="text-gray-600">{item.patient_uid || item.patient_name} · Appointment #{item.id}</p>
                <p className="text-gray-600">{item.doctor_name} · {item.appointment_date}, {item.time_slot}</p>
                <p className="mt-1 capitalize text-gray-600">{item.status.replaceAll('_', ' ')}{item.token_number && ` · Token ${item.token_number}`}</p>
                {!item.token_number && ['confirmed', 'pending'].includes(item.status) && (
                  <button type="button" className="btn-secondary mt-2 !px-3 !py-1.5" onClick={() => checkIn(item)}>
                    Verify and check in
                  </button>
                )}
              </article>
            ))}
          </>
        ) : (
          <>
            <form onSubmit={findPatient} className="space-y-2">
              <label className="block text-sm font-medium text-gray-700">
                Patient UID
                <input className="input-field mt-1" required maxLength={64} value={uid} onChange={event => { setUid(event.target.value); setPatient(null); }} />
              </label>
              <button className="btn-secondary w-full">Find patient</button>
            </form>
            {mode === 'walk-in' && !patient && (
              <button type="button" className="text-sm font-semibold text-medical-700 underline" onClick={() => setRegistering(value => !value)}>
                {registering ? 'Close registration' : 'Register a new patient'}
              </button>
            )}
            {mode === 'walk-in' && registering && !patient && (
              <form onSubmit={registerPatient} className="space-y-3 rounded-lg border border-medical-100 bg-medical-50/50 p-3">
                {[
                  ['name', 'Patient name', 'text', true], ['email', 'Email', 'email', true],
                  ['phone', 'Phone', 'tel', true], ['date_of_birth', 'Date of birth', 'date', true],
                  ['password', 'Patient account password', 'password', true]
                ].map(([key, label, type, required]) => (
                  <label key={key} className="block text-sm font-medium text-gray-700">
                    {label}
                    <input
                      className="input-field mt-1" type={type} required={required}
                      max={type === 'date' ? date : undefined}
                      minLength={type === 'password' ? 8 : undefined}
                      autoComplete={type === 'password' ? 'new-password' : undefined}
                      value={registration[key]} onChange={event => setRegistration(previous => ({ ...previous, [key]: event.target.value }))}
                    />
                  </label>
                ))}
                <button className="btn-primary w-full">Register patient</button>
              </form>
            )}
            {patient && (
              <form className="space-y-3" onSubmit={issueToken}>
                <p className="rounded-lg bg-medical-50 p-3 text-sm text-medical-900"><strong>{patient.name}</strong> · {patient.patient_uid}</p>
                {mode === 'walk-in' ? (
                  <label className="flex items-start gap-2 text-sm text-gray-700">
                    <input type="checkbox" className="mt-1 accent-teal-700" checked={autoAssign} onChange={event => setAutoAssign(event.target.checked)} />
                    Assign an available doctor in this department
                  </label>
                ) : (
                  <>
                    <p className="text-sm text-gray-600">Enter the priority determined by authorized clinical staff. The dashboard does not assess symptoms.</p>
                    <label className="block text-sm font-medium text-gray-700">
                      Clinician-assigned priority
                      <input className="input-field mt-1" required type="number" min="1" max="1000" step="1" value={priority} onChange={event => setPriority(event.target.value)} />
                    </label>
                    <label className="block text-sm font-medium text-gray-700">
                      Reason for priority
                      <textarea className="input-field mt-1" required minLength={5} maxLength={250} rows={2} value={reason} onChange={event => setReason(event.target.value)} />
                    </label>
                    <label className="flex items-start gap-2 text-sm text-gray-700">
                      <input className="mt-1 accent-teal-700" type="checkbox" checked={pauseRoutine} onChange={event => setPauseRoutine(event.target.checked)} />
                      Pause routine calls
                    </label>
                  </>
                )}
                <button className={mode === 'emergency' ? 'btn-danger w-full' : 'btn-primary w-full'} disabled={!doctorId && (mode === 'emergency' || !autoAssign)}>
                  {mode === 'emergency' ? 'Record emergency priority' : 'Allocate and issue token'}
                </button>
              </form>
            )}
          </>
        )}
      </fieldset>
      {busy && <p role="status" className="text-sm text-gray-600">Processing request…</p>}
    </section>
  );
}
