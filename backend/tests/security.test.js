const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHmac, randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');

process.env.NODE_ENV = 'test';
process.env.PAYMENT_WEBHOOK_SECRET = randomBytes(32).toString('hex');
const { startIsolatedApp, signToken } = require('./helpers/testEnv');
const { calculateDoctorDailyCapacity } = require('../services/hospitalService');
const { getDayAbbrev, getHospitalTodayDateStr } = require('../utils/time');

function signWebhook(body) {
  return createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
    .update('caresync:sandbox:webhook:v1:').update(JSON.stringify(body)).digest('hex');
}

describe('Phase 2 security regression', () => {
  let env, db, first, second, admin, localAdmin, unassigned;
  const day = getHospitalTodayDateStr();

  const request = (method, pathname, token, body, headers = {}) =>
    env.request(method, pathname, { token, body, headers });

  function user(role, suffix, hospitalId = null) {
    const email = role + '-' + suffix + '@example.invalid';
    const id = Number(db.prepare('INSERT INTO users (name, email, password_hash, role, hospital_id) VALUES (?, ?, ?, ?, ?)')
      .run(role + ' ' + suffix, email, 'synthetic-test-hash', role, hospitalId).lastInsertRowid);
    return { id, token: signToken(id) };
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

  beforeEach(async t => {
    env = await startIsolatedApp(t, 'caresync-security-');
    db = env.db;
    first = setupHospital('A', 120);
    second = setupHospital('B', 740);
    admin = user('admin', 'global');
    localAdmin = user('admin', 'local', first.hospital);
    unassigned = user('staff', 'unassigned');
  });

  it('omits private contact and account fields from public doctor profiles', async () => {
    const listing = await request('GET', '/doctors?specialization=Medicine');
    const profile = await request('GET', '/doctors/' + first.doctorId);
    assert.equal(listing.status, 200);
    assert.equal(profile.status, 200);
    assert.ok(listing.data.doctors.some(doctor => doctor.profile_id === first.doctorId));
    for (const doctor of [...listing.data.doctors, profile.data.doctor]) {
      assert.ok(doctor.name);
      assert.ok(doctor.profile_id);
      for (const field of ['email', 'phone', 'user_id', 'password_hash', 'phone_verified', 'session_version']) assert.equal(Object.hasOwn(doctor, field), false);
    }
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

  async function addSecondHospitalWalkIn() {
    const result = await request('POST', '/queue/walk-in', second.staff.token, {
      doctor_id: second.doctorId, patient_id: second.patient.id
    });
    assert.equal(result.status, 201);
  }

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

    await addSecondHospitalWalkIn();
    const report = await request('GET', '/admin/analytics', first.staff.token);
    assert.equal(report.data.appointments.total, 1);
    assert.deepEqual(report.data.doctor_utilization.map(row => row.doctor_id), [first.doctorId]);
    assert.equal(report.data.payment_summary[0].total_amount, 120);
    assert.equal(report.data.metrics.average_waiting_time_mins, 0);
    assert.equal((await request('GET', '/admin/analytics', admin.token)).data.appointments.total, 3);
    assert.equal((await request('GET', '/admin/analytics', first.patient.token)).status, 403);
  });

  it('keeps the original hospital on a queue entry and leave record after doctor reassignment', async () => {
    await addSecondHospitalWalkIn();
    const opened = await request('POST', '/leaves', second.doctor.token, {
      doctor_id: second.doctorId, leave_date: day, reason: 'Synthetic internal reason'
    });
    assert.equal(opened.status, 201);
    const approved = await request('PATCH', '/leave-requests/' + opened.data.request.id, admin.token, { decision: 'APPROVED' });
    assert.equal(approved.status, 200);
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

  it('enforces centralized hospital-scope authorization and centralized error responses', async () => {
    const { handleError } = require('../middleware/errors');

    const department = db.prepare("SELECT id FROM departments WHERE code = 'GENMED'").get().id;

    // Cross-hospital staff/admin rejected on hospital department toggle & hospital update
    assert.equal((await request('POST', `/hospitals/${second.hospital}/departments`, first.staff.token, {
      department_id: department,
      is_active: true
    })).status, 403);
    assert.equal((await request('PATCH', `/hospitals/${second.hospital}`, first.staff.token, {
      name: 'Blocked Rename'
    })).status, 403);

    assert.equal((await request('PATCH', `/hospitals/${second.hospital}`, localAdmin.token, {
      name: 'Blocked Rename'
    })).status, 403);
    assert.equal((await request('PATCH', `/hospitals/${second.hospital}`, admin.token, {
      name: 'Synthetic Hospital B Updated'
    })).status, 200);
    assert.equal((await request('POST', `/hospitals/${first.hospital}/departments`, first.staff.token, {
      department_id: department,
      is_active: true
    })).status, 201);
    assert.equal((await request('GET', '/appointments', unassigned.token)).status, 403);

    // Cross-hospital staff rejected on holidays, analytics, and users
    assert.equal((await request('POST', '/admin/holidays', first.staff.token, {
      holiday_date: '2026-12-25',
      title: 'Cross Hospital Holiday',
      hospital_id: second.hospital
    })).status, 403);
    assert.equal((await request('GET', `/admin/analytics?hospital_id=${second.hospital}`, first.staff.token)).status, 403);

    // Prescriptions RBAC: unassigned staff denied (403); scoped staff sees only own hospital
    assert.equal((await request('GET', '/prescriptions', unassigned.token)).status, 403);
    const insertPrescription = db.prepare("INSERT INTO prescriptions (appointment_id, diagnosis, medicines) VALUES (?, 'Synthetic diagnosis', 'Synthetic treatment')");
    insertPrescription.run(first.appointment);
    insertPrescription.run(second.appointment);
    const staffRx = await request('GET', '/prescriptions', first.staff.token);
    assert.equal(staffRx.status, 200);
    assert.deepEqual(staffRx.data.prescriptions.map(p => p.hospital_id), [first.hospital]);

    // Hospital-scoped admin vs global admin & malformed hospital params
    assert.equal((await request('GET', `/admin/users?hospital_id=${first.hospital}`, localAdmin.token)).status, 200);
    assert.equal((await request('GET', `/admin/users?hospital_id=${second.hospital}`, localAdmin.token)).status, 403);
    assert.equal((await request('GET', '/admin/users?hospital_id=abc', admin.token)).status, 400);
    assert.equal((await request('GET', '/admin/users?hospital_id=0', admin.token)).status, 400);
    assert.equal((await request('PATCH', '/hospitals/abc', admin.token, { name: 'Bad' })).status, 400);
    assert.equal((await request('PATCH', '/hospitals/0', admin.token, { name: 'Bad' })).status, 400);

    const scopedUsers = await request('GET', `/admin/users?hospital_id=${second.hospital}`, admin.token);
    assert.equal(scopedUsers.status, 200);
    assert.ok(scopedUsers.data.users.some(user => user.id === second.doctor.id && user.doctor_id === second.doctorId
      && user.email === 'doctor-B@example.invalid'));

    // Unauthorized patient & doctor access to admin/staff & cross-record endpoints
    assert.equal((await request('GET', '/admin/users', first.patient.token)).status, 403);
    assert.equal((await request('GET', '/admin/users', first.doctor.token)).status, 403);
    assert.equal((await request('GET', '/appointments', first.patient.token)).data.appointments.every((a) => a.patient_id === first.patient.id), true);
    assert.equal((await request('GET', '/appointments', first.doctor.token)).data.appointments.every((a) => a.doctor_id === first.doctorId), true);

    // Duplicate department handled cleanly via HttpError(409)
    const dupDept = await request('POST', '/admin/departments', admin.token, {
      code: 'GENMED',
      name: 'General Medicine'
    });
    assert.equal(dupDept.status, 409);

    // Centralized error handler masks internal errors without stack traces
    let statusSent = null;
    let bodySent = null;
    const mockRes = {
      headersSent: false,
      status(code) { statusSent = code; return this; },
      json(payload) { bodySent = payload; return this; }
    };
    handleError(new Error('SQLITE_INTERNAL_SECRET_DETAIL'), {}, mockRes, () => {});
    assert.equal(statusSent, 500);
    assert.deepEqual(bodySent, { error: 'Internal server error.' });
  });
});
