import {useState} from 'react';
import {Link} from 'react-router-dom';
import {specialtyOptions} from '../utils/patientText';
import api from '../api/axios';
import {useAuth} from '../context/AuthContext';

export default function Suggestions({specialty,date,time,district,view}){
  const {t,language}=useAuth();
  const description=specialtyOptions.find(([name])=>name===specialty)?.[1];
  const [origin,setOrigin]=useState(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [rows,setRows]=useState(null);
  function locate(){
    setRows(null);setNotice('');
    const failed=()=>{setOrigin(null);setNotice('Location unavailable. Use the district filter.');};
    if(!navigator.geolocation)return failed();
    navigator.geolocation.getCurrentPosition(({coords})=>setOrigin({
      lat:+coords.latitude.toFixed(2),lon:+coords.longitude.toFixed(2)
    }),failed,{timeout:8000});
  }
  async function search(e){
    e.preventDefault();setBusy(true);setNotice('');setRows(null);
    const form=new FormData(e.currentTarget);
    try{
      const {data}=await api.post('/flow/suggestions',{specialty,date,time,district,origin,
        sort:form.get('sort'),free:form.has('free'),maxKm:Number(form.get('km'))||null});
      setRows(data);
    }catch{setNotice('Check the date and filters and try again.');}
    finally{setBusy(false);}
  }
  return <details className="card space-y-4" data-flow="suggestions">
    <summary className="cursor-pointer font-bold">{t('Find the right hospital for your visit')}</summary>
    <p>{t('Choose a specialty and date above. Suggestions use online availability, not quality ratings.')}</p>
    <form onSubmit={search} onChange={()=>setRows(null)}>
      <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2 items-end">
        <label>{t('Sort by')}<select key={Boolean(origin)} name="sort" className="input-field">
          {Object.entries({recommended:'Recommended for you',early:'Earliest appointment',wait:'Shortest current wait',distance:'Nearest hospital'}).map(([v,k])=>
            <option key={v} value={v} disabled={v==='distance'&&!origin}>{t(k)}</option>)}
        </select></label>
        <label><input type="checkbox" name="free"/> {t('Free visits only')}</label>
        <p>{t('Optional approximate location is sent only for this search. Demo map points are fictional.')}</p>
        <button type="button" className="btn-secondary" onClick={origin?()=>{setOrigin(null);setRows(null);}:locate}>{t(origin?'Remove location':'Use approximate location')}</button>
        {origin && <label>{t('Maximum straight-line distance (km)')}<input className="input-field" name="km" type="number" min="1" max="20000"/></label>}
        <button className="btn-primary" disabled={!specialty||!date}>{t(busy?'Loading':'Suggest hospitals')}</button>
      </fieldset>
    </form>
    {notice && <p role="alert">{t(notice)}</p>}
    {rows?.length===0 && <p role="status">{t('No matching times. Try another date or location.')}</p>}
    {rows && <p>{t('Current waits are not forecasts for your visit. Missing information reduces confidence.')}</p>}
    <div className="grid gap-3 lg:grid-cols-2">{rows?.map(r=><article key={r.id} className="p-4 border rounded-lg space-y-2 min-w-0">
      <h3 className="font-bold text-lg">{r.name}</h3>
      <p>{r.address} · {language==='ta' && description?t(description):specialty}</p>
      <p>{t('Why this matches')} · {r.capacity} {t('online openings')} · {date}</p>
      <p>{t('Earliest appointment')} <strong>{r.time} IST</strong> · {r.doctor} · ₹{r.fee}</p>
      <p>{t('Current wait')} {r.wait==null?t('Unavailable'):r.wait+' '+t('min')} · {t('Approximate straight-line distance')} {r.distance==null?t('Unavailable'):r.distance+' km'}</p>
      <div className="flex gap-2 flex-wrap">
        <button className="btn-secondary" onClick={()=>view(String(r.id))}>{t('View doctors')}</button>
        <Link className="btn-primary" to={'/book/'+r.doctor_id+'?'+new URLSearchParams({date,hospital:String(r.id),specialty,preferred:r.time})}>{t('Book Appointment')}</Link>
      </div>
    </article>)}</div>
  </details>;
}
