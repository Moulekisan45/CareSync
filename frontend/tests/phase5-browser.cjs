const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('node:module').createRequire(require.resolve('../../backend/package.json'))('bcryptjs');
const { openChrome } = require('./chrome.cjs');
process.env.NODE_ENV = 'test';
process.env.OTP_PROVIDER = 'mock';

const { createApp } = require('../../backend/server');
const { getDB, closeDB } = require('../../backend/db/database');
const { getHospitalTodayDateStr, addDaysToDateStr } = require('../../backend/utils/time');
const password = 'Synthetic browser fixture only 2026';

async function main() {
  const dist = path.join(__dirname, '../dist/index.html');
  if (!fs.existsSync(dist)) throw new Error('Run npm run build in frontend before running the browser tests.');
  const tmp = fs.realpathSync(os.tmpdir());
  const folder = fs.mkdtempSync(path.join(tmp, 'caresync-phase-five-'));
  let server;
  let chrome;
  try {
    server = createApp({ dbPath: path.join(folder, 'synthetic.db') }).listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const db = getDB();
    const department = db.prepare("SELECT id FROM departments WHERE code = 'GENMED'").get().id;
    const allDays = 'Sun,Mon,Tue,Wed,Thu,Fri,Sat';
    const today = getHospitalTodayDateStr();
    const leaveDate = addDaysToDateStr(today, 3);
    const rejectedDate = addDaysToDateStr(today, 7);
    const referralDate = addDaysToDateStr(today, 4);
    const holidayDate = addDaysToDateStr(today, 9);
    const hash = bcrypt.hashSync(password, 4);
    function person(name, role, hospitalId = null) {
      const email = name.toLowerCase().replaceAll(' ', '-') + '@example.invalid';
      const id = Number(db.prepare(`
        INSERT INTO users (name,email,password_hash,role,hospital_id,department_id,patient_uid) VALUES (?,?,?,?,?,?,?)
      `).run(name,email,hash,role,hospitalId,hospitalId && role !== 'admin' ? department : null,role === 'patient' ? 'BROWSER-' + name : null).lastInsertRowid);
      return { id, email, name };
    }
    function hospital(name, code) {
      const id = Number(db.prepare(`
        INSERT INTO hospitals (name,code,type,address,operating_days) VALUES (?,?,'DISTRICT_HOSPITAL','Synthetic address',?)
      `).run(name, code, allDays).lastInsertRowid);
      db.prepare('INSERT INTO hospital_departments (hospital_id,department_id) VALUES (?,?)').run(id,department);
      return id;
    }
    function clinician(name, hospitalId, online) {
      const user = person(name,'doctor',hospitalId);
      const profileId = Number(db.prepare(`
        INSERT INTO doctor_profiles (user_id,hospital_id,department_id,specialization,available_days,start_time,end_time,consultation_duration_mins,online_quota,walkin_quota,referral_quota,consultation_fee)
        VALUES (?,?,?,'General Medicine',?,'09:00','12:00',30,?,1,1,0)
      `).run(user.id,hospitalId,department,allDays,online).lastInsertRowid);
      return { ...user, profileId };
    }
    const home = hospital('Browser Central Hospital','BROWSER-A');
    const external = hospital('Browser External Hospital','BROWSER-B');
    const doctor = clinician('Browser Clinician',home,3);
    const specialist = clinician('Browser Specialist',external,0);
    const administrator = person('Browser Hospital Admin','admin',home);
    const systemAdmin = person('Browser Global Admin','admin');
    const staff = person('Browser Staff','staff',home);
    const patient = person('Browser Patient','patient');
    const waitingPatient = person('Browser Waiting Patient','patient');
    const insertVisit = db.prepare(`
      INSERT INTO appointments (patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,start_minute,end_minute,duration_mins)
      VALUES (?,?,?,?,?,?,?,?,30)
    `);
    const nowId = Number(insertVisit.run(patient.id,doctor.profileId,home,department,today,'9:00 AM',540,570).lastInsertRowid);
    const missed = Number(insertVisit.run(waitingPatient.id,doctor.profileId,home,department,today,'10:00 AM',600,630).lastInsertRowid);
    const displaced = Number(insertVisit.run(patient.id,doctor.profileId,home,department,leaveDate,'9:00 AM',540,570).lastInsertRowid);
    const signIn = await fetch(origin + '/api/auth/login', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({email:staff.email,password})
    });
    assert.equal(signIn.status,200);
    const { token } = await signIn.json();
    const checkIn = await fetch(origin + '/api/queue/check-in', {
      method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer ' + token},
      body:JSON.stringify({appointment_id:nowId,queue_date:today})
    });
    assert.equal(checkIn.status,201);

    chrome = await openChrome(path.join(folder, 'profile'));
    const { see, click, fill, evaluate, until, send } = chrome;
    const enter = pathname => chrome.visit(origin + pathname);
    const login = async account => {
      await see('Sign in');
      await fill('input[type=email]',account.email);
      await fill('input[type=password]',password);
      await click('Sign In','form button');
    };
    const mobile = async () => {
      for (const width of [320,390,768,1024,1440,1920]) {
        await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<769});
        await until(() => evaluate('innerWidth === '+width+' && document.documentElement.scrollWidth <= '+width), 'layout without horizontal overflow at '+width+' px');
      }
      await send('Emulation.clearDeviceMetricsOverride');
    };
    const setSlot = time => until(() => evaluate(`(() => {
      const button=[...document.querySelectorAll('button[aria-pressed]')]
        .find(item=>item.querySelector('span')?.textContent===${JSON.stringify(time)});
      if (!button || button.disabled) return false;
      button.click();
      return true;
    })()`), 'available slot ' + time);

    await enter('/login');
    const key = async (key, code, windowsVirtualKeyCode) => {
      await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code,windowsVirtualKeyCode});
      await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode});
    };
    await key('Tab','Tab',9);
    await until(() => evaluate("document.activeElement?.textContent.trim() === 'Skip to main content'"),'keyboard reaches skip link');
    await key('Enter','Enter',13);
    await until(() => evaluate("document.activeElement?.id === 'main-content'"),'skip link focuses main content');
    await until(() => evaluate("Array.from(document.querySelectorAll('form input')).every(el=>el.labels?.length)"),'login inputs have labels');
    const colors = await evaluate("(() => {const s=getComputedStyle(document.querySelector('form button')); return [s.color,s.backgroundColor];})()");
    const luminance = color => color.match(/\d+/g).slice(0,3).map(Number).map(value=>{
      const s=value/255; return s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4;
    }).reduce((total,value,index)=>total+value*[0.2126,0.7152,0.0722][index],0);
    const [light,dark] = colors.map(luminance).sort((a,b)=>b-a);
    assert.ok((light+0.05)/(dark+0.05)>=4.5);
    console.log('Keyboard skip link, main focus, input labels and primary control contrast passed.');
    await login(doctor);
    await see('Daily appointments');
    await see('Consultation schedule');
    await mobile();
    await click('Call next');
    await see('Next token called.');
    await see('Complete consultation');
    await click('Write prescription');
    await fill('textarea[name=diagnosis]','Synthetic fixture diagnosis');
    await fill('textarea[name=medicines]','Synthetic fixture medicine');
    await click('Save');
    await see('Prescription saved.');
    assert.equal(db.prepare('SELECT status FROM opd_queue WHERE appointment_id=?').get(nowId).status,'IN_CONSULTATION');
    await click('Complete consultation');
    await see('Consultation completed.');
    assert.equal(db.prepare('SELECT status FROM opd_queue WHERE appointment_id=?').get(nowId).status,'COMPLETED');
    await fill('input[name=finish]','11:30');
    await click('Report consultation delay');
    await see('Schedule estimates updated.');
    assert.ok(db.prepare("SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND type='CONSULTATION_DELAY'").get(waitingPatient.id).count > 0);
    await click('Mark no-show');
    await click('Confirm');
    await see('Appointment updated.');
    assert.equal(db.prepare('SELECT status FROM appointments WHERE id=?').get(missed).status,'no_show');
    await fill('select[name=appointment_status]','no_show');
    await until(() => evaluate("!![...document.querySelectorAll('article h3')].find(item=>item.textContent==='Browser Waiting Patient')"), 'no-show appointment filter');
    await fill('select[name=appointment_status]','completed');
    await until(() => evaluate("!![...document.querySelectorAll('article h3')].find(item=>item.textContent==='Browser Patient')"), 'completed appointment filter');
    await click('Clinical instructions');
    await fill('textarea[name=required_reports]','Synthetic report');
    await click('Save');
    await see('Clinical instructions saved.');
    await click('Create referral');
    await fill('select[name=to_hospital_id]',external);
    await fill('select[name=to_department_id]',department);
    await fill('select[name=to_doctor_id]',specialist.profileId);
    await fill('textarea[name=notes]','Synthetic review by external specialist');
    await click('Send referral');
    await see('Specialist referral sent.');
    await click('Leave');
    await see('Request leave');
    await fill('input[name=leave_date]',leaveDate);
    await fill('textarea[name=reason]','Planned synthetic leave');
    await click('Submit leave request');
    await see('Planned synthetic leave');
    await fill('select[name=leave_type]','UNEXPECTED');
    await fill('input[name=leave_date]',rejectedDate);
    await fill('textarea[name=reason]','Unplanned synthetic leave');
    await click('Submit leave request');
    await see('Unplanned synthetic leave');
    await send('Page.navigate',{url:origin+'/admin/dashboard'});
    await until(() => evaluate("location.pathname === '/' && !!document.querySelector('a[href=\"/doctor/dashboard\"]')"), 'doctor blocked from administrator dashboard');
    console.log('Doctor browser journey passed: queue, prescription, completion, delay alert, instructions, referral and leave submission.');

    await click('Logout');
    await login(administrator);
    await see('Total appointments');
    await mobile();
    await fill('input[type=date]',leaveDate);
    await fill('select',department);
    await until(() => evaluate("[...document.querySelectorAll('dt')].find(item=>item.textContent==='Total appointments')?.nextElementSibling.textContent==='1'"), 'filtered appointment count');
    await click('Leave reviews');
    await see('Doctor leave requests');
    const requestCard = index => 'section article:nth-of-type(' + index + ') button';
    await click('Reject leave',requestCard(1));
    await see('Leave rejected.');
    await click('Approve leave',requestCard(2));
    await see('Leave approved.');
    await click('Show affected appointments');
    await see('Appointment #' + displaced);
    assert.equal(db.prepare('SELECT status FROM appointments WHERE id=?').get(displaced).status,'confirmed');

    await click('Accounts');
    await click('Create staff or doctor account');
    await until(() => evaluate('!!document.querySelector("dialog[open]")'), 'account creation dialog opens');
    await fill('input[name=name]','Browser New Staff');
    await fill('input[name=email]','new-browser-staff@example.invalid');
    await fill('input[name=password]',password);
    await fill('select[name=department_id]',department);
    await click('Create account');
    await see('Account created.');
    await see('Browser New Staff');
    const accountButton = label => until(() => evaluate(`(() => {
      const article=[...document.querySelectorAll('article')].find(item=>item.querySelector('h3')?.textContent==='Browser New Staff');
      const button=[...article?.querySelectorAll('button') || []].find(item=>item.textContent.trim()===${JSON.stringify(label)} && !item.disabled);
      if (!button) return false;
      button.click();
      return true;
    })()`), label + ' for newly provisioned user');
    await accountButton('Deactivate');
    await click('Confirm account change');
    await see('Account updated.');
    await accountButton('Activate');
    await click('Confirm account change');
    await see('Account updated.');

    await click('Schedules');
    await see('Doctor schedules');
    await fill('input[name=referral_quota]','1');
    await click('Save schedule');
    await see('Doctor schedule saved.');
    await fill('form:has(input[name=label]) input[name=start_time]','11:30');
    await fill('form:has(input[name=label]) input[name=end_time]','12:00');
    await click('Add break');
    await see('Break added.');
    await fill('input[name=title]','Synthetic holiday');
    await fill('input[name=holiday_date]',holidayDate);
    await click('Add holiday');
    await see('Synthetic holiday');
    await click('Hospitals & departments');
    await see('Hospital departments');
    await click('Save hospital');
    await see('Hospital updated.');
    console.log('Scoped administrator browser journey passed: date and department analytics, leave review, impact list, staff lifecycle and scheduling.');

    await click('Logout');
    await login(systemAdmin);
    await click('Hospitals & departments');
    await click('New hospital');
    await fill('form:has(input[name=code]) input[name=code]','BROWSER-C');
    await fill('form:has(input[name=code]) input[name=name]','Browser New Hospital');
    await fill('form:has(input[name=code]) input[name=address]','Synthetic hospital address');
    await click('Create hospital');
    await see('Hospital created.');
    const hospitalId = db.prepare("SELECT id FROM hospitals WHERE code='BROWSER-C'").get().id;
    await fill('select',hospitalId);
    await see('Hospital departments');
    await fill('form:has(textarea[name=description]) input[name=code]','BROWSER-DEP');
    await fill('form:has(textarea[name=description]) input[name=name]','Browser New Department');
    await click('Create department');
    await see('Department created.');
    const dep = db.prepare("SELECT id FROM departments WHERE code='BROWSER-DEP'").get().id;
    await fill('select[name=department_id]',dep);
    await click('Assign department');
    await see('Department assigned.');
    await click('Accounts');
    await click('Create staff or doctor account');
    await until(() => evaluate('!!document.querySelector("dialog[open]")'), 'account creation dialog opens');
    await fill('form select:not([name])','doctor');
    await fill('input[name=name]','Browser New Doctor');
    await fill('input[name=email]','new-browser-doctor@example.invalid');
    await fill('input[name=password]',password);
    await fill('select[name=department_id]',dep);
    await fill('input[name=specialization]','Synthetic specialty');
    await click('Create account');
    await see('Account created.');
    await see('Browser New Doctor');
    console.log('Global administrator browser journey passed: hospital creation, department creation and assignment, and doctor provisioning.');

    await click('Logout');
    await login(patient);
    await see('Patient dashboard');
    await mobile();
    await click('Waiting list & appointment changes','a');
    await see('Proposed visit');
    await click('Confirm new appointment time');
    await see('New appointment time confirmed.');
    assert.equal(db.prepare('SELECT status FROM appointments WHERE id=?').get(displaced).status,'rescheduled');
    await click('Specialist visits & instructions','a');
    await see('Synthetic report');
    await click('Show booking options');
    await click('Book with Browser Specialist · Browser External Hospital','a');
    await see('Specialist visit for myself');
    await fill('input[type=date]',referralDate);
    await setSlot('9:00 AM');
    await click('Confirm booking');
    await see('Appointment booked.');
    assert.equal(db.prepare('SELECT status FROM referrals').get().status,'BOOKED');
    await click('Prescriptions','a');
    await see('Synthetic fixture diagnosis');
    await send('Page.navigate',{url:origin+'/doctor/dashboard'});
    await until(() => evaluate("location.pathname === '/' && !!document.querySelector('a[href=\"/patient/dashboard\"]')"), 'patient blocked from doctor dashboard');
    console.log('Patient browser journey passed: explicit reschedule consent, clinician instructions, referral booking and prescription access.');
    await click('Logout');
    await login(staff);
    await see('Staff OPD dashboard');
    await see('Browser Central Hospital');
    await see('Live OPD queue');
    await mobile();
    await fill('input[required][minlength="5"]','Synthetic shift handover');
    await click('Pause routine queue');
    await see('Routine queue paused.');
    await fill('input[required][minlength="5"]','Synthetic shift resumed');
    await click('Resume routine queue');
    await see('Routine queue resumed.');
    console.log('Staff browser journey passed: scoped hospital, daily queue, pause/resume and six responsive widths.');

    await click('Logout');
    await enter('/register');
    assert.ok(await evaluate("Array.from(document.querySelectorAll('form input')).every(el=>el.labels?.length)"));
    await fill('input[name=name]','Release Fixture Patient');
    await fill('input[name=email]','phase-six-registration@example.invalid');
    await fill('input[name=password]',password);
    await fill('input[name=phone]','9000055123');
    await click('Verify phone with a code');
    await see('Test code:');
    const otp = await evaluate("document.body.innerText.match(/Test code: (\\d{6})/)[1]");
    await fill('input[name=otp_code]',otp);
    await click('Create Account');
    await see('Patient dashboard');
    assert.equal(db.prepare('SELECT phone_verified FROM users WHERE email=?').get('phase-six-registration@example.invalid').phone_verified,1);
    assert.deepEqual(chrome.errors,[]);
    console.log('Patient registration with mock OTP passed. No console exceptions or HTTP/network errors.');

    await click('Logout');
    await fill('input[type=email]','phase-six-registration@example.invalid');
    await fill('input[type=password]','wrong-fixture-password');
    await click('Sign In','form button');
    await see('Invalid email or password');
    assert.equal(await evaluate('location.pathname'),'/login');
    assert.equal(await evaluate("document.querySelector('[role=alert]').textContent.trim()"),'Invalid email or password.');
    assert.equal(chrome.errors.length,1);
    assert.match(chrome.errors[0],/^401 .*\/api\/auth\/login$/);
    console.log('Invalid login displayed an accessible error and only the expected HTTP 401.');

    const payer = { email: 'phase-six-registration@example.invalid' };
    await login(payer);
    await see('Patient dashboard');
    const billedDoctor = clinician('Verification Clinician',home,3);
    db.prepare('UPDATE doctor_profiles SET consultation_fee=125 WHERE id=?').run(billedDoctor.profileId);
    const bookingDate = addDaysToDateStr(today, 12);
    const bookingPage = '/book/' + billedDoctor.profileId;

    await click('Family','a');
    await fill('input[name=name]','Synthetic Family Member');
    await fill('input[name=relationship]','Sibling');
    await click('Add family member');
    await see('Family member added.');
    const member = db.prepare("SELECT id FROM family_members WHERE name='Synthetic Family Member'").get();
    assert.ok(member);
    await enter(bookingPage);
    await see('Synthetic Family Member');
    await fill('form select',member.id);
    await fill('input[type=date]',bookingDate);
    await setSlot('9:00 AM');
    await fill('label:has(option[value="ONLINE"]) select','ONLINE');
    await click('Confirm booking');
    await see('Complete test payment');
    const familyVisit = db.prepare('SELECT id, patient_id FROM appointments WHERE family_member_id=? AND doctor_id=?').get(member.id,billedDoctor.profileId);
    assert.ok(familyVisit);
    await click('Complete test payment');
    await see('Test payment completed.');
    const payment = db.prepare('SELECT * FROM payments WHERE appointment_id=?').get(familyVisit.id);
    assert.equal(payment.status,'PAID');
    assert.equal(payment.amount,125);
    await click('View receipt');
    await see(payment.receipt_number);
    const downloadDir = path.join(folder,'downloads');
    await send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloadDir});
    await click('Download receipt');
    const receiptFile = path.join(downloadDir, payment.receipt_number+'.txt');
    await until(() => fs.existsSync(receiptFile),'downloaded test receipt');
    assert.match(fs.readFileSync(receiptFile,'utf8'), /CareSync payment receipt/);
    assert.ok(fs.readFileSync(receiptFile,'utf8').includes(payment.receipt_number));
    console.log('Family registration, booking, sandbox checkout and downloaded receipt passed.');

    await enter(bookingPage);
    await see('Book with Verification Clinician');
    await fill('input[type=date]',bookingDate);
    await setSlot('9:30 AM');
    await click('Confirm booking');
    await see('Appointment booked.');
    const holder = db.prepare("SELECT id FROM appointments WHERE patient_id=? AND doctor_id=? AND time_slot='9:30 AM'").get(familyVisit.patient_id,billedDoctor.profileId);
    await click('Logout');
    await login(waitingPatient);
    await see('Patient dashboard');
    await enter(bookingPage);
    await see('Book with Verification Clinician');
    await fill('input[type=date]',bookingDate);
    await setSlot('9:30 AM');
    await click('Join waiting list');
    await see('Joined the waiting list.');
    assert.equal(db.prepare('SELECT status FROM waiting_list WHERE patient_id=? AND doctor_id=?').get(waitingPatient.id,billedDoctor.profileId).status,'WAITING');

    await click('Logout');
    await login(payer);
    await see('Upcoming visits');
    const holderCard = '#appointment-' + holder.id;
    await click('Cancel appointment',holderCard+' button');
    await until(() => evaluate("document.activeElement?.textContent === 'Confirm cancellation'"),'confirmation receives focus');
    await click('Keep appointment',holderCard+' button');
    await until(() => evaluate("document.activeElement?.textContent === 'Cancel appointment'"),'focus returns to cancellation trigger');
    await click('Cancel appointment',holderCard+' button');
    await click('Confirm cancellation',holderCard+' button');
    await see('Appointment cancelled.');
    await click('Logout');
    await login(waitingPatient);
    await click('Waiting list & appointment changes','a');
    await see('Accept offered appointment');
    await click('Accept offered appointment');
    await see('Waiting list offer accepted.');
    assert.equal(db.prepare('SELECT status FROM waiting_list WHERE patient_id=? AND doctor_id=?').get(waitingPatient.id,billedDoctor.profileId).status,'ACCEPTED');
    console.log('Waitlist joined, triggered by another patient cancelling, and accepted through the UI.');

    await click('Logout');
    await login(staff);
    await see('Staff OPD dashboard');
    await until(() => evaluate('Array.from(document.querySelectorAll("select option")).some(option => option.value === '+JSON.stringify(String(billedDoctor.profileId))+' && option.textContent === "Verification Clinician")'),'walk-in clinician');
    await fill('section[aria-label="Queue selection"] select:nth-of-type(1):has(option[value="'+billedDoctor.profileId+'"])',billedDoctor.profileId);
    await click('Register a new patient');
    await fill('form:has(input[type=password]) input[type=text]','Synthetic Walk-in Patient');
    await fill('form:has(input[type=password]) input[type=email]','verification-walk-in@example.invalid');
    await fill('form:has(input[type=password]) input[type=tel]','9000055194');
    await fill('form:has(input[type=password]) input[type=date]','2000-01-01');
    await fill('form:has(input[type=password]) input[type=password]',password);
    await click('Register patient');
    await see('Patient registered.');
    await click('Assign an available doctor in this department','label:has(input[type=checkbox])');
    await click('Allocate and issue token');
    await see('issued for Verification Clinician');
    const walkIn = db.prepare("SELECT q.id, q.token_number FROM opd_queue q JOIN users u ON u.id=q.patient_id WHERE u.email='verification-walk-in@example.invalid'").get();
    assert.ok(walkIn?.token_number);
    await click('Logout');
    await login(billedDoctor);
    await see('Daily appointments');
    await see(walkIn.token_number);
    await click('Call next');
    await see('Next token called.');
    await click('Complete consultation');
    await see('Consultation completed.');
    assert.equal(db.prepare('SELECT status FROM opd_queue WHERE id=?').get(walkIn.id).status,'COMPLETED');
    assert.equal(chrome.errors.length,1);
    console.log('Staff registered and admitted a walk-in patient; the doctor called and completed the same token.');

