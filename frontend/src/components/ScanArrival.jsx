import {useState,useEffect,useRef} from 'react';
import api from '../api/axios';

export default function ScanArrival({onDone}){
  const [code,setCode]=useState(''),[preview,setPreview]=useState(null),[camera,setCamera]=useState(false);
  const [message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const video=useRef(null);
  async function check(value,confirm=false){
    setBusy(true);setMessage('');
    try{
      const {data}=await api.post('/flow/scan',{code:value.trim(),confirm});
      if(confirm){
        setMessage((data.already_checked_in?'Already checked in. ':'Arrival confirmed. ')+'Queue number '+data.number);
        setCode('');setPreview(null);onDone();
      }else setPreview(data);
    }catch(e){setPreview(null);setMessage(e.response?.data?.error||'Unable to verify. Try manual appointment lookup.');}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    if(!camera)return;
    let closed=false,stream,timer;
    const stop=()=>stream?.getTracks().forEach(track=>track.stop());
    async function start(){
      try{
        const detector=new BarcodeDetector({formats:['qr_code']});
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
        if(closed)return stop();
        video.current.srcObject=stream;
        await video.current.play();
        while(!closed){
          const [hit]=await detector.detect(video.current);
          if(closed)return;
          if(hit){
            stop();setCamera(false);
            if(!/^[\w-]{43}$/.test(hit.rawValue)){setMessage('Unrecognized appointment code.');return;}
            setCode(hit.rawValue);check(hit.rawValue);return;
          }
          await new Promise(resolve=>{timer=setTimeout(resolve,250);});
        }
      }catch{
        stop();
        if(!closed){setCamera(false);setMessage('Camera unavailable or permission denied. Enter the code or use appointment lookup.');}
      }
    }
    start();
    return ()=>{closed=true;clearTimeout(timer);stop();};
  },[camera]);
  return <details className="card" onToggle={e=>{if(!e.currentTarget.open){setCamera(false);setPreview(null);setCode('');}}}>
    <summary className="font-semibold cursor-pointer">Scan appointment QR code</summary>
    <div className="mt-3 space-y-3">
      <p>Verify the hospital and visit time before confirming. Manual appointment lookup remains available below.</p>
      <button className="btn-secondary" disabled={busy} onClick={()=>{setPreview(null);setCamera(!camera);}}>{camera?'Stop camera':'Use camera'}</button>
      {camera && <video className="max-w-full" muted playsInline ref={video} aria-label="Camera preview"/>}
      <label className="block">Private arrival code<input type="password" autoComplete="off" className="input-field" disabled={busy||camera} value={code} onChange={e=>{setCode(e.target.value);setPreview(null);setMessage('');}}/></label>
      {preview && <p>{preview.hospital} · {preview.department} · {preview.date} · {preview.time} IST</p>}
      <button className="btn-primary" disabled={busy||camera||!code} onClick={()=>check(code,!!preview)}>{busy?'Checking…':preview?'Confirm arrival':'Verify code'}</button>
      <p role="status">{message}</p>
    </div>
  </details>;
}
