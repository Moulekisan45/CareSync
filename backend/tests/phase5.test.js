const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
process.env.NODE_ENV = 'test';
process.env.DISABLE_RATE_LIMIT = 'true';
const { createApp } = require('../server');
const { getDB, closeDB } = require('../db/database');
const { JWT_SECRET } = require('../middleware/auth');
const { addDaysToDateStr, getHospitalTodayDateStr, getDayAbbrev } = require('../utils/time');

const today = getHospitalTodayDateStr();
const day = addDaysToDateStr(today, 3);
const later = addDaysToDateStr(day, 1);
const password = 'Synthetic credential only 2026';
const hash = bcrypt.hashSync(password, 4);

describe('Phase 5 clinical administration', () => {
  let db, server, origin, left, right, global, owner, otherPatient, department, alternate;

  function user(role, suffix, hospitalId = null, departmentId = null) {
    const email = suffix + '@example.invalid';
    const id = Number(db.prepare(`
      INSERT INTO users (name, email, password_hash, role, hospital_id, department_id, patient_uid)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run('Synthetic ' + suffix, email, hash, role, hospitalId, departmentId, role === 'patient' ? 'TEST-' + suffix : null).lastInsertRowid);
    return { id, email, token: jwt.sign({ id }, JWT_SECRET, { expiresIn: '1h' }) };
  }

  function doctor(hospital, dept, suffix, online = 3, referrals = 1) {
    const account = user('doctor', suffix, hospital, dept);
    const id = Number(db.prepare(`
      INSERT INTO doctor_profiles (user_id,hospital_id,department_id,specialization,start_time,end_time,consultation_duration_mins,available_days,online_quota,walkin_quota,referral_quota)
      VALUES (?,?,?,'Synthetic specialty','09:00','12:00',30,'Sun,Mon,Tue,Wed,Thu,Fri,Sat',?,1,?)
    `).run(account.id, hospital, dept, online, referrals).lastInsertRowid);
    return { id, account, hospital, dept };
  }

  function hospital(suffix, dept) {
    const id = Number(db.prepare(`
      INSERT INTO hospitals (name, code, type, address, operating_days, open_time, close_time)
      VALUES (?, ?, 'DISTRICT_HOSPITAL', 'Synthetic address', 'Sun,Mon,Tue,Wed,Thu,Fri,Sat', '08:00', '17:00')
    `).run('Hospital ' + suffix, 'P5-' + suffix).lastInsertRowid);
    for (const value of [department, alternate]) db.prepare('INSERT INTO hospital_departments (hospital_id,department_id) VALUES (?,?)').run(id,value);
    return { id, admin: user('admin', suffix + '-admin', id), staff: user('staff', suffix + '-staff', id, dept),
      doctor: doctor(id, dept, suffix + '-doctor', suffix === 'B' ? 0 : 3) };
  }

  function appointment(patient, clinician, date = day, minute = 540, status = 'confirmed', channel = 'ONLINE') {
    const time = Math.floor(minute / 60) + ':' + String(minute % 60).padStart(2, '0') + ' AM';
    return Number(db.prepare(`
      INSERT INTO appointments(patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,duration_mins,start_minute,end_minute,status,booking_type)
      VALUES (?,?,?,?,?,?,30,?,?,?,?)
    `).run(patient.id, clinician.id, clinician.hospital, clinician.dept, date, time, minute, minute + 30, status, channel).lastInsertRowid);
  }

  async function request(method, path, actor, body) {
    const response = await fetch(origin + '/api' + path, {
      method, headers: { ...(actor && { Authorization: 'Bearer ' + actor.token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    return { status: response.status, data };
  }

  before(async () => {
    server = createApp({ dbPath: ':memory:' }).listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening',resolve); server.once('error',reject); });
    origin = 'http://127.0.0.1:' + server.address().port;
  });

  beforeEach(() => {
    closeDB();
    createApp({ dbPath: ':memory:' });
    db = getDB();
    department = db.prepare("SELECT id FROM departments WHERE code = 'GENMED'").get().id;
    alternate = Number(db.prepare("INSERT INTO departments (code,name) VALUES ('P5','Synthetic Specialty')").run().lastInsertRowid);
    left = hospital('A', department);
    right = hospital('B', department);
    global = user('admin', 'global-admin');
    owner = user('patient', 'owner');
    otherPatient = user('patient', 'other');
  });

  after(async () => {
    await new Promise(resolve => server.close(resolve));
    closeDB();
  });

  it('signs in the doctor, scopes dated appointments, and shares consultation completion and prescriptions with the staff desk', async () => {
    const login = await request('POST', '/auth/login', null, { email: left.doctor.account.email, password });
    assert.equal(login.status, 200);
    const actor = { token: login.data.token };
    assert.equal((await request('GET', '/auth/me', actor)).data.user.profile.id, left.doctor.id);
    const id = appointment(owner, left.doctor, today);
    const laterId = appointment(owner, left.doctor, later);
    appointment(otherPatient, right.doctor, today);
    const view = await request('GET', '/appointments?date=' + today, actor);
    assert.deepEqual(view.data.appointments.map(visit => visit.id), [id]);
    assert.equal((await request('GET', '/appointments?date=2026-02-30', actor)).status, 400);
    assert.equal((await request('GET', '/queue/doctor/' + right.doctor.id, actor)).status, 403);
    assert.equal((await request('GET', '/queue/doctor/' + left.doctor.id, owner)).status, 403);
    const checkIn = await request('POST', '/queue/check-in', left.staff, { appointment_id: id, queue_date: today });
    assert.equal(checkIn.status, 201, checkIn.data.error);
    const next = await request('POST', '/queue/call-next', actor, { doctor_id: left.doctor.id, queue_date: today });
    assert.equal(next.data.queue_entry.appointment_id, id);
    assert.equal((await request('POST', '/prescriptions', right.doctor.account, { appointment_id: id, diagnosis: 'Fixture', medicines: 'Fixture' })).status, 404);
    assert.equal((await request('POST', '/prescriptions', actor, { appointment_id: id, diagnosis: 'Fixture', medicines: 'Fixture' })).status, 201);
    assert.equal((await request('POST', '/appointments/' + id + '/end', actor)).data.appointment.status, 'completed');
    const snapshot = await request('GET', '/queue/doctor/' + left.doctor.id + '?date=' + today, left.staff);
    assert.equal(snapshot.data.queue[0].status, 'COMPLETED');
    assert.equal(snapshot.data.current_entry_id, null);
    assert.ok((await request('GET', '/prescriptions', owner)).data.prescriptions.some(item => item.appointment_id === id));

    const delay = await request('POST', '/doctors/' + left.doctor.id + '/recalculate-delays', actor, { date: later, actual_finish_minute: 600 });
    assert.equal(delay.status, 200);
    assert.equal(delay.data.updated.find(item => item.appointment_id === laterId).delay_mins, 60);
    assert.ok((await request('GET', '/notifications', owner)).data.notifications.some(item => item.type === 'CONSULTATION_DELAY'));
  });

  it('keeps leave pending until review, rejects unauthorized and duplicate reviews, and requires patient consent', async () => {
    const id = appointment(owner, left.doctor);
    const file = async (date, leaveType) => request('POST', '/leaves', left.doctor.account, {
      leave_date: date, leave_type: leaveType, reason: 'Synthetic leave request'
    });
    const submitted = await file(day, 'PLANNED');
    assert.equal(submitted.status, 201);
    assert.equal(submitted.data.request.status, 'PENDING');
    assert.equal((await request('GET', '/doctors/' + left.doctor.id + '/slots?date=' + day)).data.available, true);
    assert.equal((await request('GET', '/reschedules', owner)).data.offers.length, 0);
    assert.equal((await file(day, 'PLANNED')).status, 409);
    const endpoint = '/leave-requests/' + submitted.data.request.id;
    for (const actor of [right.admin, left.staff, left.doctor.account, owner]) {
      assert.equal((await request('PATCH', endpoint, actor, { decision: 'APPROVED' })).status, 403);
    }
    const approved = await request('PATCH', endpoint, left.admin, { decision: 'APPROVED', notes: 'Reviewed' });
    assert.equal(approved.status, 200, approved.data.error);
    assert.equal(approved.data.affected_appointments_count, 1);
    assert.equal((await request('PATCH', endpoint, left.admin, { decision: 'REJECTED' })).status, 409);
    assert.equal((await request('GET', endpoint + '/appointments', right.admin)).status, 403);
    assert.equal((await request('GET', endpoint + '/appointments', left.admin)).data.appointments[0].id, id);
    assert.equal((await request('POST', '/appointments', otherPatient, { doctor_id: left.doctor.id, appointment_date: day, time_slot: '10:00 AM' })).status, 400);
    assert.equal(db.prepare('SELECT status FROM appointments WHERE id = ?').get(id).status, 'confirmed');
    const offer = (await request('GET', '/reschedules', owner)).data.offers.find(item => item.original_appointment_id === id);
    assert.ok(offer);
    assert.equal((await request('POST', '/reschedules/' + offer.id + '/respond', otherPatient, { action: 'confirm' })).status, 403);
    assert.equal((await request('POST', '/reschedules/' + offer.id + '/respond', owner, { action: 'confirm' })).data.confirmed, true);
    assert.equal(db.prepare('SELECT status FROM appointments WHERE id = ?').get(id).status, 'rescheduled');

    const unplanned = await file(addDaysToDateStr(later, 2), 'UNEXPECTED');
    const denied = await request('PATCH', '/leave-requests/' + unplanned.data.request.id, left.admin, { decision: 'REJECTED' });
    assert.equal(denied.data.request.status, 'REJECTED');
    assert.equal((await request('GET', '/leave-requests', right.admin)).data.requests.length, 0);
    assert.equal((await request('GET', '/leave-requests', left.doctor.account)).data.requests.length, 2);
  });

  it('creates scoped referrals from an owned appointment and enforces the referral quota independently of online quota', async () => {
    const source = appointment(owner, left.doctor, today, 540, 'completed');
    const payload = { patient_id: owner.id, source_appointment_id: source, to_hospital_id: right.id,
      to_department_id: department, to_doctor_id: right.doctor.id, notes: 'Synthetic clinical referral' };
    assert.equal((await request('POST', '/referrals', owner, payload)).status, 403);
    assert.equal((await request('POST', '/referrals', right.doctor.account, payload)).status, 403);
    assert.equal((await request('POST', '/referrals', left.doctor.account, { ...payload, to_hospital_id: left.id })).status, 400);
    assert.equal((await request('POST', '/recommendations', left.doctor.account, { appointment_id: source, required_reports: 'Fixture record' })).status, 201);
    assert.equal((await request('GET', '/recommendations', owner)).data.recommendations[0].required_reports, 'Fixture record');
    const created = await request('POST', '/referrals', left.doctor.account, payload);
    assert.equal(created.status, 201, created.data.error);
    assert.equal((await request('GET', '/referrals', owner)).data.referrals[0].to_hospital_id, right.id);
    const route = '/referrals/' + created.data.referral.id + '/book';
    const booking = { doctor_id: right.doctor.id, appointment_date: day, time_slot: '9:00 AM' };
    assert.equal((await request('POST', route, otherPatient, booking)).status, 403);
    assert.equal((await request('POST', route, owner, { ...booking, doctor_id: left.doctor.id })).status, 400);
    const booked = await request('POST', route, owner, booking);
    assert.equal(booked.status, 201, booked.data.error);
    assert.equal(booked.data.appointment.booking_type, 'REFERRAL');
    assert.equal(booked.data.referral.status, 'BOOKED');
    assert.equal((await request('POST', route, owner, booking)).status, 409);
    const second = await request('POST', '/referrals', left.doctor.account, { ...payload, to_doctor_id: null });
    const exhausted = await request('POST', '/referrals/' + second.data.referral.id + '/book', owner, { ...booking, time_slot: '9:30 AM' });
    assert.equal(exhausted.status, 409);
    assert.match(exhausted.data.error, /REFERRAL booking quota/);
    const unrelated = doctor(left.id, department, 'same-specialty-unrelated');
    assert.equal((await request('GET', '/referrals/' + second.data.referral.id + '/history', unrelated.account)).status, 403);
  });

  it('provisions hospital-scoped accounts without credentials and deactivates old and new sessions', async () => {
    const staff = { name: 'Synthetic New Staff', email: 'new-staff@example.invalid', department_id: department, password, role: 'staff' };
    assert.equal((await request('POST', '/auth/register', null, staff)).status, 403);
    assert.equal((await request('POST', '/admin/users', left.staff, staff)).status, 403);
    assert.equal((await request('POST', '/admin/users', left.admin, { ...staff, role: 'admin' })).status, 403);
    assert.equal((await request('POST', '/admin/users', left.admin, { ...staff, hospital_id: right.id })).status, 403);
    const created = await request('POST', '/admin/users', left.admin, staff);
    assert.equal(created.status, 201, created.data.error);
    assert.deepEqual(Object.keys(created.data), ['user']);
    assert.equal(created.data.user.department_id, department);
    assert.equal((await request('GET', '/admin/users?hospital_id=' + right.id, left.admin)).status, 403);
    const scoped = (await request('GET', '/admin/users', left.admin)).data.users;
    assert.ok(scoped.every(item => item.hospital_id === left.id && !('password_hash' in item)));
    const clinician = await request('POST', '/admin/doctors', left.admin, { ...staff, email: 'new-doctor@example.invalid', specialization: 'Synthetic' });
    assert.equal(clinician.status, 201, clinician.data.error);
    assert.ok(clinician.data.doctor_id);
    assert.equal(clinician.data.token, undefined);
    const staffId = created.data.user.id;
    const login = await request('POST', '/auth/login', null, staff);
    assert.equal(login.status, 200);
    assert.equal((await request('PATCH', '/admin/users/' + staffId, right.admin, { is_active: false })).status, 403);
    assert.equal((await request('PATCH', '/admin/users/' + staffId, left.admin, { is_active: false })).status, 200);
    assert.equal((await request('GET', '/auth/me', { token: login.data.token })).status, 401);
    assert.equal((await request('POST', '/auth/login', null, staff)).status, 401);
    assert.equal((await request('PATCH', '/admin/users/' + staffId, global, { is_active: true, hospital_id: right.id, department_id: alternate })).status, 200);
    assert.equal((await request('GET', '/auth/me', { token: login.data.token })).status, 401);
    assert.equal((await request('POST', '/auth/login', null, staff)).data.user.hospital_id, right.id);
    assert.equal((await request('PATCH', '/admin/users/' + clinician.data.user.id, left.admin, { is_active: false })).status, 200);
    assert.equal((await request('POST', '/auth/login', null, { email: clinician.data.user.email, password })).status, 401);
    assert.ok(!(await request('GET', '/doctors')).data.doctors.some(item => item.id === clinician.data.doctor_id));
  });

  it('protects existing appointments when changing facility hours, holidays, working days, breaks and quotas', async () => {
    const id = appointment(owner, left.doctor);
    const path = '/admin/doctors/' + left.doctor.id + '/schedule';
    assert.equal((await request('PATCH', path, right.admin, { end_time: '10:00' })).status, 403);
    assert.equal((await request('PATCH', path, left.admin, { buffer_mins: -30 })).status, 400);
    assert.equal((await request('PATCH', path, left.admin, { online_quota: 6 })).status, 400);
    assert.equal((await request('PATCH', path, left.admin, { online_quota: 0 })).status, 409);
    assert.equal((await request('PATCH', path, left.admin, { available_days: ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].filter(item => item !== getDayAbbrev(day)).join(',') })).status, 409);
    const breaks = '/doctors/' + left.doctor.id + '/breaks';
    assert.equal((await request('POST', breaks, left.admin, { start_time: '09:00', end_time: '09:30' })).status, 409);
    const pause = await request('POST', breaks, left.admin, { start_time: '11:30', end_time: '12:00' });
    assert.equal(pause.status, 201, pause.data.error);
    assert.equal((await request('DELETE', breaks + '/' + pause.data.break.id, right.admin)).status, 403);
    assert.equal((await request('DELETE', breaks + '/' + pause.data.break.id, left.admin)).status, 200);
    const hs = '/hospitals/' + left.id;
    assert.equal((await request('PATCH', hs, left.admin, { open_time: '10:00' })).status, 409);
    assert.equal((await request('PATCH', hs, right.admin, { open_time: '07:00' })).status, 403);
    assert.equal((await request('POST', hs + '/departments', left.admin, { department_id: department, is_active: false })).status, 409);
    assert.equal((await request('POST', '/admin/holidays', left.admin, { holiday_date: day, title: 'Closure' })).status, 409);
    const holiday = await request('POST', '/admin/holidays', left.admin, { holiday_date: later, title: 'Closure' });
    assert.equal(holiday.status, 201);
    assert.equal((await request('GET', '/doctors/' + left.doctor.id + '/slots?date=' + later)).data.reason, 'HOLIDAY');
    assert.equal((await request('DELETE', '/admin/holidays/' + holiday.data.holiday.id, left.admin)).status, 200);
    assert.equal((await request('PATCH', hs, left.admin, { close_time: '11:00' })).status, 200);
    assert.equal((await request('GET', '/doctors/' + left.doctor.id + '/slots?date=' + later)).data.slots.at(-1).time, '10:30 AM');
    assert.equal(db.prepare('SELECT status FROM appointments WHERE id = ?').get(id).status, 'confirmed');

    assert.equal((await request('POST', '/hospitals', left.admin, { code: 'DENY', name: 'Denied', address: 'Synthetic' })).status, 403);
    const newHospital = await request('POST', '/hospitals', global, { code: 'P5-NEW', name: 'New hospital', address: 'Synthetic' });
    assert.equal(newHospital.status, 201);
    const dept = await request('POST', '/admin/departments', global, { code: 'P5-NEW', name: 'New specialty' });
    assert.equal(dept.status, 201);
    assert.equal((await request('PATCH', '/admin/departments/' + dept.data.department.id, global, { name: 'Updated specialty' })).status, 200);
    assert.equal((await request('POST', '/hospitals/' + newHospital.data.hospital.id + '/departments', global, { department_id: dept.data.department.id })).status, 201);
  });

  it('calculates filtered workload, real wait averages, booking channels, and scoped waitlist and reschedule counts', async () => {
    const a = appointment(owner, left.doctor, day, 540, 'completed', 'ONLINE');
    const b = appointment(otherPatient, left.doctor, day, 570, 'no_show', 'WALK_IN');
    appointment(otherPatient, left.doctor, day, 600, 'cancelled', 'REFERRAL');
    appointment(owner, right.doctor, day);
    appointment(owner, left.doctor, later);
    const otherDoctor = doctor(left.id, alternate, 'different-department');
    appointment(owner, otherDoctor, day);
    const queue = db.prepare(`
      INSERT INTO opd_queue (appointment_id,doctor_id,department_id,patient_id,queue_date,token_number,token_seq,status,checked_in_at,called_at,hospital_id)
      VALUES (?,?,?,?,?,?,?,'COMPLETED','2026-01-01T04:00:00Z',?,?)
    `);
    queue.run(a,left.doctor.id,department,owner.id,day,'TEST-1',1,'2026-01-01T04:10:00Z',left.id);
    queue.run(b,left.doctor.id,department,otherPatient.id,day,'TEST-2',2,'2026-01-01T04:20:00Z',left.id);
    db.prepare(`
      INSERT INTO waiting_list (doctor_id,appointment_date,time_slot,patient_id,status,accepted_appointment_id,hospital_id)
      VALUES (?,?,'9:00 AM',?,'ACCEPTED',?,?)
    `).run(left.doctor.id,day,owner.id,a,left.id);
    db.prepare(`
      INSERT INTO reschedule_offers (original_appointment_id,patient_id,offer_type,suggested_doctor_id,suggested_date,suggested_time_slot,status)
      VALUES (?,?,'NEXT_WORKING_DAY',?,?,'9:00 AM','DECLINED')
    `).run(a,owner.id,left.doctor.id,later);
    const report = await request('GET', '/admin/analytics?date=' + day + '&department_id=' + department, left.admin);
    assert.equal(report.status, 200, report.data.error);
    assert.equal(report.data.appointments.total, 3);
    assert.equal(report.data.appointments.completed, 1);
    assert.equal(report.data.appointments.cancelled, 1);
    assert.equal(report.data.appointments.no_show, 1);
    assert.deepEqual(report.data.appointments.channels, { ONLINE: 1, WALK_IN: 1, REFERRAL: 1 });
    assert.equal(report.data.metrics.average_waiting_time_mins, 15);
    assert.equal(report.data.metrics.measured_waits, 2);
    assert.equal(report.data.queue.COMPLETED, 2);
    assert.equal(report.data.waitlist.ACCEPTED, 1);
    assert.equal(report.data.reschedules.DECLINED, 1);
    assert.deepEqual(report.data.doctor_utilization.map(item => item.doctor_id), [left.doctor.id]);
    assert.equal(report.data.department_workload[0].total, 3);
    assert.equal((await request('GET', '/admin/analytics?hospital_id=' + right.id, left.admin)).status, 403);
    assert.equal((await request('GET', '/admin/analytics', left.doctor.account)).status, 403);
  });
});
