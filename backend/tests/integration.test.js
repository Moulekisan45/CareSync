const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHmac, randomBytes } = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { Duplex } = require('node:stream');

process.env.NODE_ENV = 'test';
process.env.OTP_PROVIDER = 'mock';
process.env.PAYMENT_WEBHOOK_SECRET = randomBytes(32).toString('hex');
process.env.DISABLE_RATE_LIMIT = 'true';

const { createApp } = require('../server');
const { getDB, closeDB } = require('../db/database');
const { processDueJobs, recoverInterruptedJobs, enqueueJob } = require('../services/jobProcessor');
const { addDaysToDateStr, getDayAbbrev, getHospitalTodayDateStr, timeStringToMinutes } = require('../utils/time');

const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'caresync-integration-'));
const TEST_DB = path.join(testDirectory, 'synthetic.db');

let app;

function request(method, urlPath, { token = null, body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const socket = new Duplex({
      read() {},
      write(_chunk, _enc, cb) { cb(); }
    });
    socket.remoteAddress = '127.0.0.1';

    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = urlPath;
    req.headers = {
      host: 'localhost',
      ...headers,
      ...(payload ? { 'content-type': 'application/json', 'content-length': String(payload.length) } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {})
    };

    const res = new http.ServerResponse(req);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return origWrite(chunk, encoding, cb);
    };
    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const raw = Buffer.concat(chunks).toString('utf8');
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch (_) { parsed = raw; }
      resolve({ status: res.statusCode, data: parsed });
      return origEnd(chunk, encoding, cb);
    };

    res.on('error', reject);
    app(req, res);

    if (payload) req.push(payload);
    req.push(null);
  });
}

// Helper to find next weekday YYYY-MM-DD at least `minDaysAhead` from today
function futureWeekday(minDaysAhead = 5) {
  let date = addDaysToDateStr(getHospitalTodayDateStr(), minDaysAhead);
  while (['Sat', 'Sun'].includes(getDayAbbrev(date))) date = addDaysToDateStr(date, 1);
  return date;
}

