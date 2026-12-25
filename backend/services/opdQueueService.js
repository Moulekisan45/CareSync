const { getDB } = require('../db/database');
const { getNumericSetting } = require('../config/hospital');
const { nowIso, addMinutesIso, getHospitalTodayDateStr, hospitalLocalToUtcDate } = require('../utils/time');
const { recordAppointmentStatusHistory } = require('./schedulingService');
const { createNotification } = require('./notificationService');
const { writeAudit } = require('./auditService');
const { bookAppointment } = require('./appointmentBookingService');
const { requireDoctorAccess, hasAppointmentAccess, hasHospitalAccess } = require('../middleware/auth');
const { findHospitalPatient } = require('./opdPatientService');
const { HttpError } = require('../middleware/errors');

const QUEUE_ORDER = "CASE WHEN source = 'EMERGENCY' THEN 0 ELSE 1 END, opd_queue.priority_score DESC, opd_queue.id ASC";

// Linked records may have been completed or cancelled directly from an appointment screen.
const ACTIVE_QUEUE_APPOINTMENT = `(appointment_id IS NULL OR EXISTS (
  SELECT 1 FROM appointments a WHERE a.id = opd_queue.appointment_id
    AND a.status IN ('checked_in', 'in_consultation')
))`;

function getQueuePause(db, doctorId, hospitalId, date) {
  return db.prepare(`
    SELECT reason, paused_at FROM opd_queue_pauses
    WHERE doctor_id = ? AND hospital_id IS ? AND queue_date = ?
  `).get(doctorId, hospitalId, date) || null;
}

function saveQueuePause(db, doctorId, hospitalId, date, reason) {
  db.prepare(`
    INSERT INTO opd_queue_pauses (doctor_id, hospital_id, queue_date, reason, paused_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (doctor_id, queue_date) DO UPDATE
    SET hospital_id = excluded.hospital_id, reason = excluded.reason, paused_at = excluded.paused_at
  `).run(doctorId, hospitalId, date, reason, nowIso());
}

function generateDailyToken(db, doctorId, departmentId, queueDate) {
  let deptCode = 'OPD';
  if (departmentId) {
    const dept = db.prepare('SELECT code FROM departments WHERE id = ?').get(departmentId);
    if (dept && dept.code) deptCode = dept.code;
  }

  const maxRow = db.prepare(`
    SELECT COALESCE(MAX(token_seq), 0) as max_seq
    FROM opd_queue
    WHERE doctor_id = ? AND queue_date = ?
  `).get(doctorId, queueDate);

  const nextSeq = (maxRow?.max_seq || 0) + 1;
  const tokenNumber = `${deptCode}-${String(nextSeq).padStart(3, '0')}`;
  return { tokenNumber, tokenSeq: nextSeq };
}

/**
 * Recalculates estimated_wait_mins for all WAITING tokens in a doctor's daily OPD queue.
 */
function recalculateQueueWaitTimes(db, doctorId, queueDate, hospitalId) {
  const doctor = db.prepare('SELECT consultation_duration_mins FROM doctor_profiles WHERE id = ?').get(doctorId);
  const avgDuration = doctor?.consultation_duration_mins || getNumericSetting('default_consultation_duration_mins') || 30;
  const pauseBuffer = getQueuePause(db, doctorId, hospitalId, queueDate) ? 15 : 0;

  const waiting = db.prepare(`
    SELECT id FROM opd_queue
    WHERE doctor_id = ? AND queue_date = ? AND hospital_id IS ? AND status = 'WAITING' AND ${ACTIVE_QUEUE_APPOINTMENT}
    ORDER BY ${QUEUE_ORDER}
  `).all(doctorId, queueDate, hospitalId);

  const hasInConsultation = db.prepare(`
    SELECT id FROM opd_queue
    WHERE doctor_id = ? AND queue_date = ? AND hospital_id IS ? AND status = 'IN_CONSULTATION' AND ${ACTIVE_QUEUE_APPOINTMENT}
  `).get(doctorId, queueDate, hospitalId);

  const baseOffset = hasInConsultation ? Math.ceil(avgDuration / 2) : 0;

  waiting.forEach((row, idx) => {
    const waitMins = baseOffset + pauseBuffer + idx * avgDuration;
    db.prepare('UPDATE opd_queue SET estimated_wait_mins = ? WHERE id = ?').run(waitMins, row.id);
  });

  return waiting.length;
}

