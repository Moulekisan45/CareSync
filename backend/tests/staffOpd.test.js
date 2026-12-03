const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
process.env.NODE_ENV = 'test';
process.env.DISABLE_RATE_LIMIT = 'true';

const jwt = require('jsonwebtoken');
const { createApp } = require('../server');
const { getDB, closeDB } = require('../db/database');
const { JWT_SECRET } = require('../middleware/auth');
const { addDaysToDateStr, getHospitalTodayDateStr } = require('../utils/time');

describe('Phase 3 staff OPD desk', () => {
  let directory, server, base, db, first, second, department;
  const date = getHospitalTodayDateStr();
  const nextDate = addDaysToDateStr(date, 1);

  async function request(method, endpoint, actor, body) {
    const response = await fetch(base + '/api' + endpoint, {
      method,
      headers: {
        ...(actor && { Authorization: 'Bearer ' + actor.token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' })
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  }

  function user(role, suffix, hospital = null) {
    const uid = role === 'patient' ? 'OPD-PATIENT-' + suffix : null;
    const id = Number(db.prepare(`
      INSERT INTO users (name, email, password_hash, role, hospital_id, patient_uid) VALUES (?, ?, ?, ?, ?, ?)
    `).run('Synthetic ' + suffix, role + '-' + suffix + '@example.invalid', 'synthetic-fixture-hash', role, hospital, uid).lastInsertRowid);
    return { id, uid, token: jwt.sign({ id }, JWT_SECRET, { expiresIn: '1h' }) };
  }

  function hospital(suffix) {
    const id = Number(db.prepare(`
      INSERT INTO hospitals (code, name, type, address, operating_days)
      VALUES (?, ?, 'DISTRICT_HOSPITAL', 'Synthetic address', 'Sun,Mon,Tue,Wed,Thu,Fri,Sat')
    `).run(suffix, 'Synthetic Hospital ' + suffix).lastInsertRowid);
    db.prepare('INSERT INTO hospital_departments (hospital_id, department_id, is_active) VALUES (?, ?, 1)').run(id, department);
    return { id, staff: user('staff', suffix + '-desk', id), secondStaff: user('staff', suffix + '-desk-2', id) };
  }

  function doctor(hospitalId, suffix, experience = 10) {
    const account = user('doctor', suffix, hospitalId);
    const id = Number(db.prepare(`
      INSERT INTO doctor_profiles (
        user_id, hospital_id, department_id, specialization, experience_years,
        available_days, start_time, end_time, consultation_duration_mins, online_quota, walkin_quota, referral_quota
      ) VALUES (?, ?, ?, 'Medicine', ?, 'Sun,Mon,Tue,Wed,Thu,Fri,Sat', '09:00', '12:00', 30, 4, 1, 1)
    `).run(account.id, hospitalId, department, experience).lastInsertRowid);
    return { id, account, hospitalId };
  }

  function appointment(patient, doctor, minute, day = date) {
    const time = '9:' + String(minute - 540).padStart(2, '0') + ' AM';
    return Number(db.prepare(`
      INSERT INTO appointments (
        patient_id, doctor_id, hospital_id, department_id, appointment_date, time_slot, start_minute, end_minute
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(patient.id, doctor.id, doctor.hospitalId, department, day, time, minute, minute + 30).lastInsertRowid);
  }

  async function checkIn(appointmentId, actor = first.staff) {
    return request('POST', '/queue/check-in', actor, { appointment_id: appointmentId });
  }

  function queuePath(doctorId, day = date) {
    return '/queue/doctor/' + doctorId + '?date=' + day + '&include_schedule=true';
  }

  before(async () => {
    directory = mkdtempSync(path.join(tmpdir(), 'caresync-opd-'));
    const app = createApp({ dbPath: path.join(directory, 'server.db') });
    await new Promise((resolve, reject) => {
      server = app.listen(0, '127.0.0.1', resolve);
      server.on('error', reject);
    });
    base = 'http://127.0.0.1:' + server.address().port;
  });

  let testNumber = 0;
  beforeEach(() => {
    createApp({ dbPath: path.join(directory, 'case-' + ++testNumber + '.db') });
    db = getDB();
    department = db.prepare("SELECT id FROM departments WHERE code = 'GENMED'").get().id;
    first = hospital('OPD-A');
    second = hospital('OPD-B');
  });

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    closeDB();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it('registers a patient locally and uses existing workload and quota logic for walk-ins', async () => {
    const senior = doctor(first.id, 'senior', 20);
    const junior = doctor(first.id, 'junior', 5);
    const registration = await request('POST', '/admin/staff/register-patient', first.staff, {
      name: 'Synthetic Walk-In', email: 'intake@example.invalid', phone: '9000000000',
      date_of_birth: '2000-01-01', password: 'synthetic-intake-password'
    });
    assert.equal(registration.status, 201);
    const patient = registration.data.user;
    assert.equal(patient.hospital_id, first.id);
    const lookup = await request('GET', '/queue/patients?patient_uid=' + patient.patient_uid, first.staff);
    assert.deepEqual(Object.keys(lookup.data.patient).sort(), ['id', 'name', 'patient_uid']);
    const other = user('patient', 'other', first.id);
    const third = user('patient', 'third', first.id);
    const admit = patientId => request('POST', '/queue/walk-in', first.staff, {
      hospital_id: first.id, department_id: department, patient_id: patientId, queue_date: date
    });

    const one = await admit(patient.id);
    assert.equal(one.status, 201);
    assert.equal(one.data.appointment.doctor_id, senior.id);
    assert.equal(one.data.appointment.booking_type, 'WALK_IN');
    assert.equal(one.data.appointment.status, 'checked_in');
    assert.equal(one.data.queue_entry.appointment_id, one.data.appointment.id);
    assert.match(one.data.queue_entry.token_number, /^GENMED-\d+$/);
    assert.equal((await admit(patient.id)).status, 409);

    const two = await admit(other.id);
    assert.equal(two.status, 201);
    assert.equal(two.data.appointment.doctor_id, junior.id);
    assert.equal((await admit(third.id)).status, 409);
    const desk = await request('GET', queuePath(senior.id), first.staff);
    assert.equal(desk.data.schedule.capacity.remaining.walkin, 0);
    assert.deepEqual(desk.data.stats, { checked_in: 1, waiting: 1, completed: 0 });
  });

  it('reserves the final walk-in quota once across simultaneous requests', async () => {
    const clinician = doctor(first.id, 'quota');
    const one = user('patient', 'walk-one', first.id);
    const two = user('patient', 'walk-two', first.id);
    const attempts = await Promise.all([one, two].map((patient, index) => request('POST', '/queue/walk-in',
      index ? first.secondStaff : first.staff,
      { doctor_id: clinician.id, patient_id: patient.id, queue_date: date })));
    assert.deepEqual(attempts.map(result => result.status).sort(), [201, 409]);
    assert.equal(db.prepare("SELECT count(*) AS total FROM appointments WHERE booking_type = 'WALK_IN'").get().total, 1);
    assert.equal(db.prepare('SELECT count(*) AS total FROM opd_queue').get().total, 1);
  });

  it('includes appointment-free legacy walk-in tokens in quota usage', async () => {
    const clinician = doctor(first.id, 'legacy');
    const legacy = user('patient', 'legacy', first.id);
    const newPatient = user('patient', 'after-legacy', first.id);
    db.prepare(`
      INSERT INTO opd_queue (hospital_id, doctor_id, patient_id, queue_date, token_number, token_seq, source)
      VALUES (?, ?, ?, ?, 'GENMED-001', 1, 'WALK_IN')
    `).run(first.id, clinician.id, legacy.id, date);
    const result = await request('POST', '/queue/walk-in', first.staff, {
      doctor_id: clinician.id, patient_id: newPatient.id, queue_date: date
    });
    assert.equal(result.status, 409);
    const snapshot = await request('GET', queuePath(clinician.id), first.staff);
    assert.equal(snapshot.data.schedule.capacity.remaining.walkin, 0);
    assert.equal(snapshot.data.stats.checked_in, 1);
  });

  it('finds exact appointment IDs and patient UIDs and never issues two check-in tokens', async () => {
    const clinician = doctor(first.id, 'check');
    const patient = user('patient', 'check', first.id);
    const id = appointment(patient, clinician, 540);
    const lookupByUid = await request('GET', '/queue/appointments?date=' + date + '&patient_uid=' + patient.uid, first.staff);
    const lookupById = await request('GET', '/queue/appointments?date=' + date + '&appointment_id=' + id, first.staff);
    assert.equal(lookupByUid.data.appointments[0].id, id);
    assert.equal(lookupById.data.appointments[0].patient_uid, patient.uid);
    assert.equal(lookupById.data.appointments[0].status, 'confirmed');

    const [one, two] = await Promise.all([checkIn(id), checkIn(id, first.secondStaff)]);
    assert.deepEqual([one.status, two.status].sort(), [200, 201]);
    assert.equal(one.data.queue_entry.token_number, two.data.queue_entry.token_number);
    assert.equal(db.prepare('SELECT count(*) AS total FROM opd_queue WHERE appointment_id = ?').get(id).total, 1);
  });

  it('calls by priority and FIFO, serializes concurrent calls and keeps appointment status in sync', async () => {
    const clinician = doctor(first.id, 'concurrent');
    const one = await checkIn(appointment(user('patient', 'first-in-line', first.id), clinician, 540));
    const two = await checkIn(appointment(user('patient', 'second-in-line', first.id), clinician, 570));
    const payload = { doctor_id: clinician.id, queue_date: date };
    const call = actor => request('POST', '/queue/call-next', actor, payload);
    const attempts = await Promise.all([call(first.staff), call(first.secondStaff)]);
    assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
    const active = attempts.find(result => result.status === 200).data.queue_entry;
    assert.equal(active.id, one.data.queue_entry.id);
    assert.equal((await request('POST', '/appointments/' + two.data.queue_entry.appointment_id + '/start', clinician.account)).status, 409);
    const completed = await request('PATCH', '/queue/' + active.id + '/status', first.staff, { status: 'COMPLETED' });
    assert.equal(completed.status, 200);
    assert.equal(db.prepare('SELECT status FROM appointments WHERE id = ?').get(active.appointment_id).status, 'completed');
    assert.equal((await request('PATCH', '/queue/' + active.id + '/status', first.staff, { status: 'WAITING' })).status, 409);
    assert.equal((await call(first.staff)).data.queue_entry.id, two.data.queue_entry.id);
  });

  it('pauses by date with audit reasons, prioritizes a clinician-directed emergency, and omits details from notifications', async () => {
    const clinician = doctor(first.id, 'emergency');
    const routinePatient = user('patient', 'routine', first.id);
    const urgentPatient = user('patient', 'urgent', first.id);
    const routine = await checkIn(appointment(routinePatient, clinician, 540));
    const urgent = await checkIn(appointment(urgentPatient, clinician, 570));
    const payload = { doctor_id: clinician.id, queue_date: date };
    const pause = await request('POST', '/queue/pause', first.staff, { ...payload, reason: 'Clinic handover' });
    assert.equal(pause.data.queue_paused, true);
    assert.equal((await request('GET', queuePath(clinician.id, nextDate), first.staff)).data.queue_paused, false);
    assert.equal((await request('POST', '/queue/call-next', first.staff, payload)).status, 409);

    const emergency = { ...payload, patient_id: urgentPatient.id, priority_score: 50, pause_routine: true };
    assert.equal((await request('POST', '/queue/emergency', first.staff, emergency)).status, 400);
    const reason = 'Clinician-directed priority fixture';
    assert.equal((await request('POST', '/queue/emergency', urgentPatient, { ...emergency, reason })).status, 403);
    const promoted = await request('POST', '/queue/emergency', first.staff, { ...emergency, reason });
    assert.equal(promoted.status, 201);
    assert.equal(promoted.data.queue_entry.id, urgent.data.queue_entry.id);
    const audit = db.prepare("SELECT actor_user_id, details_json FROM audit_logs WHERE action = 'EMERGENCY_QUEUE_INSERTED'").get();
    assert.equal(audit.actor_user_id, first.staff.id);
    assert.equal(JSON.parse(audit.details_json).reason, reason);
    const alerts = await request('GET', '/notifications', routinePatient);
    assert.ok(alerts.data.notifications.some(item => item.type === 'EMERGENCY_QUEUE_DELAY'));
    assert.ok(!JSON.stringify(alerts.data).includes(reason));
    assert.ok(!JSON.stringify(alerts.data).includes(urgentPatient.uid));
    assert.equal((await request('POST', '/queue/call-next', first.staff, payload)).data.queue_entry.id, urgent.data.queue_entry.id);

    await request('PATCH', '/queue/' + urgent.data.queue_entry.id + '/status', first.staff, { status: 'COMPLETED' });
    assert.equal((await request('POST', '/queue/call-next', first.staff, payload)).status, 409);
    assert.equal((await request('POST', '/queue/resume', first.staff, { ...payload, reason: 'Clinic resumed' })).data.queue_paused, false);
    assert.equal((await request('POST', '/queue/call-next', first.staff, payload)).data.queue_entry.id, routine.data.queue_entry.id);
    for (const action of ['OPD_QUEUE_PAUSED', 'OPD_QUEUE_RESUMED']) {
      const auditRow = db.prepare('SELECT actor_user_id, details_json FROM audit_logs WHERE action = ?').get(action);
      assert.equal(auditRow.actor_user_id, first.staff.id);
      assert.ok(JSON.parse(auditRow.details_json).reason);
    }
  });

  it('denies cross-hospital lookups and queue actions without exposing patient records', async () => {
    const clinicianA = doctor(first.id, 'hospital-a');
    const clinicianB = doctor(second.id, 'hospital-b');
    const patient = user('patient', 'hospital-b', second.id);
    const id = appointment(patient, clinicianB, 540);
    const query = '/queue/appointments?date=' + date + '&appointment_id=' + id;
    assert.deepEqual((await request('GET', query, first.staff)).data.appointments, []);
    assert.equal((await request('GET', '/queue/patients?patient_uid=' + patient.uid, first.staff)).status, 404);
    assert.equal((await checkIn(id)).status, 403);
    assert.equal((await request('GET', queuePath(clinicianB.id), first.staff)).status, 403);
    for (const action of ['call-next', 'pause', 'resume', 'emergency', 'walk-in']) {
      assert.equal((await request('POST', '/queue/' + action, first.staff, {
        doctor_id: clinicianB.id, queue_date: date, reason: 'Synthetic reason', patient_id: patient.id
      })).status, 403);
    }
    assert.equal((await request('POST', '/queue/walk-in', first.staff, {
      doctor_id: clinicianA.id, queue_date: date, patient_id: patient.id
    })).status, 404);
    assert.equal((await request('GET', query, second.staff)).data.appointments[0].id, id);
  });
});
