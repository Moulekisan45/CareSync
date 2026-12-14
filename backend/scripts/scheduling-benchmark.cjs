// Run with node backend/scripts/scheduling-benchmark.cjs. No persistent database.
const assert = require('node:assert/strict');
const os = require('node:os');
const { once } = require('node:events');
process.env.NODE_ENV = 'test';
process.env.CARESYNC_DB_PATH = ':memory:';
process.env.DISABLE_RATE_LIMIT = 'true';
const { createApp } = require('../server');
const { getDB, closeDB } = require('../db/database');
const { autoAllocateDoctor } = require('../services/hospitalService');
const { getHospitalTodayDateStr, addDaysToDateStr, minutesToTime12 } = require('../utils/time');
const { JWT_SECRET } = require('../middleware/auth');
const jwt = require('jsonwebtoken');

const warmup = 5;
const trials = 30;
const allDays = 'Sun,Mon,Tue,Wed,Thu,Fri,Sat';

function seed(db, doctors, occupied) {
  const departmentId = db.prepare("SELECT id FROM departments WHERE code='GENMED'").get().id;
  const hospitalId = db.prepare(`
    INSERT INTO hospitals(name,code,type,address,operating_days)
    VALUES ('Benchmark','BENCH','DISTRICT_HOSPITAL','Synthetic',?)
  `).run(allDays).lastInsertRowid;
  db.prepare('INSERT INTO hospital_departments(hospital_id, department_id) VALUES (?,?)').run(hospitalId, departmentId);
  const insertUser = db.prepare("INSERT INTO users(name,email,password_hash,role,hospital_id) VALUES ('Synthetic',?,'fixture',?,?)");
  let serial = 0;
  const user = role => insertUser.run(++serial + '@example.invalid', role, hospitalId).lastInsertRowid;
  const token = role => jwt.sign({ id: user(role) }, JWT_SECRET, { expiresIn: '1h' });
  const dateStr = addDaysToDateStr(getHospitalTodayDateStr(), 3);
  const insertDoctor = db.prepare(`
    INSERT INTO doctor_profiles(user_id,hospital_id,department_id,specialization,available_days,start_time,end_time,
      consultation_duration_mins,consultation_fee) VALUES (?,?,?,'General Medicine',?,'09:00','17:00',10,0)
  `);
  const visit = db.prepare(`
    INSERT INTO appointments(patient_id,doctor_id,hospital_id,department_id,appointment_date,time_slot,
      start_minute,end_minute,duration_mins,status) VALUES (?,?,?,?,?,?,?,?,10,'confirmed')
  `);
  let doctorId;
  for (let i = 0; i < doctors; i++) {
    doctorId = insertDoctor.run(user('doctor'), hospitalId, departmentId, allDays).lastInsertRowid;
    db.prepare("INSERT INTO doctor_breaks(doctor_id,day_of_week,start_time,end_time,label) VALUES (?,'ALL','12:00','13:00','Lunch')").run(doctorId);
    for (let j = 0; j < occupied; j++) {
      const start = 540 + 10 * j + (j >= 18 ? 60 : 0);
      visit.run(user('patient'), doctorId, hospitalId, departmentId, dateStr, minutesToTime12(start), start, start + 10);
    }
  }
  return { hospitalId, departmentId, doctorId, dateStr, staff: token('staff'), admin: token('admin'),
    patients: Array.from({ length: warmup + trials }, () => Array.from({ length: 4 }, () => token('patient'))) };
}

async function measure(operation) {
  const samples = [];
  for (let i = 0; i < warmup + trials; i++) {
    const start = performance.now();
    await operation(i);
    if (i >= warmup) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const round = n => Number(n.toFixed(3));
  return { medianMs: round((samples[trials / 2 - 1] + samples[trials / 2]) / 2), p95Ms: round(samples[Math.ceil(trials * 0.95) - 1]) };
}

async function run(doctors, occupied) {
  const server = createApp({ dbPath: ':memory:', startJobs: false }).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const db = getDB();
    assert.equal(db.prepare('PRAGMA database_list').get().file, '');
    const { hospitalId, departmentId, doctorId, dateStr, staff, admin, patients } = seed(db, doctors, occupied);
    async function call(route, token, body, expected = [200]) {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api' + route, {
        method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
        body: JSON.stringify(body)
      });
      const data = await response.json();
      assert.ok(expected.includes(response.status), route + ' ' + response.status + ' ' + data.error);
      return { status: response.status, data };
    }
    const search = await measure(async () => {
      const result = await call('/doctors?specialization=general&hospital_id=' + hospitalId + '&date=' + dateStr);
      assert.equal(result.data.doctors.length, doctors);
    });
    const availability = await measure(async () => {
      const result = await call('/doctors/' + doctorId + '/slots?date=' + dateStr);
      assert.ok(result.data.slots.length);
    });
    const allocation = await measure(() => {
      const result = autoAllocateDoctor(db, { hospitalId, departmentId, dateStr });
      assert.equal(result.timeSlot, occupied ? '4:20 PM' : '9:00 AM');
    });
    const analytics = await measure(() => call('/admin/analytics?date=' + dateStr, admin));
    const queue = await measure(i => call(i % 2 ? '/queue/resume' : '/queue/pause', staff,
      { doctor_id: doctorId, queue_date: dateStr, reason: 'Synthetic shift' }));
    // Each trial uses a fresh slot. Contenders race for exactly the same appointment.
    const book = (patient, day) => call('/appointments', patient, {
      doctor_id: doctorId, appointment_date: addDaysToDateStr(dateStr, day), time_slot: '9:00 AM'
    }, [201, 409]);
    const booking = await measure(async i => assert.equal((await book(patients[i][0], i + 1)).status, 201));
    const race = await measure(async i => {
      const results = await Promise.all(patients[i].map(patient => book(patient, i + warmup + trials + 1)));
      assert.deepEqual(results.map(result => result.status).sort(), [201, 409, 409, 409]);
    });
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    console.log(JSON.stringify({ doctors, occupied, dateStr, search, availability, allocation, analytics, queue, booking, race }));
  } finally {
    await new Promise(resolve => server.close(resolve));
    closeDB();
  }
}

async function main() {
  console.log({ node: process.version, os: os.platform(), arch: os.arch(), cpu: os.cpus()[0].model,
    warmup, trials, storage: 'SQLite memory', slotsPerDoctor: 42, contenders: 4 });
  await run(5, 0);
  await run(30, 38);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