/**
 * Patient checks in for an online/referral appointment, receiving a daily OPD token.
 */
function checkInAppointment({ appointmentId, actor }) {
  const db = getDB();
  return db.transaction(() => checkInWithinTransaction(db, appointmentId, actor))();
}

function checkInWithinTransaction(db, appointmentId, actor) {
  const graceMins = getNumericSetting('opd_grace_period_mins') || 15;
  const appt = db.prepare(`
    SELECT a.*, COALESCE(a.department_id, dp.department_id) AS queue_department_id
    FROM appointments a
    JOIN doctor_profiles dp ON a.doctor_id = dp.id
    WHERE a.id = ?
  `).get(appointmentId);

  if (!appt) return { error: 'Appointment not found.', statusCode: 404 };
  if (!hasAppointmentAccess(actor, appt)) {
    return { error: 'Access denied.', statusCode: 403 };
  }
  const existingQueue = db.prepare('SELECT * FROM opd_queue WHERE appointment_id = ?').get(appt.id);
  if (existingQueue) return { queue_entry: existingQueue, already_checked_in: true };
  if (!['confirmed', 'pending'].includes(appt.status)) {
    return { error: `Cannot check in from status '${appt.status}'.`, statusCode: 400 };
  }

  const { tokenNumber, tokenSeq } = generateDailyToken(db, appt.doctor_id, appt.queue_department_id, appt.appointment_date);
  const apptUtc = hospitalLocalToUtcDate(appt.appointment_date, appt.time_slot);
  const graceExpiresAt = apptUtc ? addMinutesIso(apptUtc, graceMins) : addMinutesIso(nowIso(), graceMins);

  const res = db.prepare(`
    INSERT INTO opd_queue (
      appointment_id, doctor_id, department_id, patient_id, family_member_id, hospital_id,
      queue_date, token_number, token_seq, source, priority_score, status,
      checked_in_at, grace_expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WAITING', ?, ?, ?)
  `).run(
    appt.id,
    appt.doctor_id,
    appt.queue_department_id || null,
    appt.patient_id,
    appt.family_member_id || null,
    appt.hospital_id,
    appt.appointment_date,
    tokenNumber,
    tokenSeq,
    ['WALK_IN', 'REFERRAL', 'EMERGENCY'].includes(appt.booking_type) ? appt.booking_type : 'ONLINE',
    appt.is_emergency ? 100 : (appt.priority_level || (appt.booking_type === 'WALK_IN' ? 5 : 10)),
    nowIso(),
    graceExpiresAt,
    nowIso()
  );

  const oldStatus = appt.status;
  db.prepare("UPDATE appointments SET status = 'checked_in' WHERE id = ?").run(appt.id);
  recordAppointmentStatusHistory(db, appt.id, oldStatus, 'checked_in', actor.id, `Checked in with OPD token ${tokenNumber}`);

  recalculateQueueWaitTimes(db, appt.doctor_id, appt.appointment_date, appt.hospital_id);

  return { queue_entry: db.prepare('SELECT * FROM opd_queue WHERE id = ?').get(res.lastInsertRowid) };
}

/**
 * Staff registers a walk-in patient directly into the OPD queue.
 */
function registerWalkIn({ doctorId, departmentId, hospitalId, patientId, familyMemberId, queueDate, timeSlot, actor, ipAddress }) {
  return bookAppointment(actor, {
    doctor_id: doctorId,
    department_id: departmentId,
    hospital_id: hospitalId,
    appointment_date: queueDate,
    time_slot: timeSlot,
    patient_id: patientId,
    family_member_id: familyMemberId,
    booking_type: 'WALK_IN'
  }, {
    onBooked(db, appointmentId) {
      const result = checkInWithinTransaction(db, appointmentId, actor);
      if (result.error) throw new HttpError(result.statusCode, result.error);
      writeAudit(db, {
        actorUserId: actor.id,
        actorRole: actor.role,
        action: 'OPD_WALKIN_REGISTERED',
        entityType: 'opd_queue',
        entityId: result.queue_entry.id,
        details: { doctorId: result.queue_entry.doctor_id, token: result.queue_entry.token_number },
        ipAddress
      });
      return result;
    }
  });
}

