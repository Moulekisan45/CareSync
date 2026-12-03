const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { tmpdir } = require('node:os');
const { mkdtempSync } = fs;
process.env.NODE_ENV = 'test';
const testDirectory = mkdtempSync(path.join(tmpdir(), 'caresync-phase1-'));
const TEST_DB_PATH = path.join(testDirectory, 'caresync.db');
const { createApp } = require('../server');
const { getDB, closeDB } = require('../db/database');
const { JWT_SECRET } = require('../middleware/auth');
const { addDaysToDateStr, getDayAbbrev, getHospitalTodayDateStr } = require('../utils/time');

const today = getHospitalTodayDateStr();
let monday = addDaysToDateStr(today, 1);
while (getDayAbbrev(monday) !== 'Mon') monday = addDaysToDateStr(monday, 1);
const tuesday = addDaysToDateStr(monday, 1);
const wednesday = addDaysToDateStr(monday, 2);
const thursday = addDaysToDateStr(monday, 3);

let server;
let baseUrl;

function request(method, urlPath, { token = null, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseUrl);
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: data ? JSON.parse(data) : {} });
        } catch {
          resolve({ status: res.statusCode, data });
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function sign(id, email, role, hospitalId = null) {
  return jwt.sign({ id, name: email, email, role, hospital_id: hospitalId }, JWT_SECRET, { expiresIn: '1h' });
}

describe('CareSync Phase 1 - Government Hospital Architecture Acceptance Tests', () => {
  let adminToken, staffH1Token, staffH2Token, doc1Token, pat1Token, pat2Token;
  let h1Id, h2Id, p1Id, p2Id;
  let dGenMedId, dCardioId, dNeuroId;
  let docGen1Id, docGen2Id, docCardioId;

  before(async () => {

    const app = createApp({ dbPath: TEST_DB_PATH, startJobs: false });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });

    const db = getDB();
    const hash = bcrypt.hashSync('pass1234', 10);

    // Create 2 hospitals (District & Medical College)
    h1Id = Number(db.prepare(`
      INSERT INTO hospitals (code, name, type, address, contact_phone, open_time, close_time, operating_days, is_active)
      VALUES ('DGH-T1', 'District Hospital Test', 'DISTRICT_HOSPITAL', 'Main Rd', '044-111111', '08:00', '17:00', 'Mon,Tue,Wed,Thu,Fri,Sat', 1)
    `).run().lastInsertRowid);

    h2Id = Number(db.prepare(`
      INSERT INTO hospitals (code, name, type, address, contact_phone, open_time, close_time, operating_days, is_active)
      VALUES ('GMC-T2', 'Medical College Test', 'MEDICAL_COLLEGE', 'College Rd', '044-222222', '08:00', '18:00', 'Mon,Tue,Wed,Thu,Fri,Sat', 1)
    `).run().lastInsertRowid);

    dGenMedId = db.prepare("SELECT id FROM departments WHERE code = 'GENMED'").get().id;
    dCardioId = Number(db.prepare("INSERT INTO departments (code, name, description, is_general_medicine) VALUES ('CARD_T', 'Cardiology', 'Heart', 0)").run().lastInsertRowid);
    dNeuroId = Number(db.prepare("INSERT INTO departments (code, name, description, is_general_medicine) VALUES ('NEURO_T', 'Neurology', 'Brain', 0)").run().lastInsertRowid);

    // DGH-T1 has General Medicine only; GMC-T2 has General Medicine, Cardiology, Neurology
    db.prepare('INSERT INTO hospital_departments (hospital_id, department_id, is_active) VALUES (?, ?, 1)').run(h1Id, dGenMedId);
    db.prepare('INSERT INTO hospital_departments (hospital_id, department_id, is_active) VALUES (?, ?, 1)').run(h2Id, dGenMedId);
    db.prepare('INSERT INTO hospital_departments (hospital_id, department_id, is_active) VALUES (?, ?, 1)').run(h2Id, dCardioId);
    db.prepare('INSERT INTO hospital_departments (hospital_id, department_id, is_active) VALUES (?, ?, 1)').run(h2Id, dNeuroId);

    const insUser = db.prepare(`
      INSERT INTO users (name, email, password_hash, role, phone, hospital_id, patient_uid, phone_verified)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const adminId = Number(insUser.run('Super Admin', 'admin@gov.in.example.invalid', hash, 'admin', '9100000001', null, null).lastInsertRowid);
    const s1Id = Number(insUser.run('Staff H1', 'staff1@gov.in.example.invalid', hash, 'staff', '9100000002', h1Id, null).lastInsertRowid);
    const s2Id = Number(insUser.run('Staff H2', 'staff2@gov.in.example.invalid', hash, 'staff', '9100000003', h2Id, null).lastInsertRowid);
    const uDoc1 = Number(insUser.run('Dr. Gen One', 'gen1@gov.in.example.invalid', hash, 'doctor', '9100000004', h1Id, null).lastInsertRowid);
    const uDoc2 = Number(insUser.run('Dr. Gen Two', 'gen2@gov.in.example.invalid', hash, 'doctor', '9100000005', h1Id, null).lastInsertRowid);
    const uDoc3 = Number(insUser.run('Dr. Cardio GMC', 'cardio@gov.in.example.invalid', hash, 'doctor', '9100000006', h2Id, null).lastInsertRowid);
    p1Id = Number(insUser.run('Patient One', 'p1@test.com.example.invalid', hash, 'patient', '9100000007', null, 'CS-2026-80001').lastInsertRowid);
    p2Id = Number(insUser.run('Patient Two', 'p2@test.com.example.invalid', hash, 'patient', '9100000008', null, 'CS-2026-80002').lastInsertRowid);

    const insDoc = db.prepare(`
      INSERT INTO doctor_profiles (
        user_id, hospital_id, department_id, specialization, experience_years, consultation_fee,
        available_days, start_time, end_time, consultation_duration_mins, online_quota, walkin_quota, referral_quota
      ) VALUES (?, ?, ?, ?, ?, ?, 'Mon,Tue,Wed,Thu,Fri,Sat', ?, ?, ?, ?, ?, ?)
    `);

    // Gen1: 09:00-13:00 (240 mins) / 30 = 8 slots (5 online, 2 walkin, 1 referral)
    docGen1Id = Number(insDoc.run(uDoc1, h1Id, dGenMedId, 'General Medicine', 10, 0, '09:00', '13:00', 30, 5, 2, 1).lastInsertRowid);
    // Gen2: 09:00-13:00 (240 mins) / 30 = 8 slots (5 online, 2 walkin, 1 referral)
    docGen2Id = Number(insDoc.run(uDoc2, h1Id, dGenMedId, 'General Medicine', 6, 0, '09:00', '13:00', 30, 5, 2, 1).lastInsertRowid);
    // Cardio GMC: 10:00-12:00 (120 mins) / 30 = 4 slots (1 online, 2 walkin, 1 referral)
    docCardioId = Number(insDoc.run(uDoc3, h2Id, dCardioId, 'Cardiologist', 12, 100, '10:00', '12:00', 30, 1, 2, 1).lastInsertRowid);

    adminToken = sign(adminId, 'admin@gov.in.example.invalid', 'admin', null);
    staffH1Token = sign(s1Id, 'staff1@gov.in.example.invalid', 'staff', h1Id);
    staffH2Token = sign(s2Id, 'staff2@gov.in.example.invalid', 'staff', h2Id);
    doc1Token = sign(uDoc1, 'gen1@gov.in.example.invalid', 'doctor', h1Id);
    pat1Token = sign(p1Id, 'p1@test.com.example.invalid', 'patient', null);
    pat2Token = sign(p2Id, 'p2@test.com.example.invalid', 'patient', null);
  });

  after(async () => {
    closeDB();
    if (server) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(testDirectory, { recursive: true, force: true });
  });

  it('1. Hospital and department filtering (not every hospital has every specialist)', async () => {
    const hospRes = await request('GET', '/api/hospitals?active=true');
    assert.equal(hospRes.status, 200);
    assert.ok(hospRes.data.hospitals.some((h) => h.id === h1Id));
    assert.ok(hospRes.data.hospitals.some((h) => h.id === h2Id));

    const dghDepts = await request('GET', `/api/departments?hospital_id=${h1Id}`);
    assert.equal(dghDepts.status, 200);
    assert.equal(dghDepts.data.departments.length, 1);
    assert.equal(dghDepts.data.departments[0].code, 'GENMED');

    const gmcDepts = await request('GET', `/api/departments?hospital_id=${h2Id}`);
    assert.equal(gmcDepts.status, 200);
    assert.equal(gmcDepts.data.departments.length, 3);

    const h1Docs = await request('GET', `/api/doctors?hospital_id=${h1Id}&date=${monday}`);
    assert.equal(h1Docs.status, 200);
    assert.equal(h1Docs.data.doctors.length, 2);
    assert.equal(h1Docs.data.doctors[0].capacity.max_daily_capacity, 8);
  });

  it('2. Role-based authorization & prevention of privileged public registration', async () => {
    for (const badRole of ['admin', 'staff', 'doctor']) {
      const regRes = await request('POST', '/api/auth/register', {
        body: { name: 'Attacker', email: `bad_${badRole}@test.com.example.invalid`, password: 'password123', role: badRole }
      });
      assert.equal(regRes.status, 403);
    }

    // Staff at Hospital 1 cannot book for Hospital 2 or edit Hospital 2 doctor schedule
    const crossBook = await request('POST', '/api/appointments', {
      token: staffH1Token,
      body: { doctor_id: docCardioId, appointment_date: monday, time_slot: '10:00 AM', booking_type: 'WALK_IN', patient_id: p2Id }
    });
    assert.equal(crossBook.status, 403);

    const crossSchedule = await request('PATCH', `/api/admin/doctors/${docCardioId}/schedule`, {
      token: staffH1Token,
      body: { start_time: '09:00', end_time: '13:00' }
    });
    assert.equal(crossSchedule.status, 403);
  });

  it('3. Capacity calculation, quota validation, and channel quota enforcement', async () => {
    // Attempt to set quotas exceeding max_daily_capacity (docCardioId has 120m / 30m = 4 slots)
    const badQuota = await request('PATCH', `/api/admin/doctors/${docCardioId}/schedule`, {
      token: adminToken,
      body: { online_quota: 3, walkin_quota: 2, referral_quota: 1 } // sum = 6 > 4
    });
    assert.equal(badQuota.status, 400);

    // docCardioId has online_quota = 1, walkin_quota = 2
    const online1 = await request('POST', '/api/appointments', {
      token: pat1Token,
      body: { doctor_id: docCardioId, appointment_date: tuesday, time_slot: '10:00 AM' }
    });
    assert.equal(online1.status, 201);

    // 2nd online booking for docCardioId on same date must fail (409) even though 3 total slots remain
    const online2 = await request('POST', '/api/appointments', {
      token: pat2Token,
      body: { doctor_id: docCardioId, appointment_date: tuesday, time_slot: '10:30 AM' }
    });
    assert.equal(online2.status, 409);

    // Staff at Hospital 2 CAN still book a WALK_IN appointment for docCardioId on that date!
    const walkin1 = await request('POST', '/api/appointments', {
      token: staffH2Token,
      body: { doctor_id: docCardioId, appointment_date: tuesday, time_slot: '10:30 AM', booking_type: 'WALK_IN', patient_id: p2Id }
    });
    assert.equal(walkin1.status, 201);
  });

  it('4. "Not Sure Which Department?" guidance & automatic doctor allocation load balancing', async () => {
    const guidance = await request('POST', '/api/departments/guidance', {
      body: { symptoms: 'mild fever and cough', hospital_id: h1Id }
    });
    assert.equal(guidance.status, 200);
    assert.equal(guidance.data.recommended_department.code, 'GENMED');
    assert.equal(guidance.data.available_doctors.length, 2);

    // Auto-allocate 1st booking in General Medicine at H1 -> picks docGen1Id (higher exp, 0 workload)
    const auto1 = await request('POST', '/api/appointments', {
      token: pat1Token,
      body: { hospital_id: h1Id, department_id: dGenMedId, appointment_date: wednesday, auto_assign: true }
    });
    assert.equal(auto1.status, 201);
    assert.equal(auto1.data.auto_allocated, true);
    assert.equal(auto1.data.appointment.doctor_id, docGen1Id);

    // Auto-allocate 2nd booking -> load-balances to docGen2Id (0 workload vs 1 workload)
    const auto2 = await request('POST', '/api/appointments', {
      token: pat2Token,
      body: { hospital_id: h1Id, department_id: dGenMedId, appointment_date: wednesday, auto_assign: true }
    });
    assert.equal(auto2.status, 201);
    assert.equal(auto2.data.appointment.doctor_id, docGen2Id);
  });

  it('5. Concurrent booking attempts prevent overbooking atomically', async () => {
    const [r1, r2, r3] = await Promise.all([
      request('POST', '/api/appointments', {
        token: pat1Token,
        body: { doctor_id: docGen1Id, appointment_date: thursday, time_slot: '11:00 AM' }
      }),
      request('POST', '/api/appointments', {
        token: pat2Token,
        body: { doctor_id: docGen1Id, appointment_date: thursday, time_slot: '11:00 AM' }
      }),
      request('POST', '/api/appointments', {
        token: staffH1Token,
        body: { doctor_id: docGen1Id, appointment_date: thursday, time_slot: '11:00 AM', booking_type: 'WALK_IN', patient_id: p2Id }
      })
    ]);

    const statuses = [r1.status, r2.status, r3.status].sort();
    assert.deepEqual(statuses, [201, 409, 409]);
  });

  it('6. Regression: IST date arithmetic, break-aware analytics utilization, and prescriptions RBAC', async () => {

    const { getHospitalAnalytics } = require('../services/analyticsService');
    const db = getDB();

    // 1) IST date addition must not shift backward due to UTC conversion
    assert.equal(addDaysToDateStr('2026-12-01', 1), '2026-12-02');
    assert.equal(addDaysToDateStr('2026-12-31', 1), '2027-01-01');

    // 2) Analytics utilization accounts for breaks and matches reporting date
    db.prepare("INSERT INTO doctor_breaks (doctor_id, day_of_week, start_time, end_time, label) VALUES (?, 'ALL', '11:00', '11:30', 'Tea Break')").run(docCardioId);
    // docCardioId is 10:00-12:00 (120m) - 30m break = 90m / 30m = 3 slots; 2 bookings on the test Tuesday
    const analytics = getHospitalAnalytics(tuesday);
    const cardioUtil = analytics.doctor_utilization.find((d) => d.doctor_id === docCardioId);
    assert.ok(cardioUtil);
    assert.equal(cardioUtil.available_working_minutes, 90);
    assert.equal(cardioUtil.daily_slot_capacity, 3);
    assert.equal(cardioUtil.active_bookings, 2);
    assert.equal(cardioUtil.utilization_percent, 66.7);

    // 3) Prescriptions RBAC: admin gets array (never undefined), staff scoped to own hospital_id
    const apptH1 = db.prepare('SELECT id FROM appointments WHERE hospital_id = ? LIMIT 1').get(h1Id);
    assert.ok(apptH1);
    db.prepare('INSERT INTO prescriptions (appointment_id, diagnosis, medicines, notes) VALUES (?, ?, ?, ?)')
      .run(apptH1.id, 'Viral Fever', 'Paracetamol', 'Rest');

    const adminRx = await request('GET', '/api/prescriptions', { token: adminToken });
    assert.equal(adminRx.status, 200);
    assert.ok(Array.isArray(adminRx.data.prescriptions));
    assert.ok(adminRx.data.prescriptions.some((p) => p.appointment_id === apptH1.id));

    const staffH1Rx = await request('GET', '/api/prescriptions', { token: staffH1Token });
    assert.equal(staffH1Rx.status, 200);
    assert.ok(staffH1Rx.data.prescriptions.some((p) => p.appointment_id === apptH1.id));

    const staffH2Rx = await request('GET', '/api/prescriptions', { token: staffH2Token });
    assert.equal(staffH2Rx.status, 200);
    assert.equal(staffH2Rx.data.prescriptions.some((p) => p.appointment_id === apptH1.id), false);

    // Unassigned staff without hospital_id -> 403
    const { lastInsertRowid } = getDB().prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'staff')")
      .run('Unassigned Staff', 'unassigned@gov.in.example.invalid', 'synthetic-test-hash');
    const unassignedStaffToken = sign(Number(lastInsertRowid), 'unassigned@gov.in.example.invalid', 'staff', null);
    const deniedRx = await request('GET', '/api/prescriptions', { token: unassignedStaffToken });
    assert.equal(deniedRx.status, 403);
  });
});
