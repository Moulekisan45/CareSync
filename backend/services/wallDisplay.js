const {randomBytes,createHash}=require('node:crypto');
const {requireDoctorAccess,requireAccess}=require('../middleware/auth');
const {HttpError}=require('../middleware/errors');
const {getDB}=require('../db/database');
const {getHospitalTodayDateStr:today}=require('../utils/time');
const {QUEUE_ORDER,ACTIVE_QUEUE_APPOINTMENT,getQueuePause}=require('./opdQueueService');
const {estimate}=require('./waitEstimate');
const sessions=new Map();
const hash=code=>createHash('sha256').update(code).digest('hex');

function create(user,id,location){
  if(!Number.isSafeInteger(id)||!Number.isSafeInteger(location)||location<1||location>999)
    throw new HttpError(400,'Choose a doctor and a room number from 1 to 999.');
  const db=getDB(),d=requireDoctorAccess(db,user,id);
  requireAccess(d.hospital_id && d.department_id);
  for(const [key,s] of sessions) if(!valid(s)) sessions.delete(key);
  if(sessions.size>=128) throw new HttpError(429,'Too many displays.');
  const key=randomBytes(32).toString('base64url');
  const expires=Math.min(Date.now()+8*3600000,Date.parse(today()+'T23:59:59.999+05:30'));
  const version=db.prepare('SELECT session_version FROM users WHERE id=?').get(user.id).session_version;
  const session={id:randomBytes(12).toString('hex'),doctor:id,hospital:d.hospital_id,
    department:d.department_id,location,expires,creator:user.id,version,role:user.role,scope:user.hospital_id};
  requireAccess(valid(session));
  sessions.set(hash(key),session);
  return {key,expires};
}
function valid(s){
  return s && s.expires>Date.now() && getDB().prepare(`SELECT 1 FROM users u,doctor_profiles dp
    JOIN hospitals h ON h.id=dp.hospital_id JOIN users du ON du.id=dp.user_id
    WHERE u.id=? AND u.role=? AND u.hospital_id IS ? AND u.session_version=? AND u.is_active=1
    AND NOT EXISTS (SELECT 1 FROM hospital_departments hd WHERE hd.hospital_id=dp.hospital_id
      AND hd.department_id=dp.department_id AND hd.is_active=0)
    AND dp.id=? AND dp.department_id=? AND dp.hospital_id=? AND h.is_active=1 AND du.is_active=1 AND dp.is_active=1`)
    .get(s.creator,s.role,s.scope,s.version,s.doctor,s.department,s.hospital);
}
function manage(user,doctor,id){
  requireDoctorAccess(getDB(),user,doctor);
  const list=[];
  for(const [key,s] of sessions){
    if(s.doctor!==doctor)continue;
    if(!valid(s)||s.id===id)sessions.delete(key);
    else list.push({id:s.id,room:s.location,expires:s.expires});
  }
  return list;
}
function resolve(req){
  const key=/^Display ([\w-]{43})$/.exec(req.headers.authorization||'')?.[1];
  const s=key && sessions.get(hash(key));
  if(!valid(s))throw new HttpError(403,'Pair this display again.');
  return s;
}
function snapshot(s){
  const db=getDB(),date=today(),params=[s.doctor,s.hospital,date];
  const labels=db.prepare('SELECT h.name hospital,d.name department FROM hospitals h,departments d WHERE h.id=? AND d.id=?').get(s.hospital,s.department);
  const state=estimate(db,s.doctor,date,-1,!!getQueuePause(db,...params)).state;
  const base='FROM opd_queue WHERE doctor_id=? AND hospital_id=? AND queue_date=? ';
  const active=db.prepare('SELECT token_number,called_at '+base+"AND status='IN_CONSULTATION' AND "+ACTIVE_QUEUE_APPOINTMENT).get(...params);
  const upcoming=db.prepare('SELECT token_number '+base+"AND status='WAITING' AND "+ACTIVE_QUEUE_APPOINTMENT+' ORDER BY '+QUEUE_ORDER+' LIMIT 4').all(...params);
  const recent=db.prepare('SELECT token_number '+base+"AND called_at IS NOT NULL AND status='COMPLETED' ORDER BY called_at DESC LIMIT 4").all(...params);
  const number=r=>/^[A-Za-z0-9_-]{1,20}-\d{3,8}$/.test(r?.token_number)?r.token_number:null;
  const current=number(active);
  return {...labels,room:s.location,state,date,expires:s.expires,current,
    call:current?{id:hash(s.id+current+active.called_at).slice(0,20),time:active.called_at}:null,
    recent:recent.map(number).filter(Boolean),upcoming:upcoming.map(number).filter(Boolean),updated_at:new Date().toISOString()};
}
module.exports={create,resolve,snapshot,manage};
