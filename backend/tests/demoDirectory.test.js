const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { initializeDatabase, getDB, closeDB } = require('../db/database');
const { createApp } = require('../server');
const { addDaysToDateStr, getDayAbbrev, getHospitalTodayDateStr } = require('../utils/time');

test('expanded fictional directory remains idempotent and searchable across hospitals', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'caresync-directory-test-'));
  const dbPath = path.join(folder, 'synthetic.db');
  const env = { ...process.env, NODE_ENV: 'test', CARESYNC_DB_PATH: dbPath };
  let server;
  try {
    execFileSync(process.execPath, [path.join(__dirname, '../db/seed.js')], { env });
    const expand = () => execFileSync(process.execPath,
      [path.join(__dirname, '../scripts/expand-demo-directory.cjs')], { env, encoding: 'utf8' });
    assert.match(expand(), /Added 104 fictional doctors/);
    assert.match(expand(), /Added 0 fictional doctors/);
    initializeDatabase(dbPath);
    const db = getDB();
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM hospitals').get().count, 10);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM doctor_profiles').get().count, 110);
    assert.equal(db.prepare('SELECT COUNT(DISTINCT department_id) AS count FROM doctor_profiles').get().count, 14);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    server = createApp({ dbPath, startJobs: false }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const root = `http://127.0.0.1:${server.address().port}/api`;
    const date = addDaysToDateStr(getHospitalTodayDateStr(), 2);
    async function doctors(query) {
      const response = await fetch(root + '/doctors?' + new URLSearchParams({ date, ...query }));
      assert.equal(response.status, 200);
      return (await response.json()).doctors;
    }
    const all = await doctors({});
    assert.equal(all.length, 110);
    const ids = rows => rows.map(row => row.id).sort((a, b) => a - b);
    for (const [name, description] of require('../utils/specialties').specialties) {
      const expected = all.filter(doc => doc.department_name === name ||
        (name === 'Obstetrics and Gynaecology' && doc.department_name === 'Gynaecology'));
      assert.ok(expected.length, name);
      for (const query of [{ specialty: name }, { specialization: name }, { specialization: description }]) {
        assert.deepEqual(ids(await doctors(query)), ids(expected), JSON.stringify(query));
      }
    }
    for (const id of new Set(all.map(row => row.hospital_id))) {
      const expected = all.filter(row => row.hospital_id === id);
      assert.deepEqual(ids(await doctors({ hospital_id: id })), ids(expected));
      if (expected[0].hospital_code.startsWith('DEMO-')) {
        const district = expected[0].hospital_address.split(', ').at(-1);
        assert.deepEqual(ids(await doctors({ district })), ids(all.filter(row => row.hospital_address?.includes(district))));
      }
    }
    for (const row of all) {
      for (const field of ['email', 'password_hash', 'user_id', 'phone', 'password']) assert.ok(!(field in row));
    }
    const heart = await doctors({ specialization: 'heart health' });
    assert.ok(heart.length > 0);
    assert.ok(heart.every(doc => doc.specialty_description === 'Heart health'));
    const digestive = await doctors({ specialty: 'Gastroenterology' });
    assert.ok(digestive.length > 0);
    assert.ok(digestive.every(doc => doc.specialty_description === 'Digestive system health'));
    const location = await doctors({ district: 'Chennai', specialty: 'Cardiology' });
    assert.ok(location.length > 0);
    assert.ok(location.every(doc => doc.hospital_address.includes('Chennai')));
    const named = await doctors({ specialization: location[0].name, district: 'Chennai',
      specialty: 'Cardiology', hospital_id: location[0].hospital_id });
    assert.ok(named.some(doc => doc.id === location[0].id));
    assert.ok(!Object.hasOwn(named[0], 'email'));
    assert.ok(!Object.hasOwn(named[0], 'password_hash'));
    assert.ok(!Object.hasOwn(named[0], 'user_id'));
    let bookingDate = addDaysToDateStr(date, 1);
    while (!named[0].available_days.split(',').includes(getDayAbbrev(bookingDate))) {
      bookingDate = addDaysToDateStr(bookingDate, 1);
    }
    assert.ok(named[0].hospital_code.startsWith('DEMO-'));
    const slotsResponse = await fetch(root + '/doctors/' + named[0].id + '/slots?date=' + bookingDate);
    assert.equal(slotsResponse.status, 200);
    const slots = (await slotsResponse.json()).slots;
    const available = slots.find(slot => slot.available);
    assert.ok(available, 'new demo clinician has an online appointment time');
    const sameTime = await doctors({ hospital_id: named[0].hospital_id, available_time: available.time,
      date: bookingDate });
    assert.ok(sameTime.some(doc => doc.id === named[0].id));
    const login = await fetch(root + '/auth/login', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rahul@email.com', password: 'password123' }) });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    const booking = await fetch(root + '/appointments', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ doctor_id: named[0].id, appointment_date: bookingDate,
        time_slot: available.time }) });
    assert.equal(booking.status, 201);
    const after = await doctors({ date: bookingDate, available_time: available.time });
    assert.ok(!after.some(doc => doc.id === named[0].id), 'booked time disappears from available search');
    const detail = await (await fetch(root + '/doctors/' + named[0].id)).json();
    assert.equal(detail.doctor.id, named[0].id);
    for (const field of ['email', 'password_hash', 'user_id', 'phone', 'password']) assert.ok(!(field in detail.doctor));
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    closeDB();
    rmSync(folder, { recursive: true, force: true });
  }
});
