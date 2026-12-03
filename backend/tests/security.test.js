const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { createHmac, randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');

process.env.NODE_ENV = 'test';
process.env.PAYMENT_WEBHOOK_SECRET = randomBytes(32).toString('hex');
const jwt = require('jsonwebtoken');
const { createApp } = require('../server');
const { JWT_SECRET } = require('../middleware/auth');
const { getDB, closeDB } = require('../db/database');
const { calculateDoctorDailyCapacity } = require('../services/hospitalService');
const { getDayAbbrev, getHospitalTodayDateStr } = require('../utils/time');

function signWebhook(body) {
  return createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
    .update('caresync:sandbox:webhook:v1:').update(JSON.stringify(body)).digest('hex');
}

describe('Phase 2 security regression', () => {
  let directory, db, server, base, first, second, admin, localAdmin, unassigned;
  const day = getHospitalTodayDateStr();

  async function request(method, pathname, token, body, headers = {}) {
    const response = await fetch(base + '/api' + pathname, {
      method,
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers
      },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    });
    return { status: response.status, data: await response.json(), headers: response.headers };
  }

  function user(role, suffix, hospitalId = null) {
    const email = role + '-' + suffix + '@example.invalid';
    const id = Number(db.prepare('INSERT INTO users (name, email, password_hash, role, hospital_id) VALUES (?, ?, ?, ?, ?)')
      .run(role + ' ' + suffix, email, 'synthetic-test-hash', role, hospitalId).lastInsertRowid);
    return { id, token: jwt.sign({ id }, JWT_SECRET, { expiresIn: '1h' }) };
  }

  function setupHospital(suffix, amount) {
    const hospital = Number(db.prepare(`
      INSERT INTO hospitals (code, name, type, address, operating_days)
      VALUES (?, ?, 'DISTRICT_HOSPITAL', 'Synthetic address', 'Sun,Mon,Tue,Wed,Thu,Fri,Sat')
    `).run('SEC-' + suffix, 'Synthetic Hospital ' + suffix).lastInsertRowid);
    const staff = user('staff', suffix, hospital);
    const patient = user('patient', suffix);
    const doctor = user('doctor', suffix, hospital);
    const doctorId = Number(db.prepare(`
      INSERT INTO doctor_profiles (user_id, hospital_id, specialization, consultation_fee, available_days)
      VALUES (?, ?, 'Medicine', ?, 'Sun,Mon,Tue,Wed,Thu,Fri,Sat')
    `).run(doctor.id, hospital, amount).lastInsertRowid);
    const appointment = Number(db.prepare(`
      INSERT INTO appointments (patient_id, doctor_id, hospital_id, appointment_date, time_slot, status)
      VALUES (?, ?, ?, ?, '9:00 AM', 'confirmed')
    `).run(patient.id, doctorId, hospital, day).lastInsertRowid);
    const payment = Number(db.prepare(`
      INSERT INTO payments (appointment_id, patient_id, amount, payment_mode, status)
      VALUES (?, ?, ?, 'PAY_AT_HOSPITAL', 'PENDING')
    `).run(appointment, patient.id, amount).lastInsertRowid);
    const cancellation = Number(db.prepare(`
      INSERT INTO cancellation_requests (appointment_id, patient_id, reason, status) VALUES (?, ?, 'Fixture', 'PENDING')
    `).run(appointment, patient.id).lastInsertRowid);
    const familyMember = Number(db.prepare(`
      INSERT INTO family_members (primary_user_id, name, relationship, patient_uid)
      VALUES (?, 'Synthetic Relative', 'Sibling', ?)
    `).run(patient.id, 'FAMILY-SEC-' + suffix).lastInsertRowid);
    return { hospital, doctor, patient, staff, doctorId, appointment, payment, cancellation, familyMember };
  }

  before(async () => {
    directory = mkdtempSync(path.join(tmpdir(), 'caresync-security-'));
    const app = createApp({ dbPath: path.join(directory, 'isolated.db') });
    db = getDB();
    first = setupHospital('A', 120);
    second = setupHospital('B', 740);
    admin = user('admin', 'global');
    localAdmin = user('admin', 'local', first.hospital);
    unassigned = user('staff', 'unassigned');
    await new Promise((resolve, reject) => {
      server = app.listen(0, '127.0.0.1', resolve);
      server.on('error', reject);
    });
    base = 'http://127.0.0.1:' + server.address().port;
  });

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    closeDB();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it('scopes OPD reads and writes while preserving check-in and emergency handling', async () => {
    const walkIn = { doctor_id: second.doctorId, patient_id: second.patient.id, reason: 'Clinician confirmed urgent priority' };
    assert.equal((await request('POST', '/queue/walk-in', first.staff.token, walkIn)).status, 403);
    assert.equal((await request('POST', '/queue/walk-in', second.staff.token, {
      ...walkIn, family_member_id: first.familyMember
    })).status, 403);
    const entry = await request('POST', '/queue/walk-in', second.staff.token, walkIn);
    assert.equal(entry.status, 201);
    const queueId = entry.data.queue_entry.id;
    const queue = '/queue/doctor/' + second.doctorId;
    for (const actor of [first.staff, first.doctor, localAdmin, unassigned]) {
      assert.equal((await request('GET', queue, actor.token)).status, 403);
    }
    for (const actor of [second.staff, second.doctor, admin]) {
      assert.equal((await request('GET', queue, actor.token)).data.queue[0].id, queueId);
    }
    assert.equal((await request('PATCH', '/queue/' + queueId + '/priority', first.staff.token, { priority_score: 18 })).status, 403);
    assert.equal((await request('PATCH', '/queue/' + queueId + '/status', first.doctor.token, { status: 'COMPLETED' })).status, 403);
    assert.equal((await request('PATCH', '/queue/' + queueId + '/status', second.doctor.token, { status: 'COMPLETED' })).status, 200);
    assert.equal((await request('POST', '/queue/emergency', first.staff.token, walkIn)).status, 403);
    assert.equal((await request('POST', '/queue/emergency', second.staff.token, walkIn)).status, 201);
    assert.equal((await request('POST', '/queue/resume', first.staff.token, walkIn)).status, 403);
    assert.equal((await request('POST', '/queue/resume', second.staff.token, walkIn)).status, 200);
    assert.equal((await request('POST', '/queue/check-in', first.patient.token, { appointment_id: second.appointment })).status, 403);
    assert.equal((await request('POST', '/queue/check-in', first.staff.token, { appointment_id: second.appointment })).status, 403);
    assert.equal((await request('POST', '/queue/check-in', second.patient.token, { appointment_id: second.appointment })).status, 201);
    const publicQueue = await request('GET', '/queue/live/' + second.doctorId);
    assert.equal(publicQueue.status, 200);
    assert.ok(!JSON.stringify(publicQueue.data).includes('patient_id'));
  });

  it('restricts leave records to the doctor, assigned hospital, or global administration', async () => {
    const payload = { doctor_id: second.doctorId, leave_date: day, reason: 'Synthetic internal reason' };
    for (const actor of [first.patient, first.staff, first.doctor, localAdmin]) {
      assert.equal((await request('POST', '/leaves', actor.token, payload)).status, 403);
    }
    const opened = await request('POST', '/leaves', second.doctor.token, payload);
    assert.equal(opened.status, 201);
    assert.equal(opened.data.request.status, 'PENDING');
    assert.deepEqual((await request('GET', '/leave-requests', localAdmin.token)).data.requests, []);
    assert.equal((await request('PATCH', '/leave-requests/' + opened.data.request.id, localAdmin.token, { decision: 'APPROVED' })).status, 403);
    const approved = await request('PATCH', '/leave-requests/' + opened.data.request.id, admin.token, { decision: 'APPROVED' });
    assert.equal(approved.status, 200);
    assert.equal(approved.data.request.status, 'APPROVED');
    assert.equal((await request('GET', '/leaves', first.patient.token)).status, 403);
    for (const actor of [first.staff, first.doctor, localAdmin]) {
      assert.deepEqual((await request('GET', '/leaves', actor.token)).data.leaves, []);
    }
    for (const actor of [second.staff, second.doctor, admin]) {
      assert.equal((await request('GET', '/leaves', actor.token)).data.leaves[0].id, approved.data.leave.id);
    }
    const publicSlots = await request('GET', '/doctors/' + second.doctorId + '/slots?date=' + day);
    assert.equal(publicSlots.status, 200);
    assert.ok(!JSON.stringify(publicSlots.data).includes(payload.reason));
  });

  it('limits payment receipts, counter payments, cancellation reviews and analytics to the appropriate hospital', async () => {
    const receiptPath = '/payments/' + second.payment + '/receipt';
    for (const actor of [first.staff, first.patient, first.doctor, localAdmin]) {
      assert.equal((await request('GET', receiptPath, actor.token)).status, 403);
    }
    for (const actor of [second.patient, second.staff, admin]) {
      assert.equal((await request('GET', receiptPath, actor.token)).data.payment.id, second.payment);
    }
    const list = await request('GET', '/payments', first.staff.token);
    assert.deepEqual(list.data.payments.map(row => row.id), [first.payment]);
    const confirm = '/payments/' + second.payment + '/confirm-offline';
    assert.equal((await request('POST', confirm, first.staff.token)).status, 403);
    assert.equal((await request('POST', confirm, second.staff.token)).data.payment.status, 'PAID');

    const review = '/admin/cancellation-requests';
    const own = await request('GET', review, first.staff.token);
    assert.deepEqual(own.data.cancellation_requests.map(row => row.id), [first.cancellation]);
    assert.equal((await request('PATCH', review + '/' + second.cancellation, first.staff.token, { decision: 'APPROVED' })).status, 403);
    assert.equal((await request('PATCH', review + '/' + second.cancellation, second.staff.token, { decision: 'REJECTED' })).data.request.status, 'REJECTED');
    assert.equal((await request('PATCH', '/appointments/' + second.appointment + '/status', first.staff.token, { status: 'cancelled' })).status, 403);
    assert.equal((await request('POST', '/appointments/' + second.appointment + '/no-show', first.doctor.token)).status, 403);
    assert.equal((await request('POST', '/admin/patients/' + second.patient.id + '/override-restriction', first.staff.token, { reason: 'Fixture' })).status, 403);

    const report = await request('GET', '/admin/analytics', first.staff.token);
    assert.equal(report.data.appointments.total, 1);
    assert.deepEqual(report.data.doctor_utilization.map(row => row.doctor_id), [first.doctorId]);
    assert.equal(report.data.payment_summary[0].total_amount, 120);
    assert.equal(report.data.metrics.average_waiting_time_mins, 0);
    assert.equal((await request('GET', '/admin/analytics', admin.token)).data.appointments.total, 3);
    assert.equal((await request('GET', '/admin/analytics', first.patient.token)).status, 403);
  });

  it('keeps the original hospital on a queue entry and leave record after doctor reassignment', async () => {
    db.prepare('UPDATE doctor_profiles SET hospital_id = ? WHERE id = ?').run(first.hospital, second.doctorId);
    try {
      const queue = await request('GET', '/queue/doctor/' + second.doctorId, first.staff.token);
      assert.deepEqual(queue.data.queue, []);
      const leave = await request('GET', '/leaves', first.staff.token);
      assert.deepEqual(leave.data.leaves, []);
      assert.equal((await request('GET', '/leaves', second.staff.token)).data.leaves.length, 1);
    } finally {
      db.prepare('UPDATE doctor_profiles SET hospital_id = ? WHERE id = ?').run(second.hospital, second.doctorId);
    }
  });

  it('verifies sandbox callbacks before processing and preserves authorized idempotency', async () => {
    const paymentId = Number(db.prepare(`
      INSERT INTO payments (patient_id, amount, payment_mode, status, gateway_order_id)
      VALUES (?, 500, 'ONLINE', 'PENDING', 'fixture-order')
    `).run(first.patient.id).lastInsertRowid);
    const endpoint = '/payments/webhook';
    const body = { order_id: 'fixture-order', payment_id: 'fixture-payment', event_id: 'fixture-event', status: 'PAID' };
    assert.equal((await request('POST', endpoint, null, body)).status, 401);
    assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(paymentId).status, 'PENDING');
    const headers = { 'X-CareSync-Webhook-Signature': signWebhook(body) };
    const confirmation = await request('POST', endpoint, null, body, headers);
    assert.equal(confirmation.status, 200);
    assert.equal(confirmation.data.payment.status, 'PAID');
    assert.equal((await request('POST', endpoint, null, body, headers)).data.idempotent, true);
    assert.equal((await request('POST', '/payments/confirm-online', second.patient.token, body)).status, 403);
    assert.equal((await request('POST', '/payments/confirm-online', first.patient.token, body)).status, 401);
  });

  it('restricts sandbox checkout to the payment owner and issues one receipt across retries', async () => {
    const paymentId = Number(db.prepare(`
      INSERT INTO payments (patient_id, amount, payment_mode, status, gateway_order_id)
      VALUES (?, 250, 'ONLINE', 'PENDING', 'patient-dashboard-order')
    `).run(first.patient.id).lastInsertRowid);
    const endpoint = '/payments/' + paymentId + '/sandbox-checkout';
    assert.equal((await request('GET', '/payments/options', first.patient.token)).data.sandbox_online, true);
    assert.equal((await request('POST', endpoint, first.staff.token)).status, 403);
    assert.equal((await request('POST', endpoint, second.patient.token)).status, 404);
    assert.equal(db.prepare('SELECT status FROM payments WHERE id = ?').get(paymentId).status, 'PENDING');
    const checkout = await request('POST', endpoint, first.patient.token);
    assert.equal(checkout.status, 200);
    assert.equal(checkout.data.payment.status, 'PAID');
    assert.match(checkout.data.payment.receipt_number, /^RCPT-/);
    assert.equal((await request('POST', endpoint, first.patient.token)).data.idempotent, true);
    const receiptUrl = '/payments/' + paymentId + '/receipt';
    assert.equal((await request('GET', receiptUrl, second.patient.token)).status, 403);
    const receipt = await request('GET', receiptUrl, first.patient.token);
    assert.equal(receipt.data.payment.receipt_number, checkout.data.payment.receipt_number);
    assert.equal(receipt.data.transactions.length, 1);
  });

  it('requires valid identity, applies security headers, and returns centralized JSON errors', async () => {
    const missing = await request('GET', '/admin/analytics');
    assert.equal(missing.status, 401);
    assert.equal((await request('GET', '/admin/analytics', unassigned.token)).status, 403);
    const health = await request('GET', '/health');
    assert.match(health.headers.get('content-security-policy'), /frame-ancestors/);
    assert.equal(health.headers.get('cache-control'), 'no-store');
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-powered-by'), null);
    assert.equal((await request('POST', '/auth/login', null, '{')).status, 400);
    assert.equal((await request('GET', '/missing-test-route')).status, 404);
  });

  it('rejects missing or weak JWT secrets in production and disables mock online routes', async () => {
    for (const secret of ['', 'short-fixture']) {
      const child = spawnSync(process.execPath, ['-e', "require('./middleware/auth')"], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, NODE_ENV: 'production', JWT_SECRET: secret },
        encoding: 'utf8'
      });
      assert.equal(child.status, 1, child.error?.message);
      assert.match(child.stderr, /requires a strong, unique JWT_SECRET/);
    }
    process.env.NODE_ENV = 'production';
    try {
      assert.equal((await request('POST', '/payments/webhook', null, {})).status, 503);
      assert.equal((await request('POST', '/payments/confirm-online', first.patient.token, {})).status, 503);
      assert.equal((await request('POST', '/payments/1/sandbox-checkout', first.patient.token)).status, 503);
      assert.equal((await request('GET', '/payments/options', first.patient.token)).data.sandbox_online, false);
      assert.equal((await request('GET', '/auth/registration-options')).data.mobile_otp, false);
      assert.equal((await request('POST', '/auth/otp/request', null, { phone: '9000000000' })).status, 503);
    } finally {
      process.env.NODE_ENV = 'test';
    }
  });

  it('uses the date string weekday independently of the host time zone', () => {
    assert.equal(getDayAbbrev('2026-12-02'), 'Wed');
    const doctor = db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(first.doctorId);
    assert.ok(calculateDoctorDailyCapacity(db, doctor, day, first.hospital).max_daily_capacity > 0);
  });
});
