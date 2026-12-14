const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
const { startIsolatedApp, signToken, nextWeekday } = require('./helpers/testEnv');
const { enqueueJob } = require('../services/jobProcessor');
const { getDoctorScheduleForDate, cancelAppointmentReminders } = require('../services/schedulingService');
const { calculateDoctorDailyCapacity, validateDoctorQuotas } = require('../services/hospitalService');
const { clampAndMergeBreaks, computeWorkingSlotCapacity } = require('../utils/scheduling');
const { addDaysToDateStr, getDayAbbrev } = require('../utils/time');

describe('Phase 2 scheduling and slot generation regression', () => {
  let env, db;
  let hospitalId, deptId, docId, doc20Id;
  let staffToken, pat1Token, pat2Token, pat3Token;

  const monDate = nextWeekday('Mon', 3);
  const wedDate = addDaysToDateStr(monDate, 2);
  const thuDate = addDaysToDateStr(monDate, 3);
  const sunDate = addDaysToDateStr(monDate, 6);
  const holDate = addDaysToDateStr(monDate, 7);
  const leaveDate = addDaysToDateStr(monDate, 8);

  const req = (method, urlPath, token, body) => env.request(method, urlPath, { token, body });

  beforeEach(async t => {
    env = await startIsolatedApp(t, 'cs-sched-');
    db = env.db;

    hospitalId = Number(db.prepare(`
      INSERT INTO hospitals (code, name, type, address, open_time, close_time, operating_days, is_active)
      VALUES ('SCH-H1', 'Scheduling Test Hospital', 'DISTRICT_HOSPITAL', 'Test Rd', '08:00', '17:00', 'Mon,Tue,Wed,Thu,Fri,Sat', 1)
    `).run().lastInsertRowid);
    deptId = db.prepare("SELECT id FROM departments WHERE code = 'GENMED'").get().id;
    db.prepare('INSERT INTO hospital_departments (hospital_id, department_id, is_active) VALUES (?, ?, 1)').run(hospitalId, deptId);

    const insU = db.prepare('INSERT INTO users (name, email, password_hash, role, hospital_id, patient_uid, phone_verified) VALUES (?, ?, ?, ?, ?, ?, 1)');
    const staffId = Number(insU.run('Staff S', 'staff_s@t.in', 'h', 'staff', hospitalId, null).lastInsertRowid);
    const uDoc1 = Number(insU.run('Dr Sched', 'doc_s@t.in', 'h', 'doctor', hospitalId, null).lastInsertRowid);
    const uDoc2 = Number(insU.run('Dr Twenty', 'doc_20@t.in', 'h', 'doctor', hospitalId, null).lastInsertRowid);
    const p1 = Number(insU.run('Pat 1', 'p1_s@t.in', 'h', 'patient', null, 'CS-2026-70001').lastInsertRowid);
    const p2 = Number(insU.run('Pat 2', 'p2_s@t.in', 'h', 'patient', null, 'CS-2026-70002').lastInsertRowid);
    const p3 = Number(insU.run('Pat 3', 'p3_s@t.in', 'h', 'patient', null, 'CS-2026-70003').lastInsertRowid);

    // Doc1: 09:00-17:00 (480m), Mon,Tue,Wed,Fri, 30m slots, breaks: 13:00-14:00 & overlapping 13:30-14:15 (merged = 75m -> 405m) + outside break 07:00-08:00
    docId = Number(db.prepare(`
      INSERT INTO doctor_profiles (
        user_id, hospital_id, department_id, specialization, available_days, start_time, end_time,
        consultation_duration_mins, online_quota, walkin_quota, referral_quota
      ) VALUES (?, ?, ?, 'General Medicine', 'Mon,Tue,Wed,Fri', '09:00', '17:00', 30, 8, 3, 1)
    `).run(uDoc1, hospitalId, deptId).lastInsertRowid);

    // Doc20: 09:00-11:00 (120m), Mon-Fri, 20m slots = 6 slots (1 online, 1 walkin, 0 referral) -> easy full-schedule test
    doc20Id = Number(db.prepare(`
      INSERT INTO doctor_profiles (
        user_id, hospital_id, department_id, specialization, available_days, start_time, end_time,
        consultation_duration_mins, online_quota, walkin_quota, referral_quota
      ) VALUES (?, ?, ?, 'General Medicine', 'Mon,Tue,Wed,Thu,Fri', '09:00', '11:00', 20, 1, 1, 0)
    `).run(uDoc2, hospitalId, deptId).lastInsertRowid);

    const insBrk = db.prepare('INSERT INTO doctor_breaks (doctor_id, day_of_week, start_time, end_time, label) VALUES (?, ?, ?, ?, ?)');
    insBrk.run(docId, 'ALL', '13:00', '14:00', 'Lunch');
    insBrk.run(docId, 'ALL', '13:30', '14:15', 'Extended Lunch');
    insBrk.run(docId, 'ALL', '07:00', '08:00', 'Pre-shift Outside');

    db.prepare('INSERT INTO hospital_holidays (holiday_date, title, hospital_id) VALUES (?, ?, ?)').run(holDate, 'State Holiday', hospitalId);
    db.prepare("INSERT INTO doctor_leaves (doctor_id, leave_date, end_date, leave_type, status) VALUES (?, ?, ?, 'PLANNED', 'ACTIVE')").run(docId, leaveDate, leaveDate);

    staffToken = signToken(staffId);
    pat1Token = signToken(p1);
    pat2Token = signToken(p2);
    pat3Token = signToken(p3);
  });

  it('cancels only the exact appointment reminder keys for both intervals', () => {
    const status = db.prepare('SELECT status FROM background_jobs WHERE dedupe_key = ?');
    for (const interval of ['rem24', 'rem2']) {
      for (const id of [12, 120, 121]) {
        enqueueJob({ jobType: 'TEST_REMINDER', dedupeKey: interval + ':appt:' + id });
      }
    }
    cancelAppointmentReminders(12);
    for (const interval of ['rem24', 'rem2']) {
      assert.equal(status.get(interval + ':appt:12').status, 'COMPLETED');
      assert.equal(status.get(interval + ':appt:120').status, 'PENDING');
      assert.equal(status.get(interval + ':appt:121').status, 'PENDING');
    }
  });

  it('1. Normal working day, overlapping/outside breaks, and touching break boundaries', async () => {
    const { mergedBreaks, breakMinutes } = clampAndMergeBreaks([
      { start_time: '13:00', end_time: '14:00' },
      { start_time: '13:30', end_time: '14:15' },
      { start_time: '07:00', end_time: '08:00' }
    ], 540, 1020);
    assert.deepEqual(mergedBreaks, [[780, 855]]);
    assert.equal(breakMinutes, 75);

    const sched = getDoctorScheduleForDate(docId, monDate);
    assert.equal(sched.available, true);
    assert.equal(sched.capacity.available_working_minutes, 405);

    // Break slots 1:00 PM, 1:30 PM, 2:00 PM (overlaps 13:30-14:15) marked BREAK
    assert.equal(sched.slots.find((s) => s.time === '1:00 PM').reason, 'BREAK');
    assert.equal(sched.slots.find((s) => s.time === '2:00 PM').reason, 'BREAK');

    // Boundary slot 12:30 PM (ends at 13:00) is available and bookable
    assert.equal(sched.slots.find((s) => s.time === '12:30 PM').available, true);
    const boundaryBook = await req('POST', '/appointments', pat1Token, {
      doctor_id: docId, appointment_date: monDate, time_slot: '12:30 PM'
    });
    assert.equal(boundaryBook.status, 201);

    // Booking inside break (1:30 PM) is rejected
    const breakBook = await req('POST', '/appointments', pat2Token, {
      doctor_id: docId, appointment_date: monDate, time_slot: '1:30 PM'
    });
    assert.equal(breakBook.status, 400);
  });

  it('2. Hospital closed on Sunday, doctor non-working day, holiday, and approved leave', async () => {
    assert.equal(getDoctorScheduleForDate(docId, sunDate).reason, 'HOSPITAL_CLOSED');
    assert.equal(getDoctorScheduleForDate(docId, thuDate).reason, 'NON_WORKING_DAY');
    assert.equal(getDoctorScheduleForDate(docId, holDate).reason, 'HOLIDAY');
    assert.equal(getDoctorScheduleForDate(docId, leaveDate).reason, 'DOCTOR_LEAVE');

    for (const d of [sunDate, thuDate, holDate, leaveDate]) {
      const cap = calculateDoctorDailyCapacity(db, db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(docId), d);
      assert.equal(cap.max_daily_capacity, 0);
      const r = await req('POST', '/appointments', pat2Token, {
        doctor_id: docId, appointment_date: d, time_slot: '10:00 AM'
      });
      assert.equal(r.status, 400);
    }
  });

  it('3. Different durations, online/walk-in quotas, full schedule, duplicate & concurrent booking, and waitlist', async () => {
    const sched20 = getDoctorScheduleForDate(doc20Id, wedDate);
    assert.equal(sched20.consultation_duration_mins, 20);
    assert.equal(sched20.capacity.max_daily_capacity, 6);

    // Concurrent booking on 9:00 AM (online_quota = 1): exactly 1 wins (201), other fails (409)
    const [c1, c2] = await Promise.all([
      req('POST', '/appointments', pat1Token, { doctor_id: doc20Id, appointment_date: wedDate, time_slot: '9:00 AM' }),
      req('POST', '/appointments', pat2Token, { doctor_id: doc20Id, appointment_date: wedDate, time_slot: '9:00 AM' })
    ]);
    assert.deepEqual([c1.status, c2.status].sort(), [201, 409]);

    // 2nd online booking at 9:20 AM fails (online_quota=1 exhausted), while staff WALK_IN succeeds (walkin_quota=1)
    const onlineBlocked = await req('POST', '/appointments', pat3Token, {
      doctor_id: doc20Id, appointment_date: wedDate, time_slot: '9:20 AM'
    });
    assert.equal(onlineBlocked.status, 409);

    const walkInOk = await req('POST', '/appointments', staffToken, {
      doctor_id: doc20Id, appointment_date: wedDate, time_slot: '9:20 AM', booking_type: 'WALK_IN', patient_id: 5
    });
    assert.equal(walkInOk.status, 201);

    // Walk-in quota now full -> 2nd walk-in fails (409)
    const walkInBlocked = await req('POST', '/appointments', staffToken, {
      doctor_id: doc20Id, appointment_date: wedDate, time_slot: '9:40 AM', booking_type: 'WALK_IN', patient_id: 6
    });
    assert.equal(walkInBlocked.status, 409);

    // Waitlist allocation after cancellation of 9:00 AM
    const winnerToken = c1.status === 201 ? pat1Token : pat2Token;
    const loserToken = c1.status === 201 ? pat2Token : pat1Token;
    const winnerApptId = (c1.status === 201 ? c1 : c2).data.appointment.id;

    const wlJoin = await req('POST', '/waitlist', loserToken, {
      doctor_id: doc20Id, appointment_date: wedDate, time_slot: '9:00 AM'
    });
    assert.equal(wlJoin.status, 201);

    const cancelWin = await req('DELETE', `/appointments/${winnerApptId}`, winnerToken, { reason: 'Cannot attend' });
    assert.equal(cancelWin.status, 200);
    assert.equal(cancelWin.data.waitlist_offer_triggered, true);

    const wlList = await req('GET', '/waitlist', loserToken);
    const offer = wlList.data.waiting_list.find((w) => w.id === wlJoin.data.entry.id);
    assert.equal(offer.status, 'OFFERED');

    const wlAccept = await req('POST', `/waitlist/${offer.id}/respond`, loserToken, { action: 'accept' });
    assert.equal(wlAccept.status, 200);
    assert.equal(wlAccept.data.appointment.time_slot, '9:00 AM');
  });

  it('4. Date/timezone boundaries and invalid scheduling parameters', async () => {
    assert.equal(getDayAbbrev('2026-12-13'), 'Sun');
    assert.equal(addDaysToDateStr('2026-12-31', 1), '2027-01-01');

    assert.equal(validateDoctorQuotas({ startTime: '17:00', endTime: '09:00', consultationDurationMins: 30 }).valid, false);
    assert.equal(validateDoctorQuotas({ startTime: '09:00', endTime: '17:00', consultationDurationMins: 2 }).valid, false);
    assert.equal(validateDoctorQuotas({ startTime: '09:00', endTime: '10:00', consultationDurationMins: 30, onlineQuota: -1 }).valid, false);
    assert.equal(validateDoctorQuotas({ startTime: '09:00', endTime: '10:00', consultationDurationMins: 30, onlineQuota: 2, walkinQuota: 1 }).valid, false);

    const badSlot = await req('POST', '/appointments', pat3Token, {
      doctor_id: docId, appointment_date: monDate, time_slot: '99:99 XX'
    });
    assert.equal(badSlot.status, 400);

    const cap = computeWorkingSlotCapacity({ startMin: 540, endMin: 600, duration: 30, breaks: [] });
    assert.equal(cap.maxDailyCapacity, 2);
  });
});
