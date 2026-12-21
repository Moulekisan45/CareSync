import { useAuth } from '../context/AuthContext';
import { useEffect, useState } from 'react';
import api from '../api/axios';

export default function PatientQueue({ doctorId, date }) {
  const { t } = useAuth();
  const [queue,setQueue] = useState(null);
  const [error,setError] = useState(false);
  const [refresh,setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function load() {
      if (!document.hidden) {
        try {
          const {data} = await api.get('/queue/live/' + doctorId,{params:{date},signal:controller.signal});
          if (!controller.signal.aborted) {setQueue(data);setError(false);}
        } catch {
          if (!controller.signal.aborted) setError(true);
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(load,30000);
    }
    load();
    return () => {controller.abort();clearTimeout(timer);};
  },[doctorId,date,refresh]);
  return <section className="queue-summary" aria-label={t("Live waiting queue")}>
    {error ? <p role="alert">{t("Queue status is unavailable.")} <button className="underline" onClick={()=>setRefresh(n=>n+1)}>{t("Retry")}</button></p>
      : !queue ? <p role="status">{t("Loading your queue…")}</p> : <>
        <h3>{t("Waiting queue ·")} {queue.doctor_name}</h3>
        <p>{t("Now serving")} <strong>{queue.currently_serving_token ?? t("No active number")}</strong> · {queue.waiting_count} {t("waiting")}</p>
        {queue.queue_paused && <p>{t("Queue paused")}</p>}
        {queue.my_status && <p>{t("Your queue number")} <strong>{queue.my_status.token_number}</strong> · {queue.my_status.patients_ahead} {t("ahead")}
          {queue.my_status.estimated_wait_mins != null && ' · ' + t('Estimated wait') + ' '+queue.my_status.estimated_wait_mins+' ' + t('min')}</p>}
      </>}
  </section>;
}
