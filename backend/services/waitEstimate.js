const { getDayAbbrev, timeStringToMinutes: minutes, minutesToTime24 } = require('../utils/time');
const { getHospitalScheduleWindow } = require('./hospitalService');
const { getActiveLeaveForDate, getDoctorBreaksForDay, getHolidayForDate } = require('./schedulingService');
const { clampAndMergeBreaks } = require('../utils/scheduling');

function median(values) {
  const a = [...values].sort((x,y) => x-y);
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2;
}

// Historical fallback is retained for offline comparisons only.
function duration(db, doc, now) {
  for (const key of ['doctor_id', 'department_id']) {
    const rows = db.prepare(`SELECT actual_start_at, actual_end_at FROM appointments
      WHERE hospital_id IS ? AND ${key}=? AND status='completed'
      AND actual_end_at BETWEEN ? AND ? ORDER BY actual_end_at DESC LIMIT 60`)
      .all(doc.hospital_id, key === 'doctor_id' ? doc.id : doc.department_id,
        new Date(now-28*86400000).toISOString(), new Date(now).toISOString());
    const valid = rows.filter(r => Date.parse(r.actual_end_at) <= now)
      .map(r => (Date.parse(r.actual_end_at)-Date.parse(r.actual_start_at))/60000)
      .filter(n => n>=2 && n<=120);
    if (valid.length >= 5) return { typical: median(valid), basis: key.split('_')[0] };
  }
  return { typical: doc.consultation_duration_mins, basis: 'configured' };
}

function project({typical, basis, ahead, elapsed=null, now, close, breaks=[], delay=0, buffer=0}) {
  if (!(typical>0) || ahead<0 || (elapsed!==null && !(elapsed>=0 && elapsed<=180))) return null;
  const remaining = elapsed===null ? 0 : Math.max(3, typical-elapsed)+buffer;
  const work = remaining + ahead*(typical+buffer);
  const margin = Math.max(5, Math.ceil(work*(basis==='configured' ? .45 : .3)));
  function finish(length,floor=now+delay) {
    let end = now+Math.max(0,length);
    for (const [a,b] of breaks) if (b>now && end>=a) end+=b-Math.max(a,now);
    // A delayed appointment can land inside a break even if the work finishes earlier.
    end=Math.ceil(Math.max(end,floor));
    for(const [a,b] of breaks) if(end>=a && end<b) end=b;
    return end;
  }
  const start=finish(work);
  if (start>=close) return null;
  return { min:finish(work-margin)-now, max:Math.min(close,finish(work+margin,start+5))-now,
    start:minutesToTime24(start), minutes:start-now, basis };
}

function configured(doc) {
  return { typical: doc.consultation_duration_mins, basis: 'configured' };
}

// The optional strategy is for controlled comparisons. No API input selects it.
function estimate(db, doctorId, date, ahead, paused, now=Date.now(), delay=0, strategy=null) {
  const local = new Date(now+330*60000).toISOString();
  const minute = minutes(local.slice(11,16));
  const result = { updated_at:new Date(now).toISOString(), state:'unavailable', estimate:null };
  if(date!==local.slice(0,10)) return result;
  if(paused) return {...result,state:'paused'};
  const doc=db.prepare('SELECT dp.* FROM doctor_profiles dp JOIN users u ON u.id=dp.user_id WHERE dp.id=? AND dp.is_active=1 AND u.is_active=1').get(doctorId);
  const day=getDayAbbrev(date);
  if(!doc || getActiveLeaveForDate(db,doctorId,date)) return result;
  const window=getHospitalScheduleWindow(db,doc,day);
  if(!window || !doc.available_days.split(',').map(s=>s.trim()).includes(day) ||
    getHolidayForDate(db,date,doc.department_id,doc.hospital_id)) return {...result,state:'closed'};
  const open=Math.max(window.start,minutes(doc.start_time)), close=Math.min(window.end,minutes(doc.end_time));
  if(minute<open || minute>=close) return {...result,state:'closed'};
  const breaks=clampAndMergeBreaks(getDoctorBreaksForDay(db,doctorId,day),open,close).mergedBreaks;
  result.state=breaks.some(([a,b])=>a<=minute && minute<b)?'break':'open';
  if(ahead<0) return result;
  const active=db.prepare(`SELECT actual_start_at AS started FROM appointments WHERE doctor_id=? AND hospital_id IS ?
    AND appointment_date=? AND status='in_consultation' UNION ALL SELECT called_at FROM opd_queue
    WHERE doctor_id=? AND hospital_id IS ? AND queue_date=? AND status='IN_CONSULTATION' AND appointment_id IS NULL`)
    .get(doctorId,doc.hospital_id,date,doctorId,doc.hospital_id,date);
  const elapsed=active?(now-Date.parse(active.started))/60000:null;
  const model=strategy ? strategy(db,doc,now) : configured(doc);
  result.estimate=project({...model,ahead,elapsed,now:minute,close,breaks,delay,buffer:doc.buffer_mins||0});
  if(!result.estimate && result.state==='open') result.state='uncertain';
  return result;
}
module.exports={estimate,project,median,duration};
