const {signToken}=require('./testEnv');
const {run}=require('../../services/careCore');
const {randomUUID}=require('node:crypto');
function specialist(f,h,specialty,verifier=0){
 const id=f.user('staff',h);run('INSERT INTO care_staff VALUES(?,?,?)',id,specialty,verifier);
 return {id,role:specialty,hospital_id:h,verifier};
}
function send(f,u,path,body,key=randomUUID()){
 return f.request('POST','/care/'+path,{token:signToken(u.id),headers:{'Idempotency-Key':key},body});
}
module.exports={specialist,send,signToken};
