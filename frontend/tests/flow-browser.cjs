// Run after building frontend. Optional CARESYNC_AXE_PATH and CARESYNC_FLOW_SHOTS.
process.env.NODE_ENV='test';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fixture}=require('../../backend/tests/helpers/flowFixture');
const {signToken}=require('../../backend/tests/helpers/testEnv');
const {openChrome}=require('./chrome.cjs');
const {getHospitalTodayDateStr}=require('../../backend/utils/time');
const folder=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'flow-ui-'));
const shots=process.env.CARESYNC_FLOW_SHOTS,axe=process.env.CARESYNC_AXE_PATH;
const browsers=[],issues=[],clean=[];
const offset=Date.parse(getHospitalTodayDateStr()+'T10:00:00+05:30')-Date.now();
function clock(delta){
  const Real=Date;
  globalThis.Date=class extends Real{
    constructor(...args){super(...(args.length?args:[Real.now()+delta]));}
    static now(){return Real.now()+delta;}
  };
}
clock(offset);
async function check(c,name,selector,mask=false){
  if(mask)await c.evaluate(`document.querySelector('svg[width="224"]').outerHTML='<p>Demo QR hidden for privacy</p>';document.querySelector('code').textContent='Hidden';true`);
  if(axe && !await c.evaluate('!!window.axe'))await c.evaluate(fs.readFileSync(axe,'utf8')+';true');
  for(const width of [320,390,768,1024,1440,1920]){
    await c.send('Emulation.setDeviceMetricsOverride',{width,height:width===1920?1080:1000,mobile:false,deviceScaleFactor:1});
    await c.evaluate('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"center",behavior:"instant"});true');
    if(await c.evaluate('document.documentElement.scrollWidth>innerWidth'))issues.push([name,width,'overflow',await c.evaluate("Array.from(document.querySelectorAll('*')).filter(el=>el.getBoundingClientRect().right>innerWidth).slice(-7).map(el=>[el.tagName,el.className,el.getBoundingClientRect().right])")]);
    if(axe){
      const result=await c.evaluate("axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}).then(r=>r.violations.map(v=>[v.id,v.nodes[0].target]))");
      if(result.length)issues.push([name,width,result]);
    }
    if(shots && ([390,1440].includes(width) || (width===1920 && name==='display'))){
      fs.mkdirSync(shots,{recursive:true});
      const {data}=await c.send('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(path.join(shots,name+'-'+width+'.png'),Buffer.from(data,'base64'));
    }
  }
  console.log(name,'checked');
}
async function run(){
  const f=await fixture({after:fn=>clean.push(fn)});
  f.db.exec("UPDATE users SET name='Flow Visitor' WHERE id="+f.patient+"; UPDATE doctor_profiles SET start_time='09:00',end_time='16:00',consultation_fee=0");
  async function open(id,url,extra=''){
    const c=await openChrome(path.join(folder,String(browsers.length)));
    browsers.push(c);
    const source='('+clock+')('+offset+');'+(id?'localStorage.setItem("caresync_token",'+JSON.stringify(signToken(id))+');':'')+extra;
    await c.send('Page.addScriptToEvaluateOnNewDocument',{source});
    await c.visit(f.baseUrl+url);
    return c;
  }
  const pw=crypto.randomUUID();
  f.db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(require('../../backend/node_modules/bcryptjs').hashSync(pw,4),f.patient);
  const p=await open(null,'/login');
  await p.fill('#login-email',f.db.prepare('SELECT email FROM users WHERE id=?').get(f.patient).email);
  await p.fill('#login-password',pw);
  await p.click('Sign In','form button');await p.see('Logout');
  await p.visit(f.baseUrl+'/doctors');
  console.log('Local browser speech languages:',await p.evaluate("window.speechSynthesis?.getVoices().filter(v=>v.localService).map(v=>v.lang)"));
  await p.fill('#specialty-filter','General Medicine');
  await p.click('Find the right hospital for your visit','summary');
  await p.evaluate('navigator.geolocation.getCurrentPosition=(_,fail)=>fail();true');
  await p.click('Use approximate location');
  await p.see('Location unavailable');
  await p.click('Suggest hospitals');
  await p.see('Why this matches');
  await check(p,'suggestions','[data-flow] article');
  await p.evaluate("document.querySelector('[data-flow] article a').click();true");
  await p.until(()=>p.evaluate("!!document.querySelector('button[aria-pressed]:not(:disabled) span')"),'booking times');
  await p.evaluate("document.querySelector('button[aria-pressed]:not(:disabled) span').click();true");
  await p.click('Confirm booking');
  await p.see('Appointment booked.');
  await p.until(()=>p.evaluate("!![...document.querySelectorAll('button')].find(b=>b.textContent==='Arrival code')"),'code trigger');
  await p.evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent==='Arrival code').focus();true");
  const keypress=async(key,code)=>{for(const type of ['rawKeyDown','keyUp'])await p.send('Input.dispatchKeyEvent',{type,key:key==="Space"?" ":key,code:key,windowsVirtualKeyCode:code});};
  await keypress('Space',32);
  await p.see('Generate code');
  assert.ok(await p.evaluate("document.activeElement.matches(':focus-visible')"));
  assert.ok(await p.evaluate("document.activeElement.closest('dialog')!==null"));
  await keypress('Escape',27);
  await p.until(()=>p.evaluate("document.activeElement.textContent==='Arrival code'"),'dialog focus restoration');
  await keypress('Space',32);
  await p.click('Generate code');
  await p.see('Manual code');
  const code=await p.evaluate("document.querySelector('code').textContent");
  assert.match(code,/^[\w-]{43}$/);
  // Read pixels in memory before redacting the SVG. Never log the value or save the original.
  let scanned=code;
  if(process.env.CARESYNC_JSQR_PATH){
    const source=fs.readFileSync(process.env.CARESYNC_JSQR_PATH,'utf8');
    await p.evaluate(source+';true');
    scanned=await p.evaluate(`(async()=>{
      const image=new Image();
      const svg=document.querySelector('dialog svg[width="224"]');
      image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=448;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,0,448,448);
      return jsQR(ctx.getImageData(0,0,448,448).data,448,448)?.data;
    })()`);
    assert.ok(scanned===code,'Rendered QR must decode to the issued arrival code');
    console.log('QR pixel round trip passed');
  }
  await check(p,'arrival','[role=dialog],dialog',true);
  await p.visit(f.baseUrl+'/patient/dashboard');
  const s=await open(f.staff,'/staff/opd');
  await s.click('Scan appointment QR code','summary');
  await s.evaluate('window.BarcodeDetector=class{};navigator.mediaDevices.getUserMedia=()=>Promise.reject(Error());true');
  await s.click('Use camera');
  await s.see('Camera unavailable');
  await s.fill('details input[type=password]',code);
  await s.click('Verify code');
  await s.see('Confirm arrival');
  await check(s,'scanner','details[open]');
  // Recheck the same token through a simulated local detector, without allowing real camera access.
  await s.evaluate(`window.BarcodeDetector=class{detect(){return [{rawValue:${JSON.stringify(scanned)}}]}};
    window.canvas=document.createElement('canvas'); window.camera=canvas.captureStream(5);
    navigator.mediaDevices.getUserMedia=async()=>camera;
    HTMLMediaElement.prototype.play=async()=>{};true`);
  await s.click('Use camera');
  await s.until(()=>s.evaluate("camera.getTracks()[0].readyState==='ended'"),'camera cleanup');
  await s.click('Confirm arrival');
  await s.see('Arrival confirmed');
  await p.see('Estimated wait');
  await p.until(()=>p.evaluate("!document.querySelector('.visit-card [data-cancel-action]')"),'visit status sync');
  await check(p,'waiting','.queue-summary');
  await p.visit(f.baseUrl+'/hub');
  await p.click('தமிழ் (Tamil)');
  await p.see('அரசு மருத்துவமனை தகவல்கள்');
  await p.visit(f.baseUrl+'/patient/dashboard');
  await p.see('தோராயமான காத்திருப்பு');
  await check(p,'patient-ta','.queue-summary');
  await p.visit(f.baseUrl+'/doctors');
  await p.fill('#specialty-filter','General Medicine');
  await p.until(()=>p.evaluate("!!document.querySelector('[data-flow] summary')"),'Tamil suggestions');
  await p.evaluate("document.querySelector('[data-flow] summary').click();true");
  await p.click('மருத்துவமனைகளைப் பரிந்துரைக்கவும்');
  await p.see('பொருந்தும் காரணம்');
  await check(p,'suggestions-ta','[data-flow] article');
  await p.visit(f.baseUrl+'/hub');
  await p.click('English');
  await p.see('Government Hospital Hub');
  await p.visit(f.baseUrl+'/patient/dashboard');
  const number=f.db.prepare('SELECT token_number FROM opd_queue').get().token_number;
  await p.see(number);
  await s.click('Waiting-room display','summary');
  await s.click('Create display code');
  await s.see('Revoke display');
  const key=await s.evaluate("document.querySelector('details code').textContent");
  const w=await open(null,'/queue-display',`window.spoken=[];Object.defineProperty(window,'speechSynthesis',{value:{
    addEventListener(){},removeEventListener(){},cancel(){},getVoices:()=>['ta-IN','en-IN'].map(lang=>({lang,localService:true})),speak:u=>spoken.push(u.lang)
  }});window.SpeechSynthesisUtterance=class{};`);
  // Simulate a failed transport without blocking Chromium control traffic.
  await w.evaluate(`window.transport=window.fetch;window.offline=false;
    window.fetch=(url,options)=>window.offline?Promise.reject(new TypeError('offline fixture')):transport(url,options);true`);
  await w.fill('[name=pair]',key);
  await w.click('Connect · இணைக்கவும்');
  await w.see(number);
  await w.click('Enable audio · ஒலி இயக்கவும்');
  const second=f.visit(f.user('patient'));
  assert.equal((await f.post('/queue/check-in',f.staff,{appointment_id:second})).status,201);
  const other=f.db.prepare('SELECT patient_id FROM appointments WHERE id=?').get(second).patient_id;
  const status=()=>require('../../backend/services/opdQueueService').getLiveQueueStatus(f.doc,f.date,other,second).my_status;
  assert.equal(status().patients_ahead,1);
  await s.click('Call next');
  await w.until(()=>w.evaluate('spoken.length===2'),'bilingual call');
  assert.deepEqual(await w.evaluate('spoken'),['ta-IN','en-IN']);
  assert.equal(await w.evaluate("document.querySelector('p[aria-live]').textContent"),number);
  await check(w,'display','h2');
  await w.fill('select','ta');
  await w.click('Repeat · மீண்டும்');
  assert.deepEqual(await w.evaluate('spoken'),['ta-IN','en-IN','ta-IN']);
  await check(w,'tamil','select');
  await w.evaluate("window.offline=true");
  require('../../backend/services/flowStream').stopStreams();
  await w.see('Offline');
  await w.evaluate("window.offline=false");
  await w.see('Live ·');
  assert.equal(await w.evaluate("document.querySelector('p[aria-live]').textContent"),number);
  assert.deepEqual(await w.evaluate('spoken'),['ta-IN','en-IN','ta-IN']);
  const d=await open(f.doctor,'/doctor/dashboard');
  await d.until(()=>d.evaluate("!!document.querySelector('article h3')"),'visit cards');
  await d.evaluate(`[...document.querySelectorAll('article')].find(a=>a.querySelector('h3')?.textContent==='Flow Visitor').setAttribute('data-test-visit','active');true`);
  await d.click('Write prescription','[data-test-visit] button');
  await d.fill('textarea[name=diagnosis]','Synthetic flow record');
  await d.fill('textarea[name=medicines]','Fixture only');
  const pharmacy=require('../../backend/services/pharmacy');
  const actor={id:f.staff,hospital_id:f.h};
  const medicine=pharmacy.catalog(actor,{kind:'medicine',name:'Fictional',unit:'pieces',form:'demo',strength:'A'}).id;
  pharmacy.receive(actor,{medicine,lot:'DEMO',quantity:4,expires:'2099-01-01'});
  const test=pharmacy.catalog(actor,{kind:'test',name:'Synthetic test',unit:'demo',sample:'synthetic',category:'demo',minutes:10}).id;
  await d.evaluate("document.querySelector('.clinical-form input[type=checkbox]').click();true");
  await d.fill('input[name=medicine]',medicine);
  await d.fill('input[name=quantity]',2);
  await d.fill('input[name=instructions]','Fixture only');
  await d.click('Save');
  await d.see('Prescription saved.');
  const source=f.db.prepare('SELECT appointment_id FROM prescriptions').get().appointment_id;
  assert.equal(f.db.prepare('SELECT quantity FROM rx_items').get().quantity,2);
  await d.click('Care orders','nav a');await d.see('Request tests');
  await d.fill('form input[name=appointment]',source);await d.fill('input[name=tests]',test);
  await d.click('Request tests');await d.see('Synthetic test');
  await d.click('Return visits','.workspace-rail button');
  const start=require('../../backend/utils/time').addDaysToDateStr(f.date,1);
  for(const [field,value] of Object.entries({appointment:source,start,end:start,instructions:'Return fixture'}))
    await d.fill('input[name='+field+']',value);
  await d.click('Create plan');await d.see('Return fixture');
  await d.visit(f.baseUrl+'/doctor/dashboard');
  await d.click('Complete consultation');
  await d.see('Consultation completed.');
  await w.until(()=>w.evaluate("document.querySelector('[aria-live=polite]').textContent==='—'"),'completed on display');
  await s.click('Revoke display');
  await w.see('Access ended');
  assert.equal(status().estimate.minutes,0);
  await p.click('Prescriptions','nav a');
  await p.see('Synthetic flow record');
  assert.equal(f.db.prepare('SELECT status FROM appointments ORDER BY id').get().status,'completed');
  await p.click('My care','nav a');await p.see('Return fixture');
  await require('./returnJourney.cjs')({f,p,s,d,open,check,clock,source});
  assert.deepEqual(browsers.flatMap(c=>c.errors),[]);
  assert.deepEqual(issues,[]);
  console.log('Flow browser passed. Speech mocked. Axe enabled:',!!axe);
}
run().catch(e=>{console.error(e.stack.replace(/[\w-]{43}/g,'[hidden]').slice(0,1100));process.exitCode=1;}).finally(async()=>{
  await Promise.all(browsers.map(c=>c.close()));
  require('../../backend/services/flowStream').stopStreams();
  for(const fn of clean)await fn();
  fs.rmSync(folder,{recursive:true,force:true,maxRetries:15,retryDelay:200});
});
