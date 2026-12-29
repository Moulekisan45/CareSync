const {one,run,add,check,valid,conflict,num,str,day,today,doctor,event,notice}=require('./careCore');
function plan(u,b){
 const a=doctor(u,b.appointment);
 if(b.cancel){
  conflict(run("UPDATE plans SET status='cancelled' WHERE id=? AND source=? AND status='awaiting'",num(b.cancel),a.id).changes);
  event(u,a.hospital_id,'cancel plan',b.cancel,str(b.reason));
  require('./jobProcessor').cancelJobByDedupeKey('care:due:'+b.cancel);
  if(!b.start)return {id:b.cancel};
 }
 valid(day(b.start)>=today()&&day(b.end)>=b.start);
 if(b.review!=null)check(one('SELECT id FROM lab_items WHERE id=? AND appointment=?',num(b.review),a.id));
 const id=add('INSERT INTO plans(source,start,end,instructions,review,replaces_id) VALUES(?,?,?,?,?,?)',a.id,b.start,b.end,str(b.instructions,1500),b.review??null,b.cancel??null);
 event(u,a.hospital_id,'plan created',id);
 notice(a.patient_id,'plan',id);
 notice(a.patient_id,'due',id,new Date(b.start+'T08:00:00+05:30').toISOString());
 notice(a.patient_id,'missed',id,new Date(Date.parse(b.end+'T00:00:00+05:30')+86400000).toISOString());
 return {id};
}
function link(u,input,id){
 const p=one(`SELECT p.*,a.patient_id FROM plans p JOIN appointments a ON a.id=p.source JOIN appointments b ON b.id=?
 AND b.patient_id=a.patient_id AND b.doctor_id=a.doctor_id AND b.hospital_id=a.hospital_id AND b.family_member_id IS NULL
 AND b.appointment_date BETWEEN p.start AND p.end WHERE p.id=? AND a.patient_id=? AND a.family_member_id IS NULL`,id,num(input.follow_plan),u.id);
 check(u.role==='patient'&&p);conflict(p.status==='awaiting');
 run("UPDATE plans SET visit=?,status='booked' WHERE id=?",id,p.id);
 require('./jobProcessor').cancelJobByDedupeKey('care:due:'+p.id);
}
function preference(u,b){
 valid(typeof b.remind==='boolean');
 check(run("UPDATE plans SET remind=? WHERE id=? AND source IN (SELECT id FROM appointments WHERE patient_id=? AND family_member_id IS NULL)",+b.remind,num(b.id),u.id).changes);
 return {id:b.id};
}
function delivery({patient,type,id}){
 if(type==='plan'&&!one("SELECT 1 FROM plans WHERE id=? AND status='awaiting'",id))return;
 if(['due','missed'].includes(type)){
  if(type==='missed')run("UPDATE plans SET status='missed' WHERE id=? AND status='awaiting' AND end<?",id,today());
  const p=one('SELECT * FROM plans WHERE id=?',id);
  if(!p?.remind||p.status!==(type==='due'?'awaiting':'missed'))return;
 }
 require('./notificationService').createNotification({userId:patient,type:'CARE_'+type,dedupeKey:'notice:'+type+':'+id});
}
module.exports={plan,link,delivery,preference};
