import DisplaySetup from '../components/DisplaySetup';
import Workspace, { LoadingPanel } from '../components/Workspace';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api, { loadHospitals } from '../api/axios';
import { useAuth } from '../context/AuthContext';
import { DashboardMessage, DashboardStats, DashboardTabs, useDashboardAction, dashboardError, statusLabel } from '../components/DashboardParts';
import { getHospitalTodayDateStr } from '../utils/date';
import AdminAccounts, { DepartmentOptions } from './AdminAccounts';
import AdminResources from './AdminResources';
import AdminSchedule from './AdminSchedule';

const views = [['overview', 'Overview'], ['leave', 'Leave reviews'], ['accounts', 'Accounts'], ['schedule', 'Schedules'], ['resources', 'Hospitals & departments']];

function Counts({ title, entries, statuses = [] }) {
  const keys = [...new Set([...statuses, ...Object.keys(entries)])];
  const chart = title === "Booking channels";
  const max = Math.max(1, ...Object.values(entries));
  return <section className="card min-w-0 space-y-2">
    <h2 className="font-bold">{title}</h2>
    {keys.length ? <dl className="space-y-1">{keys.map(key => <div className="flex flex-wrap justify-between gap-2 border-b py-1 text-sm" key={key}>
      <dt className="capitalize">{statusLabel(key)}</dt><dd className="font-semibold">{entries[key] || 0}</dd>
      {chart && <dd className="w-full"><progress className="workload-bar" value={entries[key] || 0} max={max} aria-label={statusLabel(key) + " bookings"} /></dd>}
    </div>)}</dl> : <p className="text-sm text-gray-600">No records match these filters.</p>}
  </section>;
}

function Overview({ report }) {
  const { appointments, metrics } = report;
  const [measure,setMeasure] = useState("total");
  const peak = Math.max(1,...report.department_workload.map(item=>item[measure]));
  return <>
    <DashboardStats items={[
      ['Total appointments', appointments.total], ['Completed', appointments.completed], ['Cancellations', appointments.cancelled],
      ['No-shows', appointments.no_show], ['Average actual wait', metrics.measured_waits ? metrics.average_waiting_time_mins + ' min' : null],
      ['Measured check-ins', metrics.measured_waits], ['Cancellation rate', metrics.cancellation_rate_percent + '%'],
      ['No-show rate', metrics.no_show_rate_percent + '%']
    ]} />
    <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
      <Counts title="Booking channels" entries={appointments.channels} statuses={['ONLINE', 'WALK_IN', 'REFERRAL']} />
      <Counts title="Queue performance" entries={report.queue} statuses={['WAITING', 'IN_CONSULTATION', 'COMPLETED', 'NO_SHOW']} />
      <Counts title="Waitlist" entries={report.waitlist} statuses={['WAITING', 'OFFERED', 'ACCEPTED']} />
      <Counts title="Reschedule offers" entries={report.reschedules} statuses={['PENDING', 'CONFIRMED', 'DECLINED']} />
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      <section className="card min-w-0 space-y-3"><h2 className="font-bold">Department workload</h2>
        {!report.department_workload.length && <p className="text-sm text-gray-600">No department activity matches these filters.</p>}
        {report.department_workload.length > 0 && <label className="chart-filter">Show <select value={measure} onChange={event=>setMeasure(event.target.value)}><option value="total">Total appointments</option><option value="completed">Completed consultations</option></select></label>}
        {report.department_workload.map(item => <div className="flex flex-wrap justify-between gap-2 border-b py-1 text-sm" key={item.department_id ?? 'unassigned'}>
          <span>{item.department_name}</span><span>{item.completed} completed · {item.total} total</span><progress className="workload-bar" value={item[measure]} max={peak} aria-label={item.department_name + ": " + item[measure] + " " + measure} />
        </div>)}
      </section>
      <section className="card min-w-0 space-y-3"><h2 className="font-bold">Doctor utilization · {report.reporting_date}</h2>
        {!report.doctor_utilization.length && <p className="text-sm text-gray-600">No active doctors match these filters.</p>}
        {report.doctor_utilization.map(item => <div className="border-b py-2 text-sm" key={item.doctor_id}>
          <div className="flex flex-wrap justify-between gap-2"><span className="font-semibold">{item.doctor_name}</span><span>{item.utilization_percent}%</span></div>
          <meter className="load-meter" aria-label={item.doctor_name + " utilization"} min="0" max="100" value={item.utilization_percent} />
          <p className="text-gray-600">{item.department_name && item.department_name + ' · '}{item.active_bookings} of {item.daily_slot_capacity} slots used</p>
        </div>)}
      </section>
    </div>
  </>;
}

