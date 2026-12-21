import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api, { loadHospitals } from '../api/axios';
import { DashboardMessage, DashboardStats, dashboardError } from '../components/DashboardParts';
import { LoadingPanel } from '../components/Workspace';
import StaffHospitalSettings from '../components/StaffHospitalSettings';

const languageNames = { en: 'English', ta: 'Tamil' };

export default function HospitalHub() {
  const { t, user, updateLanguage } = useAuth();
  const [directory, setDirectory] = useState(null);
  const [directoryError, setDirectoryError] = useState('');
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState('');
  const [snapshot, setSnapshot] = useState(null);
  const queue = snapshot?.doctor === selected ? snapshot.data : null;
  const [queueError, setQueueError] = useState('');
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [description, setDescription] = useState('');
  const [guidance, setGuidance] = useState(null);
  const [guidanceError, setGuidanceError] = useState('');
  const [loadingGuidance, setLoadingGuidance] = useState(false);
  const [language, setLanguage] = useState(user.preferred_language);
  const [savingLanguage, setSavingLanguage] = useState(false);
  const [feedback, setFeedback] = useState({});
  const operational = ['staff', 'admin'].includes(user.role);
  const scoped = operational && user.hospital_id;

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const load = async () => {
      setDirectoryError('');
      try {
        const [hospitals, doctors, inbox, analytics, departments] = await Promise.all([
          loadHospitals(scoped, options),
          api.get('/doctors', { ...options, params: scoped ? { hospital_id: user.hospital_id } : undefined }),
          api.get('/notifications', options),
          operational ? api.get('/admin/analytics', options) : null,
          user.role === 'staff' ? api.get('/departments', options) : null
        ]);
        if (controller.signal.aborted) return;
        const clinicians = doctors.data.doctors;
        setDirectory({
          hospitals,
          doctors: clinicians, notifications: inbox.data.notifications,
          analytics: analytics?.data, departments: departments?.data.departments
        });
        setSelected(current => clinicians.some(doctor => String(doctor.profile_id) === current) ? current : String(clinicians[0]?.profile_id ?? ''));
      } catch (error) {
        if (!controller.signal.aborted) setDirectoryError(dashboardError(error));
      }
    };
    load();
    return () => controller.abort();
  }, [operational, scoped, user.hospital_id, user.role, revision]);

  async function fetchQueue() {
    setQueueError('');
    setLoadingQueue(true);
    try {
      const { data } = await api.get('/queue/live/' + selected);
      setSnapshot({ doctor: selected, data });
    } catch (error) {
      setQueueError(dashboardError(error));
    } finally {
      setLoadingQueue(false);
    }
  }

  async function requestGuidance(event) {
    event.preventDefault();
    setLoadingGuidance(true);
    setGuidance(null);
    setGuidanceError('');
    try {
      const { data } = await api.post('/departments/guidance', { symptoms: description.trim() });
      setGuidance(data);
    } catch (error) {
      setGuidanceError(dashboardError(error));
    } finally {
      setLoadingGuidance(false);
    }
  }

  async function switchLanguage(next) {
    setSavingLanguage(true);
    setFeedback({});
    try {
      await api.patch('/auth/language', { language: next });
      updateLanguage(next);
      setLanguage(next);
      setFeedback({ message: next === 'ta' ? 'தமிழ் தேர்ந்தெடுக்கப்பட்டது.' : 'English selected.' });
    } catch (error) {
      setFeedback({ error: dashboardError(error) });
    } finally {
      setSavingLanguage(false);
    }
  }

  const report = directory?.analytics;
  return <div className="page-wrap space-y-6">
    <header className="page-heading">
      <div><h1>{t("Government Hospital Hub")}</h1><p>{t("Hospital information, waiting queues and notices")}</p></div>
      <div className="segmented" role="group" aria-label={t("Language")}>
        {Object.entries(languageNames).map(([code, name]) => (
          <button key={code} type="button" aria-pressed={language === code} disabled={savingLanguage} onClick={() => switchLanguage(code)}>
            {code === 'ta' ? <><span lang="ta">தமிழ்</span> (Tamil)</> : name}
          </button>
        ))}
      </div>
    </header>
    <DashboardMessage {...feedback} />
    {directoryError && <div className="space-y-2"><DashboardMessage error={directoryError} /><button className="btn-secondary" onClick={() => setRevision(value => value + 1)}>{t("Retry directory")}</button></div>}
    {!directory && !directoryError && <LoadingPanel>{t("Loading hospital information…")}</LoadingPanel>}
    {report && <section aria-labelledby="hub-analytics" className="space-y-3">
      <h2 id="hub-analytics">Hospital Analytics Overview</h2>
      <DashboardStats items={[
        ['Appointments', report.appointments.total],
        ['Average wait', report.metrics.measured_waits ? report.metrics.average_waiting_time_mins + ' ' + t('min') : null],
        ['Cancellation rate', report.metrics.cancellation_rate_percent + '%'],
        ['Recovered slots', report.metrics.recovered_cancelled_slots],
        ['No-show rate', report.metrics.no_show_rate_percent + '%']
      ]} />
    </section>}
    {directory && <section aria-labelledby="hub-hospitals" className="space-y-3">
      <div className="page-heading compact-heading"><h2 id="hub-hospitals">{t("Hospitals")}</h2>
        {user.role === 'admin' && <Link className="btn-secondary" to="/admin/dashboard?view=resources">Manage hospitals &amp; departments</Link>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {directory.hospitals.map(hospital => <article className="card hub-hospital" key={hospital.id}>
          <h3>{hospital.name}</h3>
          <p>{hospital.address}</p>
          <p>{hospital.open_time}–{hospital.close_time} IST</p>
          <span className={hospital.is_active ? 'badge-confirmed' : 'badge-cancelled'}>{hospital.is_active ? t("Active") : t("Inactive")}</span>
        </article>)}
      </div>
      {user.role === 'staff' && scoped && <StaffHospitalSettings hospitalId={user.hospital_id} departments={directory.departments} doctors={directory.doctors} />}
    </section>}
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="card space-y-4" aria-labelledby="hub-queue">
        <h2 id="hub-queue">{t("Live waiting queue")}</h2>
        <label className="field-label">{t("Doctor")}
          <select className="input-field" disabled={loadingQueue || !directory?.doctors.length} value={selected}
            onChange={event => { setSelected(event.target.value); setSnapshot(null); setQueueError(''); }}>
            {!directory?.doctors.length && <option value="">{t("No doctors available")}</option>}
            {directory?.doctors.map(doctor => <option key={doctor.profile_id} value={doctor.profile_id}>{doctor.name} ({doctor.department_name || doctor.specialization})</option>)}
          </select>
        </label>
        <button type="button" onClick={fetchQueue} className="btn-primary transition-none" disabled={!selected || loadingQueue}>
          {loadingQueue ? t("Refreshing…") : t("Refresh Queue")}
        </button>
        {loadingQueue && <LoadingPanel>{t("Refreshing the queue…")}</LoadingPanel>}
        {queueError && <DashboardMessage error={t('Queue refresh failed.') + ' ' + queueError + (queue ? ' ' + t('Displaying the last successful update.') : '')} />}
        {queue && <div className="queue-summary" aria-live="polite">
          <h3>{queue.doctor_name} · {queue.queue_date}</h3>
          {queueError && <p className="status-warning">{t("Last successful update")}</p>}
          <p>{t("Now serving queue number")} <strong>{queue.currently_serving_token ?? t("None yet")}</strong> · {queue.waiting_count} {t("waiting")}</p>
          {queue.queue_paused && <p>{t("Queue paused")}</p>}
          {queue.my_status && <p>{t("Your queue number")} <strong>{queue.my_status.token_number}</strong> · {queue.my_status.patients_ahead} {t("ahead")}
            {queue.my_status.estimated_wait_mins != null && ' · ' + t('Estimated wait') + ' ' + queue.my_status.estimated_wait_mins + ' min'}</p>}
        </div>}
        {!queue && !queueError && !loadingQueue && <p className="text-sm text-gray-600">{t("Choose a doctor and refresh to view their queue.")}</p>}
      </section>
      <section className="card space-y-4" aria-labelledby="hub-guidance">
        <h2 id="hub-guidance">{t("Department guidance")}</h2>
        <form onSubmit={requestGuidance} className="space-y-3">
          <label className="field-label">{t("Reason for your visit")}
            <input className="input-field" required maxLength={500} value={description} aria-describedby="guidance-help"
              disabled={loadingGuidance} onChange={event => { setDescription(event.target.value); setGuidance(null); setGuidanceError(''); }} />
          </label>
          <p id="guidance-help" className="text-sm text-gray-600">{t("This tool suggests a department for a routine visit. For medical advice, speak with a healthcare professional.")}</p>
          <button className="btn-secondary" disabled={loadingGuidance || !description.trim()}>{loadingGuidance ? t("Checking…") : t("Get Guidance")}</button>
        </form>
        <DashboardMessage error={guidanceError} />
        {guidance && <div className="queue-summary" role="status">
          <p><strong>{t("Recommended department")}</strong> {guidance.recommended_department?.name}</p>
          {guidance.urgent_care_recommended && <p className="status-warning">{guidance.urgent_care_guidance}</p>}
          <p>{guidance.disclaimer}</p>
        </div>}
      </section>
    </div>
    {directory && <section className="card space-y-3" aria-labelledby="hub-notices">
      <div className="page-heading compact-heading"><h2 id="hub-notices">{t("Notifications (")}{directory.notifications.length})</h2>
        {user.role === 'patient' && <div className="flex flex-wrap gap-3">
          <Link className="text-link" to="/patient/dashboard?view=notifications">{t("Manage notifications")}</Link>
          <Link className="text-link" to="/patient/dashboard?view=offers">{t('Waiting list & appointment changes')}</Link>
        </div>}
      </div>
      {!directory.notifications.length && <p className="text-sm text-gray-600">{t("No notifications yet.")}</p>}
      <ul className="record-list">{directory.notifications.map(item => <li key={item.id} lang={item.language === 'ta' ? 'ta' : 'en'}>
        <h3>{item.title}</h3><p>{item.message}</p>
      </li>)}</ul>
    </section>}
  </div>;
}
