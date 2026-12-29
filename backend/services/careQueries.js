const {one,all,run,check,valid,num,scope,page,event,today}=require('./careCore');
function list(u,q){
 const kind=q.view,patient=u.role==='patient',doc=u.role==='doctor',admin=u.role==='admin',lab=u.role==='laboratory',ph=u.role==='pharmacist';
 if(kind==='grants'){
  check(patient);return page('SELECT * FROM grants WHERE patient=? ORDER BY id DESC',[u.id],q);
 }
 const h=patient?null:scope(u,q.hospital?Number(q.hospital):u.hospital_id);
 const condition=patient?'a.patient_id=?':doc?'a.hospital_id=? AND a.doctor_id IN (SELECT id FROM doctor_profiles WHERE user_id=? AND is_active=1)':'a.hospital_id=?';
 const args=patient?[u.id]:doc?[h,u.id]:[h];
 let sql;
 if(['medicine','test'].includes(kind)){
  check(admin||doc||ph&&kind==='medicine'||lab&&kind==='test');
  sql=`SELECT c.*,${admin||ph?"(SELECT coalesce(sum(stock),0) FROM batches WHERE medicine=c.id AND expires>date('now','+330 minutes') AND status='available' AND c.active=1)":"NULL"} usable FROM care_catalog c WHERE hospital=? AND kind=?`;
  args.splice(0,args.length,h,kind);
 }else if(kind==='batches'||kind==='movements'||kind==='transfers'){
  check(admin||ph);
  const base=' JOIN care_catalog c ON c.id=b.medicine ';
  if(kind==='batches')sql=`SELECT b.*,c.name,CASE WHEN expires<=date('now','+330 minutes') THEN 'expired' WHEN expires<=date('now','+330 minutes','+'||warning||' days') THEN 'expiring' ELSE '' END alert FROM batches b`+base+' WHERE hospital=?';
  if(kind==='movements')sql='SELECT m.*,b.lot,c.name FROM movements m JOIN batches b ON b.id=m.batch'+base+' WHERE hospital=?';
  if(kind==='transfers'){sql='SELECT t.*,b.lot,b.expires,c.name,c.strength,c.form,c.hospital FROM transfers t JOIN batches b ON b.id=t.batch'+base+' WHERE hospital=? OR destination=?';args.push(h)}
 }else if(kind==='audit'){
  check(admin);sql='SELECT id,actor,action,resource,at FROM care_events WHERE hospital=?';
 }else{
  const filter=' AND a.family_member_id IS NULL AND '+condition;
  if(kind==='collection'){
   check(patient||ph||doc);
   sql=`SELECT i.*,c.name,c.strength,c.form,c.unit,a.id appointment,h.name hospital,h.address,
    CASE WHEN filled=quantity THEN 'dispensed' WHEN cancelled THEN 'cancelled' WHEN filled>0 THEN 'partial' ELSE 'pending' END status
    FROM rx_items i JOIN care_catalog c ON c.id=i.medicine JOIN prescriptions r ON r.id=i.rx JOIN appointments a ON a.id=r.appointment_id JOIN hospitals h ON h.id=a.hospital_id WHERE c.hospital=a.hospital_id`+filter;
  }else if(kind==='lab'){
   check(patient||lab||doc);
   sql=`SELECT i.id,i.appointment,i.status,i.scheduled,i.at,i.group_id,c.name,c.category,c.unit,h.name hospital,a.department_id,
    (SELECT count(DISTINCT status) FROM lab_items j WHERE j.group_id=i.group_id) stages,
    ${lab||doc?'i.notes,s.id sample,':''}
    ${lab?'r.version,r.rejection,':''}
    ${lab&&u.verifier?'r.result,r.reference,r.reason correction,r.notes result_notes,':''}
    ${lab&&u.verifier?'CASE WHEN r.has_pdf THEN r.id END review_pdf,':''}
    (SELECT has_pdf FROM reports WHERE item=i.id AND released IS NOT NULL ORDER BY version DESC LIMIT 1) pdf,
    (SELECT max(id) FROM reports WHERE item=i.id AND released IS NOT NULL) report
    FROM lab_items i JOIN care_catalog c ON c.id=i.test JOIN appointments a ON a.id=i.appointment JOIN hospitals h ON h.id=a.hospital_id
    LEFT JOIN samples s ON s.item=i.id AND s.rejection IS NULL LEFT JOIN reports r ON r.id=(SELECT max(id) FROM reports WHERE item=i.id)
    WHERE c.hospital=a.hospital_id`+filter;
  }else{
   check(kind==='plans'&&(patient||doc));
   sql='SELECT p.*,a.doctor_id,h.name hospital,(SELECT max(id) FROM reports WHERE item=p.review AND released IS NOT NULL) report FROM plans p JOIN appointments a ON a.id=p.source JOIN hospitals h ON h.id=a.hospital_id WHERE 1=1'+filter;
  }
  event(u,h,'view '+kind,null);
 }
 const search=String(q.search||'').slice(0,80);
 const field=['audit','plans'].includes(kind)?'id':'name';
 const where=['(instr(lower('+field+'),lower(?)) OR id=?)'];args.push(search,search);
 for(const key of ['appointment','status','category','department_id'])if(q[key]&&kind==='lab'){where.push(key+'=?');args.push(String(q[key]))}
 if(q.date&&kind==='lab'){where.push("date(at,'+330 minutes')=?");args.push(String(q.date))}
 return page('SELECT * FROM ('+sql+') WHERE '+where.join(' AND ')+' ORDER BY id DESC',args,q);
}
function analytics(u,q){
 const h=scope(u,q.hospital?Number(q.hospital):u.hospital_id);
 const rows=all(`WITH m AS (SELECT c.id,c.threshold,coalesce(sum(CASE WHEN b.status='available' AND b.expires>date('now','+330 minutes') THEN stock ELSE 0 END),0) n FROM care_catalog c LEFT JOIN batches b ON b.medicine=c.id WHERE c.kind='medicine' AND c.active AND c.hospital=? GROUP BY c.id)
 SELECT 'Eligible stock' label,coalesce(sum(n),0) total FROM m
 UNION ALL SELECT 'Low stock',count(*) FROM m WHERE n<=threshold
 UNION ALL SELECT 'Expired units',coalesce(sum(stock),0) FROM batches JOIN care_catalog c ON medicine=c.id WHERE hospital=? AND expires<=date('now','+330 minutes')
 UNION ALL SELECT 'Expiring lots',count(*) FROM batches JOIN care_catalog c ON medicine=c.id WHERE hospital=? AND expires>date('now','+330 minutes') AND expires<=date('now','+330 minutes','+'||warning||' days')
 UNION ALL SELECT 'Medicine · '||CASE WHEN cancelled THEN 'cancelled' WHEN filled=quantity THEN 'complete' WHEN filled>0 THEN 'partial' ELSE 'pending' END,count(*) FROM rx_items JOIN care_catalog c ON medicine=c.id WHERE hospital=? GROUP BY 1
 UNION ALL SELECT 'Transfer · '||t.status,count(*) FROM transfers t JOIN batches b ON t.batch=b.id JOIN care_catalog c ON medicine=c.id WHERE hospital=? OR destination=? GROUP BY 1
 UNION ALL SELECT 'Laboratory · '||i.status,count(*) FROM lab_items i JOIN care_catalog c ON i.test=c.id WHERE hospital=? GROUP BY 1
 UNION ALL SELECT 'Report turnaround minutes',round(avg((julianday(r.released)-julianday(i.at))*1440),1) FROM reports r JOIN lab_items i ON i.id=r.item JOIN care_catalog c ON i.test=c.id WHERE hospital=? AND r.released IS NOT NULL
 UNION ALL SELECT 'Department '||a.department_id||' · '||p.status,count(*) FROM plans p JOIN appointments a ON a.id=p.source WHERE a.hospital_id=? GROUP BY 1
 UNION ALL SELECT action,count(*) FROM care_events WHERE hospital=? GROUP BY action`,...Array(10).fill(h));
 return {rows};
}
module.exports={list,analytics};