/**
 * Inserts an emergency patient at the front of the queue, optionally pauses routine flow,
 * recalculates waiting times, and notifies waiting patients WITHOUT disclosing other patients' info.
 */
function insertEmergency({
  doctorId,
  patientId,
  familyMemberId = null,
  queueDate = null,
  pauseRoutine = true,
  priorityScore = 100,
  reason,
  actor,
  ipAddress = null
}) {
  const db = getDB();
  const targetDate = queueDate || getHospitalTodayDateStr();

  let affectedWaiting = [];
  let departmentName = 'the clinic';
  let emergencyEntry = null;

  const tx = db.transaction(() => {
    requireDoctorAccess(db, actor, doctorId);
    const doctor = db.prepare(`
      SELECT dp.id, dp.department_id, dp.hospital_id, d.name as department_name
      FROM doctor_profiles dp
      LEFT JOIN departments d ON dp.department_id = d.id
      WHERE dp.id = ?
    `).get(doctorId);

    if (!doctor) return { error: 'Doctor not found.', statusCode: 404 };
    if (doctor.department_name) departmentName = doctor.department_name;

    const patient = db.prepare('SELECT id FROM users WHERE id = ?').get(patientId);
    if (!patient || ((actor.role !== 'admin' || actor.hospital_id != null) &&
        !findHospitalPatient(db, doctor.hospital_id, { id: patientId }))) {
      return { error: 'Patient was not found in records for this hospital.', statusCode: 404 };
    }

    const existing = db.prepare(`
      SELECT * FROM opd_queue
      WHERE doctor_id = ? AND hospital_id IS ? AND queue_date = ?
        AND patient_id = ? AND family_member_id IS ?
        AND status IN ('WAITING', 'IN_CONSULTATION') AND ${ACTIVE_QUEUE_APPOINTMENT}
      ORDER BY id LIMIT 1
    `).get(doctorId, doctor.hospital_id, targetDate, patientId, familyMemberId);
    if (existing?.status === 'IN_CONSULTATION') {
      return { error: 'This patient is already in consultation.', statusCode: 409 };
    }

    if (pauseRoutine) {
      saveQueuePause(db, doctorId, doctor.hospital_id, targetDate, 'Emergency prioritization');
    }

    let queueId;
    if (existing) {
      db.prepare("UPDATE opd_queue SET source = 'EMERGENCY', priority_score = ?, staff_override_reason = ? WHERE id = ?")
        .run(priorityScore, reason, existing.id);
      queueId = existing.id;
    } else {
      const { tokenNumber, tokenSeq } = generateDailyToken(db, doctorId, doctor.department_id, targetDate);
      const result = db.prepare(`
        INSERT INTO opd_queue (
          appointment_id, doctor_id, department_id, patient_id, family_member_id, hospital_id,
          queue_date, token_number, token_seq, source, priority_score, status,
          checked_in_at, staff_override_reason, created_at
        ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'EMERGENCY', ?, 'WAITING', ?, ?, ?)
      `).run(doctorId, doctor.department_id || null, patientId, familyMemberId, doctor.hospital_id, targetDate, tokenNumber, tokenSeq, priorityScore, nowIso(), reason, nowIso());
      queueId = Number(result.lastInsertRowid);
    }

    recalculateQueueWaitTimes(db, doctorId, targetDate, doctor.hospital_id);

    affectedWaiting = db.prepare(`
      SELECT id, patient_id, estimated_wait_mins FROM opd_queue
      WHERE doctor_id = ? AND queue_date = ? AND hospital_id IS ? AND status = 'WAITING' AND source != 'EMERGENCY' AND id != ? AND ${ACTIVE_QUEUE_APPOINTMENT}
    `).all(doctorId, targetDate, doctor.hospital_id, queueId);

    emergencyEntry = db.prepare('SELECT * FROM opd_queue WHERE id = ?').get(queueId);
    writeAudit(db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: 'EMERGENCY_QUEUE_INSERTED',
      entityType: 'opd_queue',
      entityId: emergencyEntry.id,
      details: { doctorId, token: emergencyEntry.token_number, pauseRoutine, reason },
      ipAddress
    });
    return { queue_entry: emergencyEntry, routine_paused: Boolean(getQueuePause(db, doctorId, doctor.hospital_id, targetDate)) };
  });

  const outcome = tx();
  if (outcome.error) return outcome;

  // Notify affected waiting patients WITHOUT exposing any confidential identity/symptoms of the emergency patient
  for (const w of affectedWaiting) {
    createNotification({
      userId: w.patient_id,
      type: 'EMERGENCY_QUEUE_DELAY',
      data: {
        departmentName,
        waitMins: w.estimated_wait_mins
      },
      referenceType: 'opd_queue',
      referenceId: w.id,
      dedupeKey: `emerg:${emergencyEntry.id}:wait:${w.id}`
    });
  }

  return outcome;
}

