import { useAuth } from '../context/AuthContext';
import { useEffect, useState } from 'react';
import api from '../api/axios';
import { subscribe } from '../utils/flowStream';

export default function PatientQueue({ doctorId, date, appointment, person, refreshVisits }) {
  const { t, token }=useAuth();
  const [queue,setQueue]=useState(null);
  const [status,setStatus]=useState('connecting');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let live=false,closed=false,lastStatus;
    function update(data){
      setQueue(data);
      const next=data.my_status?.status;
      if(next && next!==lastStatus)refreshVisits();
      lastStatus=next;
    }
    const controller=new AbortController();
    async function poll(){
      if(live || closed || document.hidden)return;
      try{
        const {data}=await api.get('/queue/live/'+doctorId,{params:{date,appointment_id:appointment},signal:controller.signal});
        if(!live && !closed)update(data);
      }catch{if(!live && !closed)setStatus('offline');}
    }
    const stop=subscribe('live/'+doctorId+'?appointment_id='+appointment,'Bearer '+token,e=>update(e.data),s=>{
      live=s==='live';setStatus(s);
      if(s==='ended'){closed=true;setQueue(null);refreshVisits();}
      if(s==='denied'){closed=true;setQueue(null);}
      if(s==='offline')poll();
    });
    const timer=setInterval(poll,30000);
    return ()=>{closed=true;stop();controller.abort();clearInterval(timer);};
  },[doctorId,date,appointment,token,retry]);
  const mine=queue?.my_status, range=mine?.estimate;
  return <section className="queue-summary space-y-2" aria-label={t('Live waiting queue')}>
    {status==='connecting' && <p role="status">{t('Loading your queue…')}</p>}
    {['offline','denied'].includes(status) && <p role="alert">{t('Live updates unavailable. Details may be outdated.')} <button className="btn-secondary" onClick={()=>setRetry(n=>n+1)}>{t('Retry')}</button></p>}
    {queue && <>
      <h3>{t('Waiting queue ·')} {queue.doctor_name} · {person||t("Myself")}</h3>
      <p>{t('Now serving')} <strong>{queue.currently_serving_token ?? t('No active number')}</strong> · {queue.waiting_count} {t('waiting')}</p>
      {!mine ? <p>{t('Your appointment time is separate. Confirm arrival at reception for a queue number.')}</p> : <>
        <p role="status">{t('Your queue number')} <strong>{mine.token_number}</strong> · {mine.status==='IN_CONSULTATION'?t('Now serving'):t('Patients ahead')+' '+mine.patients_ahead}</p>
        <p>{t('Clinic')} · {t(mine.state==='open'?'Open':mine.state)}</p>
        {mine.status==='WAITING' && (range && status==='live' ?
          <p>{t('Estimated wait')} <strong>{range.min}–{range.max} {t('min')}</strong> · {t('Approximate start')} {range.start} IST</p> :
          <p>{t('Waiting time currently unavailable.')}</p>)}
        <small>{t('Last updated')} {new Date(mine.updated_at).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata'})} IST</small>
      </>}
    </>}
  </section>;
}
