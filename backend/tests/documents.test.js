const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./helpers/flowFixture');
const {send,specialist,signToken}=require('./helpers/care');
const {one,run,add}=require('../services/careCore');
const lab=require('../services/laboratory'),p=require('../services/pharmacy');
async function setup(t){
 const f=await fixture(t),v=f.visit();
 run("UPDATE appointments SET status='completed' WHERE id=?",v);
 const d={id:f.doctor,role:'doctor',hospital_id:f.h};
 const tech=specialist(f,f.h,'laboratory'),reviewer=specialist(f,f.h,'laboratory',1);
 const testId=p.catalog(d,{kind:'test',name:'Demo',unit:'demo',category:'demo',sample:'demo',minutes:10}).id;
 const id=lab.order(d,{appointment:v,tests:[testId]}).ids[0];
 const {sample}=lab.advance(tech,{id,from:'requested',status:'collected'});
 lab.advance(tech,{id,from:'collected',status:'processing',sample});
 const body={id,from:'processing',status:'submitted',sample,result:'Synthetic',pdf:require('./helpers/pdf')()};
 const get=(uid,path='report',rid=1)=>fetch(f.baseUrl+'/api/care/'+path+'?format=pdf&id='+rid,{headers:{Authorization:'Bearer '+signToken(uid)}});
 return {...f,f,d,v,tech,reviewer,body,get,id};
}
test('PDF validation, hospital isolation, rollback and missing content fail closed',async t=>{
 const {f,body,tech,reviewer,get,db,id}=await setup(t);
 for(const changes of [{name:'../file.pdf'},{name:'..\\file.pdf'},{name:'x.exe'},{name:'a.pdf\0'},{type:'text/plain'},{data:'YWJj'},{data:Buffer.from('%PDF-1.4').toString('base64')},{data:Buffer.from(Buffer.from(body.pdf.data,'base64').toString().replace('Helvetica','JS       ')).toString('base64')}]){
  assert.equal((await send(f,tech,'advance',{...body,pdf:{...body.pdf,...changes}})).status,400);
 }
 assert.equal((await send(f,tech,'advance',{...body,pdf:{...body.pdf,data:Buffer.alloc(61441).toString('base64')}})).status,413);
 for(const actor of [{id:f.patient},specialist(f,f.other,'laboratory')])assert.equal((await send(f,actor,'advance',body)).status,403);
 db.exec("CREATE TRIGGER fail_save BEFORE UPDATE ON lab_items BEGIN SELECT RAISE(ABORT,'fixture'); END");
 assert.throws(()=>db.transaction(()=>lab.advance(tech,body))(),/fixture/);
 db.exec('DROP TRIGGER fail_save');
 assert.equal(one('SELECT count(*) n FROM report_files').n,0);
 assert.equal(one('SELECT count(*) n FROM reports').n,0);
 assert.equal((await send(f,tech,'advance',body)).status,200);
 assert.throws(()=>run("UPDATE report_files SET digest='invalid'"));
 db.exec('DROP TRIGGER protect_report_files_DELETE; DELETE FROM report_files');
 assert.equal((await get(reviewer.id,'review')).status,404);
 assert.equal((await send(f,reviewer,'advance',{id,from:'submitted',status:'verified',version:1})).status,404);
});
test('independent PDF verification, competing corrections and immutable release history',async t=>{
 const {f,body,tech,reviewer,get,id}=await setup(t);
 const submit=b=>send(f,tech,'advance',b);
 const verify=version=>send(f,reviewer,'advance',{id,from:'submitted',status:'verified',version});
 const release=version=>send(f,reviewer,'advance',{id,from:'verified',status:'released',version});
 const race=await Promise.all([submit(body),submit(body)]);
 assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
 assert.equal((await get(f.patient)).status,403);
 assert.equal((await get(tech.id,'review')).status,403);
 assert.equal((await get(specialist(f,f.other,'laboratory',1).id,'review')).status,403);
 assert.equal((await get(reviewer.id,'review')).status,200);
 assert.equal((await verify(1)).status,200);
 assert.equal((await get(f.patient)).status,403);
 const amend={...body,from:'released',version:1,reason:'fixture',result:'New'};
 const [early,first]=await Promise.all([submit(amend),release(1)]);
 assert.equal(first.status,200);
 if(early.status!==200){assert.equal(early.status,409);assert.equal((await submit(amend)).status,200)}
 assert.equal((await submit(amend)).status,409);
 const file=await get(f.patient);
 assert.equal(file.status,200);assert.match(file.headers.get('content-disposition'),/^attachment/);
 assert.equal(file.headers.get('x-content-type-options'),'nosniff');
 assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'),body.pdf.data);
 for(const uid of [f.user('patient'),f.user('admin',f.h),tech.id,f.staff,f.user('doctor',f.h)])assert.equal((await get(uid)).status,403);
 assert.equal((await verify(2)).status,200);assert.equal((await release(2)).status,200);
 assert.equal((await get(f.patient)).status,403);
 assert.equal((await get(f.patient,'report',2)).status,200);
 assert.equal(one('SELECT count(*) n FROM report_files').n,2);
 assert.equal(one('SELECT result FROM reports WHERE version=1').result,'Synthetic');
 assert.throws(()=>run("UPDATE reports SET result='overwritten'"));
 assert.ok(one("SELECT id FROM care_events WHERE action='download'"));
});
test('amendment and stock adjustment races preserve past fills and prevent over-collection',async t=>{
 const {f,v,d}=await setup(t),ph=specialist(f,f.h,'pharmacist');
 const rx=add("INSERT INTO prescriptions(appointment_id,diagnosis,medicines) VALUES(?,'demo','original')",v);
 const medicine=p.catalog(ph,{kind:'medicine',name:'Fixture',unit:'each',strength:'A',form:'demo'}).id;
 const batch=p.receive(ph,{medicine,lot:'demo',quantity:4,expires:'2099-01-01'}).id;
 p.attach(d,v,rx,[{medicine,quantity:4,instructions:'demo'}]);
 const fill=()=>{const b={id:1,quantity:1,confirm:true};return send(f,ph,'dispense',{...b,...p.allocate(ph,b)})};
 assert.equal((await fill()).status,200);
 const [adjusted,issued]=await Promise.all([send(f,ph,'adjust',{id:batch,delta:-1,reason:'fixture'}),fill()]);
 assert.deepEqual([adjusted.status,issued.status],[200,200]);
 const body={appointment:v,version:1,reason:'synthetic',correction:'revised'};
 for(const actor of [ph,{id:f.patient},{id:f.user('doctor',f.h)}])assert.equal((await send(f,actor,'amend',body)).status,403);
 const [updated,final]=await Promise.all([send(f,d,'amend',body),fill()]);
 assert.equal(updated.status,200);assert.ok([200,409].includes(final.status));
 const n=final.status===200?3:2;
 assert.equal(one('SELECT sum(quantity) n FROM fills').n,n);
 assert.equal(one('SELECT stock FROM batches').stock,3-n);
 assert.equal(one('SELECT sum(delta) n FROM movements').n,3-n);
 assert.equal((await send(f,d,'amend',body)).status,409);
 assert.equal(one('SELECT cancelled FROM rx_items').cancelled,1);
 assert.equal(one('SELECT medicines FROM prescriptions').medicines,'original');
 assert.throws(()=>run("UPDATE prescriptions SET medicines='edit'"));
 assert.throws(()=>run("UPDATE prescription_amendments SET reason='edit'"));
 const list=async id=>(await f.request('GET','/prescriptions',{token:signToken(id)})).data.prescriptions[0];
 assert.equal((await list(f.patient)).amendments[0].version,2);
 assert.equal((await list(f.user('admin',f.h))).diagnosis,undefined);
});

