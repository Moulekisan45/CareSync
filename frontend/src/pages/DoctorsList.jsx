import Suggestions from '../components/Suggestions';
import { LoadingPanel } from '../components/Workspace';
import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api, { loadHospitals } from '../api/axios';
import { getHospitalTodayDateStr } from '../utils/date';
import { useAuth } from '../context/AuthContext';

import { specialtyOptions, careQuery } from '../utils/patientText';

export default function DoctorsList() {
  const { t } = useAuth();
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
  const [specialty, setSpecialty] = useState('');
  const [district, setDistrict] = useState('');
  const [availableTime, setAvailableTime] = useState('');
  const [page, setPage] = useState(1);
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

  const fetchDoctors = async ({ hId = hospitalId, dId = departmentId, spec = search,
    specialtyName = specialty, location = district, targetDate = date, time = availableTime } = {}) => {
    searchRequest.current?.abort();
    const controller = new AbortController();
    searchRequest.current = controller;
    setSearchError(false);
    setLoading(true);
    try {
      const params = {};
      if (hId) params.hospital_id = hId;
      if (dId) params.department_id = dId;
      if (spec) params.specialization = careQuery(spec, t);
      if (specialtyName) params.specialty = specialtyName;
      if (location) params.district = location;
      if (time) params.available_time = time;
      if (targetDate) params.date = targetDate;
      const res = await api.get('/doctors', { params, signal: controller.signal });
      if (!controller.signal.aborted) {
        setDoctors(res.data.doctors || []);
        setPage(1);
      }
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
      setSpecialty('');
      setSearch('');
      setDepartmentId(String(genMed.id));
      fetchDoctors({ dId: String(genMed.id), specialtyName: '', spec: '' });
      setAutoMsg('General Medicine selected for a routine visit.');
    }
  };

  const handleAutoAllocate = async () => {
    if (!hospitalId || !departmentId || !date) {
      setAutoMsg('Choose a hospital, department and date to book a doctor.');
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
        symptoms: symptoms || 'Routine consultation'
      });
      setAutoMsg(t('Appointment booked.') + ' ' + res.data.appointment.doctor_name + ' · ' + res.data.appointment.time_slot);
      setTimeout(() => navigate('/my-appointments'), 1200);
    } catch (err) {
      setAutoMsg(err.response?.data?.error || 'We could not book a doctor.');
    } finally {
      setAutoBooking(false);
    }
  };

  const handleSearch = (e) => {
    e.preventDefault();
    setAutoMsg('');
    fetchDoctors({ spec: search.trim() });
  };

  const clearFilters = () => {
    setHospitalId('');
    setDepartmentId('');
    setDistrict('');
    setAvailableTime('');
    setSpecialty('');
    setSearch('');
    setDate(getHospitalTodayDateStr());
    fetchDoctors({ hId: '', dId: '', spec: '', specialtyName: '', location: '', time: '',
      targetDate: getHospitalTodayDateStr() });
  };

  return (
    <div className="page-wrap space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('Find a Government Hospital Doctor')}</h1>
          <p className="text-gray-500 mt-1 text-sm">{t('Find a doctor by name, care area, hospital or location')}</p>
        </div>

        <form onSubmit={handleSearch} className="flex gap-2 w-full sm:w-auto">
          <input
            className="input-field w-full sm:w-56"
            aria-label={t('Search doctor or care area')} placeholder={t('Search doctor or care area')}
            value={search}
            onChange={(e) => {
              const val = e.target.value;
              setSearch(val);
              if (val.trim() === '') {
                fetchDoctors({ spec: '' });
              }
            }}
          />
          <button type="submit" className="btn-primary">{t('Search')}</button>
        </form>
      </div>

      {/* Hospital, Department & Date Filters */}
      <div className="card space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="filter-select19" className="block text-xs font-medium text-gray-600 mb-1">{t('Government Hospital')}</label>
            <select id="filter-select19"
              className="input-field"
              value={hospitalId}
              onChange={(e) => handleHospitalChange(e.target.value)}
            >
              <option value="">{t('All Active Hospitals')}</option>
              {hospitals.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} ({h.type === 'MEDICAL_COLLEGE' ? t("Medical College") : t("District Hospital")})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-select10" className="block text-xs font-medium text-gray-600 mb-1">{t('Department')}</label>
            <select id="filter-select10"
              className="input-field"
              value={departmentId}
              onChange={(e) => handleDepartmentChange(e.target.value)}
            >
              <option value="">{t('All Available Departments')}</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="specialty-filter" className="block text-xs font-medium text-gray-600 mb-1">{t("Doctor's specialty")}</label>
            <select id="specialty-filter" className="input-field" value={specialty}
              onChange={event => { setSpecialty(event.target.value); fetchDoctors({ specialtyName: event.target.value }); }}>
              <option value="">{t('All specialties')}</option>
              {specialtyOptions.map(([name, description]) =>
                <option key={name} value={name}>{name} — {t(description)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="district-filter" className="block text-xs font-medium text-gray-600 mb-1">{t('District or location')}</label>
            <input id="district-filter" className="input-field" value={district}
              onChange={event => setDistrict(event.target.value)} placeholder={t("Enter a district")} />
          </div>
          <div>
            <label htmlFor="time-filter" className="block text-xs font-medium text-gray-600 mb-1">{t('Available appointment time')}</label>
            <input id="time-filter" type="time" className="input-field" value={availableTime}
              onChange={event => setAvailableTime(event.target.value)} />
          </div>

          <div>
            <label htmlFor="filter-input16" className="block text-xs font-medium text-gray-600 mb-1">{t('Appointment Date')}</label>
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
              {t("Not Sure Which Department?")}
            </button>
          </div>
          <div className="flex items-end gap-2">
            <button type="button" className="btn-secondary w-full" onClick={() => fetchDoctors()}>{t('Apply filters')}</button>
            <button type="button" className="btn-secondary w-full" onClick={clearFilters}>{t('Clear filters')}</button>
          </div>
        </div>

        {/* Auto-allocate Doctor Bar */}
        {hospitalId && departmentId && (
          <div className="pt-3 border-t border-gray-100 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <input
              className="input-field flex-1 text-sm"
              aria-label={t("Reason for visit")} placeholder={t("Reason for visit (optional)")}
              value={symptoms}
              onChange={(e) => setSymptoms(e.target.value)}
            />
            <button
              type="button"
              onClick={handleAutoAllocate}
              disabled={autoBooking}
              className="btn-primary text-sm"
            >
              {autoBooking ? t("Finding a doctor...") : t('Book an available doctor')}
            </button>
          </div>
        )}

        {autoMsg && (
          <div className="bg-medical-50 text-medical-800 px-4 py-2 rounded-lg text-sm">{t(autoMsg)}</div>
        )}
      </div>

      <Suggestions key={JSON.stringify([specialty,date,district,availableTime])} specialty={specialty} date={date} time={availableTime} district={district}
        view={id=>{setHospitalId(id);setDepartmentId('');setSearch('');fetchDoctors({hId:id,dId:'',spec:''});}}/>
      {(directoryError || departmentError) && <p role="alert" className="card">
        {t(directoryError ? 'Hospital directory unavailable.' : 'Department list unavailable.')}{' '}
        <button type="button" className="underline" onClick={() => setRetry(value => value + 1)}>{t("Retry")}</button>
      </p>}
      {loading ? (
        <LoadingPanel>{t('Loading doctors…')}</LoadingPanel>
      ) : searchError ? <p role="alert" className="card">{t("Doctor search is unavailable.")} <button className="underline" onClick={() => fetchDoctors()}>{t("Retry search")}</button></p> : doctors.length === 0 ? (
        <div className="card text-center py-10 text-gray-600" role="status">

          <p className="text-lg">
            {t("No doctors found for these filters.")}
          </p>
        </div>
      ) : (
        <>
        <p role="status" className="text-sm text-gray-600">{doctors.length} {t('doctors found')}</p>
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
          {doctors.slice((page - 1) * 12, page * 12).map((doc) => {
            const cap = doc.capacity;
            return (
              <div key={doc.profile_id} className="card directory-doctor flex flex-col justify-between">
                <div>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-lg font-semibold text-gray-900">{doc.name}</h3>
                      <p className="text-medical-600 font-medium text-sm">{doc.specialization || doc.department_name}</p>
                      {doc.specialty_description && <p className="text-sm text-gray-600">{t(doc.specialty_description)}</p>}
                      {doc.hospital_name && (
                        <p className="text-xs text-gray-500 mt-0.5">{doc.hospital_name}</p>
                      )}
                    </div>
                    <span className="bg-medical-50 text-medical-700 text-sm font-semibold px-3 py-1 rounded-full max-w-full">
                      {doc.consultation_fee > 0 ? `₹${doc.consultation_fee} ${t("visit fee")}` : t('Free consultation')}
                    </span>
                  </div>

                  <p className="text-gray-500 text-sm mt-3 line-clamp-2">{doc.bio || t('No bio available.')}</p>

                  <div className="mt-4 flex flex-wrap gap-3 text-xs text-gray-500">
                    <span>{doc.experience_years} {t("years of experience")}</span>
                    <span>{doc.available_days?.split(',').map(day => t(day.trim())).join(', ')}</span>
                    <span>{doc.start_time} – {doc.end_time} ({doc.consultation_duration_mins}m)</span>
                  </div>

                  {cap && (
                    <div className="mt-3 p-2.5 bg-gray-50 rounded-lg text-xs text-gray-700 flex flex-wrap justify-between gap-2">
                      <span>{t('Appointment times available')}: <strong className="text-medical-700">{cap.remaining.online}</strong></span>
                    </div>
                  )}
                </div>

                <Link
                  to={`/book/${doc.profile_id}`}
                  className="btn-primary text-center mt-5 block"
                >
                  {t('Book Appointment')}
                </Link>
              </div>
            );
          })}
        </div>
        {doctors.length > 12 && <nav aria-label={t("Doctor results pages")} className="flex items-center gap-3">
          <button type="button" className="btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>{t('Previous')}</button>
          <span>{t("Page")} {page} {t("of")} {Math.ceil(doctors.length / 12)}</span>
          <button type="button" className="btn-secondary" disabled={page * 12 >= doctors.length} onClick={() => setPage(page + 1)}>{t('Next')}</button>
        </nav>}
        </>
      )}
    </div>
  );
}
