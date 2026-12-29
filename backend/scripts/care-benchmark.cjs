process.env.NODE_ENV='test';
process.env.CARESYNC_DB_PATH=':memory:';
const assert=require('node:assert/strict');
const {fixture}=require('../tests/helpers/flowFixture');
const {one,add,run}=require('../services/careCore');
const p=require('../services/pharmacy'),l=require('../services/laboratory'),r=require('../services/medicalRecords');
const q=require('../services/careQueries'),follow=require('../services/followCare');
const clean=[];
async function main(){
 const f=await fixture({after:fn=>clean.push(fn)});
 const {db,h,doc,date,patient,dept}=f;
 const ph={role:'pharmacist',id:f.staff,hospital_id:h},tech={...ph,id:f.user('staff',h),role:'laboratory'};
 const d={...ph,id:f.doctor,role:'doctor'},reviewer={...tech,id:f.user('staff',h),verifier:1};
 const u={role:'patient',id:patient,hospital_id:null};
 const tx=fn=>db.transaction(fn)();
 const data={};
 function time(label,fn){
  const t=performance.now(),out=fn();(data[label]??=[]).push(performance.now()-t);return out;
 }
 console.log(process.version,process.platform,require('node:os').cpus()[0].model);
 const test=p.catalog(d,{kind:'test',name:'Demo',unit:'demo',category:'fixture',sample:'fixture',minutes:1}).id;
 for(let i=1;i<=1000;i++){
  const medicine=p.catalog(d,{kind:'medicine',name:'Fictional '+i,strength:'X',form:'demo',unit:'demo'}).id;
  for(let k=0;k<10;k++)p.receive(ph,{medicine,lot:String(k),expires:'2099-01-01',quantity:10});
  if([100,1000].includes(i)){
   const allocationQuery=require('node:fs').readFileSync(require.resolve('../services/pharmacy'),'utf8').match(/SELECT id,lot,stock,expires FROM batches[\s\S]+?ORDER BY expires,id/)[0];
   for(const [query,...args] of [[allocationQuery,medicine,date],["SELECT * FROM care_catalog WHERE id=? AND kind='medicine' AND active=1",medicine],['SELECT id FROM hospitals WHERE id=? AND is_active=1',h]])
    console.log(i*10,db.prepare('EXPLAIN QUERY PLAN '+query).all(...args).map(x=>x.detail));
   for(let j=0;j<35;j++){
    time('catalog '+i,()=>q.list(ph,{view:'medicine',search:'Fictional'}));
    time('batches '+i,()=>q.list(ph,{view:'batches'}));
    time('movements '+i,()=>q.list(ph,{view:'movements'}));
    time('analytics '+i,()=>q.analytics({...ph,role:'admin'},{}));
   }
  }
 }
 const next=require('../utils/time').addDaysToDateStr(date,1);
 for(let i=0;i<35;i++){
  const v=f.visit();run("UPDATE appointments SET status='completed' WHERE id=?",v);
  const rx=add("INSERT INTO prescriptions(appointment_id,diagnosis,medicines) VALUES(?,'synthetic','fixture')",v);
  p.attach(d,v,rx,[{medicine:i+2,quantity:15,instructions:'Synthetic'}]);
  const input={id:i+1,quantity:15};
  const plan=time('FEFO',()=>p.allocate(ph,input));
  time('fill',()=>tx(()=>p.allocate(ph,{...input,...plan,confirm:true},true)));
  const id=time('order',()=>tx(()=>l.order(d,{appointment:v,tests:[test]}))).ids[0];
  const {sample}=time('sample',()=>tx(()=>l.advance(tech,{id,from:'requested',status:'collected'})));
  time('process',()=>tx(()=>l.advance(tech,{id,from:'collected',status:'processing',sample})));
  const pdf=require('../tests/helpers/pdf')();
  time('PDF upload transaction',()=>tx(()=>l.advance(tech,{id,from:'processing',status:'submitted',sample,result:'Demo',pdf})));
  time('verify',()=>tx(()=>l.advance(reviewer,{id,from:'submitted',status:'verified',version:1})));
  time('release',()=>tx(()=>l.advance(reviewer,{id,from:'verified',status:'released',version:1})));
  time('report text',()=>r.report(u,{id}));
  time('plan and reminders',()=>tx(()=>follow.plan(d,{appointment:v,start:next,end:next,instructions:'Fixture'})));
  time('plans',()=>q.list(u,{view:'plans'}));
  time('timeline',()=>r.timeline(u,{}));
  time('consent',()=>tx(()=>r.grant(u,{doctor:doc,category:'tests',purpose:'demo',expires:next})));
 }
 // Time a distinct, fully authorized HTTP race and service-side operations separately.
 const {send,specialist,signToken}=require('../tests/helpers/care');
 const counter=specialist(f,h,'pharmacist'),receiver=specialist(f,f.other,'pharmacist');
 const jobs=require('../services/jobProcessor');
 for(let i=0;i<35;i++){
  const owner=f.user('patient'),visit=f.visit(owner),medicine=100+i;
  run("UPDATE appointments SET status='completed' WHERE id=?",visit);
  const rx=add("INSERT INTO prescriptions(appointment_id,diagnosis,medicines) VALUES(?,'fixture','demo')",visit);
  p.attach(d,visit,rx,[{medicine,quantity:1,instructions:'fixture'}]);
  const b={id:one('SELECT id FROM rx_items WHERE rx=?',rx).id,quantity:1,confirm:true};
  Object.assign(b,p.allocate(counter,b));
  const begin=performance.now();
  const results=await Promise.all([send(f,counter,'dispense',b),send(f,counter,'dispense',b)]);
  (data['HTTP dispense pair']??=[]).push(performance.now()-begin);
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  time('prescription page',()=>q.list(counter,{view:'collection'}));
  time('pending search',()=>q.list(tech,{view:'lab',status:'requested'}));
  time('report listing',()=>q.list(u,{view:'lab'}));
  const before=performance.now();
  const response=await fetch(f.baseUrl+'/api/care/report?id=1',{headers:{Authorization:'Bearer '+signToken(patient)}});
  assert.equal(response.status,200);await response.text();
  (data['HTTP text download']??=[]).push(performance.now()-before);
  const started=performance.now();
  const docResponse=await fetch(f.baseUrl+'/api/care/report?id=1&format=pdf',{headers:{Authorization:'Bearer '+signToken(patient)}});
  assert.equal(docResponse.status,200);
  const file=Buffer.from(await docResponse.arrayBuffer());
  (data['HTTP PDF download']??=[]).push(performance.now()-started);
  assert.equal(file.toString('base64'),require('../tests/helpers/pdf')().data);
  const dest=p.catalog(receiver,{kind:'medicine',name:'Fictional '+(medicine-1),strength:'X',form:'demo',unit:'demo'}).id;
  const batch=one('SELECT id FROM batches WHERE medicine=? AND stock>0 ORDER BY id LIMIT 1',medicine).id;
  time('transfer four steps',()=>{
    const request=tx(()=>p.transfer(counter,{batch,action:'request',destination:f.other,quantity:1}));
    tx(()=>p.transfer(receiver,{...request,action:'approve'}));
    tx(()=>p.transfer(counter,{...request,action:'dispatch'}));
    tx(()=>p.transfer(receiver,{...request,action:'receive',medicine:dest}));
  });
  const plan=tx(()=>follow.plan(d,{appointment:visit,start:next,end:next,instructions:'test'}));
  const slot=require('../services/schedulingService').getDoctorScheduleForDate(doc,next).slots.find(s=>s.available);
  const result=time('follow booking',()=>require('../services/appointmentBookingService').bookAppointment({role:'patient',id:owner},{appointment_date:next,time_slot:slot.time,doctor_id:doc,follow_plan:plan.id}));
  assert.ok(result.appointment);
  time('reminder cancellation',()=>jobs.cancelJobByDedupeKey('care:missed:'+plan.id));
  time('timeline page filter',()=>r.timeline(u,{hospital:h,category:'reports',offset:25}));
 }
 const begin=performance.now();let processed=0,count;
 do{count=await jobs.processDueJobs();processed+=count}while(count);
 const elapsed=performance.now()-begin;
 assert.equal(one("SELECT count(*) n FROM background_jobs WHERE last_error IS NOT NULL").n,0);
 console.log('due jobs',processed,'elapsed ms',elapsed.toFixed(2),'jobs/s',(processed*1000/elapsed).toFixed(1));
 for(const n of [10,100,1000]){
  const owner=f.user('patient');
  for(let i=0;i<n;i++)run("INSERT INTO appointments(patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,start_minute,end_minute,status) VALUES(?,?,?,?,?,'9:00 AM',540,555,'completed')",owner,doc,h,dept,require('../utils/time').addDaysToDateStr(date,-n-i));
  for(let i=0;i<35;i++){
   const row=time('visits '+n,()=>r.timeline({...u,id:owner},{category:'visits',hospital:h,offset:n>25?25:0}));
   assert.equal(row.rows.length,Math.min(n,25));
  }
 }
 for(const [key,x] of Object.entries(data)){
  const a=x.slice(5).sort((a,b)=>a-b);console.log(key,((a[14]+a[15])/2).toFixed(3),a[28].toFixed(3));
 }
 assert.equal(one('PRAGMA integrity_check').integrity_check,'ok');
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 console.log('Peak RSS KiB',process.resourceUsage().maxRSS);
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{for(const fn of clean)await fn()});
