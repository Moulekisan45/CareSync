const {getDB}=require('../db/database');
const {HttpError}=require('../middleware/errors');
const {getHospitalTodayDateStr:today,isCalendarDate}=require('../utils/time');
const one=(sql,...a)=>getDB().prepare(sql).get(...a);
const all=(sql,...a)=>getDB().prepare(sql).all(...a);
const run=(sql,...a)=>getDB().prepare(sql).run(...a);
const add=(sql,...a)=>Number(run(sql,...a).lastInsertRowid);
function check(ok,status=403,msg='Access denied.'){if(!ok)throw new HttpError(status,msg)}
const valid=ok=>check(ok,400,'Check the supplied values.');
const conflict=ok=>check(ok,409,'Cannot complete this action. Refresh and check the current state.');
function num(n,min=1){valid(Number.isSafeInteger(n)&&n>=min&&n<=1000000000);return n}
function str(s,n=150){valid(typeof s==='string'&&s.trim()&&s.length<=n);return s.trim()}
function day(s){valid(typeof s==='string'&&isCalendarDate(s));return s}
function scope(u,h=u.hospital_id){
 check(h&&(u.hospital_id===h||u.role==='admin'&&u.hospital_id==null)&&one('SELECT id FROM hospitals WHERE id=? AND is_active=1',num(h)));
 return h;
}
function doctor(u,id){
 const a=one(`SELECT a.* FROM appointments a JOIN doctor_profiles d ON d.id=a.doctor_id
 WHERE a.id=? AND d.user_id=? AND d.is_active=1 AND a.hospital_id=d.hospital_id
 AND a.status IN ('in_consultation','completed')`,num(id),u.id);
 check(u.role==='doctor'&&a&&!a.family_member_id);scope(u,a.hospital_id);return a;
}
function event(u,h,action,id,reason=null){
 return add('INSERT INTO care_events(actor,hospital,action,resource,reason) VALUES(?,?,?,?,?)',u.id,h,action,id,reason);
}
function notice(patient,type,id,runAt=null){
 require('./jobProcessor').enqueueJob({jobType:'CARE_NOTICE',payload:{patient,type,id},runAt,dedupeKey:'care:'+type+':'+id});
}
function page(sql,args,q){
 const rows=all(sql+' LIMIT 26 OFFSET ?',...args,num(Number(q.offset||0),0));
 return {rows:rows.slice(0,25),more:rows.length>25};
}
module.exports={one,all,run,add,check,valid,conflict,num,str,day,today,scope,doctor,event,notice,page};
