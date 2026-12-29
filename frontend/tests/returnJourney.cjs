const assert=require('node:assert/strict');
const {specialist,signToken}=require('../../backend/tests/helpers/care');
module.exports=async function journey({f,p,s,d,open,check,clock,source}){
 const one=(sql,...args)=>f.db.prepare(sql).get(...args);
 const tab=label=>p.click(label,'.workspace-rail button');
 const tech=await open(specialist(f,f.h,'laboratory').id,'/laboratory/dashboard');
 await tech.click('collected');await tech.click('processing');
 await tech.fill('article input[name=result]','Synthetic result');
 const file=require('../../backend/tests/helpers/pdf')();
 await tech.evaluate("(()=>{const input=document.querySelector('input[type=file]'),dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob('"+file.data+"'),c=>c.charCodeAt(0))],'synthetic.pdf',{type:'application/pdf'}));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
 await check(tech,'pdf-entry','article');
 await tech.click('submitted');
 await tech.until(()=>one('SELECT has_pdf FROM reports')?.has_pdf===1,'attached');
 assert.equal(one('SELECT appointment FROM lab_items').appointment,source);
 const review=await open(specialist(f,f.h,'laboratory',1).id,'/laboratory/dashboard');
 await review.see('Review PDF');await check(review,'verify-document','article');
 await review.click('verified');await review.click('released');
 await review.until(()=>one('SELECT released FROM reports').released,'released');
 await p.click('Refresh');await p.see('Download PDF');
 await p.evaluate("window.create=URL.createObjectURL;URL.createObjectURL=b=>{window.documentBlob=b;return create(b)};true");
 await p.click('Download PDF');
 await p.until(()=>p.evaluate('!!window.documentBlob'),'authorized blob');
 assert.equal(await p.evaluate('documentBlob.arrayBuffer().then(b=>btoa(String.fromCharCode(...new Uint8Array(b))))'),file.data);
 const ph=await open(specialist(f,f.h,'pharmacist').id,'/pharmacist/dashboard');
 await ph.fill('article input[name=quantity]',2);await ph.click('Review batches');
 await ph.see('Confirm dispensing');await ph.see('DEMO');await ph.click('Confirm dispensing');await ph.see('Saved');
 assert.equal(one('SELECT stock FROM batches').stock,2);
 assert.equal(one('SELECT quantity FROM fills').quantity,2);
 await tab('Medicine collection');await p.see('Remaining: 0');
 await tab('Medical records');await p.see('Fictional × 2');await p.see('Synthetic test v1');
 const jobs=require('../../backend/services/jobProcessor');
 while(await jobs.processDueJobs()){}
 assert.ok(one("SELECT id FROM notifications WHERE type='CARE_plan' AND user_id=?",f.patient));
 await p.visit(f.baseUrl+'/patient/dashboard');await p.click('Notifications','.workspace-rail a');await p.see('Sign in to view the update.');
 await p.visit(f.baseUrl+'/patient/care');await tab('Return visits');await p.click('Book return visit','a');
 await p.until(()=>p.evaluate("!!document.querySelector('form button[aria-pressed=false]:not(:disabled)')"),'return times');
 await p.evaluate("document.querySelector('form button[aria-pressed=false]:not(:disabled)').click();true");
 await p.click('Confirm booking');await p.see('Appointment booked.');
 const plan=one('SELECT * FROM plans WHERE source=?',source);
 assert.equal(plan.status,'booked');assert.ok(plan.visit!==source);
 console.log('Released PDF, collection, timeline, notification and return booking passed');
 // Advance the same isolated hospital one day and refresh expiring fixture sessions.
 // The booking toast precedes the dashboard GET. Assert the real card has loaded
 // and unload polling pages before the clock jump expires all first-day sessions.
 await p.until(()=>p.evaluate("!!document.getElementById('appointment-"+plan.visit+"')"),'booked return card');
 await Promise.all([p,s,d].map(c=>c.visit(f.baseUrl+'/api/health')));
 const day=86400000;clock(day);
 for(const [c,id,url] of [[s,f.staff,'/staff/opd'],[d,f.doctor,'/doctor/dashboard'],[p,f.patient,'/patient/care']]){
  const script='('+clock+')('+day+');localStorage.setItem("caresync_token",'+JSON.stringify(signToken(id))+');';
  await c.send('Page.addScriptToEvaluateOnNewDocument',{source:script});
  await c.visit(f.baseUrl+url);
 }
 await s.click('Check-in');
 const form='form:has(option[value=appointment_id])';
 await s.fill(form+' select','appointment_id');await s.fill(form+' input',plan.visit);
 await s.click('Find appointments');await s.see('Flow Visitor');await s.click('Verify and check in');await s.see('Checked in. Token');
 await d.visit(f.baseUrl+'/doctor/dashboard');
 await d.see(one('SELECT token_number FROM opd_queue WHERE appointment_id=?',plan.visit).token_number);
 await d.click('Call next');await d.click('Complete consultation');await d.see('Consultation completed.');
 assert.equal(one('SELECT status FROM plans WHERE id=?',plan.id).status,'completed');
 assert.equal(one("SELECT count(*) n FROM background_jobs WHERE dedupe_key LIKE 'care:%' AND status='PENDING'").n,0);
 await p.click('Refresh');await p.see('completed · Return fixture');
 await p.until(()=>p.evaluate("Array.from(document.querySelectorAll('article')).filter(a=>a.innerText.includes('completed')&&a.innerText.includes('visits')).length===2"),'both completed visits');
 assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.equal(one('PRAGMA integrity_check').integrity_check,'ok');
 console.log('Linked return consultation and reminder cleanup passed');
};
