import { useEffect, useState } from 'react';
import api from '../api/axios';

export default function PatientQueue({ doctorId, date }) {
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
  return <section className="queue-summary" aria-label="Live OPD status">
    {error ? <p role="alert">Queue status is unavailable. <button className="underline" onClick={()=>setRefresh(n=>n+1)}>Retry</button></p>
      : !queue ? <p role="status">Loading your queue…</p> : <>
        <h3>Live OPD · {queue.doctor_name}</h3>
        <p>Now serving <strong>{queue.currently_serving_token ?? 'No active token'}</strong> · {queue.waiting_count} waiting</p>
        {queue.queue_paused && <p>Routine queue paused</p>}
        {queue.my_status && <p>Your token <strong>{queue.my_status.token_number}</strong> · {queue.my_status.patients_ahead} ahead
          {queue.my_status.estimated_wait_mins != null && ' · Estimated wait '+queue.my_status.estimated_wait_mins+' min'}</p>}
      </>}
  </section>;
}
