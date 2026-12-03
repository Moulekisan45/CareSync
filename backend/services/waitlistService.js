const { getDB } = require('../db/database');
const { getNumericSetting } = require('../config/hospital');
const { nowIso, addMinutesIso } = require('../utils/time');
const {
  validateSlotForBooking,
  recordAppointmentStatusHistory,
  scheduleAppointmentReminders
} = require('./schedulingService');
const { initializePaymentForAppointment } = require('./paymentService');
const { createNotification } = require('./notificationService');
const { enqueueJob, cancelJobByDedupeKey } = require('./jobProcessor');

/**
 * Joins FIFO waiting list for an already occupied slot.
 */
function joinWaitlist({ doctorId, dateStr, timeSlot, patientId, familyMemberId = null, symptoms = null }) {
  const db = getDB();

  const doctor = db.prepare(`
    SELECT dp.*, u.name as doctor_name FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id WHERE dp.id = ?
  `).get(doctorId);
  if (!doctor) return { error: 'Doctor not found.', statusCode: 404 };

  // Ensure the slot actually exists as an occupied booking
  const occupied = db.prepare(`
    SELECT id FROM appointments
    WHERE doctor_id = ? AND appointment_date = ? AND time_slot = ? AND status NOT IN ('cancelled', 'rescheduled')
  `).get(doctorId, dateStr, timeSlot);

  if (!occupied) {
    return {
      error: 'This slot is currently available! Please book it directly instead of joining the waiting list.',
      statusCode: 400
    };
  }

  // Prevent patient already holding active appointment for the same slot
  const ownAppt = db.prepare(`
    SELECT id FROM appointments
    WHERE doctor_id = ? AND appointment_date = ? AND time_slot = ? AND patient_id = ? AND status NOT IN ('cancelled', 'rescheduled')
  `).get(doctorId, dateStr, timeSlot, patientId);
  if (ownAppt) {
    return { error: 'You already hold an active booking for this slot.', statusCode: 409 };
  }

  try {
    const res = db.prepare(`
      INSERT INTO waiting_list (doctor_id, appointment_date, time_slot, patient_id, family_member_id, symptoms, status, created_at, hospital_id)
      VALUES (?, ?, ?, ?, ?, ?, 'WAITING', ?, ?)
    `).run(doctorId, dateStr, timeSlot, patientId, familyMemberId, symptoms, nowIso(), doctor.hospital_id);

    const entryId = Number(res.lastInsertRowid);
    const position = db.prepare(`
      SELECT COUNT(*) as pos FROM waiting_list
      WHERE doctor_id = ? AND appointment_date = ? AND time_slot = ? AND status IN ('WAITING','OFFERED') AND id <= ?
    `).get(doctorId, dateStr, timeSlot, entryId).pos;

    return {
      entry: db.prepare('SELECT * FROM waiting_list WHERE id = ?').get(entryId),
      queue_position: position
    };
  } catch (err) {
    if (err.message && err.message.includes('UNIQUE constraint failed')) {
      return { error: 'You are already in the waiting list for this slot.', statusCode: 409 };
    }
    throw err;
  }
}

/**
 * Offers a newly vacated slot to the first eligible patient in FIFO order and locks it for 10 mins.
 */
