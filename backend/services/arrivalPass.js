const {randomBytes,createHash}=require('node:crypto');
const {getDB}=require('../db/database');
const {HttpError}=require('../middleware/errors');
const {getHospitalTodayDateStr:today}=require('../utils/time');
const {hasHospitalAccess}=require('../middleware/auth');
const {checkInWithinTransaction}=require('./opdQueueService');

const digest=value=>createHash('sha256').update(value).digest('hex');
function deny(){ throw new HttpError(403,'This code cannot be used at this desk.'); }

function issue(id,user,revoke=false) {
  const db=getDB();
  return db.transaction(()=>{
    const a=db.prepare('SELECT * FROM appointments WHERE id=? AND patient_id=?').get(id,user.id);
    if(!a || !a.hospital_id) deny();
    db.prepare('DELETE FROM arrival_pass WHERE appointment_id=?').run(id);
    if(revoke) return {revoked:true};
    if(a.status!=='confirmed' || a.appointment_date<today()) throw new HttpError(409,'A confirmed visit is required.');
    const code=randomBytes(32).toString('base64url');
    const expires=Math.min(Date.now()+15*60000,Date.parse(a.appointment_date+'T23:59:59.999+05:30'));
    db.prepare('INSERT INTO arrival_pass VALUES (?,?,?,?,?,?,?,?,NULL)')
      .run(id,digest(code),a.hospital_id,a.doctor_id,a.appointment_date,a.time_slot,user.id,expires);
    return {code,expires};
  })();
}

function scan(code,user,confirm) {
  if(typeof code!=='string'|| !/^[A-Za-z0-9_-]{43}$/.test(code)) deny();
  const db=getDB();
  return db.transaction(()=>{
    const pass=db.prepare(`SELECT p.*,a.status,a.payment_mode,a.payment_status,h.name hospital,d.name department
      FROM arrival_pass p JOIN appointments a ON a.id=p.appointment_id AND a.patient_id=p.patient_id
      AND a.doctor_id=p.doctor_id AND a.appointment_date=p.visit_date AND a.time_slot=p.visit_time
      AND a.hospital_id=p.hospital_id JOIN hospitals h ON h.id=p.hospital_id AND h.is_active=1
      JOIN doctor_profiles dp ON dp.id=a.doctor_id AND dp.hospital_id=h.id AND dp.is_active=1
      JOIN users du ON du.id=dp.user_id AND du.is_active=1
      JOIN users pu ON pu.id=p.patient_id AND pu.is_active=1
      LEFT JOIN departments d ON d.id=dp.department_id WHERE p.digest=?`).get(digest(code));
    if(!pass || !hasHospitalAccess(user,pass.hospital_id) || pass.expires<=Date.now() ||
       pass.visit_date!==today() || !['confirmed','checked_in','in_consultation'].includes(pass.status)) deny();
    if(pass.payment_mode==='ONLINE' && !['PAID','WAIVED'].includes(pass.payment_status))
      throw new HttpError(409,'Online payment is incomplete.');
    if(!confirm) return {hospital:pass.hospital,department:pass.department,date:pass.visit_date,time:pass.visit_time};
    if(pass.used && pass.status==='confirmed') deny();
    const result=checkInWithinTransaction(db,pass.appointment_id,user);
    if(result.error) throw new HttpError(409,'Unable to confirm arrival.');
    db.prepare('UPDATE arrival_pass SET used=COALESCE(used,?) WHERE appointment_id=?').run(Date.now(),pass.appointment_id);
    return {number:result.queue_entry.token_number,already_checked_in:!!result.already_checked_in};
  })();
}
module.exports={issue,scan};