test('consent boundary and plan cancellation against return booking serialize at authorization',async t=>{
 const {f,v,d}=await setup(t),records=require('../services/medicalRecords');
 const recipient=f.user('doctor',f.h);
 const doctor=add("INSERT INTO doctor_profiles(user_id,hospital_id,department_id,specialization) VALUES(?,?,?,'demo')",recipient,f.h,f.dept);
 const grant=records.grant({id:f.patient,role:'patient'},{doctor,category:'visits',purpose:'fixture',expires:f.date});
 const access=()=>f.request('GET','/care/timeline?category=visits&patient='+f.patient,{token:signToken(recipient)});
 assert.equal((await access()).data.rows.length,1);
 const inflight=access();
 run("UPDATE grants SET expires='2000-01-01' WHERE id=?",grant.id);
 assert.equal((await inflight).data.rows.length,0);
 assert.equal((await access()).data.rows.length,0);
 const next=require('../utils/time').addDaysToDateStr(f.date,2);
 const {id}=require('../services/followCare').plan(d,{appointment:v,start:next,end:next,instructions:'demo'});
 const slot=require('../services/schedulingService').getDoctorScheduleForDate(f.doc,next).slots.find(s=>s.available);
 const [book,cancel]=await Promise.all([
  f.post('/appointments',f.patient,{doctor_id:f.doc,appointment_date:next,time_slot:slot.time,follow_plan:id}),
  send(f,d,'plan',{appointment:v,cancel:id,reason:'fixture'})]);
 assert.deepEqual([book.status,cancel.status],book.status===201?[201,409]:[409,200]);
 assert.equal(one('SELECT status FROM plans').status,book.status===201?'booked':'cancelled');
 assert.equal(one('SELECT count(*) n FROM appointments WHERE appointment_date=?',next).n,Number(book.status===201));
});
test('appointment cancellation and reminder delivery respect both serial orders',async t=>{
 const f=await fixture(t),jobs=require('../services/jobProcessor');
 const next=require('../utils/time').addDaysToDateStr(f.date,4);
 for(const deliverFirst of [true,false]){
  const id=f.visit(f.patient,next);
  const cancel=()=>f.request('DELETE','/appointments/'+id,{token:signToken(f.patient),body:{reason:'fixture'}});
  const enqueue=()=>jobs.enqueueJob({jobType:'APPOINTMENT_REMINDER',payload:{appointmentId:id,doctorName:'Demo',date:next,timeSlot:'9:00 AM',reminderType:'REMINDER_2H'},dedupeKey:'rem2:appt:'+id});
  enqueue();
  if(deliverFirst)await Promise.all([jobs.processDueJobs(),cancel().then(r=>assert.equal(r.status,200))]);
  else assert.equal((await cancel()).status,200);
  await jobs.processDueJobs();
  assert.equal(one("SELECT count(*) n FROM notifications WHERE type='REMINDER_2H' AND reference_id=?",String(id)).n,Number(deliverFirst));
  assert.equal(one("SELECT status FROM appointments WHERE id=?",id).status,'cancelled');
 }
});
test('dispatched transfer survives rejected receipt and reconciles exactly once on retry',async t=>{
 const f=await fixture(t),a=specialist(f,f.h,'pharmacist'),b=specialist(f,f.other,'pharmacist');
 const m={kind:'medicine',name:'Demo',unit:'each',form:'synthetic',strength:'A'};
 const medicine=p.catalog(a,m).id,target=p.catalog(b,m).id;
 const batch=p.receive(a,{medicine,lot:'test',quantity:3,expires:'2099-01-01'}).id;
 const request=p.transfer(a,{action:'request',batch,destination:f.other,quantity:2});
 p.transfer(b,{...request,action:'approve'});p.transfer(a,{...request,action:'dispatch'});
 const receive={...request,action:'receive',medicine:target};
 assert.equal((await send(f,b,'transfer',{...receive,medicine})).status,403);
 assert.equal(one('SELECT status FROM transfers').status,'dispatched');
 assert.equal(one('SELECT sum(stock) n FROM batches').n,1);
 assert.equal((await send(f,b,'transfer',receive)).status,200);
 assert.equal((await send(f,b,'transfer',receive)).status,409);
 assert.equal(one('SELECT sum(stock) n FROM batches').n,3);
 assert.equal(one('SELECT count(*) n FROM batches WHERE stock<>(SELECT sum(delta) FROM movements WHERE batch=batches.id)').n,0);
});

test('reassignment ends prescription access at the previous hospital',async t=>{
 const {f,v,d}=await setup(t);
 const visit=f.visit();
 add("INSERT INTO prescriptions(appointment_id,diagnosis,medicines) VALUES(?,'demo','original')",v);
 const read=()=>f.request('GET','/prescriptions',{token:signToken(d.id)});
 assert.equal((await read()).data.prescriptions.length,1);
 run('UPDATE doctor_profiles SET hospital_id=? WHERE id=?',f.other,f.doc);
 run('UPDATE users SET hospital_id=? WHERE id=?',f.other,d.id);
 assert.deepEqual((await read()).data.prescriptions,[]);
 const result=await f.post('/prescriptions',d.id,{appointment_id:visit,diagnosis:'demo',medicines:'fixture'});
 assert.equal(result.status,404);
 assert.equal(one('SELECT count(*) n FROM prescriptions').n,1);
});