function Reviews({ requests, run, pending }) {
  const [impact, setImpact] = useState(null);
  const [status, setStatus] = useState("");
  const visible = requests.filter(item => !status || item.status === status);
  return <section className="space-y-3">
    <h2 className="text-lg font-bold">Doctor leave requests</h2>
    <label className="field-label max-w-xs">Leave status<select className="input-field" value={status} onChange={event => setStatus(event.target.value)}>
      <option value="">All statuses</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option>
    </select></label>
    {!visible.length && <p className="card text-gray-600">No leave requests match this filter.</p>}
    {visible.map(item => <article className="card min-w-0 space-y-2" key={item.id}>
      <div className="flex flex-wrap gap-2"><h3 className="font-semibold">{item.doctor_name}</h3><span className="badge-pending capitalize">{statusLabel(item.status)}</span></div>
      <p className="text-sm capitalize">{statusLabel(item.leave_type)} · {item.leave_date} to {item.end_date}</p>
      <p className="break-words text-sm">{item.reason}</p>
      {item.review_notes && <p className="break-words text-sm">Review notes · {item.review_notes}</p>}
      {item.status === 'APPROVED' && <>
        <p className="text-sm">{item.affected_appointments_count} affected · {item.appointments_with_offers} with alternatives</p>
        {item.affected_appointments_count > 0 && <button type="button" className="btn-secondary text-sm" aria-expanded={impact?.id === item.id}
          onClick={async () => {
            if (impact?.id === item.id) { setImpact(null); return; }
            setImpact({ id: item.id, loading: true });
            try {
              const { data } = await api.get('/leave-requests/' + item.id + '/appointments');
              setImpact(current => current?.id === item.id ? { id: item.id, appointments: data.appointments } : current);
            } catch (error) {
              setImpact(current => current?.id === item.id ? { id: item.id, error: dashboardError(error) } : current);
            }
          }}>{impact?.id === item.id ? 'Hide affected appointments' : 'Show affected appointments'}</button>}
        {impact?.id === item.id && <>
          {impact.loading && <LoadingPanel>Loading affected appointments…</LoadingPanel>}
          <DashboardMessage error={impact.error} />
          {impact.appointments && <ul className="space-y-1 text-sm">{impact.appointments.map(visit => <li key={visit.id}>
            Appointment #{visit.id} · {visit.appointment_date} {visit.time_slot} IST · {statusLabel(visit.status)} · {visit.offers} offers
          </li>)}</ul>}
        </>}
      </>}
      {item.status === 'PENDING' && <form className="space-y-2" onSubmit={event => {
        event.preventDefault();
        const decision = event.nativeEvent.submitter.value;
        const notes = new FormData(event.currentTarget).get('notes');
        run(async () => {
          const { data } = await api.patch('/leave-requests/' + item.id, { decision, notes });
          return decision === 'APPROVED'
            ? 'Leave approved. Affected appointments: ' + data.affected_appointments_count + '. Offers created: ' + data.reschedule_offers_created.length + '.'
            : 'Leave rejected.';
        });
      }}>
        <label className="block text-sm font-medium">Review notes (optional)<input className="input-field mt-1" maxLength="500" name="notes" /></label>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary text-sm" value="APPROVED" disabled={pending}>Approve leave</button>
          <button className="btn-secondary text-sm" value="REJECTED" disabled={pending}>Reject leave</button>
        </div>
      </form>}
    </article>)}
  </section>;
}