function changeQueuePause({ doctorId, queueDate, paused, reason, actor, ipAddress }) {
  const db = getDB();
  return db.transaction(() => {
    const doctor = requireDoctorAccess(db, actor, doctorId);
    const current = getQueuePause(db, doctorId, doctor.hospital_id, queueDate);
    if (Boolean(current) === paused) return { queue_paused: paused, pause: current };
    if (paused) {
      saveQueuePause(db, doctorId, doctor.hospital_id, queueDate, reason);
    } else {
      db.prepare('DELETE FROM opd_queue_pauses WHERE doctor_id = ? AND hospital_id IS ? AND queue_date = ?')
        .run(doctorId, doctor.hospital_id, queueDate);
    }
    recalculateQueueWaitTimes(db, doctorId, queueDate, doctor.hospital_id);
    writeAudit(db, {
      actorUserId: actor.id,
      actorRole: actor.role,
      action: paused ? 'OPD_QUEUE_PAUSED' : 'OPD_QUEUE_RESUMED',
      entityType: 'doctor_profile',
      entityId: doctorId,
      details: { queueDate, reason },
      ipAddress
    });
    return { queue_paused: paused, pause: getQueuePause(db, doctorId, doctor.hospital_id, queueDate) };
  })();
}

function adjustQueuePriority({ queueId, priorityScore, reason, actor, ipAddress }) {
  const db = getDB();
  return db.transaction(() => {
    const entry = db.prepare('SELECT * FROM opd_queue WHERE id = ?').get(queueId);
    if (!entry) return { error: 'Queue entry not found.', statusCode: 404 };
    if (!hasHospitalAccess(actor, entry.hospital_id)) return { error: 'Access denied.', statusCode: 403 };

    db.prepare('UPDATE opd_queue SET priority_score = ?, staff_override_reason = ? WHERE id = ?')
      .run(priorityScore, reason || 'Staff priority override', queueId);
    recalculateQueueWaitTimes(db, entry.doctor_id, entry.queue_date, entry.hospital_id);
    writeAudit(db, {
      actorUserId: actor.id, actorRole: actor.role, action: 'OPD_QUEUE_PRIORITY_UPDATED',
      entityType: 'opd_queue', entityId: queueId, details: { priorityScore, reason }, ipAddress
    });
    return { queue_entry: db.prepare('SELECT * FROM opd_queue WHERE id = ?').get(queueId) };
  })();
}

function getActiveConsultation(db, doctorId, hospitalId, date) {
  return db.prepare(`
    SELECT 1 FROM opd_queue
    WHERE doctor_id = ? AND hospital_id IS ? AND queue_date = ?
      AND appointment_id IS NULL AND status = 'IN_CONSULTATION'
    UNION ALL
    SELECT 1 FROM appointments
    WHERE doctor_id = ? AND hospital_id IS ? AND appointment_date = ? AND status = 'in_consultation'
    LIMIT 1
  `).get(doctorId, hospitalId, date, doctorId, hospitalId, date);
}

