import { LoadingPanel } from '../components/Workspace';
import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api, { loadHospitals } from '../api/axios';
import { getHospitalTodayDateStr } from '../utils/date';

export default function DoctorsList() {
  const searchRequest = useRef(null);
  const [directoryError, setDirectoryError] = useState(false);
  const [departmentError, setDepartmentError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [searchError,setSearchError] = useState(false);
  const navigate = useNavigate();
  const [hospitals, setHospitals] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [hospitalId, setHospitalId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [date, setDate] = useState(getHospitalTodayDateStr);
  const [search, setSearch] = useState('');
  const [symptoms, setSymptoms] = useState('');
  const [autoBooking, setAutoBooking] = useState(false);
  const [autoMsg, setAutoMsg] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setDirectoryError(false);
    loadHospitals(null, { params: { active: 'true' }, signal })
      .then(rows => { if (!signal.aborted) setHospitals(rows || []); })
      .catch(() => { if (!signal.aborted) setDirectoryError(true); });
    return () => controller.abort();
  }, [retry]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setDepartmentError(false);
    api.get('/departments', { params: hospitalId ? { hospital_id: hospitalId } : {}, signal })
      .then(res => { if (!signal.aborted) setDepartments(res.data.departments || []); })
      .catch(() => { if (!signal.aborted) setDepartmentError(true); });
    return () => controller.abort();
  }, [hospitalId, retry]);

  useEffect(() => {
    fetchDoctors();
    return () => searchRequest.current?.abort();
  }, []);

  const fetchDoctors = async ({ hId = hospitalId, dId = departmentId, spec = search, targetDate = date } = {}) => {
    searchRequest.current?.abort();
    const controller = new AbortController();
    searchRequest.current = controller;
    setSearchError(false);
    setLoading(true);
    try {
      const params = {};
      if (hId) params.hospital_id = hId;
      if (dId) params.department_id = dId;
      if (spec) params.specialization = spec;
      if (targetDate) params.date = targetDate;
      const res = await api.get('/doctors', { params, signal: controller.signal });
      if (!controller.signal.aborted) setDoctors(res.data.doctors || []);
    } catch {
      if (!controller.signal.aborted) setSearchError(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const handleHospitalChange = (val) => {
    setHospitalId(val);
    setDepartmentId('');
    setDepartments([]);
    fetchDoctors({ hId: val, dId: '' });
  };

  const handleDepartmentChange = (val) => {
    setDepartmentId(val);
    fetchDoctors({ dId: val });
  };

  const handleNotSureDepartment = () => {
    const genMed = departments.find((d) => d.is_general_medicine === 1 || d.code === 'GENMED');
    if (genMed) {
      setDepartmentId(String(genMed.id));
      fetchDoctors({ dId: String(genMed.id) });
      setAutoMsg('Routed to General Medicine for routine outpatient consultation.');
    }
  };

  const handleAutoAllocate = async () => {
    if (!hospitalId || !departmentId || !date) {
      setAutoMsg('Please select a hospital, department, and date for automatic doctor allocation.');
      return;
    }
    setAutoBooking(true);
    setAutoMsg('');
    try {
      const res = await api.post('/appointments', {
        hospital_id: Number(hospitalId),
        department_id: Number(departmentId),
        appointment_date: date,
        auto_assign: true,
        symptoms: symptoms || 'Routine OPD consultation'
      });
      setAutoMsg(`Booked with ${res.data.appointment.doctor_name} at ${res.data.appointment.time_slot}. Redirecting...`);
      setTimeout(() => navigate('/my-appointments'), 1200);
    } catch (err) {
      setAutoMsg(err.response?.data?.error || 'Auto-allocation failed.');
    } finally {
      setAutoBooking(false);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    setAutoMsg('');
    fetchDoctors({ spec: search.trim() });
  };

  return (
    <div className="page-wrap space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Find a Government Hospital Doctor</h1>
          <p className="text-gray-500 mt-1 text-sm">Filter by hospital, department or specialty to check availability</p>
        </div>

        <form onSubmit={handleSearch} className="flex gap-2 w-full sm:w-auto">
          <input
            className="input-field w-full sm:w-56"
            aria-label="Search specialization" placeholder="Search specialization..."
            value={search}
            onChange={(e) => {
              const val = e.target.value;
              setSearch(val);
              if (val.trim() === '') {
                fetchDoctors({ spec: '' });
              }
            }}
          />
          <button type="submit" className="btn-primary">Search</button>
        </form>
      </div>

      {/* Hospital, Department & Date Filters */}
      <div className="card space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <label htmlFor="filter-select19" className="block text-xs font-medium text-gray-600 mb-1">Government Hospital</label>
            <select id="filter-select19"
              className="input-field"
              value={hospitalId}
              onChange={(e) => handleHospitalChange(e.target.value)}
            >
              <option value="">All Active Hospitals</option>
              {hospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.type === 'MEDICAL_COLLEGE' ? 'Medical College' : 'District Hospital'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-select10" className="block text-xs font-medium text-gray-600 mb-1">Department</label>
            <select id="filter-select10"
              className="input-field"
              value={departmentId}
              onChange={(e) => handleDepartmentChange(e.target.value)}
            >
              <option value="">All Available Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-input16" className="block text-xs font-medium text-gray-600 mb-1">Appointment Date</label>
            <input id="filter-input16"
              type="date"
              className="input-field"
              min={getHospitalTodayDateStr()}
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                fetchDoctors({ targetDate: e.target.value });
              }}
            />
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={handleNotSureDepartment}
              className="btn-secondary w-full text-sm"
            >
              Not Sure Which Department?
            </button>
          </div>
        </div>

        {/* Auto-allocate Doctor Bar */}
        {hospitalId && departmentId && (
          <div className="pt-3 border-t border-gray-100 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <input
              className="input-field flex-1 text-sm"
              aria-label="Reason for visit" placeholder="Optional symptoms / reason for visit..."
              value={symptoms}
              onChange={(e) => setSymptoms(e.target.value)}
            />
            <button
              type="button"
              onClick={handleAutoAllocate}
              disabled={autoBooking}
              className="btn-primary text-sm whitespace-nowrap"
            >
              {autoBooking ? 'Allocating...' : 'Auto-Assign Best Available Doctor'}
            </button>
          </div>
        )}

        {autoMsg && (
          <div className="bg-medical-50 text-medical-800 px-4 py-2 rounded-lg text-sm">{autoMsg}</div>
        )}
      </div>

      {(directoryError || departmentError) && <p role="alert" className="card">
        {directoryError ? 'Hospital directory' : 'Department list'} unavailable.{' '}
        <button type="button" className="underline" onClick={() => setRetry(value => value + 1)}>Retry</button>
      </p>}
      {loading ? (
        <LoadingPanel>Loading doctors…</LoadingPanel>
      ) : searchError ? <p role="alert" className="card">Doctor search is unavailable. <button className="underline" onClick={() => fetchDoctors()}>Retry search</button></p> : doctors.length === 0 ? (
        <div className="card text-center py-10 text-gray-600" role="status">

          <p className="text-lg">
            {search.trim()
              ? `No doctors found for specialization "${search.trim()}".`
              : 'No doctors found for the selected hospital/department.'}
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {doctors.map((doc) => {
            const cap = doc.capacity;
            return (
              <div key={doc.profile_id} className="card directory-doctor flex flex-col justify-between">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-semibold text-gray-900">{doc.name}</h3>
                      <p className="text-medical-600 font-medium text-sm">{doc.specialization || doc.department_name}</p>
                      {doc.hospital_name && (
                        <p className="text-xs text-gray-500 mt-0.5">{doc.hospital_name}</p>
                      )}
                    </div>
                    <span className="bg-medical-50 text-medical-700 text-sm font-semibold px-3 py-1 rounded-full whitespace-nowrap">
                      {doc.consultation_fee > 0 ? `₹${doc.consultation_fee}` : 'Free OPD'}
                    </span>
                  </div>

                  <p className="text-gray-500 text-sm mt-3 line-clamp-2">{doc.bio || 'No bio available.'}</p>

                  <div className="mt-4 flex flex-wrap gap-3 text-xs text-gray-500">
                    <span>{doc.experience_years} yrs exp</span>
                    <span>{doc.available_days}</span>
                    <span>{doc.start_time} – {doc.end_time} ({doc.consultation_duration_mins}m)</span>
                  </div>

                  {cap && (
                    <div className="mt-3 p-2.5 bg-gray-50 rounded-lg text-xs text-gray-700 flex flex-wrap justify-between gap-2">
                      <span>Daily Capacity: <strong>{cap.max_daily_capacity}</strong></span>
                      <span>Online Left: <strong className="text-medical-700">{cap.remaining.online}</strong></span>
                      <span>Total Left: <strong>{cap.remaining.total}</strong></span>
                    </div>
                  )}
                </div>

                <Link
                  to={`/book/${doc.profile_id}`}
                  className="btn-primary text-center mt-5 block"
                >
                  Book Appointment
                </Link>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
