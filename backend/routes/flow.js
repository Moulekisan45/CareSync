const router=require('express').Router();
const {getDB}=require('../db/database');
const {authenticateToken:auth,authorizeRole,requireDoctorAccess,requireAccess,readIdentity}=require('../middleware/auth');
const {createRateLimiter}=require('../middleware/rateLimit');
const {stream}=require('../services/flowStream');
const {getHospitalTodayDateStr:today}=require('../utils/time');
const {getLiveQueueStatus}=require('../services/opdQueueService');
const limit=(keyPrefix,max)=>createRateLimiter({keyPrefix,max,windowMs:60000});
const desk=authorizeRole('staff','admin');
const patient=authorizeRole('patient');
router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});

router.get('/live/:doctor',auth,limit('stream',40),(req,res)=>{
  const db=getDB(), doctor=Number(req.params.doctor), date=today();
  const appointment=Number(req.query.appointment_id);
  const role=req.user.role;
  const clinic=db.prepare('SELECT hospital_id,department_id FROM doctor_profiles WHERE id=? AND is_active=1').get(doctor);
  requireAccess(!!clinic);
  function permitted(){
    const user=readIdentity(req);
    if(!user || user.role!==role || user.hospital_id!==req.user.hospital_id) return false;
    if(!db.prepare('SELECT 1 FROM doctor_profiles WHERE id=? AND hospital_id IS ? AND department_id IS ? AND is_active=1')
      .get(doctor,clinic.hospital_id,clinic.department_id))return false;
    if(role==='patient') return Number.isSafeInteger(appointment) && !!db.prepare(`
      SELECT 1 FROM appointments a JOIN doctor_profiles d ON d.id=a.doctor_id
      WHERE a.id=? AND patient_id=? AND doctor_id=? AND appointment_date=? AND a.hospital_id=d.hospital_id
      AND a.status IN ('pending','confirmed','checked_in','in_consultation')`).get(appointment,user.id,doctor,date);
    requireDoctorAccess(db,user,doctor);
    if(role==='doctor' && user.hospital_id!=null && user.hospital_id!==clinic.hospital_id)return false;
    return true;
  }
  requireAccess(permitted());
  stream(res,{doctor,date,key:'user'+req.user.id},permitted,()=>{
    if(role!=='patient') return {doctor_id:doctor,hospital_id:clinic.hospital_id,date};
    const q=getLiveQueueStatus(doctor,date,req.user.id,appointment);
    const {doctor_name,currently_serving_token,waiting_count,queue_paused,my_status}=q;
    return {doctor_name,currently_serving_token,waiting_count,queue_paused,my_status};
  });
});
const {issue,scan}=require('../services/arrivalPass');
router.post('/passes/:id',auth,patient,limit('pass',12),(req,res)=>res.json(issue(Number(req.params.id),req.user)));
router.delete('/passes/:id',auth,patient,limit('revoke',30),(req,res)=>res.json(issue(Number(req.params.id),req.user,true)));
router.post('/scan',auth,desk,limit('scan',300),(req,res)=>{
  const result=scan(req.body?.code,req.user,req.body?.confirm===true);
  res.status(result.already_checked_in===false?201:200).json(result);
});
const wall=require('../services/wallDisplay');
router.post('/displays',auth,desk,limit('pair',12),(req,res)=>res.status(201).json(wall.create(req.user,req.body?.doctor_id,req.body?.room)));
router.get('/displays/:doctor',auth,desk,(req,res)=>res.json(wall.manage(req.user,Number(req.params.doctor))));
router.delete('/displays/:doctor/:id',auth,desk,(req,res)=>res.json(wall.manage(req.user,Number(req.params.doctor),req.params.id)));
router.get('/screen',limit('wall',300),(req,res)=>res.json(wall.snapshot(wall.resolve(req))));
router.get('/screen/events',limit('wall-events',180),(req,res)=>{
  const s=wall.resolve(req);
  stream(res,{doctor:s.doctor,date:today(),key:s.id},()=>wall.resolve(req)===s,()=>wall.snapshot(s));
});
const {suggest}=require('../services/hospitalSuggestions');
router.post('/suggestions',auth,patient,limit('suggestions',30),(req,res)=>res.json(suggest(req.body)));
module.exports=router;
