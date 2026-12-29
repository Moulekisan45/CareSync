const {randomUUID,createHash}=require('node:crypto');
const {one,run,add,check,valid,conflict,num,str,doctor,scope,event}=require('./careCore');
const hash=b=>createHash('sha256').update(b).digest('hex');
function validatePDF(pdf){
 valid(pdf&&typeof pdf.name==='string'&&/^[A-Za-z0-9 _-]{1,90}\.pdf$/i.test(pdf.name)&&pdf.type==='application/pdf'&&typeof pdf.data==='string');
 const limit=Number(process.env.CARESYNC_PDF_BYTES??61440);
 const bytes=Buffer.from(pdf.data,'base64');
 check(Number.isSafeInteger(limit)&&limit>0&&bytes.length<=Math.min(61440,limit),413,'PDF exceeds the upload limit.');
 valid(bytes.toString('base64')===pdf.data);
 // Restricted static, uncompressed PDF subset. Never interpret streams or execute content.
 const s=bytes.toString('latin1'),tail=/startxref\s+(\d+)\s+%%EOF\s*$/.exec(s);
 valid(/^%PDF-1\.[0-7][\r\n]/.test(s)&&tail&&s.startsWith('xref',Number(tail[1]))&&
 /\/Type\s*\/Catalog\b/.test(s)&&/\/Type\s*\/Page\b/.test(s)&&/trailer\s*<<[^>]*\/Root\s+\d+\s+0\s+R/.test(s)&&
 !/#|\x00|\/(?:JS|JavaScript|AA|A|OpenAction|Launch|EmbeddedFile|Filespec|RichMedia|AcroForm|XFA|URI|Encrypt|Filter|ObjStm|Annots|Prev)\b/i.test(s));
 return bytes;
}
function store(report,bytes){
 run('INSERT INTO report_files VALUES(?,?,?,?)',randomUUID(),report,bytes,hash(bytes));
}
function load(id){
 const file=one('SELECT bytes,digest FROM report_files WHERE report=?',id);
 check(file&&hash(file.bytes)===file.digest,404,'Document unavailable.');
 return Buffer.from(file.bytes);
}
function review(u,id){
 const r=one(`SELECT r.author,c.hospital FROM reports r JOIN lab_items i ON i.id=r.item JOIN care_catalog c ON c.id=i.test
 WHERE r.id=? AND i.status IN ('submitted','verified') AND r.version=(SELECT max(version) FROM reports WHERE item=i.id)`,num(Number(id)));
 check(r&&u.verifier===1&&u.id!==r.author);scope(u,r.hospital);
 event(u,r.hospital,'document review',Number(id));return load(Number(id));
}
function amend(u,b){
 const a=doctor(u,b.appointment);
 const rx=one('SELECT id FROM prescriptions WHERE appointment_id=?',a.id);check(rx);
 const version=one('SELECT coalesce(max(version),1) n FROM prescription_amendments WHERE rx=?',rx.id).n;
 conflict(version===num(b.version));
 const id=add('INSERT INTO prescription_amendments(rx,version,author,reason,correction) VALUES(?,?,?,?,?)',
  rx.id,version+1,u.id,str(b.reason),str(b.correction,1500));
 run('UPDATE rx_items SET cancelled=1 WHERE rx=? AND filled<quantity',rx.id);
 event(u,a.hospital_id,'prescription amended',id);return {id,version:version+1};
}
module.exports={validatePDF,store,load,amend,review};
