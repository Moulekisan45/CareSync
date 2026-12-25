import {useEffect,useState} from 'react';
import {QRCodeSVG} from 'qrcode.react';
import api from '../api/axios';
import {useAuth} from '../context/AuthContext';
import ConfirmDialog from './ConfirmDialog';

export default function ArrivalCode({visit,onClose}){
  const {t}=useAuth();
  const [pass,setPass]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
  const url='/flow/passes/'+visit.id;
  async function change(revoke){
    setBusy(true);setError(false);
    try{
      if(revoke){await api.delete(url);onClose();}
      else setPass((await api.post(url)).data);
    }catch{setError(true);setPass(null);}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    if(!pass)return;
    const timer=setTimeout(()=>setPass(null),Math.max(0,pass.expires-Date.now()));
    return ()=>clearTimeout(timer);
  },[pass]);
  return <ConfirmDialog title={t('Arrival code')} onClose={onClose}>
    <div className="space-y-3 break-words">
      <p>{visit.doctor_name} · {visit.family_member_name||t("Myself")}</p>
      <p>{visit.hospital_name} · {visit.appointment_date} · {visit.time_slot} IST</p>
      <p>{t('Show this private code at reception on your visit day. You can also give your appointment number.')}</p>
      <p>{t('Appointment #')} {visit.id}</p>
      {pass && <><QRCodeSVG value={pass.code} size={224} marginSize={4} className="mx-auto h-auto max-w-full" title={t('Arrival code')}/>
        <p>{t('Expires')} {new Date(pass.expires).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata'})} IST</p>
        <details><summary>{t('Manual code')}</summary><code className="break-all">{pass.code}</code></details>
        <button className="btn-secondary" onClick={()=>window.print()}>{t('Print')}</button>
        <button disabled={busy} className="btn-secondary" onClick={()=>change(true)}>{t('Revoke code')}</button></>}
      {error && <p role="alert">{t('Code unavailable. Please contact reception.')}</p>}
      <button disabled={busy} className="btn-primary" onClick={()=>change(false)}>{busy?t('Loading'):pass?t('Replace code'):t('Generate code')}</button>
    </div>
  </ConfirmDialog>;
}
