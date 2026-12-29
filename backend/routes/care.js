const router=require('express').Router();
const {getDB}=require('../db/database');
const {authenticateToken:auth,authorizeRole:roles}=require('../middleware/auth');
const {one,check,valid,event,str,run}=require('../services/careCore');
const {createHash}=require('node:crypto');
const p=require('../services/pharmacy'),lab=require('../services/laboratory'),r=require('../services/medicalRecords');
const q=require('../services/careQueries');
router.use(auth,require('../middleware/rateLimit').createRateLimiter({keyPrefix:'care',max:240}),(_req,res,next)=>{res.set('Cache-Control','no-store');next()});
router.get('/list',(req,res)=>res.json(q.list(req.user,req.query)));
router.get('/analytics',roles('admin'),(req,res)=>res.json(q.analytics(req.user,req.query)));
router.get('/timeline',roles('doctor','patient'),(req,res)=>res.json(getDB().transaction(()=>r.timeline(req.user,req.query))()));
const docs=require('../services/documents');
function pdf(res,bytes){
 res.set({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="synthetic-report.pdf"','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}).send(bytes);
}
router.get('/review',roles('laboratory'),(req,res)=>pdf(res,getDB().transaction(()=>docs.review(req.user,req.query.id))()));
router.get('/report',roles('doctor','patient'),(req,res)=>{
 const text=getDB().transaction(()=>r.report(req.user,req.query))();
 if(Buffer.isBuffer(text))return pdf(res,text);
 res.attachment('verified-report.txt').type('text/plain').send(text);
});
function action(path,role,fn){
 router.post('/'+path,roles(role),(req,res)=>{
  const u=req.user,b=req.body;
  valid(b&&typeof b==='object'&&!Array.isArray(b));
  const key=str(req.get('Idempotency-Key'),100);
  const digest=createHash('sha256').update(path+JSON.stringify(b)).digest('hex');
  try{
   const receipt=getDB().transaction(()=>{
    const prev=one('SELECT * FROM care_requests WHERE actor=? AND request_key=?',u.id,key);
    if(prev){
     check(prev.fingerprint===digest,409,'Request key already used.');
     return JSON.parse(prev.receipt);
    }
    const result=fn(u,b);
    if(path!=='preview')run('INSERT INTO care_requests VALUES(?,?,?,?)',u.id,key,digest,JSON.stringify(result));
    return result;
   })();
   res.json(receipt);
  }catch(e){
   if(e.errcode===2067) return res.status(409).json({error:'A matching record already exists.'});
   throw e;
  }
 });
}
action('catalog','admin',p.catalog);
action('configure','admin',p.configure);
action('receive','pharmacist',p.receive);
action('adjust','pharmacist',p.adjust);
action('transfer','pharmacist',p.transfer);
action('preview','pharmacist',p.allocate);
action('dispense','pharmacist',(u,b)=>p.allocate(u,b,true));
action('cancel','doctor',p.cancel);
action('order','doctor',lab.order);
action('advance','laboratory',lab.advance);
action('withdraw','doctor',(u,b)=>lab.advance(u,{...b,status:'cancelled'}));
action('preference','patient',require('../services/followCare').preference);
action('share','patient',r.grant);
action('amend','doctor',docs.amend);
action('plan','doctor',require('../services/followCare').plan);
router.use((err,req,res,next)=>{
 if(req.user&&err.status===403)event(req.user,req.user.hospital_id,'denied',null);
 next(err);
});
module.exports=router;