export default function AdminDashboard() {
  const { user } = useAuth();
  const global = user.hospital_id == null;
  const [params, setParams] = useSearchParams();
  const requestedView = params.get('view');
  const view = views.some(([key]) => key === requestedView) ? requestedView : 'overview';
  const setView = next => setParams({ view: next }, { replace: true });
  const [hospital, setHospital] = useState(String(user.hospital_id || ''));
  const [date, setDate] = useState(getHospitalTodayDateStr);
  const [department, setDepartment] = useState('');
  const [directory, setDirectory] = useState(null);
  const [directoryError, setDirectoryError] = useState(null);
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const { feedback, setFeedback, refresh, setRefresh, pending, run } = useDashboardAction();
  const dataKey = [view, hospital, view === 'overview' ? date : '', view === 'overview' ? department : ''].join('/');

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setDirectoryError(null);
    Promise.all([
      loadHospitals(global ? null : user.hospital_id, options),
      api.get('/departments', options)
    ]).then(([hospitals, d]) => {
      if (controller.signal.aborted) return;
      setDirectory({ hospitals, departments: d.data.departments });
      setHospital(previous => hospitals.some(item => String(item.id) === previous) ? previous : String(hospitals[0]?.id || ''));
    }).catch(error => { if (!controller.signal.aborted) setDirectoryError(dashboardError(error)); });
    return () => controller.abort();
  }, [user.hospital_id, global, refresh]);

  const directoryReady = Boolean(directory);
  useEffect(() => {
    if (!directoryReady) return undefined;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const endpoints = {
      overview: () => hospital ? [api.get('/admin/analytics', { ...options, params: {
        hospital_id: hospital, ...(date && { date }), ...(department && { department_id: department })
      } }), api.get('/hospitals/' + hospital + '/departments?include_inactive=true', options)] : [],
      leave: () => hospital ? [api.get('/leave-requests', options)] : [],
      resources: () => hospital ? [api.get('/hospitals/' + hospital + '/departments?include_inactive=true', options)] : [],
      accounts: () => hospital ? [api.get('/admin/users', { ...options, params: { hospital_id: hospital } }), api.get('/hospitals/' + hospital + '/departments', options)] : [],
      schedule: () => hospital ? [api.get('/admin/users', { ...options, params: { hospital_id: hospital } }), api.get('/hospitals/' + hospital + '/departments', options),
        api.get('/admin/holidays', options)] : []
    };
    setLoadError(null);
    Promise.all(endpoints[view]()).then(responses => {
      if (!controller.signal.aborted) setData({ key: dataKey, rows: responses.map(response => response.data) });
    }).catch(error => { if (!controller.signal.aborted) setLoadError({ key: dataKey, text: dashboardError(error) }); });
    return () => controller.abort();
  }, [directoryReady, view, hospital, date, department, dataKey, refresh]);

  const dashboardLoadError = directoryError || (loadError?.key === dataKey ? loadError.text : null);
  const rows = data?.key === dataKey ? data.rows : null;
  const currentHospital = directory?.hospitals.find(item => String(item.id) === hospital);
  const activeDepartments = rows?.[1]?.departments || [];
  return <Workspace title="Administration" navigation={<DashboardTabs items={views} value={view} onChange={next => { setFeedback({}); setView(next); }} label="Administrator dashboard views" />}>
    <header className="page-heading">
      <div><h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Administrator dashboard</h1>{currentHospital && <p className="text-sm text-gray-600">{currentHospital.name}</p>}</div>

    </header>

    {hospital && view==="overview" && <DisplaySetup hospital={hospital} key={hospital}/>}
    <DashboardMessage {...feedback} />
    <div className="flex flex-wrap items-end gap-3">
      {global && <label className="block text-sm font-medium">Hospital<select className="input-field mt-1" value={hospital} onChange={event => { setHospital(event.target.value); setDepartment(''); setFeedback({}); }}>
        {!directory?.hospitals.length && <option value="">No hospitals</option>}
        {directory?.hospitals.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      {view === 'overview' && currentHospital && <>
        <label className="block text-sm font-medium">Report date (IST)<input className="input-field mt-1" type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
        <label className="block text-sm font-medium">Department filter<select className="input-field mt-1" value={department} onChange={event => setDepartment(event.target.value)}>
          <option value="">All departments</option>
          <DepartmentOptions departments={activeDepartments.length ? activeDepartments : directory.departments} />
        </select></label>
        <button type="button" className="btn-secondary text-sm" onClick={() => setDate('')}>All dates</button>
      </>}
    </div>
    {dashboardLoadError && <>
      <DashboardMessage error={dashboardLoadError} />
      <button className="btn-secondary text-sm" onClick={() => setRefresh(previous => previous + 1)}>Retry</button>
    </>}
    {(!directory || !rows) && !dashboardLoadError && <LoadingPanel>Loading dashboard…</LoadingPanel>}
    {rows && !currentHospital && view !== 'resources' && <p className="card text-gray-600">Choose or create a hospital to continue.</p>}
    {rows?.[0] && view === 'overview' && <Overview report={rows[0]} />}
    {rows?.[0] && view === 'leave' && <Reviews key={hospital} requests={rows[0].requests.filter(item => String(item.hospital_id) === hospital)} run={run} pending={pending} />}
    {rows?.[0] && view === 'accounts' && <AdminAccounts key={hospital} hospital={hospital} hospitals={global ? directory.hospitals : []}
      departments={activeDepartments} accounts={rows[0].users} run={run} pending={pending} />}
    {rows?.[0] && view === 'schedule' && <AdminSchedule key={hospital} hospital={hospital} departments={activeDepartments} accounts={rows[0].users}
      holidays={rows[2].holidays.filter(item => item.hospital_id == null || String(item.hospital_id) === hospital)} global={global} run={run} pending={pending} refresh={refresh} />}
    {rows && view === 'resources' && <AdminResources hospital={currentHospital} assigned={rows[0]?.departments || []} departments={directory.departments} global={global} run={run} pending={pending} />}
  </Workspace>;
}
