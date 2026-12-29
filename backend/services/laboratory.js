const {randomUUID}=require('node:crypto');
const {one,run,add,check,valid,conflict,num,str,day,scope,doctor,event,notice}=require('./careCore');
function order(u,b){
 const a=doctor(u,b.appointment),group=randomUUID();
 valid(Array.isArray(b.tests)&&b.tests.length&&b.tests.length<=20&&new Set(b.tests).size===b.tests.length);
 const ids=b.tests.map(test=>{
  check(one("SELECT id FROM care_catalog WHERE kind='test' AND hospital=? AND id=? AND active=1",a.hospital_id,num(test)));
  const id=add('INSERT INTO lab_items(appointment,group_id,test,notes) VALUES(?,?,?,?)',a.id,group,test,b.notes?str(b.notes,1000):null);
  event(u,a.hospital_id,'lab requested',id);return id;
 });
 return {ids};
}
const transitions={
 requested:['scheduled','collected','cancelled'],scheduled:['collected','cancelled'],
 collected:['processing','rejected'],rejected:['collected','cancelled'],processing:['submitted','rejected'],
 submitted:['verified','processing'],verified:['released','processing'],released:['submitted']
};
function advance(u,b){
 const row=one(`SELECT i.*,a.patient_id,a.hospital_id FROM lab_items i JOIN appointments a ON a.id=i.appointment WHERE i.id=? AND a.family_member_id IS NULL`,num(b.id));
 check(row);const h=scope(u,row.hospital_id),from=row.status,to=b.status;
 if(to==='cancelled')doctor(u,row.appointment);
 else check(u.role==='laboratory');
 conflict(transitions[from]?.includes(to)&&b.from===from);
 let reason=null,sample;
 if(to==='scheduled')run('UPDATE lab_items SET scheduled=? WHERE id=?',day(b.date),row.id);
 if(to==='collected'){
  sample=randomUUID();
  run('INSERT INTO samples(id,item,collector) VALUES(?,?,?)',sample,row.id,u.id);
 }
 if(['collected','processing'].includes(from)){
  check(one('SELECT id FROM samples WHERE item=? AND id=? AND rejection IS NULL',row.id,str(b.sample)));
  if(to==='rejected'){
   reason=str(b.reason);run('UPDATE samples SET rejection=? WHERE id=?',reason,b.sample);
  }
 }
 valid(b.pdf===undefined||to==='submitted');
 const prior=one('SELECT * FROM reports WHERE item=? ORDER BY version DESC LIMIT 1',row.id);
 if(to==='submitted'){
  if(from==='released'){reason=str(b.reason);conflict(prior.version===b.version)}
  else if(prior?.rejection)reason=prior.rejection;
  const documents=require('./documents');
  const bytes=b.pdf===undefined?null:documents.validatePDF(b.pdf);
  const report=add('INSERT INTO reports(item,version,result,reference,notes,reason,author,has_pdf) VALUES(?,?,?,?,?,?,?,?)',
   row.id,(prior?.version||0)+1,str(b.result,8000),b.reference?str(b.reference):null,b.notes?str(b.notes,1000):null,reason,u.id,Number(!!bytes));
  if(bytes)documents.store(report,bytes);
 }
 if(['submitted','verified'].includes(from)){
  if(prior?.has_pdf && to!=='processing')require('./documents').load(prior.id);
  check(u.verifier===1&&prior.author!==u.id);conflict(prior.version===b.version&&!prior.released&&!prior.rejection);
  if(to==='processing'){
   reason=str(b.reason);run('UPDATE reports SET rejection=? WHERE id=?',reason,prior.id);
  }else if(to==='verified'){
   run('UPDATE reports SET verified_by=?,verified_at=CURRENT_TIMESTAMP WHERE id=?',u.id,prior.id);
  }else{
   check(prior.verified_by);run('UPDATE reports SET released=CURRENT_TIMESTAMP WHERE id=?',prior.id);
   notice(row.patient_id,'report',prior.id);
  }
 }
 conflict(run('UPDATE lab_items SET status=? WHERE id=? AND status=?',to,row.id,from).changes);
 event(u,h,'lab:'+from+'>'+to,row.id,reason);return {id:row.id,status:to,sample};
}
module.exports={order,advance};
