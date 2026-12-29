const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./helpers/flowFixture');
const p=require('../services/pharmacy');
const {one,run,add}=require('../services/careCore');
async function setup(t){
 const f=await fixture(t),u={id:f.staff,hospital_id:f.h,role:'pharmacist'},d={id:f.doctor,hospital_id:f.h,role:'doctor'};
 const v=f.visit();run("UPDATE appointments SET status='completed' WHERE id=?",v);
 const rx=add("INSERT INTO prescriptions(appointment_id,diagnosis,medicines) VALUES(?,'demo','demo')",v);
 const medicine=p.catalog(u,{kind:'medicine',name:'demo',strength:'A',unit:'piece',form:'demo'}).id;
 p.attach(d,v,rx,[{medicine,quantity:5,instructions:'synthetic'}]);
 return {...f,u,d,v,medicine};
}
test('FEFO excludes held and expired lots, rolls back and protects remaining quantities',async t=>{
 const {db,u,medicine,d,v}=await setup(t);
 for(const lot of ['late','expired','hold','recall','first','second'])
  p.receive(u,{medicine,quantity:2,lot,expires:lot==='expired'?'2000-01-01':lot==='late'?'2099-02-01':'2099-01-01'});
 for(const [id,status] of [[3,'quarantine'],[4,'recalled']])p.adjust(u,{id,status,reason:'fixture'});
 const b={id:1,quantity:3,confirm:true};
 b.allocation=p.allocate(u,b).allocation;
 assert.deepEqual(b.allocation.map(a=>a.id),[5,6]);
 assert.throws(()=>p.allocate(u,{...b,confirm:false},true));
 db.exec("CREATE TRIGGER fail BEFORE INSERT ON movements WHEN NEW.batch=6 BEGIN SELECT RAISE(ABORT,'rollback'); END");
 const fill=db.transaction(()=>p.allocate(u,b,true));
 assert.throws(fill,/rollback/);assert.equal(one('SELECT filled FROM rx_items').filled,0);
 assert.equal(one('SELECT stock FROM batches WHERE id=5').stock,2);
 db.exec('DROP TRIGGER fail');assert.equal(fill().remaining,2);assert.throws(fill);
 p.cancel(d,{id:1,appointment:v,reason:'demo'});assert.throws(()=>p.allocate(u,{id:1,quantity:1}));
});
const lab=require('../services/laboratory');
test('sample replacement, separation of duties, version and release gates',async t=>{
 const {u,d,v,user,h}=await setup(t);
 const tech={...u,role:'laboratory'}, reviewer={...tech,id:user('staff',h),verifier:1};
 const id=p.catalog(u,{kind:'test',name:'Demo',unit:'units',category:'Demo',minutes:5,sample:'label'}).id;
 lab.order(d,{appointment:v,tests:[id]});
 let sample;
 const act=(from,status,actor=tech,version=1)=>lab.advance(actor,{id:1,from,status,sample,version,result:'demo',reason:'fixture'});
 sample=act('requested','collected').sample;const old=sample;
 act('collected','rejected');sample=act('rejected','collected').sample;assert.notEqual(old,sample);
 act('collected','processing');act('processing','submitted');
 assert.throws(()=>act('submitted','verified'));assert.throws(()=>act('submitted','released',reviewer));
 act('submitted','verified',reviewer);act('verified','released',reviewer);
 act('released','submitted');assert.throws(()=>act('submitted','verified',reviewer));
 act('submitted','processing',reviewer,2);
 assert.equal(one('SELECT COUNT(*) n FROM reports WHERE released IS NOT NULL').n,1);
});
const records=require('../services/medicalRecords');
test('own timeline excludes dependents and shared categories expire or revoke',async t=>{
 const {patient,user,h,dept,doc,date,visit,doctor}=await setup(t);
 const u={role:'patient',id:patient,hospital_id:null},other={role:'doctor',id:user('doctor',h),hospital_id:h};
 const profile=add("INSERT INTO doctor_profiles(user_id,hospital_id,department_id,specialization) VALUES(?,?,?,'demo')",other.id,h,dept);
 const q={patient};
 assert.equal(records.timeline(u,{}).rows.length,2);
 assert.equal(records.timeline(other,q).rows.length,0);
 const g=records.grant(u,{doctor:profile,category:'visits',purpose:'demo',expires:date});
 assert.equal(records.timeline(other,q).rows.length,1);
 records.grant(u,{revoke:g.id});assert.equal(records.timeline(other,q).rows.length,0);
 assert.throws(()=>records.timeline(u,{patient:user('patient')}));
 assert.throws(()=>run('DELETE FROM care_events'));
});
const follow=require('../services/followCare');
test('plans only link the authorized visit once and track completion',async t=>{
 const f=await setup(t),u={id:f.patient,role:'patient'};
 const b={appointment:f.v,start:f.date,end:f.date,instructions:'Synthetic visit'};
 const {id}=follow.plan(f.d,b);
 assert.throws(()=>follow.link(u,{follow_plan:id},f.visit(f.user('patient'))));
 const visit=f.visit();follow.link(u,{follow_plan:id},visit);
 assert.throws(()=>follow.link(u,{follow_plan:id},f.visit()));
 run("UPDATE appointments SET status='completed' WHERE id=?",visit);
 assert.equal(one('SELECT status FROM plans').status,'completed');
 assert.equal(one("SELECT status FROM background_jobs WHERE dedupe_key='care:due:1'").status,'COMPLETED');
});
const {specialist,send,signToken}=require('./helpers/care');
test('HTTP scope, idempotency, document access and operational analytics',async t=>{
 const f=await setup(t),ph=specialist(f,f.h,'pharmacist'),wrong=specialist(f,f.other,'pharmacist');
 const tech=specialist(f,f.h,'laboratory'),reviewer=specialist(f,f.h,'laboratory',1);
 const admin=f.user('admin',f.h),other=f.user('admin',f.other);
 const get=(id,path)=>f.request('GET','/care/'+path,{token:id?signToken(id):null});
 assert.equal((await get(null,'list?view=lab')).status,401);
 for(const id of [ph.id,tech.id,admin,f.staff])assert.equal((await get(id,'timeline')).status,403);
 const b={medicine:f.medicine,quantity:7,expires:'2099-01-01',lot:'fixture'};
 assert.equal((await send(f,wrong,'receive',b)).status,403);
 const a=await send(f,ph,'receive',b,'retry');
 assert.equal(a.status,200);
 assert.deepEqual((await send(f,ph,'receive',b,'retry')).data,a.data);
 assert.equal((await send(f,ph,'receive',{...b,quantity:2},'retry')).status,409);
 assert.equal((await send(f,ph,'receive',b)).status,409);
 assert.equal((await send(f,tech,'dispense',{id:1,quantity:1})).status,403);
 assert.equal(one('SELECT count(*) n FROM movements').n,1);
 assert.equal((await get(admin,'analytics')).data.rows[0].total,7);
 assert.equal((await get(other,'analytics')).data.rows[0].total,0);
 assert.equal((await get(other,'analytics?hospital='+f.h)).status,403);
 const testId=p.catalog(f.d,{kind:'test',name:'Fixture',unit:'demo',category:'demo',minutes:5,sample:'demo'}).id;
 const {ids:[id]}=lab.order(f.d,{appointment:f.v,tests:[testId]});
 const {sample}=lab.advance(tech,{id,from:'requested',status:'collected'});
 lab.advance(tech,{id,from:'collected',status:'processing',sample});
 lab.advance(tech,{id,from:'processing',status:'submitted',sample,result:'Private fixture'});
 const read=patient=>fetch(f.baseUrl+'/api/care/report?id=1',{headers:{Authorization:'Bearer '+signToken(patient)}});
 assert.equal((await read(f.patient)).status,403);
 assert.equal((await send(f,tech,'advance',{id,version:1,from:'submitted',status:'verified'})).status,403);
 lab.advance(reviewer,{id,version:1,from:'submitted',status:'verified'});
 assert.equal((await read(f.patient)).status,403);
 lab.advance(reviewer,{id,version:1,from:'verified',status:'released'});
 assert.equal((await read(f.user('patient'))).status,403);
 assert.equal((await read(admin)).status,403);
 assert.match(await (await read(f.patient)).text(),/Private fixture/);
 const jobs=require('../services/jobProcessor');
 run("UPDATE background_jobs SET status='PROCESSING' WHERE job_type='CARE_NOTICE'");
 jobs.recoverInterruptedJobs();await jobs.processDueJobs();await jobs.processDueJobs();
 assert.equal(one("SELECT count(*) n FROM notifications WHERE type='CARE_report'").n,1);
 assert.doesNotMatch(one("SELECT message FROM notifications WHERE type='CARE_report'").message,/Private/);
});
test('migration failure rolls back schema and permits a clean retry',t=>{
 const dbModule=require('../db/database');
 const fs=require('node:fs');
 const dir=fs.mkdtempSync(require('path').join(require('os').tmpdir(),'upgrade-care-'));
 const path=require('path').join(dir,'synthetic.db');
 t.after(()=>{dbModule.closeDB();fs.rmSync(dir,{recursive:true,force:true})});
 const orig=fs.readFileSync;
 fs.readFileSync=function(file,...args){
  if(String(file).endsWith('care.sql'))return orig(file,...args)+' CREATE TABLE care_staff (id INTEGER);';
  return orig(file,...args);
 };
 try{assert.throws(()=>dbModule.initializeDatabase(path),/already exists/)}
 finally{fs.readFileSync=orig}
 const db=dbModule.getDB();
 assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='care_staff'").get(),undefined);
 assert.equal(db.prepare("SELECT count(*) n FROM schema_migrations").get().n,9);
 const before=db.prepare("SELECT count(*) n FROM users").get().n;
 fs.readFileSync=function(file,...args){
  if(String(file).endsWith('documents.sql'))return orig(file,...args)+' CREATE TABLE report_files(id INTEGER);';
  return orig(file,...args);
 };
 try{assert.throws(()=>require('../db/migrations').runMigrations(db),/already exists/)}
 finally{fs.readFileSync=orig}
 assert.equal(db.prepare("SELECT count(*) n FROM schema_migrations").get().n,10);
 assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='report_files'").get(),undefined);
 require('../db/migrations').runMigrations(db);
 assert.equal(db.prepare("SELECT count(*) n FROM schema_migrations").get().n,11);
 assert.equal(db.prepare("SELECT count(*) n FROM users").get().n,before);
});
test('stale confirmations, partial completion, transfer cancellation and family scope',async t=>{
 const f=await setup(t),{u,medicine,db,v,patient}=f;
 const {id}=p.receive(u,{medicine,quantity:10,lot:'active',expires:'2099-10-01'});
 p.receive(u,{medicine,quantity:2,lot:'tie',expires:'2099-10-01'});
 const b={id:1,quantity:2,confirm:true};
 b.allocation=p.allocate(u,b).allocation;assert.equal(b.allocation[0].id,id);
 assert.equal(db.transaction(()=>p.allocate(u,b,true))().remaining,3);
 assert.throws(()=>db.transaction(()=>p.allocate(u,b,true))());
 const end={id:1,quantity:3,confirm:true};end.allocation=p.allocate(u,end).allocation;
 assert.equal(db.transaction(()=>p.allocate(u,end,true))().remaining,0);
 assert.throws(()=>p.adjust(u,{id,delta:-100,reason:'mismatch'}));
 const request=p.transfer(u,{batch:id,action:'request',quantity:1,destination:f.other});
 p.transfer(u,{...request,action:'cancel'});
 assert.throws(()=>p.transfer(u,{...request,action:'dispatch'}));
 const dep=add("INSERT INTO family_members(primary_user_id,patient_uid,name,relationship) VALUES(?,'demo-dependent','Demo','Child')",patient);
 run('UPDATE appointments SET family_member_id=? WHERE id=?',dep,v);
 assert.equal(records.timeline({role:'patient',id:patient,hospital_id:null},{}).rows.length,0);
 assert.throws(()=>lab.order(f.d,{appointment:v,tests:[1]}));
});
test('consent expiry, follow-up preferences and cancellation, missed status and job recovery',async t=>{
 const f=await setup(t),{h,v,date,d,patient}=f,u={role:'patient',id:patient,hospital_id:null};
 const other={role:'doctor',id:f.user('doctor',h),hospital_id:h};
 const doctor=add("INSERT INTO doctor_profiles(user_id,hospital_id,department_id,specialization) VALUES(?,?,?,'demo')",other.id,h,f.dept);
 const grant=records.grant(u,{doctor,category:'visits',purpose:'test',expires:date});
 run("UPDATE grants SET expires='2000-01-01' WHERE id=?",grant.id);
 assert.equal(records.timeline(other,{patient}).rows.length,0);
 const {id}=follow.plan(d,{appointment:v,start:date,end:date,instructions:'Demo'});
 assert.throws(()=>follow.preference({...u,id:f.user('patient')},{id,remind:false}));
 follow.preference(u,{id,remind:false});
 const visit=f.visit();follow.link(u,{follow_plan:id},visit);
 run("UPDATE appointments SET status='cancelled' WHERE id=?",visit);
 assert.equal(one('SELECT status FROM plans').status,'awaiting');
 const replacement=f.visit();follow.link(u,{follow_plan:id},replacement);
 run("UPDATE appointments SET status='no_show' WHERE id=?",replacement);
 assert.equal(one('SELECT status FROM plans').status,'missed');
 follow.delivery({patient,type:'missed',id});
 assert.equal(one("SELECT count(*) n FROM notifications WHERE type='CARE_missed'").n,0);
});
