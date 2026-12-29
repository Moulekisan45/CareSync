const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { initializeDatabase, closeDB } = require('../db/database');

test('legacy four-table SQLite upgrades and preserves linked synthetic records', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'caresync-release-legacy-'));
  t.after(() => {
    closeDB();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const file = path.join(folder, 'legacy.db');
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
      role TEXT CHECK(role IN ('patient','doctor','admin')), phone TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE doctor_profiles (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), specialization TEXT NOT NULL,
      experience_years INTEGER DEFAULT 0, consultation_fee REAL DEFAULT 0, available_days TEXT, start_time TEXT, end_time TEXT, bio TEXT);
    CREATE TABLE appointments (id INTEGER PRIMARY KEY, patient_id INTEGER NOT NULL REFERENCES users(id),
      doctor_id INTEGER NOT NULL REFERENCES doctor_profiles(id), appointment_date TEXT NOT NULL, time_slot TEXT NOT NULL,
      status TEXT DEFAULT 'confirmed' CHECK(status IN ('confirmed','cancelled','completed')), symptoms TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE prescriptions (id INTEGER PRIMARY KEY, appointment_id INTEGER NOT NULL REFERENCES appointments(id),
      diagnosis TEXT, medicines TEXT, notes TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO users (id,name,email,password_hash,role) VALUES (1,'Synthetic Patient','legacy-patient@example.invalid','fixture','patient'),
      (2,'Synthetic Doctor','legacy-doctor@example.invalid','fixture','doctor');
    INSERT INTO doctor_profiles (id,user_id,specialization,available_days,start_time,end_time) VALUES (3,2,'Medicine','Mon,Tue,Wed,Thu,Fri','09:00','13:00');
    INSERT INTO appointments (id,patient_id,doctor_id,appointment_date,time_slot,status) VALUES (4,1,3,'2026-11-30','9:00 AM','completed');
    INSERT INTO prescriptions (id,appointment_id,diagnosis,medicines) VALUES (5,4,'Fixture diagnosis','Fixture treatment');
  `);
  legacy.close();
  for (let attempt = 0; attempt < 2; attempt++) {
    const db = initializeDatabase(file);
    assert.deepEqual(db.prepare('SELECT id FROM schema_migrations ORDER BY id').all().map(row => row.id), [
      '001_foundation_departments_settings_rbac',
      '002_appointments_lifecycle_waitlist_cancellations',
      '003_opd_queue_leave_reschedule',
      '004_payments_recommendations_referrals_notifications_jobs',
      '005_hospitals_departments_capacity_rbac',
      '006_hospital_scope_for_operational_records',
      '007_daily_opd_queue_pauses',
      '008_clinical_administration', '009_patient_flow', '010_integrated_care', '011_versioned_documents'
    ]);
    assert.equal(db.prepare('SELECT diagnosis FROM prescriptions WHERE id = 5 AND appointment_id = 4').get().diagnosis,'Fixture diagnosis');
    assert.ok(db.prepare('SELECT hospital_id FROM appointments WHERE id = 4').get().hospital_id);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    closeDB();
  }
});

test('synthetic seed preserves an existing path and refuses production mode', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'caresync-release-seed-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'synthetic.db');
  const command = path.join(__dirname,'../db/seed.js');
  const run = (mode, target) => spawnSync(process.execPath,[command],{
    env: {...process.env,NODE_ENV:mode,CARESYNC_DB_PATH:target}, encoding:'utf8'
  });
  assert.equal(run('production', file).status, 1);
  assert.equal(fs.existsSync(file), false);
  const seeded = run('development',file);
  assert.equal(seeded.status,0,seeded.stderr);
  const before = fs.readFileSync(file);
  assert.equal(run('development',file).status,1);
  assert.deepEqual(fs.readFileSync(file),before);
});

test('production keeps the limiter enabled and uses explicit cross-origin and provider policy', async () => {
  process.env.NODE_ENV = 'production';
  process.env.CARESYNC_CORS_ORIGINS = 'https://ui.example.invalid';
  process.env.DISABLE_RATE_LIMIT = 'true';
  process.env.JWT_SECRET = require('node:crypto').randomBytes(32).toString('hex');
  const { createApp } = require('../server');
  const { getOtpProvider } = require('../providers/otpProvider');
  const { getPaymentProvider } = require('../providers/paymentProvider');
  const { getSmsProvider, getEmailProvider } = require('../providers/notificationProvider');
  const server = createApp({dbPath:':memory:'}).listen(0,'127.0.0.1');
  try {
    await new Promise((resolve,reject) => {server.once('listening',resolve);server.once('error',reject);});
    const origin = 'http://127.0.0.1:' + server.address().port;
    for (const site of ['https://ui.example.invalid','https://other.example.invalid']) {
      const response = await fetch(origin+'/api/health',{headers:{Origin:site}});
      assert.equal(response.status,200);
      assert.equal(response.headers.get('access-control-allow-origin'),site.startsWith('https://ui.') ? site : null);
    }
    for (const provider of [getOtpProvider,getPaymentProvider,getSmsProvider,getEmailProvider]) assert.equal(provider(),null);
    let response;
    for (let count = 0; count < 6; count++) {
      response = await fetch(origin+'/api/auth/otp/request',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({phone:'9000000001'})});
    }
    assert.equal(response.status,429);
    assert.ok(Number(response.headers.get('Retry-After')) > 0);
  } finally {
    await new Promise(resolve=>server.close(resolve));
    closeDB();
  }
});

test('SQLite online backup restores the committed WAL snapshot and linked records', t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'caresync-release-restore-'));
  t.after(() => {
    closeDB();
    fs.rmSync(folder, { recursive: true, force: true });
  });
  const live = path.join(folder, 'source.db');
  const backup = path.join(folder, 'backup.db');
  const restored = path.join(folder, 'restored.db');
  const db = initializeDatabase(live);
  db.exec('PRAGMA wal_autocheckpoint=0');
  const addUser = db.prepare('INSERT INTO users (name,email,password_hash,role) VALUES (?,?,?,?)');
  const patient = Number(addUser.run('Synthetic Patient','backup-patient@example.invalid','fixture','patient').lastInsertRowid);
  const clinician = Number(addUser.run('Synthetic Clinician','backup-clinician@example.invalid','fixture','doctor').lastInsertRowid);
  const doctor = Number(db.prepare('INSERT INTO doctor_profiles (user_id,specialization) VALUES (?,?)').run(clinician,'Medicine').lastInsertRowid);
  const visit = Number(db.prepare('INSERT INTO appointments (patient_id,doctor_id,appointment_date,time_slot) VALUES (?,?,?,?)')
    .run(patient,doctor,'2026-12-02','9:00 AM').lastInsertRowid);
  assert.ok(fs.statSync(live+'-wal').size > 0);
  db.prepare('VACUUM INTO ?').run(backup);
  db.prepare('UPDATE appointments SET status=? WHERE id=?').run('cancelled',visit);
  closeDB();

  fs.copyFileSync(backup,restored,fs.constants.COPYFILE_EXCL);
  const recovered = initializeDatabase(restored);
  assert.equal(recovered.prepare('SELECT status,patient_id,doctor_id FROM appointments WHERE id=?').get(visit).status,'confirmed');
  assert.equal(recovered.prepare('SELECT patient_id FROM appointments WHERE id=?').get(visit).patient_id,patient);
  assert.equal(recovered.prepare('SELECT doctor_id FROM appointments WHERE id=?').get(visit).doctor_id,doctor);
  assert.equal(recovered.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.deepEqual(recovered.prepare('PRAGMA foreign_key_check').all(),[]);
});
