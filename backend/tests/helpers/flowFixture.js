const {signToken,startIsolatedApp}=require('./testEnv');
const {getHospitalTodayDateStr,minutesToTime12}=require('../../utils/time');
async function fixture(t){
  const env=await startIsolatedApp(t,'flow-',{memory:true});
  const {db,request}=env;
  const date=getHospitalTodayDateStr();
  const add=(sql,...args)=>Number(db.prepare(sql).run(...args).lastInsertRowid);
  const dept=db.prepare("SELECT id FROM departments WHERE code='GENMED'").get().id;
  const days='Sun,Mon,Tue,Wed,Thu,Fri,Sat';
  function hospital(code){
    const id=add("INSERT INTO hospitals(code,name,type,address,operating_days,open_time,close_time) VALUES (?,?,'DISTRICT_HOSPITAL','Fictional',?,'00:00','23:59')",code,code,days);
    add('INSERT INTO hospital_departments(hospital_id,department_id,is_active) VALUES(?,?,1)',id,dept);
    return id;
  }
  const h=hospital('FLOW1'),other=hospital('FLOW2');
  let seq=0;
  function user(role,place=null){
    return add("INSERT INTO users(name,email,password_hash,role,hospital_id) VALUES('Synthetic private',?,'fixture',?,?)",++seq+'@example.invalid',role,place);
  }
  const staff=user('staff',h),wrong=user('staff',other),patient=user('patient'),doctor=user('doctor',h);
  db.prepare("UPDATE users SET name='Demo clinician' WHERE id=?").run(doctor);
  const doc=add("INSERT INTO doctor_profiles(user_id,hospital_id,department_id,specialization,available_days,start_time,end_time,consultation_duration_mins) VALUES(?,?,?,'General Medicine',?,'00:00','23:59',15)",doctor,h,dept,days);
  let minute=0;
  function visit(owner=patient,day=date){
    minute+=5;
    return add("INSERT INTO appointments(patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,start_minute,end_minute,status) VALUES(?,?,?,?,?,?,?,?,'confirmed')",owner,doc,h,dept,day,minutesToTime12(minute),minute,minute+5);
  }
  const post=(url,id,body={})=>request('POST',url,{token:id?signToken(id):null,body});
  return {...env,doc,staff,wrong,patient,doctor,visit,h,other,dept,date,post,user};
}
module.exports={fixture};
