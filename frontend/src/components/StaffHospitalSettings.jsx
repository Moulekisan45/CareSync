import { useState } from 'react';
import api from '../api/axios';
import { DashboardMessage, dashboardError } from './DashboardParts';

function settings(doctor) {
  return { doctor_id: doctor?.profile_id ?? '', start_time: doctor?.start_time ?? '', end_time: doctor?.end_time ?? '',
    consultation_duration_mins: doctor?.consultation_duration_mins ?? '', online_quota: doctor?.online_quota ?? '',
    walkin_quota: doctor?.walkin_quota ?? '', referral_quota: doctor?.referral_quota ?? '' };
}

export default function StaffHospitalSettings({ hospitalId, departments, doctors }) {
  const [assignForm, setAssignForm] = useState({ department_id: '' });
  const [scheduleForm, setScheduleForm] = useState(() => settings(doctors[0]));
  const [feedback, setFeedback] = useState({});
  const [pending, setPending] = useState(false);
  const chooseDoctor = id => setScheduleForm(settings(doctors.find(doctor => String(doctor.profile_id) === id)));
  async function run(event, request, message) {
    event.preventDefault();
    setPending(true);
    setFeedback({});
    try { await request(); setFeedback({ message }); }
    catch (error) { setFeedback({ error: dashboardError(error) }); }
    finally { setPending(false); }
  }
  const handleAssignDepartment = event => run(event, () => api.post('/hospitals/' + hospitalId + '/departments', {
    department_id: Number(assignForm.department_id), is_active: true
  }), 'Department assigned to hospital.');
  const handleUpdateSchedule = event => {
    const { doctor_id, ...values } = scheduleForm;
    for (const key of ['online_quota', 'walkin_quota', 'referral_quota']) values[key] = values[key] === '' ? null : Number(values[key]);
    values.consultation_duration_mins = Number(values.consultation_duration_mins);
    run(event, () => api.patch('/admin/doctors/' + doctor_id + '/schedule', values), 'Doctor schedule updated.');
  };
  return <details className="card hub-settings">
    <summary>Hospital settings</summary>
    <DashboardMessage {...feedback} />
          <form onSubmit={handleAssignDepartment} className="hub-settings-form">
            <h3>Department assignment</h3>

            <label className="field-label">Department<select className="input-field text-sm max-w-xs" value={assignForm.department_id} onChange={(e) => setAssignForm({ ...assignForm, department_id: e.target.value })}>
              <option value="">Choose a department</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select></label>
            <button type="submit" className="btn-secondary" disabled={pending || !assignForm.department_id}>Enable Department</button>
          </form>

          <form onSubmit={handleUpdateSchedule} className="hub-settings-form">
            <label className="field-label">Doctor<select className="input-field text-sm col-span-2" value={scheduleForm.doctor_id} onChange={(e) => chooseDoctor(e.target.value)}>
              {doctors.map((d) => <option key={d.profile_id} value={d.profile_id}>{d.name} ({d.hospital_code || 'Hosp'})</option>)}
            </select></label>
            <label className="field-label">Start (IST)<input type="time" required className="input-field text-sm" value={scheduleForm.start_time} onChange={(e) => setScheduleForm({ ...scheduleForm, start_time: e.target.value })} /></label>
            <label className="field-label">End (IST)<input type="time" required className="input-field text-sm" value={scheduleForm.end_time} onChange={(e) => setScheduleForm({ ...scheduleForm, end_time: e.target.value })} /></label>
            <label className="field-label">Consultation minutes<input type="number" className="input-field text-sm" value={scheduleForm.consultation_duration_mins} onChange={(e) => setScheduleForm({ ...scheduleForm, consultation_duration_mins: e.target.value })} /></label>
            <label className="field-label">Online quota<input type="number" className="input-field text-sm" value={scheduleForm.online_quota} onChange={(e) => setScheduleForm({ ...scheduleForm, online_quota: e.target.value })} /></label>
            <label className="field-label">Walk-in quota<input type="number" className="input-field text-sm" value={scheduleForm.walkin_quota} onChange={(e) => setScheduleForm({ ...scheduleForm, walkin_quota: e.target.value })} /></label>
            <label className="field-label">Referral quota<input type="number" className="input-field text-sm" value={scheduleForm.referral_quota} onChange={(e) => setScheduleForm({ ...scheduleForm, referral_quota: e.target.value })} /></label>
            <button type="submit" className="btn-primary" disabled={pending || !scheduleForm.doctor_id}>Update Schedule & Quotas</button>
          </form>

  </details>;
}