function offerNextInWaitlist(doctorId, dateStr, timeSlot) {
  const db = getDB();
  const offerMinutes = getNumericSetting('waitlist_offer_minutes') || 10;

  let offeredEntry = null;
  let doctorName = null;

  const tx = db.transaction(() => {
    // Check slot is truly vacant
    const occupied = db.prepare(`
      SELECT id FROM appointments
      WHERE doctor_id = ? AND appointment_date = ? AND time_slot = ? AND status NOT IN ('cancelled', 'rescheduled')
    `).get(doctorId, dateStr, timeSlot);
    if (occupied) return null;

    // Check there isn't already an active unexpired OFFERED hold
    const existingOffer = db.prepare(`
      SELECT id FROM waiting_list
      WHERE doctor_id = ? AND appointment_date = ? AND time_slot = ? AND status = 'OFFERED' AND offer_expires_at > ?
    `).get(doctorId, dateStr, timeSlot, nowIso());
    if (existingOffer) return null;

    const nextCandidate = db.prepare(`
      SELECT wl.*
      FROM waiting_list wl
      JOIN users u ON wl.patient_id = u.id
      WHERE wl.doctor_id = ? AND wl.appointment_date = ? AND wl.time_slot = ? AND wl.status = 'WAITING'
        AND (u.booking_restricted_until IS NULL OR u.booking_restricted_until <= ?)
      ORDER BY wl.id ASC
      LIMIT 1
    `).get(doctorId, dateStr, timeSlot, nowIso());

    if (!nextCandidate) return null;

    const offeredAt = nowIso();
    const expiresAt = addMinutesIso(offeredAt, offerMinutes);

    db.prepare(`
      UPDATE waiting_list SET status = 'OFFERED', offered_at = ?, offer_expires_at = ? WHERE id = ?
    `).run(offeredAt, expiresAt, nextCandidate.id);

    const doc = db.prepare(`
      SELECT u.name FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id WHERE dp.id = ?
    `).get(doctorId);
    doctorName = doc ? doc.name : 'Doctor';
    offeredEntry = db.prepare('SELECT * FROM waiting_list WHERE id = ?').get(nextCandidate.id);
    return offeredEntry;
  });

  const result = tx();
  if (!result) return null;

  // Schedule persistent expiry job in SQLite
  enqueueJob({
    jobType: 'WAITLIST_OFFER_EXPIRE',
    payload: { waitlistId: result.id },
    runAt: result.offer_expires_at,
    dedupeKey: `wl_expire:${result.id}`
  });

  createNotification({
    userId: result.patient_id,
    type: 'WAITLIST_OFFER',
    data: {
      doctorName,
      date: dateStr,
      timeSlot,
      expiresAt: result.offer_expires_at
    },
    referenceType: 'waiting_list',
    referenceId: result.id,
    dedupeKey: `wl_offer_notif:${result.id}`
  });

  return result;
}

/**
 * Handles atomic acceptance or rejection of a waiting list offer.
 */
