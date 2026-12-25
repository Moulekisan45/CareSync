const {directory}=require('./directory');
const {getDB}=require('../db/database');
const {getDoctorScheduleForDate}=require('./schedulingService');
const {getQueuePause,ACTIVE_QUEUE_APPOINTMENT}=require('./opdQueueService');
const {estimate}=require('./waitEstimate');
const {specialties}=require('../utils/specialties');
const {HttpError}=require('../middleware/errors');
const {getHospitalTodayDateStr:today,isCalendarDate,timeStringToMinutes:mins}=require('../utils/time');

const defaults={early:35,wait:25,distance:25,capacity:15};
function distance(a,b){
  const rad=Math.PI/180;
  const half=d=>Math.sin(d*rad/2)**2;
  return 12742*Math.asin(Math.sqrt(Math.min(1,half(a.lat-b.lat)+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*half(a.lon-b.lon))));
}
function rank(rows,sort='recommended',weights=defaults){
  const keys=Object.keys(defaults);
  if(!['recommended','early','distance','wait'].includes(sort)||!weights||Object.keys(weights).length!==keys.length ||
    !keys.every(k=>Number.isFinite(weights[k]) && weights[k]>=0 && weights[k]<=100) ||
    !keys.some(k=>weights[k]>0)) throw new HttpError(400,'Invalid ranking preferences.');
  const score=new Map(rows.map(r=>[r,0]));
  for(const k of keys){
    const known=rows.map(r=>r[k]).filter(Number.isFinite);
    if(!known.length) continue;
    const lo=Math.min(...known),hi=Math.max(...known);
    for(const row of rows){
      if(!Number.isFinite(row[k]))continue;
      const normalized=hi===lo?1:(k==='capacity'?row[k]-lo:hi-row[k])/(hi-lo);
      score.set(row,score.get(row)+weights[k]*normalized);
    }
  }
  return rows.sort((a,b)=>(sort==='recommended'?0:(a[sort]??Infinity)-(b[sort]??Infinity)) ||
    score.get(b)-score.get(a)||a.early-b.early||a.id-b.id);
}

function suggest(body){
  const {specialty,date,time,district='',origin,maxKm,free=false,sort,weights}=body||{};
  if(typeof date!=='string'||!specialties.some(([name])=>name===specialty)||!isCalendarDate(date)||date<today()||
    (time!=null && time!=='' && (typeof time!=='string'||mins(time)===null))||typeof district!=='string'||district.length>80||typeof free!=='boolean'||
    (origin!=null && (!Number.isFinite(origin.lat)||!Number.isFinite(origin.lon)||Math.abs(origin.lat)>90||Math.abs(origin.lon)>180))||
    (maxKm!=null && (!origin||!Number.isFinite(maxKm)||maxKm<=0||maxKm>20000)))
    throw new HttpError(400,'Check the date, specialty and location.');
  const db=getDB(),groups=new Map();
  const coords=new Map(db.prepare('SELECT * FROM demo_locations').all().map(c=>[c.hospital_id,c]));
  const current=date===today(),cutoff=current?Math.floor((Date.now()/60000+330)%1440)+1:0;
  for(const d of directory({specialty,date,district},true)){
    if(!d.hospital_id || !d.department_id || (free && d.consultation_fee>0))continue;
    const point=coords.get(d.hospital_id);
    const km=origin && point?distance(origin,point):null;
    if(maxKm!=null && (km===null||km>maxKm))continue;
    const schedule=getDoctorScheduleForDate(d.id,date);
    const quota=schedule.capacity?.remaining.online;
    if(!quota)continue;
    const slots=schedule.slots.filter(s=>s.available && s.start_minute>=cutoff && (!time||s.start_minute===mins(time)));
    if(!slots.length)continue;
    const early=slots[0].start_minute;
    const old=groups.get(d.hospital_id);
    const capacity=(old?.capacity||0)+Math.min(slots.length,quota);
    if(old && (old.early<early || (old.early===early && old.doctor_id<d.id))){old.capacity=capacity;continue;}
    groups.set(d.hospital_id,{id:d.hospital_id,name:d.hospital_name,address:d.hospital_address,doctor_id:d.id,
      doctor:d.name,fee:d.consultation_fee,early,time:slots[0].time,capacity,distance:km===null?null:Math.round(km*10)/10,wait:null});
  }
  for(const row of groups.values()){
    if(!current)continue;
    const n=db.prepare("SELECT COUNT(*) n FROM opd_queue WHERE doctor_id=? AND hospital_id=? AND queue_date=? AND status='WAITING' AND "+ACTIVE_QUEUE_APPOINTMENT).get(row.doctor_id,row.id,date).n;
    row.wait=estimate(db,row.doctor_id,date,n,!!getQueuePause(db,row.doctor_id,row.id,date)).estimate?.minutes??null;
  }
  return rank([...groups.values()],sort,weights);
}
module.exports={suggest,rank,distance};