function transitionQueueEntry(db, entry, status, actor, now = nowIso()) {
  const appointment = entry.appointment_id == null ? null
    : db.prepare('SELECT * FROM appointments WHERE id = ?').get(entry.appointment_id);
  if (entry.status === status && (!appointment || appointment.status === status.toLowerCase())) {
    return { queue_entry: entry };
  }
  const isDoctorCompletion = actor.role === 'doctor' && entry.status === 'WAITING' && status === 'COMPLETED';
  const valid = (entry.status === 'WAITING' && ['IN_CONSULTATION', 'NO_SHOW'].includes(status)) ||
    (entry.status === 'IN_CONSULTATION' && status === 'COMPLETED') || isDoctorCompletion;
  if (!valid || (appointment && !['confirmed', 'pending', 'checked_in', 'in_consultation'].includes(appointment.status))) {
    return { error: 'The token cannot move to that status.', statusCode: 409 };
  }
  if (status === 'IN_CONSULTATION') {
    if (getQueuePause(db, entry.doctor_id, entry.hospital_id, entry.queue_date) && entry.source !== 'EMERGENCY') {
      return { error: 'Routine queue is paused.', statusCode: 409 };
    }
    if (getActiveConsultation(db, entry.doctor_id, entry.hospital_id, entry.queue_date)) {
      return { error: 'Finish the current consultation before calling another patient.', statusCode: 409 };
    }
  }

  db.prepare(`
    UPDATE opd_queue SET status = ?,
      called_at = CASE WHEN ? = 'IN_CONSULTATION' THEN ? ELSE called_at END,
      completed_at = CASE WHEN ? = 'COMPLETED' THEN ? ELSE completed_at END
    WHERE id = ?
  `).run(status, status, now, status, now, entry.id);
  if (appointment) {
    const appointmentStatus = status.toLowerCase();
    db.prepare(`
      UPDATE appointments SET status = ?,
        actual_start_at = CASE WHEN ? = 'IN_CONSULTATION' THEN ? ELSE actual_start_at END,
        actual_end_at = CASE WHEN ? = 'COMPLETED' THEN ? ELSE actual_end_at END
      WHERE id = ?
    `).run(appointmentStatus, status, now, status, now, appointment.id);
    recordAppointmentStatusHistory(db, appointment.id, appointment.status, appointmentStatus, actor.id, 'Updated from OPD queue');
  }
  if (status === 'NO_SHOW') db.prepare('UPDATE users SET no_show_count = no_show_count + 1 WHERE id = ?').run(entry.patient_id);
  recalculateQueueWaitTimes(db, entry.doctor_id, entry.queue_date, entry.hospital_id);
  return { queue_entry: db.prepare('SELECT * FROM opd_queue WHERE id = ?').get(entry.id) };
}

function advanceQueueStatus({ queueId, status, actor }) {
  if (!['WAITING', 'IN_CONSULTATION', 'COMPLETED', 'NO_SHOW'].includes(status)) {
    return { error: 'Invalid queue status.', statusCode: 400 };
  }
  const db = getDB();
  return db.transaction(() => {
    const entry = db.prepare(`
      SELECT q.*, dp.user_id AS doctor_user_id FROM opd_queue q
      JOIN doctor_profiles dp ON dp.id = q.doctor_id WHERE q.id = ?
    `).get(queueId);
    if (!entry) return { error: 'Queue entry not found.', statusCode: 404 };
    const allowed = actor.role === 'doctor' ? entry.doctor_user_id === actor.id : hasHospitalAccess(actor, entry.hospital_id);
    if (!allowed) return { error: 'Access denied.', statusCode: 403 };
    return transitionQueueEntry(db, entry, status, actor);
  })();
}

function callNextPatient({ doctorId, queueDate, actor, ipAddress }) {
  const db = getDB();
  return db.transaction(() => {
    const doctor = requireDoctorAccess(db, actor, doctorId);
    if (getActiveConsultation(db, doctorId, doctor.hospital_id, queueDate)) {
      return { error: 'Finish the current consultation before calling another patient.', statusCode: 409 };
    }
    const paused = Boolean(getQueuePause(db, doctorId, doctor.hospital_id, queueDate));
    const next = db.prepare(`
      SELECT * FROM opd_queue
      WHERE doctor_id = ? AND hospital_id IS ? AND queue_date = ? AND status = 'WAITING'
        AND (? = 0 OR source = 'EMERGENCY') AND ${ACTIVE_QUEUE_APPOINTMENT}
      ORDER BY ${QUEUE_ORDER}
      LIMIT 1
    `).get(doctorId, doctor.hospital_id, queueDate, Number(paused));
    if (!next) return paused
      ? { error: 'Routine queue is paused.', statusCode: 409 }
      : { queue_entry: null };

    const outcome = transitionQueueEntry(db, next, 'IN_CONSULTATION', actor);
    if (!outcome.error) {
      writeAudit(db, {
        actorUserId: actor.id, actorRole: actor.role, action: 'OPD_CALL_NEXT', entityType: 'opd_queue', entityId: next.id,
        details: { doctorId, token: next.token_number }, ipAddress
      });
    }
    return outcome;
  })();
}