describe('CareSync Government Hospital Backend - End-to-End Scenarios', () => {
  let adminToken, staffToken, doc1Token, doc2Token, genDocToken;
  let pat1Token, pat2Token, pat3Token;
  let pat1Id, pat2Id, pat3Id;
  let doc1Id, doc2Id, genDocId, cardioDeptId, genMedDeptId;

  before(async () => {
    app = createApp({ dbPath: TEST_DB, startJobs: false });
    const bcrypt = require('bcryptjs');
    const jwt = require('jsonwebtoken');
    const { JWT_SECRET } = require('../middleware/auth');
    const { DEFAULT_SETTINGS } = require('../config/hospital');

    const db = getDB();
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      db.prepare('INSERT OR REPLACE INTO hospital_settings (key, value) VALUES (?, ?)').run(k, v);
    }

    // Create departments
    genMedDeptId = Number(db.prepare("SELECT id FROM departments WHERE is_general_medicine = 1").get()?.id
      || db.prepare("INSERT INTO departments (code, name, is_general_medicine) VALUES ('GENMED', 'General Medicine', 1)").run().lastInsertRowid);
    cardioDeptId = Number(db.prepare("INSERT INTO departments (code, name) VALUES ('CARD', 'Cardiology')").run().lastInsertRowid);

    const hash = bcrypt.hashSync('password123', 10);
    const insUser = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, phone, patient_uid, phone_verified, preferred_language)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `);

    const adminId = Number(insUser.run('Admin', 'admin@test.gov.example.invalid', hash, 'admin', '9000000001', null, 'en').lastInsertRowid);
    const staffId = Number(insUser.run('Staff', 'staff@test.gov.example.invalid', hash, 'staff', '9000000002', null, 'en').lastInsertRowid);
    const uDoc1 = Number(insUser.run('Dr. Card One', 'doc1@test.gov.example.invalid', hash, 'doctor', '9000000003', null, 'en').lastInsertRowid);
    const uDoc2 = Number(insUser.run('Dr. Card Two', 'doc2@test.gov.example.invalid', hash, 'doctor', '9000000004', null, 'en').lastInsertRowid);
    const uGenDoc = Number(insUser.run('Dr. Gen Med', 'gendoc@test.gov.example.invalid', hash, 'doctor', '9000000005', null, 'en').lastInsertRowid);

    pat1Id = Number(insUser.run('Patient One', 'p1@test.com.example.invalid', hash, 'patient', '9111111111', 'CS-2026-00001', 'en').lastInsertRowid);
    pat2Id = Number(insUser.run('Patient Two', 'p2@test.com.example.invalid', hash, 'patient', '9222222222', 'CS-2026-00002', 'ta').lastInsertRowid);
    pat3Id = Number(insUser.run('Patient Three', 'p3@test.com.example.invalid', hash, 'patient', '9333333333', 'CS-2026-00003', 'en').lastInsertRowid);

    const insDoc = db.prepare(`
      INSERT INTO doctor_profiles (user_id, department_id, specialization, experience_years, consultation_fee, available_days, start_time, end_time, consultation_duration_mins)
      VALUES (?, ?, ?, 10, 100, 'Mon,Tue,Wed,Thu,Fri', '09:00', '17:00', 30)
    `);
    doc1Id = Number(insDoc.run(uDoc1, cardioDeptId, 'Cardiology').lastInsertRowid);
    doc2Id = Number(insDoc.run(uDoc2, cardioDeptId, 'Cardiology').lastInsertRowid);
    genDocId = Number(insDoc.run(uGenDoc, genMedDeptId, 'General Medicine').lastInsertRowid);

    const hospitalId = db.prepare('SELECT id FROM hospitals ORDER BY id LIMIT 1').get().id;
    db.prepare('INSERT INTO hospital_departments (hospital_id, department_id) VALUES (?, ?)').run(hospitalId, cardioDeptId);
    db.prepare('UPDATE users SET hospital_id = ? WHERE id = ?').run(hospitalId, staffId);
    db.prepare('UPDATE doctor_profiles SET hospital_id = ?').run(hospitalId);

    // Lunch break 1:00 PM - 2:00 PM on doc1
    db.prepare("INSERT INTO doctor_breaks (doctor_id, day_of_week, start_time, end_time, label) VALUES (?, 'ALL', '13:00', '14:00', 'Lunch')").run(doc1Id);

    const sign = (id, email, role) => jwt.sign({ id, email, role, name: email }, JWT_SECRET, { expiresIn: '2h' });
    adminToken = sign(adminId, 'admin@test.gov.example.invalid', 'admin');
    staffToken = sign(staffId, 'staff@test.gov.example.invalid', 'staff');
    doc1Token = sign(uDoc1, 'doc1@test.gov.example.invalid', 'doctor');
    doc2Token = sign(uDoc2, 'doc2@test.gov.example.invalid', 'doctor');
    genDocToken = sign(uGenDoc, 'gendoc@test.gov.example.invalid', 'doctor');
    pat1Token = sign(pat1Id, 'p1@test.com.example.invalid', 'patient');
    pat2Token = sign(pat2Id, 'p2@test.com.example.invalid', 'patient');
    pat3Token = sign(pat3Id, 'p3@test.com.example.invalid', 'patient');
  });

  after(() => {
    closeDB();
    fs.rmSync(testDirectory, { recursive: true, force: true });
  });

  it('1. Prevents simultaneous double-booking and enforces break/holiday schedule validation', async () => {
    const targetDate = futureWeekday(5);

    // Concurrent booking attempts for exact same slot
    const [r1, r2] = await Promise.all([
      request('POST', '/api/appointments', {
        token: pat1Token,
        body: { doctor_id: doc1Id, appointment_date: targetDate, time_slot: '10:00 AM', symptoms: 'Checkup' }
      }),
      request('POST', '/api/appointments', {
        token: pat2Token,
        body: { doctor_id: doc1Id, appointment_date: targetDate, time_slot: '10:00 AM', symptoms: 'Checkup' }
      })
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409]);

    // Booking during lunch break (1:00 PM) should be rejected
    const breakAttempt = await request('POST', '/api/appointments', {
      token: pat3Token,
      body: { doctor_id: doc1Id, appointment_date: targetDate, time_slot: '1:00 PM' }
    });
    assert.equal(breakAttempt.status, 400);

    // Add holiday on future date and verify booking is blocked
    const holDate = futureWeekday(20);
    const holRes = await request('POST', '/api/admin/holidays', {
      token: adminToken,
      body: { holiday_date: holDate, title: 'Public Holiday' }
    });
    assert.equal(holRes.status, 201);

    const holAttempt = await request('POST', '/api/appointments', {
      token: pat3Token,
      body: { doctor_id: doc1Id, appointment_date: holDate, time_slot: '10:00 AM' }
    });
    assert.equal(holAttempt.status, 400);
  });

  it('2. Smart waiting list FIFO, 10-min offer expiry cascade, and atomic acceptance (plus Tamil notifications)', async () => {
    const dateStr = futureWeekday(7);

    // Patient 1 books 11:00 AM
    const b1 = await request('POST', '/api/appointments', {
      token: pat1Token,
      body: { doctor_id: doc1Id, appointment_date: dateStr, time_slot: '11:00 AM' }
    });
    assert.equal(b1.status, 201);
    const apptId = b1.data.appointment.id;

    // Patient 2 (Tamil) and Patient 3 join FIFO waitlist
    const w2 = await request('POST', '/api/waitlist', {
      token: pat2Token,
      body: { doctor_id: doc1Id, appointment_date: dateStr, time_slot: '11:00 AM' }
    });
    assert.equal(w2.status, 201);
    assert.equal(w2.data.queue_position, 1);

    const w3 = await request('POST', '/api/waitlist', {
      token: pat3Token,
      body: { doctor_id: doc1Id, appointment_date: dateStr, time_slot: '11:00 AM' }
    });
    assert.equal(w3.status, 201);
    assert.equal(w3.data.queue_position, 2);

    // Patient 1 cancels (>24h away) -> slot released to Patient 2
    const cancelRes = await request('DELETE', `/api/appointments/${apptId}`, { token: pat1Token });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.waitlist_offer_triggered, true);

    const db = getDB();
    const w2Row = db.prepare('SELECT * FROM waiting_list WHERE id = ?').get(w2.data.entry.id);
    assert.equal(w2Row.status, 'OFFERED');
    const rejectedResponse = await request('POST', `/api/waitlist/${w2Row.id}/respond`, {
      token: pat3Token,
      body: { action: 'reject' }
    });
    assert.equal(rejectedResponse.status, 403);
    assert.equal(db.prepare('SELECT status FROM background_jobs WHERE dedupe_key = ?').get(`wl_expire:${w2Row.id}`).status, 'PENDING');

    // Verify Patient 2 got a Tamil WAITLIST_OFFER notification
    const p2Notifs = await request('GET', '/api/notifications', { token: pat2Token });
    const taOfferNotif = p2Notifs.data.notifications.find((n) => n.type === 'WAITLIST_OFFER');
    assert.ok(taOfferNotif);
    assert.equal(taOfferNotif.language, 'ta');

    // Simulate 10-min expiry passing by rewinding offer_expires_at & job run_at
    const pastIso = new Date(Date.now() - 60000).toISOString();
    db.prepare('UPDATE waiting_list SET offer_expires_at = ? WHERE id = ?').run(pastIso, w2Row.id);
    db.prepare("UPDATE background_jobs SET run_at = ? WHERE dedupe_key = ?").run(pastIso, `wl_expire:${w2Row.id}`);

    const processed = await processDueJobs();
    assert.ok(processed >= 1);

    // Patient 2 should now be EXPIRED, and Patient 3 should be OFFERED!
    const w2After = db.prepare('SELECT status FROM waiting_list WHERE id = ?').get(w2Row.id);
    const w3After = db.prepare('SELECT status FROM waiting_list WHERE id = ?').get(w3.data.entry.id);
    assert.equal(w2After.status, 'EXPIRED');
    assert.equal(w3After.status, 'OFFERED');

    // Patient 3 accepts atomically -> confirmed appointment created
    const acceptRes = await request('POST', `/api/waitlist/${w3.data.entry.id}/respond`, {
      token: pat3Token,
      body: { action: 'accept' }
    });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.data.accepted, true);
    assert.equal(acceptRes.data.appointment.patient_id, pat3Id);
  });

  it('3. Enforces 24h cancellation policy, supports exceptional cancel approval, and no-show restriction + override', async () => {
    const db = getDB();
    const oneHourLater = new Date(Date.now() + 3600 * 1000);
    const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(oneHourLater);
    const localTime = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true
    }).format(oneHourLater);
    const minute = timeStringToMinutes(localTime);
    // Create a hospital-scoped visit inside the cancellation cutoff regardless of the current IST hour.
    const lateApptId = Number(db.prepare(`
      INSERT INTO appointments (patient_id, doctor_id, hospital_id, department_id,
        appointment_date, time_slot, start_minute, end_minute, status)
      SELECT ?, id, hospital_id, department_id, ?, ?, ?, ?, 'confirmed' FROM doctor_profiles WHERE id = ?
    `).run(pat1Id, localDate, localTime, minute, minute + 30, doc2Id).lastInsertRowid);

    // Normal patient cancel must fail with requires_exceptional_request
    const normalCancel = await request('DELETE', `/api/appointments/${lateApptId}`, { token: pat1Token });
    assert.equal(normalCancel.status, 400);
    assert.equal(normalCancel.data.requires_exceptional_request, true);

    // Submit exceptional cancellation request
    const excReq = await request('POST', `/api/appointments/${lateApptId}/exceptional-cancel`, {
      token: pat1Token,
      body: { reason: 'Sudden family hospitalization' }
    });
    assert.equal(excReq.status, 201);
    const pendingView = await request('GET', '/api/appointments', { token: pat1Token });
    assert.equal(pendingView.data.appointments.find(item => item.id === lateApptId).cancellation_request_status, 'PENDING');

    // Unauthorized patient trying to approve exceptional cancellation -> 403
    const unauthReview = await request('PATCH', `/api/admin/cancellation-requests/${excReq.data.request.id}`, {
      token: pat2Token,
      body: { decision: 'APPROVED' }
    });
    assert.equal(unauthReview.status, 403);

    // Staff approves exceptional cancellation -> appointment cancelled
    const staffApprove = await request('PATCH', `/api/admin/cancellation-requests/${excReq.data.request.id}`, {
      token: staffToken,
      body: { decision: 'APPROVED', notes: 'Verified valid emergency' }
    });
    assert.equal(staffApprove.status, 200);
    assert.equal(staffApprove.data.cancellation.appointment.status, 'cancelled');
    const approvedView = await request('GET', '/api/appointments', { token: pat1Token });
    assert.equal(approvedView.data.appointments.find(item => item.id === lateApptId).cancellation_request_status, 'APPROVED');

    // No-show restriction test: 3 no-shows block booking, staff override restores it
    db.prepare('UPDATE users SET no_show_count = 2 WHERE id = ?').run(pat2Id);
    const futureD = futureWeekday(10);
    const nsAppt = await request('POST', '/api/appointments', {
      token: pat2Token,
      body: { doctor_id: doc2Id, appointment_date: futureD, time_slot: '10:00 AM' }
    });
    assert.equal(nsAppt.status, 201);

    const markNs = await request('POST', `/api/appointments/${nsAppt.data.appointment.id}/no-show`, { token: staffToken });
    assert.equal(markNs.status, 200);

    // Patient 2 now restricted from booking
    const blockedBook = await request('POST', '/api/appointments', {
      token: pat2Token,
      body: { doctor_id: doc2Id, appointment_date: futureD, time_slot: '10:30 AM' }
    });
    assert.equal(blockedBook.status, 403);

    // Staff overrides restriction
    const overrideRes = await request('POST', `/api/admin/patients/${pat2Id}/override-restriction`, {
      token: staffToken,
      body: { reason: 'Patient apologized and verified' }
    });
    assert.equal(overrideRes.status, 200);

    const unblockedBook = await request('POST', '/api/appointments', {
      token: pat2Token,
      body: { doctor_id: doc2Id, appointment_date: futureD, time_slot: '10:30 AM' }
    });
    assert.equal(unblockedBook.status, 201);
  });

  it('4. OTP verification, shared phone number allowance, family profile, and idempotent payment callbacks', async () => {
    const otpReq = await request('POST', '/api/auth/otp/request', {
      body: { phone: '9888877777', purpose: 'registration' }
    });
    assert.equal(otpReq.status, 200);
    assert.ok(otpReq.data.dev_otp);

    // Register Patient A with OTP
    const regA = await request('POST', '/api/auth/register', {
      body: {
        name: 'Family Head',
        email: 'head@family.com.example.invalid',
        password: 'password123',
        phone: '9888877777',
        date_of_birth: '1980-01-01',
        otp_code: otpReq.data.dev_otp,
        require_otp: true
      }
    });
    assert.equal(regA.status, 201);
    assert.ok(regA.data.user.patient_uid.startsWith('CS-'));

    // Register another person sharing the same phone number -> MUST SUCCEED
    const regB = await request('POST', '/api/auth/register', {
      body: {
        name: 'Family Spouse',
        email: 'spouse@family.com.example.invalid',
        password: 'password123',
        phone: '9888877777',
        date_of_birth: '1982-05-10'
      }
    });
    assert.equal(regB.status, 201);

    // Add dependent family member
    const famRes = await request('POST', '/api/auth/family', {
      token: regA.data.token,
      body: { name: 'Child Dependent', relationship: 'Son', date_of_birth: '2018-04-04' }
    });
    assert.equal(famRes.status, 201);
    assert.ok(famRes.data.member.patient_uid.startsWith('CSF-'));

    // Online Payment + Duplicate Webhook Idempotency
    const payDate = futureWeekday(12);
    const bookPaid = await request('POST', '/api/appointments', {
      token: regA.data.token,
      body: { doctor_id: doc1Id, appointment_date: payDate, time_slot: '9:00 AM', payment_mode: 'ONLINE' }
    });
    assert.equal(bookPaid.status, 201);
    assert.equal(bookPaid.data.payment.status, 'PENDING');
    const order = bookPaid.data.gateway_order;

    const webhookBody = {
      order_id: order.order_id,
      payment_id: 'pay_mock_999',
      event_id: 'evt_unique_12345',
      status: 'PAID'
    };

    const signature = createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
      .update('caresync:sandbox:webhook:v1:').update(JSON.stringify(webhookBody)).digest('hex');
    const callback = { body: webhookBody, headers: { 'x-caresync-webhook-signature': signature } };
    const wh1 = await request('POST', '/api/payments/webhook', callback);
    assert.equal(wh1.status, 200);
    assert.equal(wh1.data.idempotent, false);
    assert.equal(wh1.data.payment.status, 'PAID');
    assert.ok(wh1.data.payment.receipt_number);

    // Duplicate callback with identical event_id
    const wh2 = await request('POST', '/api/payments/webhook', callback);
    assert.equal(wh2.status, 200);
    assert.equal(wh2.data.idempotent, true);
  });

  it('5. Consultation delay propagation, emergency queue insertion (anonymized), and doctor leave rescheduling', async () => {
    const delayDate = futureWeekday(14);

    // Book 3:30 PM and 4:00 PM (doctor ends at 5:00 PM / 17:00)
    const s1 = await request('POST', '/api/appointments', {
      token: pat1Token,
      body: { doctor_id: doc1Id, appointment_date: delayDate, time_slot: '3:30 PM' }
    });
    const s2 = await request('POST', '/api/appointments', {
      token: pat3Token,
      body: { doctor_id: doc1Id, appointment_date: delayDate, time_slot: '4:30 PM' }
    });
    assert.equal(s1.status, 201);
    assert.equal(s2.status, 201);

    // Doctor starts & ends s1 with 45 mins overrun -> s2 (original 4:30 PM) overflows past 5:00 PM closing!
    await request('POST', `/api/appointments/${s1.data.appointment.id}/start`, { token: doc1Token });
    const endRes = await request('POST', `/api/appointments/${s1.data.appointment.id}/end`, {
      token: doc1Token,
      body: { simulated_overrun_mins: 45 }
    });
    assert.equal(endRes.status, 200);
    assert.equal(endRes.data.overrun_detected, true);

    const updatedS2 = endRes.data.delay_propagation.updated.find((u) => u.appointment_id === s2.data.appointment.id);
    assert.equal(updatedS2.original_time_slot, '4:30 PM'); // Original preserved!
    assert.equal(updatedS2.delay_mins, 15); // 4:00 PM end + 45 = 4:45 PM -> 15 min delay from 4:30 PM
    assert.equal(updatedS2.overflow, true); // 4:45 + 30 = 5:15 PM > 5:00 PM closing!

    // OPD Check-in + Emergency Insertion + Anonymized Live Queue
    const todayStr = getHospitalTodayDateStr();
    getDB().prepare("UPDATE doctor_profiles SET available_days = 'Sun,Mon,Tue,Wed,Thu,Fri,Sat' WHERE id = ?").run(doc1Id);
    const walkIn = await request('POST', '/api/queue/walk-in', {
      token: staffToken,
      body: { doctor_id: doc1Id, patient_id: pat1Id, queue_date: todayStr }
    });
    assert.equal(walkIn.status, 201);

    const emerg = await request('POST', '/api/queue/emergency', {
      token: staffToken,
      body: { doctor_id: doc1Id, patient_id: pat3Id, queue_date: todayStr, pause_routine: true, reason: 'Clinician confirmed urgent priority' }
    });
    assert.equal(emerg.status, 201);
    assert.equal(emerg.data.routine_paused, true);

    // Check anonymized live queue as Patient 1 -> MUST NOT contain Patient 3's name or confidential data
    const liveQ = await request('GET', `/api/queue/live/${doc1Id}?date=${todayStr}`, { token: pat1Token });
    assert.equal(liveQ.status, 200);
    assert.equal(liveQ.data.queue_paused, true);
    assert.equal(JSON.stringify(liveQ.data).includes('Patient Three'), false);

    // Doctor Leave -> Creates reschedule offers -> Patient confirms explicitly
    const leaveDate = futureWeekday(16);
    const dispBook = await request('POST', '/api/appointments', {
      token: pat1Token,
      body: { doctor_id: doc1Id, appointment_date: leaveDate, time_slot: '9:30 AM' }
    });
    assert.equal(dispBook.status, 201);

    const leaveRequest = await request('POST', '/api/leaves', {
      token: doc1Token,
      body: { leave_date: leaveDate, leave_type: 'UNEXPECTED', reason: 'Medical conference' }
    });
    assert.equal(leaveRequest.status, 201);
    assert.equal(leaveRequest.data.request.status, 'PENDING');
    const leaveRes = await request('PATCH', `/api/leave-requests/${leaveRequest.data.request.id}`, {
      token: adminToken, body: { decision: 'APPROVED' }
    });
    assert.equal(leaveRes.status, 200);
    assert.equal(leaveRes.data.request.status, 'APPROVED');
    assert.ok(leaveRes.data.reschedule_offers_created.length >= 1);

    // New booking on leave date must be blocked
    const blockedLeaveBook = await request('POST', '/api/appointments', {
      token: pat3Token,
      body: { doctor_id: doc1Id, appointment_date: leaveDate, time_slot: '10:30 AM' }
    });
    assert.equal(blockedLeaveBook.status, 400);

    // Patient explicitly confirms the first reschedule offer (e.g. substitute doctor in Cardiology)
    const offerId = leaveRes.data.reschedule_offers_created[0].id;
    const confRes = await request('POST', `/api/reschedules/${offerId}/respond`, {
      token: pat1Token,
      body: { action: 'confirm' }
    });
    assert.equal(confRes.status, 200);
    assert.equal(confRes.data.confirmed, true);

    const db = getDB();
    const staleOffer = db.prepare(`
      INSERT INTO reschedule_offers (
        original_appointment_id, patient_id, offer_type, suggested_doctor_id, suggested_date, suggested_time_slot
      ) VALUES (?, ?, 'NEXT_WORKING_DAY', ?, ?, '10:00 AM')
    `).run(dispBook.data.appointment.id, pat1Id, doc1Id, futureWeekday(18)).lastInsertRowid;
    const staleResponse = await request('POST', `/api/reschedules/${staleOffer}/respond`, {
      token: pat1Token,
      body: { action: 'confirm' }
    });
    assert.equal(staleResponse.status, 410);
    assert.equal(db.prepare('SELECT status FROM reschedule_offers WHERE id = ?').get(staleOffer).status, 'EXPIRED');
  });

  it('6. Recommendations, referrals with authorization checks, server restart job recovery, and admin analytics', async () => {
    const db = getDB();
    // Department guidance ("Not Sure Which Doctor to Consult?")
    const guide = await request('POST', '/api/departments/guidance', {
      body: { symptoms: 'mild fever and cough' }
    });
    assert.equal(guide.status, 200);
    assert.equal(guide.data.recommended_department.is_general_medicine, 1);

    // Doctor recommendation + history
    const apptRow = db.prepare('SELECT id, patient_id FROM appointments WHERE doctor_id = ? LIMIT 1').get(doc1Id);
    const recRes = await request('POST', '/api/recommendations', {
      token: doc1Token,
      body: {
        appointment_id: apptRow.id,
        pre_consultation_instructions: 'Fasting for 8 hours prior to lipid panel',
        required_reports: 'Previous ECG, Lipid Profile'
      }
    });
    assert.equal(recRes.status, 201);

    // Specialist referral + strict access control
    const source = db.prepare(`
      INSERT INTO appointments (patient_id, doctor_id, appointment_date, time_slot, status)
      VALUES (?, ?, ?, '9:00 AM', 'completed')
    `).run(pat1Id, genDocId, futureWeekday(25)).lastInsertRowid;
    const refRes = await request('POST', '/api/referrals', {
      token: genDocToken,
      body: {
        to_department_id: cardioDeptId,
        to_doctor_id: doc1Id,
        patient_id: pat1Id,
        source_appointment_id: Number(source),
        notes: 'Evaluate persistent palpitations'
      }
    });
    assert.equal(refRes.status, 201, refRes.data.error);

    // Referred doctor authorized -> 200
    const authHist = await request('GET', `/api/referrals/${refRes.data.referral.id}/history`, { token: doc1Token });
    assert.equal(authHist.status, 200);

    // Unrelated patient -> 403 Forbidden
    const unauthHist = await request('GET', `/api/referrals/${refRes.data.referral.id}/history`, { token: pat3Token });
    assert.equal(unauthHist.status, 403);

    // Server restart recovery of stuck PROCESSING persistent jobs
    const jobId = enqueueJob({
      jobType: 'APPOINTMENT_REMINDER',
      payload: { appointmentId: apptRow.id, doctorName: 'Dr. Card One', date: '2026-12-10', timeSlot: '10:00 AM', reminderType: 'REMINDER_24H' },
      runAt: new Date(Date.now() - 10000).toISOString(),
      dedupeKey: `restart_test_${Date.now()}`
    });
    db.prepare("UPDATE background_jobs SET status = 'PROCESSING' WHERE id = ?").run(jobId);
    const recovered = recoverInterruptedJobs();
    assert.ok(recovered >= 1);
    const processed = await processDueJobs();
    assert.ok(processed >= 1);
    const jobAfter = db.prepare('SELECT status FROM background_jobs WHERE id = ?').get(jobId);
    assert.equal(jobAfter.status, 'COMPLETED');

    // Admin analytics & unauthorized check
    const patAnalytics = await request('GET', '/api/admin/analytics', { token: pat1Token });
    assert.equal(patAnalytics.status, 403);

    const adminAnalytics = await request('GET', '/api/admin/analytics', { token: adminToken });
    assert.equal(adminAnalytics.status, 200);
    assert.ok(adminAnalytics.data.appointments.total >= 1);
    assert.ok(adminAnalytics.data.metrics.recovered_cancelled_slots >= 1);
  });

  it('7. Preserves existing prescriptions API, staff-assisted registration, and API rate limiting', async () => {
    const db = getDB();
    const doc1Appt = db.prepare("SELECT id FROM appointments WHERE doctor_id = ? AND status = 'confirmed' LIMIT 1").get(doc1Id);
    assert.ok(doc1Appt);

    const prescRes = await request('POST', '/api/prescriptions', {
      token: doc1Token,
      body: {
        appointment_id: doc1Appt.id,
        diagnosis: 'Mild Hypertension',
        medicines: 'Amlodipine 5mg OD',
        notes: 'Low salt diet'
      }
    });
    assert.equal(prescRes.status, 201);

    const getPresc = await request('GET', '/api/prescriptions', { token: doc1Token });
    assert.equal(getPresc.status, 200);
    assert.ok(getPresc.data.prescriptions.length >= 1);

    // Staff-assisted patient registration
    const staffReg = await request('POST', '/api/admin/staff/register-patient', {
      token: staffToken,
      body: {
        name: 'Walk-in Senior Citizen',
        email: 'senior@walkin.gov.example.invalid',
        phone: '9777766666',
        fee_exempt: true,
        exemption_reason: 'Senior Citizen Waiver'
      }
    });
    assert.equal(staffReg.status, 201);
    assert.equal(staffReg.data.user.fee_exempt, true);
    assert.equal(staffReg.data.user.deposit_status, 'EXEMPT');

    // Rate limiting test when enabled
    const { resetRateLimits } = require('../middleware/rateLimit');
    resetRateLimits();
    process.env.DISABLE_RATE_LIMIT = 'false';
    try {
      let hit429 = false;
      for (let i = 0; i < 8; i++) {
        const res = await request('POST', '/api/auth/otp/request', { body: { phone: '9666655555' } });
        if (res.status === 429) hit429 = true;
      }
      assert.equal(hit429, true);
    } finally {
      process.env.DISABLE_RATE_LIMIT = 'true';
    }
  });
});