await click('Logout');
    await login(staff);
    await fill('input[type=date]',bookingDate);
    await click('Check-in');
    const checkInForm = 'form:has(option[value=appointment_id])';
    await fill(checkInForm+' select','appointment_id');
    await fill(checkInForm+' input',familyVisit.id);
    await click('Find appointments');
    await see('Synthetic Family Member');
    await click('Verify and check in');
    await see('Checked in. Token');
    const familyToken = db.prepare('SELECT id,token_number FROM opd_queue WHERE appointment_id=?').get(familyVisit.id);
    assert.ok(familyToken?.token_number);
    await click('Find appointments');
    await until(() => evaluate('!!document.querySelector("section[aria-labelledby=intake-heading] article") && ![...document.querySelectorAll("section[aria-labelledby=intake-heading] article button")].some(button => button.textContent.trim() === "Verify and check in")'),'duplicate check-in action hidden');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM opd_queue WHERE appointment_id=?').get(familyVisit.id).count,1);
    await click('Logout');
    await login(billedDoctor);
    await fill('input[type=date]',bookingDate);
    await see(familyToken.token_number);
    await click('Call next');
    await see('Next token called.');
    await click('Write prescription');
    await fill('textarea[name=diagnosis]','Synthetic family visit note');
    await fill('textarea[name=medicines]','Synthetic fixture text');
    await click('Save');
    await see('Prescription saved.');
    await click('Complete consultation');
    await see('Consultation completed.');
    assert.equal(db.prepare('SELECT status FROM opd_queue WHERE id=?').get(familyToken.id).status,'COMPLETED');
    await click('Logout');
    await login(payer);
    await click('Prescriptions','nav a');
    await see('Synthetic family visit note');
    console.log('Family booking, staff check-in, duplicate protection, doctor handoff and patient prescription history passed.');

    await enter('/hub');
    await click('Refresh Queue');
    await see('Now serving queue number');
    await send('Network.setBlockedURLs',{urls:[origin+'/api/queue/live/*']});
    try {
      await click('Refresh Queue');
      await see('Queue refresh failed.');
      await see('Last successful update');
      assert.equal(chrome.errors.filter(item=>item.includes('AxiosError')).length,0);
    } finally {
      await send('Network.setBlockedURLs',{urls:[]});
    }
    await click('Refresh Queue');
    await until(() => evaluate('!document.body.innerText.includes("Queue refresh failed.") && document.body.innerText.includes("Now serving queue number")'), 'queue recovers');
    console.log('Hospital Hub renders a stale-data warning and recovers without an uncaught exception.');

  } finally {
    if (chrome) await chrome.close();
    if (server) await new Promise(resolve => server.close(resolve));
    closeDB();
    if (path.dirname(folder) === tmp && path.basename(folder).startsWith('caresync-phase-five-')) {
      fs.rmSync(folder,{recursive:true,force:true,maxRetries:15,retryDelay:200});
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
