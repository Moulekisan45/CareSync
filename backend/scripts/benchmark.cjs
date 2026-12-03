const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { spawnSync } = require('node:child_process');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'caresync-bench-'));
process.env.NODE_ENV = 'test';
process.env.DISABLE_RATE_LIMIT = 'true';
process.env.CARESYNC_DB_PATH = path.join(folder, 'synthetic.db');
const { createApp } = require('../server');
const { getDB, closeDB } = require('../db/database');
const { JWT_SECRET } = require('../middleware/auth');
const jwt = require('jsonwebtoken');
const { getHospitalTodayDateStr, addDaysToDateStr, getDayAbbrev } = require('../utils/time');

async function main() {
  let server;
  try {
    const seeded = spawnSync(process.execPath, [path.join(__dirname, '../db/seed.js')], { encoding: 'utf8' });
    assert.equal(seeded.status, 0, seeded.stderr);
    server = createApp().listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const db = getDB();
    const doctor = db.prepare(`
      SELECT dp.id, dp.hospital_id, dp.department_id FROM doctor_profiles dp JOIN users u ON u.id = dp.user_id
      WHERE u.email = 'kavitha@email.com'
    `).get();
    const staff = db.prepare("SELECT id FROM users WHERE email='staff@hospital.gov.in'").get().id;
    const admin = db.prepare("SELECT id FROM users WHERE email='admin@hospital.gov.in'").get().id;
    const token = id => jwt.sign({ id }, JWT_SECRET, { expiresIn: '1h' });
    const staffToken = token(staff);
    const adminToken = token(admin);
    const insert = db.prepare("INSERT INTO users (name,email,password_hash,role,hospital_id) VALUES (?,?,'fixture','patient',?)");
    const patients = Array.from({length:32}, (_, i) => token(Number(insert.run('Synthetic benchmark patient', 'bench-' + i + '@example.invalid', doctor.hospital_id).lastInsertRowid)));
    const today = getHospitalTodayDateStr();
    const dates = [];
    for (let i = 2; dates.length < 31; i++) {
      const date = addDaysToDateStr(today, i);
      if (getDayAbbrev(date) !== 'Sun') dates.push(date);
    }

    async function call(endpoint, method = 'GET', auth, data) {
      const start = performance.now();
      const response = await fetch(origin + '/api' + endpoint, {
        method,
        headers: {...(auth && {Authorization:'Bearer '+auth}), ...(data && {'Content-Type':'application/json'})},
        body: data && JSON.stringify(data)
      });
      const body = await response.json();
      return {status:response.status, body, ms:performance.now()-start};
    }
    const stats = values => {
      const sorted = values.slice().sort((a,b)=>a-b);
      const round = n => Number(n.toFixed(3));
      return {n:sorted.length,p50_ms:round(sorted[Math.ceil(sorted.length*0.5)-1]),p95_ms:round(sorted[Math.ceil(sorted.length*0.95)-1]),max_ms:round(sorted.at(-1))};
    };
    const sample = async (count, expected, operation) => {
      const values = [];
      for (let i = 0; i < count; i++) {
        const result = await operation(i);
        assert.equal(result.status,expected,JSON.stringify(result.body));
        values.push(result.ms);
      }
      return stats(values);
    };
    const search = '/doctors?specialization=general&hospital_id=' + doctor.hospital_id + '&date=' + dates[0];
    for (let i=0;i<5;i++) await call(search);
    const doctorSearch = await sample(40,200,()=>call(search));
    const payload = date => ({doctor_id:doctor.id,appointment_date:date,time_slot:'9:00 AM'});
    const appointmentBooking = await sample(30,201,i=>call('/appointments','POST',patients[i],payload(dates[i])));
    const race = await Promise.all(patients.slice(30).map(auth=>call('/appointments','POST',auth,payload(dates[30]))));
    assert.deepEqual(race.map(item=>item.status).sort(),[201,409]);
    const queueUpdate = await sample(40,200,i=>call(i%2?'/queue/resume':'/queue/pause','POST',staffToken,
      {doctor_id:doctor.id,queue_date:today,reason:'Synthetic benchmark shift'}));
    const analytics = await sample(40,200,()=>call('/admin/analytics','GET',adminToken));
    const sql = 'SELECT id, status FROM appointments WHERE hospital_id = ? AND appointment_date = ?';
    const query = db.prepare(sql);
    const reads = Array.from({length:1000},()=> {
      const start = performance.now();
      query.all(doctor.hospital_id,dates[0]);
      return performance.now()-start;
    });
    const sizes = Object.fromEntries(['users','appointments','doctor_profiles','hospitals'].map(table=>[table,db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n]));
    console.log(JSON.stringify({node:process.version,platform:process.platform,architecture:process.arch,cpus:os.cpus().length,
      sizes,doctorSearch,appointmentBooking,concurrentBooking:race.map(({status,ms})=>({status,ms:Number(ms.toFixed(3))})),
      queueUpdate,analytics,indexedRead:stats(reads),queryPlan:db.prepare('EXPLAIN QUERY PLAN '+sql).all(doctor.hospital_id,dates[0])},null,2));
  } finally {
    if (server) await new Promise(resolve=>server.close(resolve));
    closeDB();
    fs.rmSync(folder,{recursive:true,force:true});
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
