import ScanArrival from '../components/ScanArrival';
import DisplaySetup from '../components/DisplaySetup';
import { subscribe } from '../utils/flowStream';
import { DashboardStats } from '../components/DashboardParts';
import Workspace, { LoadingPanel } from '../components/Workspace';
import { useEffect, useState } from 'react';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { getHospitalTodayDateStr } from '../utils/date';
import StaffOpdIntake from './StaffOpdIntake';

const REFRESH_MS = 15000;

function QueueCard({ entry, children }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white p-3">
      <div>
        <p className="font-bold text-medical-800">{entry.token_number}</p>
        <p className="text-sm text-gray-900">{entry.patient_name}</p>
        <p className="text-xs text-gray-600">
          {entry.patient_uid || 'No UID'}{entry.time_slot && ` · ${entry.time_slot}`}
          {entry.source === 'EMERGENCY' && <span className="ml-2 font-semibold text-red-700">Emergency</span>}
        </p>
      </div>
      {children}
    </li>
  );
}

export default function StaffOpdDashboard() {
  const { user, token } = useAuth();
  const hospitalId = user.hospital_id;
  const [hospital, setHospital] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [departmentId, setDepartmentId] = useState('');
  const [doctors, setDoctors] = useState([]);
  const [doctorId, setDoctorId] = useState('');
  const [date, setDate] = useState(getHospitalTodayDateStr);
  const [directoryReady, setDirectoryReady] = useState(false);
  const [directoryError, setDirectoryError] = useState('');
  const [retryDirectory, setRetryDirectory] = useState(0);
  const [doctorsLoading, setDoctorsLoading] = useState(false);
  const [doctorError, setDoctorError] = useState('');
  const [retryDoctors, setRetryDoctors] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [queueError, setQueueError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [actionPending, setActionPending] = useState(false);
  const [actionResult, setActionResult] = useState(null);
  const [pauseReason, setPauseReason] = useState('');

  useEffect(() => {
    if (!hospitalId) return undefined;
    const controller = new AbortController();
    setDirectoryError('');
    api.get('/hospitals/' + hospitalId, { signal: controller.signal }).then(({ data }) => {
      setHospital(data.hospital);
      setDepartments(data.departments);
      setDepartmentId(previous => previous || String(data.departments[0]?.id || ''));
      setDirectoryReady(true);
    }).catch(error => {
      if (!controller.signal.aborted) setDirectoryError(error.response?.data?.error || 'Could not load your assigned hospital.');
    });
    return () => controller.abort();
  }, [hospitalId, retryDirectory]);

  useEffect(() => {
    if (!departmentId) return undefined;
    const controller = new AbortController();
    setDoctorsLoading(true);
    setDoctorError('');
    api.get('/doctors', { signal: controller.signal, params: { hospital_id: hospitalId, department_id: departmentId } })
      .then(({ data }) => {
        setDoctors(data.doctors);
        setDoctorId(previous => data.doctors.some(doctor => String(doctor.id) === previous)
          ? previous : String(data.doctors[0]?.id || ''));
      }).catch(error => {
        if (!controller.signal.aborted) setDoctorError(error.response?.data?.error || 'Could not load doctors.');
      }).finally(() => {
        if (!controller.signal.aborted) setDoctorsLoading(false);
      });
    return () => controller.abort();
  }, [hospitalId, departmentId, retryDoctors]);

  useEffect(() => {
    if (!doctorId || !date) return undefined;
    const controller = new AbortController();
    let timeout;
    let inFlight = false;
    setQueueError('');

    async function loadQueue() {
      if (inFlight || document.hidden || controller.signal.aborted) return;
      clearTimeout(timeout);
      inFlight = true;
      try {
        const { data } = await api.get('/queue/doctor/' + doctorId, {
          params: { date, include_schedule: true },
          signal: controller.signal
        });
        if (controller.signal.aborted) return;
        setSnapshot({ doctorId, date, data });
        setQueueError('');
      } catch (error) {
        if (controller.signal.aborted) return;
        if ([403, 404].includes(error.response?.status)) setSnapshot(null);
        setQueueError(error.response?.data?.error || 'Could not refresh the queue.');
      } finally {
        inFlight = false;
        if (!controller.signal.aborted && !document.hidden) timeout = setTimeout(loadQueue, REFRESH_MS);
      }
    }

    let connected=false;
    const stop=date===getHospitalTodayDateStr()?subscribe('live/'+doctorId,'Bearer '+token,e=>{if(e.type==='queue.changed'||(connected && e.type==='snapshot'))loadQueue();connected=true;},()=>{}):null;
    document.addEventListener('visibilitychange', loadQueue);
    loadQueue();
    return () => {
      stop?.();controller.abort();
      clearTimeout(timeout);
      document.removeEventListener('visibilitychange', loadQueue);
    };
  }, [doctorId, date, refresh, token]);

  function refreshQueue() {
    setRefresh(value => value + 1);
  }

  function selectDoctor(value) {
    setDoctorId(String(value));
    setPauseReason('');
    setActionResult(null);
    setSnapshot(null);
  }

  async function performQueueAction(method, endpoint, data, message) {
    setActionPending(true);
    setActionResult(null);
    try {
      const { data: result } = await api[method]('/queue/' + endpoint, data);
      setActionResult({ text: message(result) });
      return true;
    } catch (error) {
      setActionResult({ error: true, text: error.response?.data?.error || 'The queue action failed. Try again.' });
      return false;
    } finally {
      setActionPending(false);
      refreshQueue();
    }
  }

  function callNext() {
    performQueueAction('post', 'call-next', { doctor_id: doctorId, queue_date: date }, result =>
      result.queue_entry ? `Now calling token ${result.queue_entry.token_number}.` : 'No patients are waiting.');
  }

  async function togglePause(event) {
    event.preventDefault();
    const success = await performQueueAction('post', queue.queue_paused ? 'resume' : 'pause', {
      doctor_id: doctorId, queue_date: date, reason: pauseReason.trim()
    }, result => result.queue_paused ? 'Routine queue paused.' : 'Routine queue resumed.');
    if (success) setPauseReason('');
  }

  function updateStatus(entry, status) {
    performQueueAction('patch', entry.id + '/status', { status }, () =>
      status === 'COMPLETED' ? `Consultation completed for ${entry.token_number}.` : `Token ${entry.token_number} marked no-show.`);
  }

  const queue = snapshot?.doctorId === doctorId && snapshot?.date === date ? snapshot.data : null;
  const schedule = queue?.schedule;
  const slots = schedule?.slots?.filter(slot => slot.available) || [];
  const current = queue?.queue.find(entry => entry.id === queue.current_entry_id);
  const waiting = queue?.queue.filter(entry => entry.status === 'WAITING' && (!entry.appointment_id || entry.appointment_status === 'checked_in')) || [];
  const finished = queue?.queue.filter(entry =>
    ['COMPLETED', 'NO_SHOW'].includes(entry.status) ||
    ['completed', 'no_show', 'cancelled', 'rescheduled'].includes(entry.appointment_status)
  ) || [];

  return (
    <Workspace title="OPD operations" navigation={<nav aria-label="Staff dashboard views"><a href="#queue-selection">Queue selection</a>{departmentId && <><a href="#intake-heading">Patient intake</a><a href="#queue-heading">Live OPD queue</a></>}</nav>}>
      <header className="staff-heading">
        <h1 className="text-2xl font-bold sm:text-3xl">Staff OPD dashboard</h1>
        <p className="workspace-subtitle">{hospital ? hospital.name : hospitalId ? 'Loading assigned hospital…' : 'No hospital assigned'}</p>
      </header>
      {!hospitalId && <p role="alert" className="card text-red-700">Ask an administrator to assign your account to a hospital.</p>}
      {directoryError && (
        <div role="alert" className="card text-red-700">
          {directoryError} <button className="ml-2 underline" onClick={() => setRetryDirectory(value => value + 1)}>Retry</button>
        </div>
      )}
      {directoryReady && (
        <>
          <section className="card grid gap-4 sm:grid-cols-3" id="queue-selection" aria-label="Queue selection">
            <label className="block text-sm font-semibold text-gray-700">
              Department
              <select className="input-field mt-1" value={departmentId} disabled={actionPending} onChange={event => {
                setDepartmentId(event.target.value);
                setDoctors([]);
                selectDoctor('');
              }}>
                {departments.length === 0 && <option value="">No active departments</option>}
                {departments.map(department => <option key={department.id} value={department.id}>{department.name}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold text-gray-700">
              Doctor
              <select className="input-field mt-1" value={doctorId} disabled={actionPending || doctorsLoading} onChange={event => selectDoctor(event.target.value)}>
                {doctors.length === 0 && <option value="">{doctorsLoading ? 'Loading doctors…' : 'No active doctors'}</option>}
                {doctors.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold text-gray-700">
              OPD date (IST)
              <input className="input-field mt-1" type="date" required value={date} disabled={actionPending} onChange={event => {
                if (event.target.value) {
                  setDate(event.target.value);
                  setPauseReason('');
                  setActionResult(null);
                  setSnapshot(null);
                }
              }} />
            </label>
            {doctorError && <p className="text-sm text-red-700 sm:col-span-3" role="alert">{doctorError} <button className="underline" onClick={() => setRetryDoctors(value => value + 1)}>Retry</button></p>}
          </section>

          <ScanArrival onDone={refreshQueue}/>
          {doctorId && <DisplaySetup key={doctorId} doctorId={doctorId}/>}
          {queue && (
            <DashboardStats className="opd-stats grid grid-cols-2 gap-3 lg:grid-cols-5" label="Daily OPD figures" items={[
                ['Daily capacity', schedule?.capacity?.max_daily_capacity ?? 0],
                ['Open slots', Math.min(slots.length, schedule?.capacity?.remaining?.total ?? slots.length)],
                ['Checked in', queue.stats.checked_in],
                ['Waiting', queue.stats.waiting],
                ['Completed consultations', queue.stats.completed]
            ]} />
          )}

          {departmentId && (
            <div className="staff-desk">
              <StaffOpdIntake
                key={departmentId + ':' + date}
                doctorId={doctorId} departmentId={departmentId} hospitalId={hospitalId} date={date}
                onAdmission={id => { if (String(id) !== doctorId) selectDoctor(id); refreshQueue(); }}
                onChange={refreshQueue}
              />
              <section className="card min-w-0 space-y-5 staff-live" aria-labelledby="queue-heading">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="queue-heading" className="text-lg font-bold text-gray-900">Live OPD queue</h2>
                  {doctorId && <button type="button" className="btn-secondary !px-3 !py-1.5 text-sm" onClick={refreshQueue}>Refresh</button>}
                </div>
                {queueError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{queueError}</p>}
                {!doctorId && <p className="text-sm text-gray-600">Select a doctor to view their queue.</p>}
                {doctorId && !queue && !queueError && <LoadingPanel>Loading the queue…</LoadingPanel>}
                {queue && (
                  <>
                    <div className="rounded-lg bg-medical-50 p-4">
                      <h3 className="font-semibold text-medical-900">Current consultation</h3>
                      {current ? (
                        <ul className="mt-2">
                          <QueueCard entry={current}>
                            <button className="btn-primary !px-3 !py-1.5 text-sm" disabled={actionPending} onClick={() => updateStatus(current, 'COMPLETED')}>Complete consultation</button>
                          </QueueCard>
                        </ul>
                      ) : <p className="mt-1 text-sm text-gray-600">No active token.</p>}
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <button className="btn-primary !px-4 !py-2" onClick={callNext} disabled={actionPending || Boolean(queueError) || Boolean(current) || !waiting.some(entry => !queue.queue_paused || entry.source === 'EMERGENCY')}>
                        Call next
                      </button>
                      <span className={queue.queue_paused ? 'badge-pending' : 'badge-confirmed'}>{queue.queue_paused ? 'Routine queue paused' : 'Queue open'}</span>
                      {queue.pause?.reason && <span className="text-sm text-gray-600">{queue.pause.reason}</span>}
                    </div>
                    <form className="flex flex-wrap items-end gap-2" onSubmit={togglePause}>
                      <label className="min-w-48 flex-1 text-sm font-semibold text-gray-700">
                        {queue.queue_paused ? 'Resume reason' : 'Pause reason'}
                        <input className="input-field mt-1" required minLength={5} maxLength={250} value={pauseReason} onChange={event => setPauseReason(event.target.value)} />
                      </label>
                      <button className="btn-secondary" disabled={actionPending || Boolean(queueError)}>{queue.queue_paused ? 'Resume routine queue' : 'Pause routine queue'}</button>
                    </form>
                    {actionResult && <p role={actionResult.error ? 'alert' : 'status'} className={actionResult.error ? 'text-sm text-red-700' : 'text-sm text-medical-800'}>{actionResult.text}</p>}
                    <section>
                      <h3 className="mb-2 font-semibold text-gray-900">Waiting tokens</h3>
                      {waiting.length === 0 ? <p className="text-sm text-gray-600">No patients are waiting.</p> : (
                        <ul className="space-y-2">
                          {waiting.map(entry => (
                            <QueueCard key={entry.id} entry={entry}>
                              <span className="text-sm text-gray-600">Est. {entry.estimated_wait_mins} min · Waiting</span>
                              <button className="btn-secondary !px-3 !py-1.5 text-sm" disabled={actionPending || Boolean(queueError)} onClick={() => updateStatus(entry, 'NO_SHOW')}>Mark no-show</button>
                            </QueueCard>
                          ))}
                        </ul>
                      )}
                    </section>
                    {finished.length > 0 && (
                      <details className="rounded-lg border border-gray-200 p-3">
                        <summary className="cursor-pointer font-semibold text-gray-800">Finished tokens ({finished.length})</summary>
                        <ul className="mt-2 space-y-2">
                          {finished.map(entry => <QueueCard key={entry.id} entry={entry}><span className="text-sm capitalize text-gray-600">{(entry.appointment_status || entry.status).toLowerCase().replaceAll('_', ' ')}</span></QueueCard>)}
                        </ul>
                      </details>
                    )}
                    <section className="border-t border-gray-100 pt-4">
                      <h3 className="font-semibold text-gray-900">Available slots</h3>
                      <p className="mt-1 text-sm text-gray-600">Walk-in quota remaining: {schedule?.capacity?.remaining?.walkin ?? 0}</p>
                      {slots.length ? <ul className="mt-2 flex flex-wrap gap-2">
                        {slots.map(slot => <li key={slot.time} className="rounded-md bg-medical-50 px-3 py-1 text-sm text-medical-800">{slot.time}</li>)}
                      </ul> : <p className="mt-2 text-sm text-gray-600">{schedule?.message || 'No open slots for this date.'}</p>}
                    </section>
                  </>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </Workspace>
  );
}