/**
 * Returns anonymized live OPD queue status for patients (never reveals other patients' identities).
 */
function getLiveQueueStatus(doctorId, queueDate = null, requesterUserId = null, appointmentId = null) {
  const db = getDB();
  const targetDate = queueDate || getHospitalTodayDateStr();

  const doctor = db.prepare(`
    SELECT dp.id, dp.hospital_id, u.name as doctor_name, dp.consultation_duration_mins, d.name as department_name
    FROM doctor_profiles dp
    JOIN users u ON dp.user_id = u.id
    LEFT JOIN departments d ON dp.department_id = d.id
    WHERE dp.id = ?
  `).get(doctorId);

  if (!doctor) return { error: 'Doctor not found.', statusCode: 404 };

  const current = db.prepare(`
    SELECT token_number, source FROM opd_queue
    WHERE doctor_id = ? AND queue_date = ? AND hospital_id IS ? AND status = 'IN_CONSULTATION' AND ${ACTIVE_QUEUE_APPOINTMENT}
    ORDER BY called_at DESC LIMIT 1
  `).get(doctorId, targetDate, doctor.hospital_id);

  const waiting = db.prepare(`
    SELECT id, patient_id, token_number, source, estimated_wait_mins, status
    FROM opd_queue
    WHERE doctor_id = ? AND queue_date = ? AND hospital_id IS ? AND status = 'WAITING' AND ${ACTIVE_QUEUE_APPOINTMENT}
    ORDER BY ${QUEUE_ORDER}
  `).all(doctorId, targetDate, doctor.hospital_id);

  // Strip patient_id from public tokens list so zero patient identities leak
  const anonymizedTokens = waiting.map((w, index) => ({
    position: index + 1,
    token_number: w.token_number,
    type: w.source === 'EMERGENCY' ? 'PRIORITY' : w.source,
    estimated_wait_mins: w.estimated_wait_mins
  }));

  let myStatus = null;
  if (requesterUserId) {
    const mine = db.prepare(`
      SELECT id, token_number, status, estimated_wait_mins, source, appointment_id
      FROM opd_queue
      WHERE doctor_id = ? AND queue_date = ? AND hospital_id IS ? AND patient_id = ? AND (? IS NULL OR appointment_id=?) AND ${ACTIVE_QUEUE_APPOINTMENT}
      ORDER BY id DESC LIMIT 1
    `).get(doctorId, targetDate, doctor.hospital_id, requesterUserId, appointmentId, appointmentId);

    if (mine) {
      const idx = waiting.findIndex((w) => w.id === mine.id);
      const delayed = db.prepare('SELECT delay_mins, start_minute FROM appointments WHERE id=?').get(mine.appointment_id);
      const minute = Math.floor((Date.now()/60000+330)%1440);
      const delay = delayed?.delay_mins>0 ? Math.max(0, delayed.start_minute+delayed.delay_mins-minute) : 0;
      const timing = require('./waitEstimate').estimate(db, doctorId, targetDate, idx,
        Boolean(getQueuePause(db,doctorId,doctor.hospital_id,targetDate)), Date.now(), delay);
      delete mine.appointment_id;
      myStatus = {
        ...mine, ...timing, estimated_wait_mins: timing.estimate?.minutes ?? null,
        patients_ahead: idx >= 0 ? idx : 0
      };
    }
  }

  return {
    doctor_id: doctor.id,
    doctor_name: doctor.doctor_name,
    department_name: doctor.department_name,
    queue_date: targetDate,
    queue_paused: Boolean(getQueuePause(db, doctorId, doctor.hospital_id, targetDate)),
    currently_serving_token: current ? current.token_number : null,
    waiting_count: waiting.length,
    queue_tokens: anonymizedTokens,
    my_status: myStatus
  };
}

module.exports = {
  recalculateQueueWaitTimes,
  checkInWithinTransaction, ACTIVE_QUEUE_APPOINTMENT, checkInAppointment,
  registerWalkIn,
  insertEmergency,
  changeQueuePause,
  getQueuePause,
  QUEUE_ORDER,
  adjustQueuePriority,
  advanceQueueStatus,
  callNextPatient,
  getActiveConsultation,
  transitionQueueEntry,
  getLiveQueueStatus
};
