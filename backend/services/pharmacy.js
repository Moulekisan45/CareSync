const {one,run,add,check,valid,conflict,num,str,day,today,scope,doctor,event,notice}=require('./careCore');
function catalog(u,b){
 const h=scope(u,b.hospital),med=b.kind==='medicine';
 valid(med||b.kind==='test');
 const id=add(`INSERT INTO care_catalog(hospital,kind,name,generic,strength,form,unit,category,sample,minutes,fee,threshold,warning)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,h,b.kind,str(b.name),b.generic?str(b.generic):null,med?str(b.strength):null,med?str(b.form):null,
 str(b.unit),med?null:str(b.category),med?null:str(b.sample),med?null:num(b.minutes),med?null:num(b.fee??0,0),num(b.threshold??10,0),num(b.warning??30,0));
 event(u,h,'catalog created',id);return {id};
}
function configure(u,b){
 const c=one('SELECT * FROM care_catalog WHERE id=?',num(b.id));check(c);scope(u,c.hospital);
 valid(typeof b.active==='boolean');
 run('UPDATE care_catalog SET active=?,threshold=?,warning=? WHERE id=?',+b.active,num(b.threshold??c.threshold,0),num(b.warning??c.warning,0),c.id);
 event(u,c.hospital,'catalog updated',c.id);return {id:c.id};
}
function med(u,id){
 const m=one("SELECT * FROM care_catalog WHERE id=? AND kind='medicine' AND active=1",num(id));check(m);scope(u,m.hospital);return m;
}
function move(u,id,delta,reason,fill=null,transfer=null){
 conflict(one('SELECT stock FROM batches WHERE id=?',id).stock+delta>=0);
 add('INSERT INTO movements(batch,delta,reason,operator,fill,transfer) VALUES(?,?,?,?,?,?)',id,delta,reason,u.id,fill,transfer);
}
function receive(u,b,transfer=null){
 const m=med(u,b.medicine);
 const id=add('INSERT INTO batches(medicine,lot,expires,received,operator) VALUES(?,?,?,?,?)',m.id,str(b.lot),day(b.expires),num(b.quantity),u.id);
 move(u,id,b.quantity,'receipt',null,transfer);return {id};
}
function batch(u,id){
 const b=one('SELECT b.*,c.hospital FROM batches b JOIN care_catalog c ON c.id=b.medicine WHERE b.id=?',num(id));
 check(b);scope(u,b.hospital);return b;
}
function adjust(u,b){
 const row=batch(u,b.id),delta=b.delta??0;
 num(Math.abs(delta),0);valid(delta||b.status);
 if(b.status){
  valid(['quarantine','recalled','expired'].includes(b.status)&&row.status==='available');
  run('UPDATE batches SET status=? WHERE id=?',b.status,row.id);
 }
 move(u,row.id,delta,(b.status||'correction')+': '+str(b.reason));return {id:row.id};
}
function attach(u,appointment,rx,lines){
 const a=doctor(u,appointment);
 valid(Array.isArray(lines)&&lines.length&&lines.length<=30);
 for(const l of lines){
  valid(l?.medicine);
  const m=med(u,l.medicine);
  add('INSERT INTO rx_items(rx,medicine,quantity,instructions) VALUES(?,?,?,?)',rx,m.id,num(l.quantity),str(l.instructions,1000));
 }
 event(u,a.hospital_id,'pharmacy requested',rx);notice(a.patient_id,'collection',rx);
}
function cancel(u,b){
 const a=doctor(u,b.appointment);
 conflict(run('UPDATE rx_items SET cancelled=1 WHERE id=? AND cancelled=0 AND filled<quantity AND rx IN (SELECT id FROM prescriptions WHERE appointment_id=?)',num(b.id),a.id).changes);
 event(u,a.hospital_id,'cancel remainder',b.id,str(b.reason));return {id:b.id};
}
function allocate(u,b,confirm=false){
 const l=one(`SELECT i.*,a.patient_id FROM rx_items i JOIN prescriptions r ON r.id=i.rx JOIN appointments a ON a.id=r.appointment_id
 WHERE i.id=? AND a.hospital_id=? AND a.status IN ('in_consultation','completed') AND a.family_member_id IS NULL`,num(b.id),scope(u));
 check(l);med(u,l.medicine);
 let need=num(b.quantity);conflict(!l.cancelled&&need<=l.quantity-l.filled);
 const allocation=[];
 for(const row of require('../db/database').getDB().prepare(`SELECT id,lot,stock,expires FROM batches
 WHERE medicine=? AND stock>0 AND status='available' AND expires>? ORDER BY expires,id`).iterate(l.medicine,today())){
  const quantity=Math.min(need,row.stock);
  allocation.push({filled:l.filled,id:row.id,lot:row.lot,expires:row.expires,quantity});
  need-=quantity;if(!need)break;
 }
 check(!need,409,'Insufficient eligible stock. Review the requested quantity.');
 if(!confirm)return {allocation};
 conflict(b.confirm===true&&JSON.stringify(b.allocation)===JSON.stringify(allocation));
 conflict(run('UPDATE rx_items SET filled=filled+? WHERE id=? AND filled+?<=quantity AND cancelled=0',b.quantity,l.id,b.quantity).changes);
 const id=add('INSERT INTO fills(item,quantity,operator) VALUES(?,?,?)',l.id,b.quantity,u.id);
 for(const part of allocation)move(u,part.id,-part.quantity,'dispensed',id);
 event(u,u.hospital_id,'dispensed',id);notice(l.patient_id,'dispensed',id);
 return {id,remaining:l.quantity-l.filled-b.quantity};
}
function transfer(u,b){
 if(b.action==='request'){
  const row=batch(u,b.batch);
  check(num(b.destination)!==row.hospital&&one('SELECT id FROM hospitals WHERE id=? AND is_active=1',b.destination));
  const id=add('INSERT INTO transfers(batch,destination,quantity) VALUES(?,?,?)',row.id,b.destination,num(b.quantity));
  event(u,row.hospital,'requested',id);return {id};
 }
 const t=one(`SELECT t.*,b.lot,b.expires,b.status state,c.hospital,c.name,c.strength,c.form,c.unit FROM transfers t JOIN batches b ON b.id=t.batch JOIN care_catalog c ON c.id=b.medicine WHERE t.id=?`,num(b.id));
 check(t);
 const h=scope(u,['approve','reject','receive'].includes(b.action)?t.destination:t.hospital);
 const next={approve:'approved',reject:'rejected',dispatch:'dispatched',receive:'received',cancel:'cancelled'}[b.action];
 conflict(typeof next==='string'&&({requested:['approved','rejected','cancelled'],approved:['dispatched','cancelled'],dispatched:['received']}[t.status]||[]).includes(next));
 if(next==='dispatched'||next==='received')conflict(t.expires>today()&&t.state==='available');
 if(next==='dispatched')med(u,batch(u,t.batch).medicine);
 if(next==='dispatched')move(u,t.batch,-t.quantity,'dispatch',null,t.id);
 if(next==='received'){
  const m=med(u,b.medicine);
  valid(['name','strength','form','unit'].every(k=>m[k]===t[k]));
  const dest=one('SELECT * FROM batches WHERE medicine=? AND lot=?',m.id,t.lot);
  if(dest){conflict(dest.status==='available'&&dest.expires===t.expires);move(u,dest.id,t.quantity,'receipt',null,t.id)}
  else receive(u,{...t,medicine:m.id},t.id);
 }
 run('UPDATE transfers SET status=? WHERE id=?',next,t.id);event(u,h,next,t.id);return {id:t.id,status:next};
}
module.exports={catalog,configure,receive,adjust,attach,cancel,allocate,transfer};
