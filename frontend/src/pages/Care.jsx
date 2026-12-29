import {useEffect,useState,useRef} from 'react';
import {Link} from 'react-router-dom';
import api from '../api/axios';
import {useAuth} from '../context/AuthContext';
import Workspace,{LoadingPanel} from '../components/Workspace';
import ConfirmDialog from '../components/ConfirmDialog';

import tamil from './careTamil';
function useCare(){
 const auth=useAuth();
 return {...auth,t:key=>auth.language==='ta'&&Object.hasOwn(tamil,key)?tamil[key]:auth.t(key)};
}
const views={
 patient:['timeline','collection','lab','plans','grants'],
 doctor:['lab','plans','collection','test','medicine','timeline'],
 pharmacist:['collection','medicine','batches','transfers','movements'],
 laboratory:['lab','test'],
 admin:['analytics','medicine','test','batches','transfers','audit','accounts']
};
const titles={timeline:'Medical records',collection:'Medicine collection',lab:'Laboratory tests',plans:'Return visits',grants:'Sharing',test:'Test catalog',medicine:'Medicine inventory',batches:'Batches',transfers:'Stock transfers',movements:'Stock history',analytics:'Care operations',audit:'Access log',accounts:'Care staff'};
const categories=['visits','prescriptions','collections','tests','reports','referrals','plans'];
const labels={start:'Start date',end:'End date',doctor:'Doctor ID',purpose:'Purpose',expires:'Expiry date',category:'Category',appointment:'Appointment ID',hospital:'Hospital ID',medicine:'Medicine ID',tests:'Test IDs, comma separated',review:'Lab item ID',department_id:'Department ID',patient:'Patient ID',minutes:'Processing minutes',fee:'Fee',destination:'Receiving hospital ID'};
const numeric='version doctor department_id appointment quantity delta medicine threshold fee minutes warning destination review'.split(' ');
const dates='start end expires date'.split(' ');
function Form({title,fields=[],submit,busy}){
 const {t}=useCare();
 async function send(e){
  e.preventDefault();
  const data={};
  for(const [k,v] of new FormData(e.currentTarget)){
   if(k==='pdf'){
    if(v.name){
     if(v.size>61440){e.target.elements.pdf.setCustomValidity(t('Maximum 60 KiB'));e.target.reportValidity();return}
     const bytes=new Uint8Array(await v.arrayBuffer());
     data.pdf={name:v.name,type:v.type,data:btoa(String.fromCharCode(...bytes))};
    }
    continue;
   }
   if(!v)continue;
   data[k]=numeric.includes(k)?Number(v):k==='tests'?v.split(',').map(Number):v;
  }
  submit(data);
 }
 return <form onSubmit={send} className="grid gap-3 sm:grid-cols-2 my-3 items-end">
  {fields.map(raw=>{
   const [field,...options]=raw.split('|'),key=field.replace('?','');
   const attrs={name:key,required:key===field,className:'input-field mt-1 w-full min-w-0'};
   return <label key={key} className="text-sm font-medium min-w-0">{t(labels[key]||key.replace('_',' '))}{!attrs.required?' ('+t('optional')+')':''}
    {key==='pdf'?<input {...attrs} type="file" accept=".pdf,application/pdf" onChange={e=>e.target.setCustomValidity('')}/>:options.length?<select {...attrs}>{options.map(o=><option key={o} value={o}>{t(o)}</option>)}</select>:
    <input {...attrs} type={dates.includes(key)?'date':numeric.includes(key)?'number':key==='password'?'password':'text'}/>}</label>
  })}
  <button className="btn-primary" disabled={busy}>{t(title)}</button>
 </form>
}
export default function Care(){
 const {user,t,language,updateLanguage}=useCare(),role=user.role,admin=role==='admin',doctor=role==='doctor',patient=role==='patient',ph=role==='pharmacist',tech=role==='laboratory';
 const tabs=views[role], [view,setView]=useState(tabs[0]),[hospital,setHospital]=useState(user.hospital_id||''),[filters,setFilters]=useState({});
 const [data,setData]=useState(null),[message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false),[proposal,setProposal]=useState(null);
 const [revision,refresh]=useState(0),pending=useRef(null);
 const offset=filters.offset||0;
 const reload=()=>refresh(i=>i+1);
 const fail=e=>setError(t(e.response?.data?.error||'Try again'));
 useEffect(()=>{
  setData(null);setError('');
  if((admin&&!hospital)||(doctor&&view==='timeline'&&!filters.patient))return;
  const abort=new AbortController();
  const url=view==='accounts'?'/admin/users':'/care/'+(['analytics','timeline'].includes(view)?view:'list');
  api.get(url,{signal:abort.signal,params:{view,...filters,...(hospital?{hospital,hospital_id:hospital}:{})}})
   .then(({data})=>{if(!abort.signal.aborted)setData(data.users?{rows:data.users.filter(a=>a.specialty)}:data)})
   .catch(e=>{if(!abort.signal.aborted)fail(e)});
  return ()=>abort.abort();
 },[view,hospital,filters,revision]);
 async function action(path,body){
  if(busy)return; if(body.state)body.active=body.state==='active';
  setBusy(true);setMessage('');setError('');
  const signature=JSON.stringify([path,body]);
  if(pending.current?.signature!==signature)pending.current={signature,key:crypto.randomUUID()};
  try{
   const result=path==='users'?await api.post('/admin/users',{...body,role:'staff',hospital_id:Number(hospital)}):
    path==='verify'?await api.patch('/admin/users/'+body.id,{verifier:body.verifier}):
    await api.post('/care/'+path,body,{headers:{'Idempotency-Key':pending.current.key}});
   pending.current=null;
   if(path==='preview'){setProposal({...body,...result.data});return}
   setMessage(t('Saved'));reload();
  }catch(e){fail(e)}finally{setBusy(false);if(path!=="preview")setProposal(null);if(path==='users')pending.current=null}
 }
 async function download(id,pdf=false,review=false){
  try{
   const {data}=await api.get(review?'/care/review':'/care/report',{params:{id,format:pdf?'pdf':'text',patient:filters.patient},responseType:'blob'});
   const a=document.createElement('a');a.href=URL.createObjectURL(data);a.download=pdf?'synthetic-report.pdf':'verified-report.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  }catch(e){fail(e)}
 }
 const form=(title,path,fields=[],extra={})=><Form {...{title,fields,busy}} submit={values=>action(path,{...extra,...values})}/>;
 function actions(r){
  const step=(status,fields=[])=>form(status,'advance',fields,{id:r.id,status,from:r.status,version:r.version,sample:r.sample});
  return <>
   {view==='collection'&&ph&&!r.cancelled&&r.quantity>r.filled&&form('Review batches','preview',['quantity'],{id:r.id})}
   {view==='collection'&&doctor&&!r.cancelled&&r.quantity>r.filled&&form('Cancel remainder','cancel',['reason'],{id:r.id,appointment:r.appointment})}
   {view==='collection'&&patient&&<p>{t('Remaining')}: {r.cancelled?0:r.quantity-r.filled} · {t('Ask the hospital pharmacy about collection.')}</p>}
   {view==='batches'&&ph&&<>
    {form('Correct stock','adjust',['delta','reason'],{id:r.id})}
    {form('Hold batch','adjust',['status|quarantine|recalled|expired','reason'],{id:r.id})}
    {form('Request transfer','transfer',['destination','quantity'],{batch:r.id,action:'request'})}</>}
   {view==='transfers'&&ph&&(r.destination===user.hospital_id?
    r.status==='requested'?['approve','reject']:r.status==='dispatched'?['receive']:[]:
    r.status==='requested'?['cancel']:r.status==='approved'?['dispatch','cancel']:[]).map(a=><div key={a}>{form(a,'transfer',a==='receive'?['medicine']:[],{id:r.id,action:a})}</div>)}
   {view==='lab'&&tech&&<>
    {r.status==='requested'&&step('scheduled',['date'])}
    {['requested','scheduled','rejected'].includes(r.status)&&step('collected')}
    {r.status==='collected'&&step('processing')}
    {['processing','collected'].includes(r.status)&&step('rejected',['reason'])}
    {['processing','released'].includes(r.status)&&step('submitted',['result','reference?','notes?','pdf?',...(r.status==='released'?['reason']:[])])}
    {!!user.verifier&&['submitted','verified'].includes(r.status)&&<>
     {step(r.status==='submitted'?'verified':'released')}
     {form('Return for correction','advance',['reason'],{id:r.id,status:'processing',from:r.status,version:r.version})}</>}
   </>}
   {doctor&&view==='lab'&&['requested','scheduled','rejected'].includes(r.status)&&form('Cancel request','withdraw',[],{id:r.id,from:r.status})}
   {!!r.review_pdf&&['submitted','verified'].includes(r.status)&&<button className="btn-secondary" onClick={()=>download(r.review_pdf,true,true)}>{t('Review PDF')}</button>}
   {!!r.pdf&&(patient||doctor)&&!String(r.detail).includes('(superseded)')&&<button className="btn-secondary" onClick={()=>download(r.report||r.id,true)}>{t('Download PDF')}</button>}
   {(patient||doctor)&&(r.report||r.category==='reports'&&view==='timeline')&&!String(r.detail).includes('(superseded)')&&<button className="btn-secondary" onClick={()=>download(r.report||r.id)}>{t('Download report')}</button>}
   {view==='plans'&&patient&&r.status==='awaiting'&&<Link className="btn-primary" to={'/book/'+r.doctor_id+'?plan='+r.id+'&date='+r.start}>{t('Book return visit')}</Link>}
   {view==='plans'&&patient&&['booked','awaiting'].includes(r.status)&&form(r.remind?'Mute reminders':'Enable reminders','preference',[],{id:r.id,remind:!r.remind})}
   {view==='plans'&&patient&&r.status==='booked'&&<Link className="btn-secondary" to="/patient/dashboard">{t('My Appointments')}</Link>}
   {view==='plans'&&doctor&&r.status==='awaiting'&&form('Cancel plan','plan',['reason'],{appointment:r.source,cancel:r.id})}
   {view==='grants'&&!r.revoked&&form('Revoke','share',[],{revoke:r.id})}
   {admin&&view==='accounts'&&r.specialty==='laboratory'&&form(r.verifier?'Revoke verification':'Grant verification','verify',[],{id:r.id,verifier:!r.verifier})}
   {admin&&['medicine','test'].includes(view)&&form('Update catalog','configure',view==='medicine'?['threshold?','warning?','state|active|inactive']:['state|active|inactive'],{id:r.id,active:!!r.active})}
  </>
 }
 return <Workspace title={t('My care')} navigation={<nav className="grid gap-2" aria-label={t('My care')}>{tabs.map(k=><button key={k} type="button" aria-current={view===k?'page':undefined} className={view===k?'btn-primary':'btn-secondary'} onClick={()=>{setView(k);setFilters({});setMessage('')}}>{t(titles[k])}</button>)}</nav>}>
 <section className="bg-white border rounded-xl p-4 space-y-3 min-w-0 [overflow-wrap:anywhere]" key={view}>
  <button className="btn-secondary" type="button" onClick={()=>updateLanguage(language==='ta'?'en':'ta')}>{language==='ta'?'English':'தமிழ்'}</button>
  <p className="text-sm text-teal-800">{t('Synthetic demonstration')}</p><h1 className="text-xl font-bold">{t(titles[view])}</h1>
  {admin&&!user.hospital_id&&<label>{t("Hospital ID")}<input className="input-field" type="number" min="1" value={hospital} onChange={e=>setHospital(e.target.value)}/></label>}
  {(!admin||hospital)&&<>
   {admin&&view==='accounts'&&form('Create account','users',['name','email','password','department_id','specialty|pharmacist|laboratory'])}
   {admin&&['medicine','test'].includes(view)&&form('Add catalog entry','catalog',['name','unit',...(view==='medicine'?['strength','form','generic?','threshold?','warning?']:['category','sample','minutes','fee'])],{kind:view,hospital:Number(hospital)})}
   {view==='batches'&&ph&&form('Receive batch','receive',['medicine','lot','quantity','expires'])}
   {view==='collection'&&doctor&&<details><summary>{t('Amend prescription')}</summary><p>{t('Cancels all unfilled items. Previously collected items remain recorded.')}</p>{form('Confirm amendment','amend',['appointment','version','reason','correction'])}</details>}
   {view==='lab'&&doctor&&form('Request tests','order',['appointment','tests','notes?'])}
   {view==='plans'&&doctor&&form('Create plan','plan',['appointment','start','end','instructions','review?'])}
   {view==='grants'&&form('Share records','share',['doctor','category|'+categories.join('|'),'purpose','expires'])}
   <Form title="Refresh" fields={view==='timeline'?[...(doctor?['patient']:['hospital?']),'category|All|'+categories.join('|'),'start?','end?','order|Newest first|Oldest first']:
    ['grants','analytics','accounts'].includes(view)?[]:tech&&view==='lab'?['search?','appointment?','date?','status?','category?','department_id?']:['search?']}
    submit={v=>{if(v.category==='All')delete v.category;if(v.order==='Oldest first')v.order='oldest';setFilters(v);reload()}}/>
  </>}
  {error&&<p role="alert" className="text-red-800">{error}</p>}<p role="status">{message}</p>
 </section>
 {proposal&&<ConfirmDialog title={t('Confirm dispensing')} onClose={()=>setProposal(null)}>
  {proposal.allocation.map(a=><p key={a.id}>{a.lot} · {a.expires} · {a.quantity}</p>)}
  <button className="btn-primary" disabled={busy} onClick={()=>action('dispense',{...proposal,confirm:true})}>{t('Confirm dispensing')}</button></ConfirmDialog>}
 {!data&&!error&&(!admin||hospital)&&!(doctor&&view==='timeline'&&!filters.patient)&&<LoadingPanel/>}
 {data&&!data.rows.length&&<p role="status">{t('No matching records')}</p>}
 <div className="grid gap-4 xl:grid-cols-2 min-w-0">
 {data?.rows.map((r,i)=><article key={view+':'+i+':'+r.id} className="bg-white rounded-xl border p-4 min-w-0 [overflow-wrap:anywhere]">
  <h2 className="font-bold text-teal-900">{r.label?r.label.split(' · ').map(s=>t(s)).join(' · '):r.name||t(r.category||titles[view])} {r.id&&'#'+r.id}</h2>
  {view==='medicine'&&r.usable!=null&&r.usable<=r.threshold&&<strong className="text-amber-900">{t(r.usable?'Low stock':'Out of stock')}</strong>}
  <dl>{Object.entries(r).filter(([k,v])=>v!=null&&!['label','name','id','group_id','pdf','review_pdf'].includes(k)).map(([k,v])=><div className="flex flex-wrap gap-2 justify-between border-b py-2 text-sm" key={k}>
   <dt className="text-slate-600">{t(k.replaceAll('_',' '))}</dt><dd className="font-medium min-w-0">{['category','status','specialty','alert','kind'].includes(k)?t(v):String(v)}</dd></div>)}</dl>
  {tech&&r.sample&&<button type="button" className="btn-secondary" onClick={()=>{
   const frame=document.createElement('iframe');frame.hidden=true;document.body.appendChild(frame);
   frame.contentDocument.body.textContent='CareSync demo • '+r.sample;
   frame.contentWindow.print();setTimeout(()=>frame.remove(),30000);
  }}>{t('Print sample ID')}</button>}
  {r.stages!=null&&<p>{t(r.stages===1?r.status:'Mixed progress')}</p>}
  {actions(r)}
 </article>)}</div>
 <div className="flex gap-2">{offset>0&&<button className="btn-secondary" onClick={()=>setFilters({...filters,offset:offset-25})}>{t('Previous')}</button>}{data?.more&&<button className="btn-secondary" onClick={()=>setFilters({...filters,offset:offset+25})}>{t('Next')}</button>}</div>
 </Workspace>
}
