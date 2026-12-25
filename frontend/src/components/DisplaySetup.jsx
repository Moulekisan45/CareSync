import {useEffect,useState} from 'react';
import api from '../api/axios';
export default function DisplaySetup({doctorId,hospital}){
  const [rows,setRows]=useState([]),[doctor,setDoctor]=useState(doctorId||''),[room,setRoom]=useState('1');
  const [key,setKey]=useState(''),[list,setList]=useState([]),[error,setError]=useState(''),[refresh,reload]=useState(0),[open,setOpen]=useState(false);
  useEffect(()=>{
    if(!open)return;
    const c=new AbortController();
    const request=doctor?api.get('/flow/displays/'+doctor,{signal:c.signal}):api.get('/doctors',{params:{hospital_id:hospital},signal:c.signal});
    request.then(({data})=>{if(!c.signal.aborted)doctor?setRows(data):setList(data.doctors);})
      .catch(()=>{if(!c.signal.aborted)setError('Cannot load display settings.');});
    return ()=>c.abort();
  },[open,doctor,hospital,refresh]);
  async function change(id){
    try{
      setKey('');setError('');
      if(id)await api.delete('/flow/displays/'+doctor+'/'+id);
      else setKey((await api.post('/flow/displays',{doctor_id:Number(doctor),room:Number(room)})).data.key);
      reload(n=>n+1);
    }catch{setError('Unable to change display. Check the room and doctor.');}
  }
  return <details className="card" onToggle={e=>{setOpen(e.currentTarget.open);setKey('');}}>
    <summary className="font-semibold cursor-pointer">Waiting-room display</summary>
    {open && <div className="space-y-3 mt-3">
      {!doctorId && <label className="block">Clinic<select className="input-field" value={doctor} onChange={e=>{setDoctor(e.target.value);setRows([]);setKey('');}}>
        <option value="">Select a doctor</option>{list.map(d=><option key={d.id} value={d.id}>{d.name} · {d.department_name}</option>)}
      </select></label>}
      <label className="block">Room number<input type="number" min="1" max="999" className="input-field" value={room} onChange={e=>setRoom(e.target.value)}/></label>
      <button disabled={!doctor} className="btn-secondary" onClick={()=>change()}>Create display code</button>
      <p>On a separate signed-out screen open <strong className="break-all">{location.origin}/queue-display</strong>. Enter the private code. Access ends after eight hours or at midnight IST.</p>
      {key && <code className="block break-all select-all">{key}</code>}
      {rows.map(row=><p key={row.id}>Room {row.room} · expires {new Date(row.expires).toLocaleTimeString()} <button className="btn-secondary" onClick={()=>change(row.id)}>Revoke display</button></p>)}
      {error && <p role="alert">{error}</p>}
    </div>}
  </details>;
}
