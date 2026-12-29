process.env.NODE_ENV='test';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openChrome}=require('./chrome.cjs');
const {createApp}=require('../../backend/server');
const {closeDB,getDB}=require('../../backend/db/database');
const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'care-ui-'));
let browser,server;
async function main(){
 const dbPath=path.join(root,'fiction.db');
 require('node:child_process').execFileSync(process.execPath,[path.resolve(__dirname,'../../backend/scripts/care-demo.cjs')],{env:{...process.env,NODE_ENV:'development',CARESYNC_DB_PATH:dbPath}});
 server=createApp({dbPath,startJobs:false}).listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const c=browser=await openChrome(path.join(root,'chrome'));
 const {click,fill,see,evaluate}=c;
 const issues=[];
 async function scan(name){
  const axe=process.env.CARESYNC_AXE_PATH;
  if(axe&&!await evaluate('!!window.axe'))await evaluate(fs.readFileSync(axe,'utf8')+';true');
  for(const width of [320,390,768,1024,1440,1920]){
   await c.send('Emulation.setDeviceMetricsOverride',{width,height:1000,mobile:false,deviceScaleFactor:1});
   await evaluate('window.scrollTo(0,0);true');
   if(await evaluate('document.documentElement.scrollWidth>innerWidth'))issues.push([name,width,'overflow']);
   if(axe){
    const v=await evaluate("axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}).then(r=>r.violations.map(v=>[v.id,v.nodes[0].target]))");
    if(v.length)issues.push([name,width,v]);
   }
   if(process.env.CARE_SHOTS&&[390,1440].includes(width)){
    fs.mkdirSync(process.env.CARE_SHOTS,{recursive:true});
    const shot=await c.send('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync(path.join(process.env.CARE_SHOTS,name+'-'+width+'.png'),Buffer.from(shot.data,'base64'));
   }
  }
  console.log(name);
 }
 async function login(email){
  await c.visit(base+'/login');
  await fill('#login-email',email);await fill('#login-password','password123');
  await click('Sign In','form button');await see('Logout');
 }
 const logout=async()=>{await click('Logout');await see('Sign In')};
 const wait=expr=>c.until(()=>evaluate(expr),expr);
 const loaded=()=>wait("!!document.querySelector('article')");
 const tab=async label=>{await click(label,'.workspace-rail button');await wait('document.querySelector("section h1")?.innerText==='+JSON.stringify(label))};
 await login('pharmacy1@example.invalid');await see('Review batches');
 await scan('pharmacy');
 const bilingual=async(name,label)=>{
  await click('தமிழ்');await see(label);await scan(name+'-ta');await click('English');
 };
 await bilingual('pharmacy','தொகுதிகளைச் சரிபார்');
 await fill('article input[name=quantity]','1');await click('Review batches');await see('Confirm dispensing');
 await scan('dispense');await click('Confirm dispensing');await see('Saved');await loaded();
 assert.equal(getDB().prepare('SELECT count(*) n FROM fills').get().n,2);
 await scan('partial');await tab('Medicine inventory');await see('Demo M15');
 await fill('input[name=search]','M15');await click('Refresh');await wait("document.querySelectorAll('article').length===1");
 await scan('inventory');await tab('Batches');await see('Hold batch');await scan('batches');
 await tab('Stock transfers');await see('cancel');await scan('transfer');await logout();
 await login('lab1@example.invalid');await see('collected');await loaded();await scan('lab');await bilingual('lab','பரிசோதனைப் பட்டியல்');
 // Exercise wider fallback glyph metrics even on machines with a compact Tamil font.
 await click('தமிழ்');await see('ஆய்வகப் பரிசோதனைகள்');
 for(const width of [320,390]){
  await c.send('Emulation.setDeviceMetricsOverride',{width,height:1000,mobile:false,deviceScaleFactor:1});
  await evaluate("document.querySelector('section h1').style.letterSpacing='0.6em';true");
  assert.ok(await evaluate("document.querySelector('section h1').scrollWidth<=document.querySelector('section h1').clientWidth && document.documentElement.scrollWidth<=innerWidth"),'Tamil lab heading wraps at '+width);
 }
 await evaluate("document.querySelector('section h1').style.removeProperty('letter-spacing');true");
 await click('English');
 await click('collected');await see('Saved');await see('processing');await scan('sample');await logout();
 await login('review1@example.invalid');await see('Return for correction');await scan('verify');
 await click('verified');await see('Saved');await click('released');
 await wait("!document.body.innerText.includes('Return for correction') && !!document.querySelector('article')");
 assert.equal(getDB().prepare('SELECT count(*) n FROM reports WHERE released IS NOT NULL').get().n,2);
 await logout();
 await login('rahul@email.com');await click('My care','nav a');await see('Download report');await scan('timeline');
 await tab('Laboratory tests');await see('Download report');await scan('reports');
 await tab('Sharing');await see('Share records');await scan('consent');
 const profile=getDB().prepare("SELECT doctor_id FROM appointments JOIN plans ON plans.source=appointments.id LIMIT 1").get();
 await fill('input[name=doctor]',profile.doctor_id);await fill('input[name=purpose]','Fictional sharing test');
 await fill('input[name=expires]',require('../../backend/utils/time').addDaysToDateStr(require('../../backend/utils/time').getHospitalTodayDateStr(),2));
 await click('Share records');await see('Revoke');await click('Revoke');await see('revoked');
 assert.ok(getDB().prepare('SELECT revoked FROM grants').get().revoked);
 await tab('Return visits');await see('Book return visit');await scan('follow');
 await click('Book return visit','a');await see('Appointment date');await scan('booking');
 await wait("!!document.querySelector('form button[aria-pressed=false]:not(:disabled)')");
 await evaluate("document.querySelector('form button[aria-pressed=false]:not(:disabled)').click();true");
 await click('Confirm booking');await see('Appointment booked.');
 assert.equal(getDB().prepare('SELECT status FROM plans WHERE start>=date(\'now\',\'+330 minutes\') ORDER BY id DESC').get().status,'booked');
 getDB().prepare("UPDATE users SET preferred_language='ta' WHERE email=?").run('rahul@email.com');
 await c.visit(base+'/patient/care');await see('அறிக்கையைப் பதிவிறக்கு');await scan('records-ta');
 await click('மறு சந்திப்புகள்','.workspace-rail button');await see('Demo return visit');await scan('return-ta');
 await evaluate("document.querySelector('.logout-button').click();true");
 await see('Sign In');
 await login('ananya@email.com');await click('Care orders','nav a');await see('Request tests');await loaded();await scan('order');await tab('Medicine collection');await click('Amend prescription','summary');await scan('amend');await logout();
 await login('admin@hospital.gov.in');await click('Care operations','nav a');await see('Care operations');
 if(await evaluate("!!document.querySelector('section input[type=number]')"))await fill('section input[type=number]',getDB().prepare('SELECT hospital FROM care_catalog LIMIT 1').get().hospital);
 await see('Eligible stock');await scan('analytics');
 assert.deepEqual(c.errors,[]);assert.deepEqual(issues,[]);
 console.log('Integrated care browser passed. Axe enabled:',!!process.env.CARESYNC_AXE_PATH);
}
main().catch(async e=>{console.error(e.message.slice(0,900),await browser?.evaluate("document.querySelector('[role=alert]')?.innerText||location.pathname"));process.exitCode=1}).finally(async()=>{
 await browser?.close();server?.close();closeDB();fs.rmSync(root,{recursive:true,force:true,maxRetries:15,retryDelay:200});
});
