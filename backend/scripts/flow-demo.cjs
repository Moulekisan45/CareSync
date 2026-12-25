// This entry point only operates on a newly created synthetic database.
const path=require('node:path');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {initializeDatabase,closeDB}=require('../db/database');
const {checkInWithinTransaction,callNextPatient}=require('../services/opdQueueService');
const {addDaysToDateStr,getHospitalTodayDateStr,minutesToTime12}=require('../utils/time');
const file=process.env.CARESYNC_DB_PATH;
if(process.env.NODE_ENV==='production'||!file||!path.isAbsolute(file)||fs.existsSync(file)||
    path.basename(file).toLowerCase()==='caresync.db')throw Error('Choose a fresh absolute synthetic demo path.');
for(const script of ['../db/seed.js','expand-demo-directory.cjs']){
  execFileSync(process.execPath,[path.resolve(__dirname,script)],{stdio:'inherit'});
}
const db=initializeDatabase(file);
try{
  const today=getHospitalTodayDateStr();
  const actor=db.prepare("SELECT id,role,hospital_id FROM users WHERE email='staff.gmc@hospital.gov.in'").get();
  const doctor=db.prepare("SELECT dp.* FROM doctor_profiles dp JOIN users u ON u.id=dp.user_id WHERE u.email='ananya@email.com'").get();
  const patient=db.prepare("SELECT id,password_hash FROM users WHERE email='rahul@email.com'").get();
  function create(i){
    return db.prepare("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,'patient')")
      .run('Demo Visitor '+i,'visitor'+i+'@example.invalid',patient.password_hash).lastInsertRowid;
  }
  function visit(id,date,start,duration){
    const finish=duration?Date.parse(date+'T09:00:00+05:30')+duration*60000:null;
    return db.prepare(`INSERT INTO appointments(patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,
      duration_mins,start_minute,end_minute,status,actual_start_at,actual_end_at,payment_mode,payment_status)
      VALUES(?,?,?,?,?,?,30,?,?,?,?,?,'PAY_AT_HOSPITAL','PENDING')`)
      .run(id,doctor.id,actor.hospital_id,doctor.department_id,date,minutesToTime12(start),start,start+30,
        duration?'completed':'confirmed',duration?new Date(finish-duration*60000).toISOString():null,
        duration?new Date(finish).toISOString():null).lastInsertRowid;
  }
  db.transaction(()=>{
    const past=create(0);
    [18,14,20,25,19,22,35].forEach((n,i)=>visit(past,addDaysToDateStr(today,-1-i),540,n));
    visit(patient.id,today,690);
    for(let i=1;i<=3;i++){
      const appointmentId=visit(create(i),today,540+i*30);
      const result=checkInWithinTransaction(db,appointmentId,actor);
      if(result.error)throw Error(result.error);
    }
  })();
  const result=callNextPatient({doctorId:doctor.id,queueDate:today,actor});
  if(!result.queue_entry)throw Error('Could not create synthetic queue');
  console.log('Synthetic flow ready:',db.prepare('SELECT count(*) doctors FROM doctor_profiles').get().doctors,
    'doctors,',db.prepare('SELECT count(*) n FROM hospitals').get().n,'hospitals.');
}finally{closeDB();}
