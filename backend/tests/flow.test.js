const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./helpers/flowFixture');
const {signToken}=require('./helpers/testEnv');
const {connectionCount}=require('../services/flowStream');
const {setTimeout:wait}=require('node:timers/promises');
test('scoped stream delivers committed revision only and closes on cancellation',async t=>{
  const f=await fixture(t),id=f.visit();
  const url=f.baseUrl+'/api/flow/live/'+f.doc+'?appointment_id='+id;
  const connect=user=>fetch(url,{signal:AbortSignal.timeout(6000),headers:{Authorization:'Bearer '+signToken(user)}});
  assert.equal((await connect(f.wrong)).status,403);
  assert.equal((await connect(f.user('patient'))).status,403);
  assert.equal((await fetch(url)).status,401);
  const res=await connect(f.patient);
  const reader=res.body.getReader();
  try {
  const read=async()=>new TextDecoder().decode((await reader.read()).value);
  assert.match(await read(),/snapshot/);
  assert.throws(f.db.transaction(()=>{f.db.prepare("UPDATE appointments SET status='cancelled' WHERE id=?").run(id);throw Error('rollback');}));
  assert.equal(f.db.prepare('SELECT count(*) n FROM flow_revision').get().n,0);
  assert.equal((await f.post('/queue/check-in',f.staff,{appointment_id:id})).status,201);
  const data=await read();
  assert.match(data,/queue.changed/);
  assert.doesNotMatch(data,/Synthetic private|patient_id|appointment_id/);
  } finally { await reader.cancel(); }await wait(100);
  assert.equal(connectionCount(),0);
});
test('arrival codes enforce ownership, scope, expiry, replacement, payment, rollback and revocation',async t=>{
  const f=await fixture(t),id=f.visit(),url='/flow/passes/'+id;
  const issue=async()=> (await f.post(url,f.patient)).data.code;
  const scan=(code,user=f.staff)=>f.post('/flow/scan',user,{code,confirm:true});
  assert.equal((await f.post(url,f.user('patient'))).status,403);
  assert.equal((await f.post(url,f.staff)).status,403);
  const first=await issue(),code=await issue();
  for(const value of [null,'bad','x'.repeat(43),first])assert.equal((await scan(value)).status,403);
  for(const [user,status] of [[null,401],[f.wrong,403],[f.patient,403],[f.doctor,403]])assert.equal((await scan(code,user)).status,status);
  f.db.exec('UPDATE arrival_pass SET expires=0');
  assert.equal((await scan(code)).status,403);
  const second=await issue();
  await f.request('DELETE',url,{token:signToken(f.patient)});
  assert.equal((await scan(second)).status,403);
  const valid=await issue();
  f.db.exec("UPDATE appointments SET payment_mode='ONLINE',payment_status='PENDING'");
  assert.equal((await scan(valid)).status,409);
  f.db.exec("UPDATE appointments SET payment_status='PAID'");
  f.db.exec("CREATE TRIGGER fail_pass BEFORE UPDATE ON arrival_pass BEGIN SELECT RAISE(ABORT,'fixture rollback'); END;");
  assert.equal((await scan(valid)).status,500);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM opd_queue').get().n,0);
  f.db.exec("DROP TRIGGER fail_pass; UPDATE appointments SET status='cancelled'");
  assert.equal((await scan(valid)).status,403);
});
test('60 four-way QR races plus mixed manual races and both replay orders',async t=>{
  const f=await fixture(t);
  for(let i=0;i<64;i++){
    const id=f.visit(f.user('patient'));
    const owner=f.db.prepare('SELECT patient_id FROM appointments WHERE id=?').get(id).patient_id;
    const {code}= (await f.post('/flow/passes/'+id,owner)).data;
    const qr=()=>f.post('/flow/scan',f.staff,{code,confirm:true});
    const manual=()=>f.post('/queue/check-in',f.staff,{appointment_id:id});
    const results=i===62?[await manual(),await qr()]:i===63?[await qr(),await manual()]:
      await Promise.all([qr(),qr(),qr(),i<60?qr():manual()]);
    assert.deepEqual(results.map(r=>r.status).sort(),[...Array(results.length-1).fill(200),201]);
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM opd_queue WHERE appointment_id=?').get(id).n,1);
    assert.ok(f.db.prepare('SELECT used FROM arrival_pass WHERE appointment_id=?').get(id).used);
  }
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM opd_queue').get().n,64);
  assert.equal(f.db.prepare('SELECT COUNT(DISTINCT token_number) n FROM opd_queue').get().n,64);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(f.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
});

test('display is desk scoped, revocable and exposes only queue labels and numbers',async t=>{
  const f=await fixture(t),body={doctor_id:f.doc,room:3};
  for(const actor of [f.wrong,f.patient])assert.equal((await f.post('/flow/displays',actor,body)).status,403);
  const {key}=(await f.post('/flow/displays',f.staff,body)).data;
  const headers={Authorization:'Display '+key};
  const read=()=>f.request('GET','/flow/screen',{headers});
  assert.equal((await read()).data.current,null);
  assert.equal((await f.request('GET','/queue/doctor/'+f.doc,{headers})).status,401);
  await f.post('/queue/check-in',f.staff,{appointment_id:f.visit()});
  assert.equal((await read()).data.upcoming.length,1);
  await f.post('/queue/call-next',f.staff,{doctor_id:f.doc});
  const screen=(await read()).data;
  assert.match(screen.current,/001$/);
  assert.doesNotMatch(JSON.stringify(screen),/Synthetic private|patient|appointment|doctor_id|priority|reason|@/);
  const path='/flow/displays/'+f.doc;
  const token=signToken(f.staff);
  const [{id}]=(await f.request('GET',path,{token})).data;
  await f.request('DELETE',path+'/'+id,{token});
  assert.equal((await read()).status,403);
});

test('scope loss terminates live access and reconnected display sees a snapshot, not a replay',async t=>{
  const f=await fixture(t);
  const {key}=(await f.post('/flow/displays',f.staff,{doctor_id:f.doc,room:4})).data;
  const open=async()=> (await fetch(f.baseUrl+'/api/flow/screen/events',{
    headers:{Authorization:'Display '+key},signal:AbortSignal.timeout(6000)
  })).body.getReader();
  const read=async r=>new TextDecoder().decode((await r.read()).value);
  const first=await open();
  assert.match(await read(first),/snapshot/);
  await first.cancel();
  assert.equal((await f.post('/queue/check-in',f.staff,{appointment_id:f.visit()})).status,201);
  const second=await open();
  try{
    const message=await read(second);
    assert.match(message,/snapshot/);
    assert.match(message,/GENMED-001/);
    f.db.prepare('UPDATE users SET hospital_id=? WHERE id=?').run(f.other,f.staff);
    assert.match(await read(second),/ended/);
    assert.equal((await second.read()).done,true);
  }finally{await second.cancel();}
});
test('pass fails outside visit date, after rescheduling and after account deactivation',async t=>{
  const f=await fixture(t);
  const tomorrow=require('../utils/time').addDaysToDateStr(f.date,1);
  const issue=async id=>(await f.post('/flow/passes/'+id,f.patient)).data.code;
  const scan=code=>f.post('/flow/scan',f.staff,{code,confirm:true});
  assert.equal((await scan(await issue(f.visit(f.patient,tomorrow)))).status,403);
  const id=f.visit(),code=await issue(id);
  f.db.prepare("UPDATE appointments SET time_slot='12:15 PM' WHERE id=?").run(id);
  assert.equal((await scan(code)).status,403);
  const next=await issue(id);
  f.db.prepare("UPDATE users SET is_active=0 WHERE id=?").run(f.patient);
  assert.equal((await scan(next)).status,403);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM opd_queue').get().n,0);
});

test('JWT expiry and server shutdown release open patient streams',async t=>{
  const f=await fixture(t),id=f.visit();
  const {stopStreams}=require('../services/flowStream');
  const connect=async expires=>{
    const r=await fetch(f.baseUrl+'/api/flow/live/'+f.doc+'?appointment_id='+id,{
      headers:{Authorization:'Bearer '+signToken(f.patient,{},expires)},signal:AbortSignal.timeout(8000)
    });
    assert.equal(r.status,200);
    const reader=r.body.getReader();
    assert.match(new TextDecoder().decode((await reader.read()).value),/snapshot/);
    return reader;
  };
  try{
    const short=await connect('2s');
    assert.match(new TextDecoder().decode((await short.read()).value),/ended/);
    assert.equal((await short.read()).done,true);
    const persistent=await connect('5m');
    stopStreams();
    assert.equal((await persistent.read()).done,true);
    await wait(100);
    assert.equal(connectionCount(),0);
  }finally{stopStreams();}
});

test('patient positions track the call-next order after priority, cancellation, absence and pauses',async t=>{
  const f=await fixture(t),queue=require('../services/opdQueueService');
  const actor={id:f.staff,role:'staff',hospital_id:f.h};
  const clinic={doctorId:f.doc,queueDate:f.date,actor};
  const status=id=>queue.getLiveQueueStatus(f.doc,f.date,id);
  assert.equal(status(f.patient).waiting_count,0);
  const owners=[f.patient,f.user('patient'),f.user('patient'),f.user('patient')];
  const arrivals=owners.map(patientId=>queue.checkInAppointment({appointmentId:f.visit(patientId),actor}).queue_entry);
  assert.equal(status(f.patient).my_status.patients_ahead,0);
  assert.equal(status(owners[3]).my_status.patients_ahead,3);
  queue.adjustQueuePriority({queueId:arrivals[3].id,priorityScore:arrivals[3].priority_score+1,reason:'Fixture',actor});
  assert.equal(status(owners[3]).my_status.patients_ahead,0);
  f.db.prepare("UPDATE appointments SET status='cancelled' WHERE id=?").run(arrivals[1].appointment_id);
  queue.advanceQueueStatus({queueId:arrivals[2].id,status:'NO_SHOW',actor});
  assert.equal(status(f.patient).waiting_count,2);
  assert.equal(status(f.patient).my_status.patients_ahead,1);
  queue.changeQueuePause({...clinic,paused:true,reason:'Fixture'});
  assert.equal(status(f.patient).my_status.state,'paused');
  queue.changeQueuePause({...clinic,paused:false,reason:'Resume'});
  assert.equal(queue.callNextPatient(clinic).queue_entry.id,arrivals[3].id);
  assert.equal(status(f.patient).my_status.patients_ahead,0);
  const {estimate}=require('../services/waitEstimate');
  const midnight=Date.parse(f.date+'T00:00:00+05:30');
  assert.equal(estimate(f.db,f.doc,f.date,0,false,midnight-1).state,'unavailable');
  assert.equal(estimate(f.db,f.doc,f.date,0,false,midnight+1439*60000).state,'closed');
});
test('paired rooms isolate departments, pause state, closure and assignment changes',async t=>{
  const f=await fixture(t);
  const dept=f.db.prepare("INSERT INTO departments(code,name) VALUES('RMTEST','Demo second department')").run().lastInsertRowid;
  f.db.prepare('INSERT INTO hospital_departments(hospital_id,department_id,is_active) VALUES(?,?,1)').run(f.h,dept);
  const second=f.db.prepare(`INSERT INTO doctor_profiles(user_id,hospital_id,department_id,specialization,
    available_days,start_time,end_time,consultation_duration_mins)
    VALUES(?,?,?,'ENT','Sun,Mon,Tue,Wed,Thu,Fri,Sat','00:00','23:59',15)`).run(f.user('doctor',f.h),f.h,dept).lastInsertRowid;
  async function pair(doctor_id,room){
    const response=await f.post('/flow/displays',f.staff,{doctor_id,room});
    assert.equal(response.status,201);
    return ()=>f.request('GET','/flow/screen',{headers:{Authorization:'Display '+response.data.key}});
  }
  const left=await pair(f.doc,12),right=await pair(second,23);
  assert.equal((await f.request('GET','/flow/screen')).status,403);
  assert.equal((await left()).data.room,12);
  assert.equal((await right()).data.room,23);
  assert.equal((await right()).data.department,'Demo second department');
  assert.equal((await f.post('/queue/check-in',f.staff,{appointment_id:f.visit()})).status,201);
  assert.equal((await left()).data.upcoming.length,1);
  assert.deepEqual((await right()).data.upcoming,[]);
  const action={doctor_id:f.doc,date:f.date,reason:'Synthetic private pause'};
  assert.equal((await f.post('/queue/pause',f.staff,action)).status,200);
  const paused=(await left()).data;
  assert.equal(paused.state,'paused');
  assert.doesNotMatch(JSON.stringify(paused),/Synthetic private/);
  assert.notEqual((await right()).data.state,'paused');
  assert.equal((await f.post('/queue/resume',f.staff,action)).status,200);
  assert.notEqual((await left()).data.state,'paused');
  f.db.prepare("UPDATE hospitals SET operating_days='Mon' WHERE id=?").run(f.h);
  if(require('../utils/time').getDayAbbrev(f.date)==='Mon')
    f.db.prepare("UPDATE hospitals SET operating_days='Tue' WHERE id=?").run(f.h);
  assert.equal((await right()).data.state,'closed');
  f.db.prepare('UPDATE hospital_departments SET is_active=0 WHERE department_id=? AND hospital_id=?').run(dept,f.h);
  assert.equal((await right()).status,403);
  assert.equal((await f.post('/flow/displays',f.staff,{doctor_id:second,room:23})).status,403);
  assert.equal((await left()).status,200);
});