function respondToOffer({ waitlistId, patientId, action, paymentMode = 'FREE' }) {
  const db = getDB();

  let createdAppointment = null;
  let cascadedSlot = null;
  let doctorName = null;

  const tx = db.transaction(() => {
    const entry = db.prepare('SELECT * FROM waiting_list WHERE id = ?').get(waitlistId);
    if (!entry) return { error: 'Waiting list entry not found.', statusCode: 404 };
    if (entry.patient_id !== patientId) return { error: 'Access denied.', statusCode: 403 };
    if (entry.status !== 'OFFERED') {
      return { error: `Offer is no longer active (status: ${entry.status}).`, statusCode: 409 };
    }

    const now = nowIso();
    if (entry.offer_expires_at <= now) {
      db.prepare("UPDATE waiting_list SET status = 'EXPIRED' WHERE id = ?").run(entry.id);
      cascadedSlot = { doctorId: entry.doctor_id, dateStr: entry.appointment_date, timeSlot: entry.time_slot };
      return { error: 'This waiting-list offer has expired.', statusCode: 410, expired: true };
    }

    if (action === 'reject') {
      db.prepare("UPDATE waiting_list SET status = 'REJECTED' WHERE id = ?").run(entry.id);
      cascadedSlot = { doctorId: entry.doctor_id, dateStr: entry.appointment_date, timeSlot: entry.time_slot };
      return { rejected: true, entry: db.prepare('SELECT * FROM waiting_list WHERE id = ?').get(entry.id) };
    }

    // Accept offer: validate slot while bypassing this waitlist entry's own hold
    const check = validateSlotForBooking(db, entry.doctor_id, entry.appointment_date, entry.time_slot, {
      bypassWaitlistHoldId: entry.id
    });
    if (!check.valid) {
      return { error: check.error, statusCode: check.status };
    }

    const patient = db.prepare('SELECT fee_exempt FROM users WHERE id = ?').get(patientId);
    doctorName = check.doctor.doctor_name;

    const apptRes = db.prepare(`
      INSERT INTO appointments (
        patient_id, doctor_id, department_id, family_member_id, appointment_date, time_slot,
        duration_mins, start_minute, end_minute, status, booking_type, symptoms,
        original_appointment_date, original_time_slot, estimated_time_slot, created_at, hospital_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'WAITLIST', ?, ?, ?, ?, ?, ?)
    `).run(
      patientId,
      entry.doctor_id,
      check.doctor.department_id || null,
      entry.family_member_id || null,
      entry.appointment_date,
      entry.time_slot,
      check.duration,
      check.startMinute,
      check.endMinute,
      entry.symptoms || null,
      entry.appointment_date,
      entry.time_slot,
      entry.time_slot,
      nowIso(),
      check.doctor.hospital_id
    );

    const appointmentId = Number(apptRes.lastInsertRowid);
    recordAppointmentStatusHistory(db, appointmentId, null, 'confirmed', patientId, 'Confirmed via FIFO waiting list offer');

    initializePaymentForAppointment(db, {
      appointmentId,
      patientId,
      consultationFee: check.doctor.consultation_fee,
      paymentMode,
      feeExempt: Boolean(patient?.fee_exempt)
    });

    db.prepare(`
      UPDATE waiting_list SET status = 'ACCEPTED', accepted_appointment_id = ? WHERE id = ?
    `).run(appointmentId, entry.id);

    createdAppointment = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appointmentId);
    return { accepted: true, appointment: createdAppointment, entryId: entry.id };
  });

  const outcome = tx();
  if (!outcome.error || outcome.expired) cancelJobByDedupeKey(`wl_expire:${waitlistId}`);

  if (cascadedSlot) {
    offerNextInWaitlist(cascadedSlot.doctorId, cascadedSlot.dateStr, cascadedSlot.timeSlot);
  }

  if (outcome.accepted && createdAppointment) {
    scheduleAppointmentReminders(
      createdAppointment.id,
      patientId,
      doctorName,
      createdAppointment.appointment_date,
      createdAppointment.time_slot
    );
    createNotification({
      userId: patientId,
      type: 'APPOINTMENT_CONFIRMED',
      data: {
        doctorName,
        date: createdAppointment.appointment_date,
        timeSlot: createdAppointment.time_slot
      },
      referenceType: 'appointment',
      referenceId: createdAppointment.id,
      dedupeKey: `appt_conf:${createdAppointment.id}`
    });
  }

  return outcome;
}

/**
 * Called by persistent background job or sweep when a 10-minute hold expires.
 */
function expireOverdueOffer(waitlistId) {
  const db = getDB();
  let expiredEntry = null;
  let doctorName = 'Doctor';

  const tx = db.transaction(() => {
    const entry = db.prepare('SELECT * FROM waiting_list WHERE id = ?').get(waitlistId);
    if (!entry || entry.status !== 'OFFERED') return null;
    if (entry.offer_expires_at > nowIso()) return null;

    db.prepare("UPDATE waiting_list SET status = 'EXPIRED' WHERE id = ?").run(entry.id);
    const doc = db.prepare('SELECT u.name FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id WHERE dp.id = ?').get(entry.doctor_id);
    if (doc) doctorName = doc.name;
    expiredEntry = entry;
    return entry;
  });

  const res = tx();
  if (!res) return null;

  createNotification({
    userId: expiredEntry.patient_id,
    type: 'WAITLIST_EXPIRED',
    data: { doctorName, date: expiredEntry.appointment_date, timeSlot: expiredEntry.time_slot },
    referenceType: 'waiting_list',
    referenceId: expiredEntry.id,
    dedupeKey: `wl_exp_notif:${expiredEntry.id}`
  });

  // Cascade offer to next patient in FIFO queue
  offerNextInWaitlist(expiredEntry.doctor_id, expiredEntry.appointment_date, expiredEntry.time_slot);
  return expiredEntry;
}

module.exports = {
  joinWaitlist,
  offerNextInWaitlist,
  respondToOffer,
  expireOverdueOffer
};
