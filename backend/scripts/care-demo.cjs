const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const file=process.env.CARESYNC_DB_PATH;
if(process.env.NODE_ENV!=='development'||!file||!path.isAbsolute(file)||fs.existsSync(file)||path.basename(file).toLowerCase()==='caresync.db')throw Error('Use a fresh absolute development path.');
execFileSync(process.execPath,[path.join(__dirname,'flow-demo.cjs')],{stdio:'inherit'});
const {initializeDatabase,closeDB}=require('../db/database');
const {one,all,add,run,today}=require('../services/careCore');
const {addDaysToDateStr:shift}=require('../utils/time');
const p=require('../services/pharmacy'),lab=require('../services/laboratory'),follow=require('../services/followCare');
const db=initializeDatabase(file);
try{
 db.transaction(()=>{
  const a=one("SELECT a.* FROM appointments a JOIN users u ON u.id=a.patient_id WHERE u.email='visitor1@example.invalid' ORDER BY a.id DESC");
  const d=one('SELECT u.* FROM users u JOIN doctor_profiles dp ON dp.user_id=u.id WHERE dp.id=?',a.doctor_id);
  const patient=one("SELECT * FROM users WHERE email='rahul@email.com'");
  const hospitals=all('SELECT id FROM hospitals WHERE is_active=1 ORDER BY id=? DESC,id',a.hospital_id);
  for(const [index,{id:h}] of hospitals.entries()){
   function create(alias,role,verifier=0){
    const id=add("INSERT INTO users(name,email,password_hash,role,hospital_id) VALUES(?,?,?,'staff',?)",'Demo '+alias,alias+(index+1)+'@example.invalid',patient.password_hash,h);
    run('INSERT INTO care_staff VALUES(?,?,?)',id,role,verifier);
    return {id,hospital_id:h,role,verifier};
   }
   const u=create('pharmacy','pharmacist'),tech=create('lab','laboratory'),reviewer=create('review','laboratory',1);
   const meds=[];
   for(let i=1;i<=15;i++){
    const medicine=p.catalog(u,{kind:'medicine',name:'Demo M'+i,strength:'Fictional '+i,form:'Demo form',unit:'pieces'}).id;
    meds.push(medicine);
    for(let k=0;k<4;k++){
     const {id}=p.receive(u,{medicine,lot:'LOT-'+i+'-'+k,quantity:i===2?1:12,expires:shift(today(),[-1,10,180,365][k])});
     if(k===3)p.adjust(u,{id,status:'quarantine',reason:'Demonstration'});
    }
   }
   const tests=[1,2,3,4].map(i=>p.catalog(u,{name:'Demo T'+i,kind:'test',category:'Synthetic',sample:'Label',unit:'demo',minutes:45}).id);
   if(index)continue;
   const v=add(`INSERT INTO appointments(patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,start_minute,end_minute,status)
     VALUES(?,?,?,?,?,'11:00 AM',660,675,'completed')`,patient.id,a.doctor_id,h,a.department_id,shift(today(),-10));
   const rx=add("INSERT INTO prescriptions(appointment_id,diagnosis,medicines) VALUES(?,'Fictional encounter','Demonstration items')",v);
   p.attach(d,v,rx,meds.slice(0,3).map(medicine=>({medicine,quantity:15,instructions:'Training record only'})));
   const item=one('SELECT id FROM rx_items WHERE rx=? ORDER BY id DESC',rx);
   const partial={id:item.id,quantity:2};
   p.allocate(u,{...partial,...p.allocate(u,partial),confirm:true},true);
   p.transfer(u,{action:'request',batch:2,destination:hospitals[1].id,quantity:1});
   const {ids}=lab.order(d,{appointment:v,tests});
   for(const [i,id] of ids.slice(1).entries()){
    const {sample}=lab.advance(tech,{id,from:'requested',status:'collected'});
    if(!i){lab.advance(tech,{id,from:'collected',status:'rejected',sample,reason:'Training'});continue}
    lab.advance(tech,{id,from:'collected',status:'processing',sample});
    lab.advance(tech,{id,from:'processing',status:'submitted',sample,result:'Synthetic observation'});
    if(i===2){
     lab.advance(reviewer,{id,from:'submitted',status:'verified',version:1});
     lab.advance(reviewer,{id,from:'verified',status:'released',version:1});
    }
   }
   for(const [n,status] of [[20,'completed'],[30,'no_show']]){
    const day=shift(today(),-n);
    const past=add("INSERT INTO appointments(patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,start_minute,end_minute,status) VALUES(?,?,?,?,?,'9:30 AM',570,585,'completed')",patient.id,a.doctor_id,h,a.department_id,day);
    const linked=add("INSERT INTO appointments(patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,start_minute,end_minute,status) VALUES(?,?,?,?,?,'9:30 AM',570,585,'confirmed')",patient.id,a.doctor_id,h,a.department_id,shift(day,2));
    add("INSERT INTO plans(source,start,end,visit,status,instructions) VALUES(?,?,?,?,'booked','Historical demonstration')",past,shift(day,2),shift(day,2),linked);
    run('UPDATE appointments SET status=? WHERE id=?',status,linked);
   }
   follow.plan(d,{appointment:v,start:shift(today(),1),end:shift(today(),12),instructions:'Demo return visit'});
  }
 })();
 console.log('Training only: pharmacy1@example.invalid, lab1@example.invalid, review1@example.invalid use the synthetic patient password printed above.');
}finally{closeDB()}
