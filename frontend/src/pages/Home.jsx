import { careQuery } from '../utils/patientText';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import CareIcon from '../components/CareIcon';
import Brand from '../components/Brand';

const services = [
  ['calendar', 'Book an appointment', 'Choose a hospital, specialist and available time for yourself or a family member.', '/doctors'],
  ['queue', 'Follow your queue number', 'After you confirm your arrival, see your queue number and your estimated waiting time.', '/hub'],
  ['record', 'Review your prescriptions', 'Read the instructions and prescriptions recorded after your consultation.', '/prescriptions']
];
const dashboards = {pharmacist:'/pharmacist/dashboard',laboratory:'/laboratory/dashboard',patient:'/patient/dashboard', doctor:'/doctor/dashboard', staff:'/staff/opd', admin:'/admin/dashboard'};

export default function Home() {
  const { t, user } = useAuth();
  const [hospitals,setHospitals] = useState([]);
  const [hospital,setHospital] = useState('');
  const [specialty,setSpecialty] = useState('');
  const [query,setQuery] = useState(null);
  const [results,setResults] = useState(null);
  const [error,setError] = useState('');
  const [directoryError,setDirectoryError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api.get('/hospitals',{params:{active:'true'},signal:controller.signal})
      .then(({data})=>setHospitals(data.hospitals)).catch(()=>{if(!controller.signal.aborted)setDirectoryError(true);});
    return ()=>controller.abort();
  },[]);
  useEffect(()=>{
    if(!query)return;
    const controller = new AbortController();
    api.get('/doctors',{params:query,signal:controller.signal})
      .then(({data})=>setResults(data.doctors)).catch(()=>{if(!controller.signal.aborted)setError('Doctor search is unavailable. Please try again.');});
    return ()=>controller.abort();
  },[query]);
  return <div className="landing">
    <section className="hero"><div className="hero-copy">
      <h1>{t("Your hospital")}<br/><em>{t("visit, simplified.")}</em></h1>
      <p>{t("Find a specialist, book your appointment and follow your waiting queue from one place.")}</p>
      <div className="hero-actions"><a className="btn-primary" href="#find-care">{t("Find an appointment")} <CareIcon name="arrow"/></a>
        {user ? <Link to={dashboards[user.role]}>{t("Open dashboard")}</Link> : <a href="#how-it-works">{t("How it works")}</a>}</div>
    </div><img className="hero-image" src="/outpatient-reception.jpg" alt="Illustration of a bright outpatient reception area" width="1080" height="720" fetchpriority="high"/></section>
    <section className="directory-box" id="find-care"><h2>{t("Find a doctor")}</h2>
      <form onSubmit={event=>{event.preventDefault();setResults(null);setError('');setQuery({hospital_id:hospital,specialization:careQuery(specialty.trim(), t)});}}>
        <label>{t("Hospital")}<select className="input-field" value={hospital} onChange={e=>setHospital(e.target.value)}><option value="">{t("All hospitals")}</option>{hospitals.map(h=><option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
        <label>{t("Doctor or type of care")}<input className="input-field" type="search" placeholder={t("e.g. Cardiology")} value={specialty} onChange={e=>setSpecialty(e.target.value)}/></label>
        <button className="btn-primary"><CareIcon name="search"/> {t("Search doctors")}</button>
      </form>
      {directoryError && <p role="status">{t("The hospital list is unavailable. You can still search by type of care.")}</p>}
      {error && <p role="alert">{t(error)}</p>}
      {query && !error && <div className="directory-results"><p role="status">{results ? results.length ? results.length+' '+t('doctors found') : t("No doctors match these filters.") : t("Searching…")}</p>
        {results?.map(d=><article key={d.profile_id}><div><strong>{d.name}</strong><p>{d.specialization} · {d.hospital_name}</p></div>
          {(!user || user.role==='patient') && <Link className="btn-secondary" to={'/book/'+d.profile_id}>{t("Book appointment")}</Link>}</article>)}</div>}
    </section>
    <section className="services" id="how-it-works"><h2>{t("Plan and manage your visit")}</h2><div>{services.map(([icon,title,desc,url])=><article key={icon}><span className="service-icon"><CareIcon name={icon}/></span><h3>{t(title)}</h3><p>{t(desc)}</p>{(!user || user.role==='patient') && <Link aria-label={t(title)} to={url}><CareIcon name="arrow"/></Link>}</article>)}</div></section>
    <footer><Brand/><span>{t("Academic demo with synthetic data. For real appointments, contact the hospital directly.")}</span><a href="#find-care">{t("Find care")}</a></footer>
  </div>;
}
