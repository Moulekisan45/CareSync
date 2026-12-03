import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';

export default function HospitalHub() {
  const { user } = useAuth();
  const [departments, setDepartments] = useState([]);
  const [hospitals, setHospitals] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [newHospital, setNewHospital] = useState({ code: '', name: '', type: 'DISTRICT_HOSPITAL', address: '', contact_phone: '', open_time: '08:00', close_time: '17:00' });
  const [assignForm, setAssignForm] = useState({ hospital_id: '', department_id: '' });
  const [scheduleForm, setScheduleForm] = useState({ doctor_id: '', start_time: '09:00', end_time: '17:00', consultation_duration_mins: 30, online_quota: '', walkin_quota: '', referral_quota: '' });
  const [guidanceQuery, setGuidanceQuery] = useState('');
  const [guidanceResult, setGuidanceResult] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [reschedules, setReschedules] = useState([]);
  const [selectedDoctor, setSelectedDoctor] = useState('');
  const [liveQueue, setLiveQueue] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    loadInitial();
  }, [user]);

  const loadInitial = async () => {
    try {
      const [hospRes, deptRes, docRes, notifRes] = await Promise.all([
        api.get('/hospitals'),
        api.get('/departments'),
        api.get('/doctors'),
        api.get('/notifications')
      ]);
      setHospitals(hospRes.data.hospitals || []);
      setDepartments(deptRes.data.departments || []);
      setDoctors(docRes.data.doctors || []);
      setNotifications(notifRes.data.notifications || []);
      if (hospRes.data.hospitals?.length > 0 && !assignForm.hospital_id) {
        setAssignForm((prev) => ({ ...prev, hospital_id: String(hospRes.data.hospitals[0].id) }));
      }
      if (deptRes.data.departments?.length > 0 && !assignForm.department_id) {
        setAssignForm((prev) => ({ ...prev, department_id: String(deptRes.data.departments[0].id) }));
      }
      if (docRes.data.doctors?.length > 0 && !selectedDoctor) {
        setSelectedDoctor(String(docRes.data.doctors[0].profile_id));
        setScheduleForm((prev) => ({ ...prev, doctor_id: String(docRes.data.doctors[0].profile_id) }));
      }

      if (user?.role === 'patient') {
        const [wlRes, rsRes] = await Promise.all([
          api.get('/waitlist'),
          api.get('/reschedules')
        ]);
        setWaitlist(wlRes.data.waiting_list || []);
        setReschedules(rsRes.data.offers || []);
      }

      if (['staff', 'admin'].includes(user?.role)) {
        const anRes = await api.get('/admin/analytics');
        setAnalytics(anRes.data);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const checkGuidance = async (e) => {
    e.preventDefault();
    const res = await api.post('/departments/guidance', { symptoms: guidanceQuery });
    setGuidanceResult(res.data);
  };

  const fetchLiveQueue = async () => {
    if (!selectedDoctor) return;
    const res = await api.get(`/queue/live/${selectedDoctor}`);
    setLiveQueue(res.data);
  };

  const switchLanguage = async (lang) => {
    await api.patch('/auth/language', { language: lang });
    setStatusMsg(`Notification language set to ${lang === 'ta' ? 'Tamil (தமிழ்)' : 'English'}.`);
    loadInitial();
  };

  const respondWaitlist = async (id, action) => {
    try {
      await api.post(`/waitlist/${id}/respond`, { action });
      setStatusMsg(`Waiting list offer ${action}ed.`);
      loadInitial();
    } catch (err) {
      setStatusMsg(err.response?.data?.error || 'Action failed.');
    }
  };

  const respondReschedule = async (id, action) => {
    try {
      await api.post(`/reschedules/${id}/respond`, { action });
      setStatusMsg(`Reschedule offer ${action}ed.`);
      loadInitial();
    } catch (err) {
      setStatusMsg(err.response?.data?.error || 'Action failed.');
    }
  };

  const handleCreateHospital = async (e) => {
    e.preventDefault();
    try {
      await api.post('/hospitals', newHospital);
      setStatusMsg('Hospital created successfully.');
      setNewHospital({ code: '', name: '', type: 'DISTRICT_HOSPITAL', address: '', contact_phone: '', open_time: '08:00', close_time: '17:00' });
      loadInitial();
    } catch (err) {
      setStatusMsg(err.response?.data?.error || 'Failed to create hospital.');
    }
  };

  const toggleHospitalStatus = async (h) => {
    try {
      await api.patch(`/hospitals/${h.id}`, { is_active: !h.is_active });
      setStatusMsg(`Hospital ${h.name} ${h.is_active ? 'deactivated' : 'activated'}.`);
      loadInitial();
    } catch (err) {
      setStatusMsg(err.response?.data?.error || 'Failed to update hospital.');
    }
  };

  const handleAssignDepartment = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/hospitals/${assignForm.hospital_id}/departments`, {
        department_id: Number(assignForm.department_id),
        is_active: true
      });
      setStatusMsg('Department assigned to hospital.');
      loadInitial();
    } catch (err) {
      setStatusMsg(err.response?.data?.error || 'Failed to assign department.');
    }
  };

  const handleUpdateSchedule = async (e) => {
    e.preventDefault();
    try {
      await api.patch(`/admin/doctors/${scheduleForm.doctor_id}/schedule`, {
        start_time: scheduleForm.start_time,
        end_time: scheduleForm.end_time,
        consultation_duration_mins: Number(scheduleForm.consultation_duration_mins),
        online_quota: scheduleForm.online_quota !== '' ? Number(scheduleForm.online_quota) : null,
        walkin_quota: scheduleForm.walkin_quota !== '' ? Number(scheduleForm.walkin_quota) : null,
        referral_quota: scheduleForm.referral_quota !== '' ? Number(scheduleForm.referral_quota) : null
      });
      setStatusMsg('Doctor schedule & capacity quotas updated.');
      loadInitial();
    } catch (err) {
      setStatusMsg(err.response?.data?.error || 'Failed to update doctor schedule.');
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">🏥 Government Hospital Hub</h1>
          <p className="text-gray-500 text-sm">OPD Live Queue, Department Guidance, Notifications & Hospital Analytics</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-500">Language:</span>
          <button onClick={() => switchLanguage('en')} className="btn-secondary text-xs py-1 px-3">English</button>
          <button onClick={() => switchLanguage('ta')} className="btn-secondary text-xs py-1 px-3">தமிழ் (Tamil)</button>
        </div>
      </div>

      {statusMsg && (
        <div className="bg-medical-50 text-medical-800 px-4 py-3 rounded-lg text-sm">{statusMsg}</div>
      )}

      {/* Admin / Staff Analytics */}
      {analytics && (
        <div className="card">
          <h2 className="text-lg font-bold text-gray-900 mb-4">📊 Hospital Analytics Overview</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            <div className="p-3 bg-gray-50 rounded-lg text-center">
              <p className="text-2xl font-bold text-medical-700">{analytics.appointments.total}</p>
              <p className="text-xs text-gray-500">Total Appointments</p>
            </div>
            <div className="p-3 bg-gray-50 rounded-lg text-center">
              <p className="text-2xl font-bold text-blue-600">{analytics.metrics.average_waiting_time_mins}m</p>
              <p className="text-xs text-gray-500">Avg Wait Time</p>
            </div>
            <div className="p-3 bg-gray-50 rounded-lg text-center">
              <p className="text-2xl font-bold text-amber-600">{analytics.metrics.cancellation_rate_percent}%</p>
              <p className="text-xs text-gray-500">Cancellation Rate</p>
            </div>
            <div className="p-3 bg-gray-50 rounded-lg text-center">
              <p className="text-2xl font-bold text-green-600">{analytics.metrics.recovered_cancelled_slots}</p>
              <p className="text-xs text-gray-500">Recovered Slots</p>
            </div>
          </div>
          <p className="text-xs text-gray-500">Departments Active: {departments.length} · No-Show Rate: {analytics.metrics.no_show_rate_percent}%</p>
        </div>
      )}

      {/* Admin / Staff Hospital, Department & Capacity Controls */}
      {['admin', 'staff'].includes(user?.role) && (
        <div className="card space-y-6">
          <h2 className="text-lg font-bold text-gray-900">🏥 Hospital, Department & Schedule Administration</h2>

          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-gray-700">Government Hospitals ({hospitals.length})</h3>
            <div className="grid sm:grid-cols-2 gap-3">
              {hospitals.map((h) => (
                <div key={h.id} className="p-3 border rounded-lg flex justify-between items-center text-sm gap-2">
                  <div>
                    <p className="font-semibold text-gray-900">{h.name} ({h.code})</p>
                    <p className="text-xs text-gray-500">{h.type} · {h.open_time}–{h.close_time}</p>
                  </div>
                  {user?.role === 'admin' && (
                    <button
                      onClick={() => toggleHospitalStatus(h)}
                      className={`text-xs px-2.5 py-1 rounded font-medium ${h.is_active ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-600'}`}
                    >
                      {h.is_active ? 'Active' : 'Inactive'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {user?.role === 'admin' && (
            <form onSubmit={handleCreateHospital} className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-gray-100">
              <input className="input-field text-sm" placeholder="Code (e.g. DGH-02)" value={newHospital.code} onChange={(e) => setNewHospital({ ...newHospital, code: e.target.value })} required />
              <input className="input-field text-sm" placeholder="Hospital Name" value={newHospital.name} onChange={(e) => setNewHospital({ ...newHospital, name: e.target.value })} required />
              <select className="input-field text-sm" value={newHospital.type} onChange={(e) => setNewHospital({ ...newHospital, type: e.target.value })}>
                <option value="DISTRICT_HOSPITAL">District Government Hospital</option>
                <option value="MEDICAL_COLLEGE">Government Medical College</option>
              </select>
              <input className="input-field text-sm sm:col-span-2" placeholder="Address" value={newHospital.address} onChange={(e) => setNewHospital({ ...newHospital, address: e.target.value })} required />
              <button type="submit" className="btn-primary text-sm">Add Hospital</button>
            </form>
          )}

          <form onSubmit={handleAssignDepartment} className="flex flex-wrap gap-3 items-center pt-3 border-t border-gray-100">
            <span className="text-xs font-semibold text-gray-600">Assign Department:</span>
            <select className="input-field text-sm max-w-xs" value={assignForm.hospital_id} onChange={(e) => setAssignForm({ ...assignForm, hospital_id: e.target.value })}>
              {hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
            <select className="input-field text-sm max-w-xs" value={assignForm.department_id} onChange={(e) => setAssignForm({ ...assignForm, department_id: e.target.value })}>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <button type="submit" className="btn-secondary text-sm">Enable Department</button>
          </form>

          <form onSubmit={handleUpdateSchedule} className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-gray-100">
            <select className="input-field text-sm col-span-2" value={scheduleForm.doctor_id} onChange={(e) => setScheduleForm({ ...scheduleForm, doctor_id: e.target.value })}>
              {doctors.map((d) => <option key={d.profile_id} value={d.profile_id}>{d.name} ({d.hospital_code || 'Hosp'})</option>)}
            </select>
            <input className="input-field text-sm" placeholder="Start (09:00)" value={scheduleForm.start_time} onChange={(e) => setScheduleForm({ ...scheduleForm, start_time: e.target.value })} />
            <input className="input-field text-sm" placeholder="End (17:00)" value={scheduleForm.end_time} onChange={(e) => setScheduleForm({ ...scheduleForm, end_time: e.target.value })} />
            <input type="number" className="input-field text-sm" placeholder="Duration (mins)" value={scheduleForm.consultation_duration_mins} onChange={(e) => setScheduleForm({ ...scheduleForm, consultation_duration_mins: e.target.value })} />
            <input type="number" className="input-field text-sm" placeholder="Online Quota" value={scheduleForm.online_quota} onChange={(e) => setScheduleForm({ ...scheduleForm, online_quota: e.target.value })} />
            <input type="number" className="input-field text-sm" placeholder="Walk-in Quota" value={scheduleForm.walkin_quota} onChange={(e) => setScheduleForm({ ...scheduleForm, walkin_quota: e.target.value })} />
            <input type="number" className="input-field text-sm" placeholder="Referral Quota" value={scheduleForm.referral_quota} onChange={(e) => setScheduleForm({ ...scheduleForm, referral_quota: e.target.value })} />
            <button type="submit" className="btn-primary text-sm col-span-2 sm:col-span-4">Update Schedule & Quotas</button>
          </form>
        </div>
      )}

      {/* Department Guidance ("Not Sure Which Doctor to Consult?") */}
      <div className="card">
        <h2 className="text-lg font-bold text-gray-900 mb-2">❓ Not Sure Which Doctor to Consult?</h2>
        <p className="text-xs text-gray-500 mb-4">Describe routine symptoms for department routing (not a medical diagnosis).</p>
        <form onSubmit={checkGuidance} className="flex gap-2">
          <input
            className="input-field flex-1"
            placeholder="e.g., fever and body ache since yesterday..."
            value={guidanceQuery}
            onChange={(e) => setGuidanceQuery(e.target.value)}
          />
          <button type="submit" className="btn-primary">Get Guidance</button>
        </form>
        {guidanceResult && (
          <div className="mt-4 p-4 bg-gray-50 rounded-lg space-y-2 text-sm">
            <p className="text-xs text-gray-500 italic">{guidanceResult.disclaimer}</p>
            {guidanceResult.urgent_care_recommended && (
              <p className="text-red-700 font-semibold bg-red-50 p-2 rounded">{guidanceResult.urgent_care_guidance}</p>
            )}
            <p>
              <strong>Recommended Department:</strong> {guidanceResult.recommended_department?.name}
            </p>
          </div>
        )}
      </div>

      {/* Live OPD Queue Status */}
      <div className="card">
        <h2 className="text-lg font-bold text-gray-900 mb-4">🎫 Live OPD Queue Status (Anonymized)</h2>
        <div className="flex flex-wrap gap-3 mb-4">
          <select
            className="input-field max-w-xs"
            value={selectedDoctor}
            onChange={(e) => setSelectedDoctor(e.target.value)}
          >
            {doctors.map((d) => (
              <option key={d.profile_id} value={d.profile_id}>
                {d.name} ({d.department_name || d.specialization})
              </option>
            ))}
          </select>
          <button onClick={fetchLiveQueue} className="btn-primary">Refresh Queue</button>
        </div>
        {liveQueue && (
          <div className="p-4 bg-gray-50 rounded-lg text-sm space-y-2">
            <p><strong>Doctor:</strong> {liveQueue.doctor_name} | <strong>Date:</strong> {liveQueue.queue_date}</p>
            <p>
              <strong>Currently Serving Token:</strong> {liveQueue.currently_serving_token || 'None yet'} |{' '}
              <strong>Waiting Patients:</strong> {liveQueue.waiting_count} |{' '}
              <strong>Routine queue paused:</strong> {liveQueue.queue_paused ? 'Yes' : 'No'}
            </p>
            {liveQueue.my_status && (
              <p className="text-medical-700 font-semibold">
                Your Token: {liveQueue.my_status.token_number} · Ahead: {liveQueue.my_status.patients_ahead} · Est. Wait: {liveQueue.my_status.estimated_wait_mins} mins
              </p>
            )}
          </div>
        )}
      </div>

      {/* Patient Waitlist & Reschedule Offers */}
      {user?.role === 'patient' && (waitlist.length > 0 || reschedules.length > 0) && (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="card">
            <h2 className="text-lg font-bold text-gray-900 mb-3">⏳ Waiting List</h2>
            {waitlist.map((w) => (
              <div key={w.id} className="p-3 border rounded-lg mb-2 text-sm flex justify-between items-center">
                <div>
                  <p className="font-semibold">{w.doctor_name}</p>
                  <p className="text-xs text-gray-500">{w.appointment_date} · {w.time_slot} · Status: {w.status}</p>
                </div>
                {w.status === 'OFFERED' && (
                  <div className="flex gap-2">
                    <button onClick={() => respondWaitlist(w.id, 'accept')} className="btn-primary text-xs py-1 px-2">Accept</button>
                    <button onClick={() => respondWaitlist(w.id, 'reject')} className="btn-danger text-xs py-1 px-2">Reject</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="card">
            <h2 className="text-lg font-bold text-gray-900 mb-3">🔄 Reschedule Offers</h2>
            {reschedules.map((r) => (
              <div key={r.id} className="p-3 border rounded-lg mb-2 text-sm flex justify-between items-center">
                <div>
                  <p className="font-semibold">{r.suggested_doctor_name} ({r.offer_type})</p>
                  <p className="text-xs text-gray-500">{r.suggested_date} · {r.suggested_time_slot} · {r.status}</p>
                </div>
                {r.status === 'PENDING' && (
                  <div className="flex gap-2">
                    <button onClick={() => respondReschedule(r.id, 'confirm')} className="btn-primary text-xs py-1 px-2">Confirm</button>
                    <button onClick={() => respondReschedule(r.id, 'decline')} className="btn-danger text-xs py-1 px-2">Decline</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Persistent Notifications */}
      <div className="card">
        <h2 className="text-lg font-bold text-gray-900 mb-3">🔔 Notifications ({notifications.length})</h2>
        {notifications.length === 0 ? (
          <p className="text-sm text-gray-400">No notifications yet.</p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {notifications.map((n) => (
              <div key={n.id} className="p-3 bg-gray-50 rounded-lg text-sm">
                <div className="flex justify-between">
                  <span className="font-semibold text-gray-800">{n.title}</span>
                  <span className="text-xs text-gray-400">{n.language.toUpperCase()}</span>
                </div>
                <p className="text-gray-600 mt-1">{n.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
