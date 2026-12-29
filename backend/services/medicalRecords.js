const {one,run,add,check,valid,conflict,num,str,day,today,scope,doctor,event,notice,page}=require('./careCore');
const categories={
 visits:["appointments a","a.id","a.status","a.created_at"],
 prescriptions:["appointments a JOIN prescriptions r ON r.appointment_id=a.id","r.id","coalesce((SELECT 'Amendment v'||version||' · '||correction FROM prescription_amendments WHERE rx=r.id ORDER BY version DESC LIMIT 1),r.diagnosis||' · '||r.medicines||' '||coalesce(r.notes,''))","r.created_at"],
 collections:["appointments a JOIN prescriptions r ON r.appointment_id=a.id JOIN rx_items i ON i.rx=r.id JOIN fills f ON f.item=i.id JOIN care_catalog c ON c.id=i.medicine","f.id","c.name||' × '||f.quantity","f.at"],
 tests:["appointments a JOIN lab_items i ON i.appointment=a.id JOIN care_catalog c ON c.id=i.test","i.id","c.name||' · '||i.status","i.at"],
 reports:["appointments a JOIN lab_items i ON i.appointment=a.id JOIN reports r ON r.item=i.id AND r.released IS NOT NULL JOIN care_catalog c ON c.id=i.test","r.id","c.name||' v'||r.version||CASE WHEN EXISTS(SELECT 1 FROM reports newer WHERE newer.item=i.id AND newer.version>r.version AND newer.released IS NOT NULL) THEN ' (superseded)' ELSE '' END","r.released"],
 referrals:["appointments a JOIN referrals r ON r.source_appointment_id=a.id AND r.patient_id=a.patient_id","r.id","r.notes","r.created_at"],
 plans:["appointments a JOIN plans p ON p.source=a.id","p.id","p.start||' · '||p.status||' · '||p.instructions","p.at"]
};
function grant(u,b){
 if(b.revoke){
  const row=one('SELECT * FROM grants WHERE id=? AND patient=? AND revoked IS NULL',num(b.revoke),u.id);check(row);
  run('UPDATE grants SET revoked=CURRENT_TIMESTAMP WHERE id=?',row.id);event(u,row.hospital,'revoked',row.id);return {id:row.id};
 }
 valid(Object.hasOwn(categories,b.category)&&day(b.expires)>=today());
 const d=one(`SELECT d.* FROM doctor_profiles d JOIN users u ON u.id=d.user_id WHERE d.id=? AND d.is_active AND u.is_active AND u.role='doctor'
 AND EXISTS(SELECT 1 FROM appointments a WHERE a.patient_id=? AND a.hospital_id=d.hospital_id AND a.family_member_id IS NULL)`,num(b.doctor),u.id);
 check(d);
 const id=add('INSERT INTO grants(patient,doctor,hospital,category,purpose,expires) VALUES(?,?,?,?,?,?)',u.id,d.id,d.hospital_id,b.category,str(b.purpose),b.expires);
 event(u,d.hospital_id,'granted',id);return {id};
}
function access(u,q,category){
 const patient=q.patient?num(Number(q.patient)):u.id;
 if(u.role==='patient'){check(patient===u.id);return [patient,null,null]}
 check(u.role==='doctor'&&q.patient);
 const h=scope(u),profile=one('SELECT id FROM doctor_profiles WHERE user_id=? AND hospital_id=? AND is_active=1',u.id,h);
 check(profile);
 const shared=one('SELECT id FROM grants WHERE patient=? AND hospital=? AND doctor=? AND category=? AND revoked IS NULL AND expires>=?',patient,h,profile.id,category,today());
 return [patient,h,shared?null:profile.id];
}
function timeline(u,q){
 const args=[],parts=[];
 for(const [key,[join,id,detail,at]] of Object.entries(categories)){
  if(q.category&&key!==q.category)continue;
  const [patient,h,d]=access(u,q,key);
  parts.push(`SELECT ${key==='reports'?'r.has_pdf':'NULL'} pdf,'${key}' category,${id} id,${detail} detail,datetime(${at}) at,a.id appointment,a.hospital_id,h.name hospital
   FROM ${join} JOIN hospitals h ON h.id=a.hospital_id WHERE a.patient_id=? AND a.family_member_id IS NULL
   AND (? IS NULL OR a.hospital_id=?) AND (? IS NULL OR (a.doctor_id=? AND a.status IN ('completed','in_consultation')))`);
  const hospital=h||(q.hospital?num(Number(q.hospital)):null);
  args.push(patient,hospital,hospital,d,d);
 }
 valid(parts.length);
 const dir=q.order==='oldest'?'ASC':'DESC';
 const result=page(`SELECT * FROM (${parts.join(' UNION ALL ')}) WHERE date(at,'+330 minutes') BETWEEN ? AND ? ORDER BY at ${dir},category,id ${dir}`,
 [...args,q.start?day(q.start):'0001-01-01',q.end?day(q.end):'9999-12-31'],q);
 event(u,u.hospital_id,'timeline',Number(q.patient)||u.id);return result;
}
function report(u,q){
 const [patient,h,d]=access(u,q,'reports');
 const r=one(`SELECT r.*,a.hospital_id,c.name,c.unit FROM reports r JOIN lab_items i ON i.id=r.item JOIN care_catalog c ON c.id=i.test
 JOIN appointments a ON a.id=i.appointment WHERE r.id=? AND r.released IS NOT NULL AND a.patient_id=? AND a.family_member_id IS NULL
 AND (? IS NULL OR a.hospital_id=?) AND (? IS NULL OR (a.doctor_id=? AND a.status IN ('completed','in_consultation')))
 AND NOT EXISTS(SELECT 1 FROM reports n WHERE n.item=i.id AND n.released IS NOT NULL AND n.version>r.version)`,num(Number(q.id)),patient,h,h,d,d);
 check(r);event(u,r.hospital_id,'download',r.id);
 if(q.format==='pdf')return require('./documents').load(r.id);
 return ['CareSync • Synthetic report',r.name,'Version '+r.version,r.released,r.result,r.unit,r.reference,r.notes].join('\n');
}
module.exports={grant,timeline,report};
