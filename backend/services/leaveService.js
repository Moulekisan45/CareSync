const { getDB } = require('../db/database');
const { nowIso, addDaysToDateStr, isCalendarDate } = require('../utils/time');
const { hasHospitalAccess } = require('../middleware/auth');
const {
  getDoctorScheduleForDate,
  validateSlotForBooking,
  recordAppointmentStatusHistory,
  scheduleAppointmentReminders,
  cancelAppointmentReminders
} = require('./schedulingService');
const { createNotification } = require('./notificationService');
const { logAudit } = require('./auditService');

const rescheduleChannel = bookingType => ['WALK_IN', 'REFERRAL'].includes(bookingType) ? bookingType : 'ONLINE';

function alternativeSlot(doctorId, date, appointment) {
  const schedule = getDoctorScheduleForDate(doctorId, date);
  if (!schedule.available) return null;
  const bookingType = rescheduleChannel(appointment.booking_type);
  const capacityKey = { ONLINE: 'online', WALK_IN: 'walkin', REFERRAL: 'referral' }[bookingType];
  if (schedule.capacity.remaining[capacityKey] <= 0) return null;
  return schedule.slots.find(slot => slot.available && slot.time === appointment.time_slot) ||
    schedule.slots.find(slot => slot.available);
}

/**
 * Finds prioritized alternative slots for a displaced appointment:
 * 1) Substitute doctor in the same hospital and department
 * 2) The original doctor's next available working day
 */
function findAlternativeOffersForAppointment(db, appt, doctorProfile) {
  const offers = [];

  // 1. Substitute doctor in the exact same department on the same date
  if (doctorProfile.department_id) {
    const substitutes = db.prepare(`
      SELECT id FROM doctor_profiles
      WHERE department_id = ? AND id != ? AND is_active = 1 AND hospital_id IS ?
    `).all(doctorProfile.department_id, doctorProfile.id, appt.hospital_id);

    for (const sub of substitutes) {
      const firstAvailable = alternativeSlot(sub.id, appt.appointment_date, appt);
      if (firstAvailable) {
        offers.push({
          offer_type: 'SUBSTITUTE_DOCTOR',
          suggested_doctor_id: sub.id,
          suggested_date: appt.appointment_date,
          suggested_time_slot: firstAvailable.time
        });
        break;
      }
    }
  }

  // 2. Same doctor next available working day (looking ahead up to 14 days)
  for (let offset = 1; offset <= 14; offset++) {
    const candidateDate = addDaysToDateStr(appt.appointment_date, offset);
    const anyOpen = alternativeSlot(doctorProfile.id, candidateDate, appt);
    if (anyOpen) {
      offers.push({
        offer_type: 'NEXT_WORKING_DAY',
        suggested_doctor_id: doctorProfile.id,
        suggested_date: candidateDate,
        suggested_time_slot: anyOpen.time
      });
      break;
    }
  }

  return offers;
}

/**
 * Registers doctor leave (planned or unexpected), blocks availability,
 * detects affected appointments, creates reschedule offers requiring patient confirmation,
 * and notifies all displaced patients.
 */
function registerDoctorLeave({
  doctorId,
  leaveDate,
  endDate = null,
  leaveType = 'PLANNED',
  reason = '',
  actorUserId,
  actorRole,
  actorHospitalId = null,
  requestId = null,
  reviewNotes = null,
  ipAddress = null
}) {
  const db = getDB();
  const effectiveEnd = endDate || leaveDate;
  if (!isCalendarDate(leaveDate) || !isCalendarDate(effectiveEnd) || effectiveEnd < leaveDate) {
    return { error: 'Enter a valid leave date range.', statusCode: 400 };
  }

  const doctor = db.prepare(`
    SELECT dp.*, u.name as doctor_name
    FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id
    WHERE dp.id = ?
  `).get(doctorId);
  if (!doctor) return { error: 'Doctor not found.', statusCode: 404 };

  let leaveRow = null;
  let affected = [];
  const createdOffers = [];

  const tx = db.transaction(() => {
    if (db.prepare(`
      SELECT 1 FROM doctor_leaves WHERE doctor_id = ? AND status = 'ACTIVE' AND leave_date <= ? AND end_date >= ?
    `).get(doctorId, effectiveEnd, leaveDate)) return { error: 'An approved leave already overlaps this range.', statusCode: 409 };
    if (requestId && !db.prepare(`
      UPDATE doctor_leave_requests SET status = 'APPROVED', reviewed_by = ?, review_notes = ?, reviewed_at = ?
      WHERE id = ? AND status = 'PENDING'
    `).run(actorUserId, reviewNotes, nowIso(), requestId).changes) {
      return { error: 'This leave request has already been reviewed.', statusCode: 409 };
    }
    const leaveRes = db.prepare(`
      INSERT INTO doctor_leaves (doctor_id, leave_date, end_date, leave_type, reason, status, approved_by, created_at, hospital_id)
      VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?)
    `).run(doctorId, leaveDate, effectiveEnd, leaveType, reason, actorUserId, nowIso(), doctor.hospital_id);

    const leaveId = Number(leaveRes.lastInsertRowid);
    if (requestId) db.prepare('UPDATE doctor_leave_requests SET leave_id = ? WHERE id = ?').run(leaveId, requestId);
    leaveRow = db.prepare('SELECT * FROM doctor_leaves WHERE id = ?').get(leaveId);

    affected = db.prepare(`
      SELECT * FROM appointments
      WHERE doctor_id = ? AND appointment_date >= ? AND appointment_date <= ?
        AND status IN ('pending', 'confirmed', 'checked_in')
        AND (? IS NULL OR hospital_id = ?)
      ORDER BY appointment_date ASC, start_minute ASC
    `).all(doctorId, leaveDate, effectiveEnd, doctor.hospital_id ?? actorHospitalId, doctor.hospital_id ?? actorHospitalId);

    const recordImpact = db.prepare('INSERT INTO doctor_leave_impacts (leave_id, appointment_id) VALUES (?, ?)');
    for (const appt of affected) {
      recordImpact.run(leaveId, appt.id);
      const candidates = findAlternativeOffersForAppointment(db, appt, doctor);
      for (const c of candidates) {
        const offerRes = db.prepare(`
          INSERT INTO reschedule_offers (
            original_appointment_id, patient_id, leave_id, offer_type,
            suggested_doctor_id, suggested_date, suggested_time_slot, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
        `).run(
          appt.id,
          appt.patient_id,
          leaveId,
          c.offer_type,
          c.suggested_doctor_id,
          c.suggested_date,
          c.suggested_time_slot,
          nowIso()
        );
        createdOffers.push(db.prepare('SELECT * FROM reschedule_offers WHERE id = ?').get(offerRes.lastInsertRowid));
      }
    }
  });

  const outcome = tx();
  if (outcome?.error) return outcome;

  // Notify every displaced patient
  for (const appt of affected) {
    createNotification({
      userId: appt.patient_id,
      type: 'DOCTOR_LEAVE',
      data: {
        doctorName: doctor.doctor_name,
        date: appt.appointment_date
      },
      referenceType: 'doctor_leave',
      referenceId: leaveRow.id,
      dedupeKey: `leave:${leaveRow.id}:appt:${appt.id}`
    });
  }

  logAudit({
    actorUserId,
    actorRole,
    action: 'DOCTOR_LEAVE_REGISTERED',
    entityType: 'doctor_leave',
    entityId: leaveRow.id,
    details: { doctorId, leaveDate, endDate: effectiveEnd, leaveType, affectedCount: affected.length },
    ipAddress
  });

  return {
    leave: leaveRow,
    affected_appointments_count: affected.length,
    reschedule_offers_created: createdOffers
  };
}

function submitLeaveRequest({ doctor, leaveDate, endDate, leaveType, reason }) {
  if (!isCalendarDate(leaveDate) || !isCalendarDate(endDate) || endDate < leaveDate ||
      !['PLANNED', 'UNEXPECTED'].includes(leaveType) || typeof reason !== 'string' || !reason.trim() || reason.length > 500) {
    return { error: 'Enter a valid date range, leave type and reason (up to 500 characters).', statusCode: 400 };
  }
  const db = getDB();
  return db.transaction(() => {
    const overlapping = db.prepare(`
      SELECT 1 FROM doctor_leave_requests WHERE doctor_id = ? AND status = 'PENDING' AND leave_date <= ? AND end_date >= ?
      UNION ALL SELECT 1 FROM doctor_leaves WHERE doctor_id = ? AND status = 'ACTIVE' AND leave_date <= ? AND end_date >= ?
    `).get(doctor.id, endDate, leaveDate, doctor.id, endDate, leaveDate);
    if (overlapping) return { error: 'A pending or approved leave overlaps this range.', statusCode: 409 };
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO doctor_leave_requests (doctor_id, hospital_id, leave_date, end_date, leave_type, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(doctor.id, doctor.hospital_id, leaveDate, endDate, leaveType, reason.trim(), nowIso());
    return { request: db.prepare('SELECT * FROM doctor_leave_requests WHERE id = ?').get(lastInsertRowid) };
  })();
}

function reviewLeaveRequest({ id, actor, decision, notes = null, ipAddress }) {
  const db = getDB();
  const request = db.prepare(`
    SELECT r.*, d.hospital_id AS current_hospital_id FROM doctor_leave_requests r
    JOIN doctor_profiles d ON d.id = r.doctor_id WHERE r.id = ?
  `).get(id);
  if (!request) return { error: 'Leave request not found.', statusCode: 404 };
  if (actor.role !== 'admin' || !hasHospitalAccess(actor, request.hospital_id) || !hasHospitalAccess(actor, request.current_hospital_id)) {
    return { error: 'Access denied.', statusCode: 403 };
  }
  if (!['APPROVED', 'REJECTED'].includes(decision) || (notes != null && (typeof notes !== 'string' || notes.length > 500))) {
    return { error: 'Choose an approval decision and enter at most 500 characters of notes.', statusCode: 400 };
  }
  if (request.status !== 'PENDING') return { error: 'This leave request has already been reviewed.', statusCode: 409 };
  if (decision === 'APPROVED' && request.current_hospital_id !== request.hospital_id) {
    return { error: 'The doctor has changed hospitals. Submit a new leave request.', statusCode: 409 };
  }
  if (decision === 'REJECTED') {
    const updated = db.prepare(`
      UPDATE doctor_leave_requests SET status = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ?
      WHERE id = ? AND status = 'PENDING'
    `).run(decision, actor.id, notes, nowIso(), id);
    if (!updated.changes) return { error: 'This leave request has already been reviewed.', statusCode: 409 };
    logAudit({ actorUserId: actor.id, actorRole: actor.role, action: 'DOCTOR_LEAVE_REJECTED', entityType: 'doctor_leave_request', entityId: id, ipAddress });
    return { request: db.prepare('SELECT * FROM doctor_leave_requests WHERE id = ?').get(id) };
  }
  const approved = registerDoctorLeave({
    doctorId: request.doctor_id, leaveDate: request.leave_date, endDate: request.end_date,
    leaveType: request.leave_type, reason: request.reason, actorUserId: actor.id, actorRole: actor.role,
    actorHospitalId: actor.hospital_id, requestId: id, reviewNotes: notes, ipAddress
  });
  if (approved.error) return approved;
  return { ...approved, request: db.prepare('SELECT * FROM doctor_leave_requests WHERE id = ?').get(id) };
}

/**
 * Requires explicit patient confirmation before finalizing a reschedule.
 * Transfers payment cleanly and respects existing bookings via validateSlotForBooking.
 */
function confirmRescheduleOffer({ offerId, patientId, action = 'confirm' }) {
  const db = getDB();
  let newAppointment = null;
  let newDoctorName = 'Doctor';

  const tx = db.transaction(() => {
    const offer = db.prepare('SELECT * FROM reschedule_offers WHERE id = ?').get(offerId);
    if (!offer) return { error: 'Reschedule offer not found.', statusCode: 404 };
    if (offer.patient_id !== patientId) return { error: 'Access denied.', statusCode: 403 };
    if (offer.status !== 'PENDING') {
      return { error: `Reschedule offer is already ${offer.status}.`, statusCode: 409 };
    }

    if (action === 'decline') {
      db.prepare("UPDATE reschedule_offers SET status = 'DECLINED', responded_at = ? WHERE id = ?")
        .run(nowIso(), offerId);
      return { declined: true, offer: db.prepare('SELECT * FROM reschedule_offers WHERE id = ?').get(offerId) };
    }

    const orig = db.prepare('SELECT * FROM appointments WHERE id = ?').get(offer.original_appointment_id);
    if (!orig) return { error: 'Original appointment not found.', statusCode: 404 };
    if (!['pending', 'confirmed', 'checked_in'].includes(orig.status)) {
      db.prepare("UPDATE reschedule_offers SET status = 'EXPIRED', responded_at = ? WHERE original_appointment_id = ? AND status = 'PENDING'")
        .run(nowIso(), orig.id);
      return { error: 'This appointment is no longer eligible for rescheduling.', statusCode: 410 };
    }

    // Validate target slot is still free and valid
    const check = validateSlotForBooking(db, offer.suggested_doctor_id, offer.suggested_date, offer.suggested_time_slot, {
      bookingType: rescheduleChannel(orig.booking_type)
    });
    if (!check.valid) {
      return { error: `Suggested slot is no longer available: ${check.error}`, statusCode: check.status };
    }

    newDoctorName = check.doctor.doctor_name;

    // 1. Mark original appointment as rescheduled
    const oldStatus = orig.status;
    db.prepare("UPDATE appointments SET status = 'rescheduled' WHERE id = ?").run(orig.id);
    recordAppointmentStatusHistory(db, orig.id, oldStatus, 'rescheduled', patientId, `Rescheduled via offer #${offerId}`);

    // 2. Create prioritized replacement appointment preserving original date/slot metadata
    const newRes = db.prepare(`
      INSERT INTO appointments (
        patient_id, doctor_id, department_id, hospital_id, family_member_id, appointment_date, time_slot,
        duration_mins, start_minute, end_minute, status, booking_type, symptoms,
        original_appointment_date, original_time_slot, estimated_time_slot,
        priority_level, payment_mode, payment_status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      orig.patient_id,
      offer.suggested_doctor_id,
      check.doctor.department_id || orig.department_id,
      check.doctor.hospital_id,
      orig.family_member_id,
      offer.suggested_date,
      offer.suggested_time_slot,
      check.duration,
      check.startMinute,
      check.endMinute,
      orig.booking_type,
      orig.symptoms,
      orig.original_appointment_date || orig.appointment_date,
      orig.original_time_slot || orig.time_slot,
      offer.suggested_time_slot,
      Math.max(orig.priority_level || 0, 20), // Prioritize displaced patient in OPD
      orig.payment_mode,
      orig.payment_status,
      nowIso()
    );

    const newApptId = Number(newRes.lastInsertRowid);
    const plan=db.prepare("SELECT * FROM plans WHERE visit=? AND status='booked'").get(orig.id);
    if(plan){
      if(offer.suggested_doctor_id!==orig.doctor_id || check.doctor.hospital_id!==orig.hospital_id ||
         offer.suggested_date<plan.start||offer.suggested_date>plan.end)
        throw new (require('../middleware/errors').HttpError)(409,'The follow-up plan requires clinician review.');
      db.prepare('UPDATE plans SET visit=? WHERE id=?').run(newApptId,plan.id);
    }
    recordAppointmentStatusHistory(db, newApptId, null, 'confirmed', patientId, `Confirmed reschedule from appointment #${orig.id}`);

    // Move payment record reference to new appointment cleanly
    db.prepare('UPDATE payments SET appointment_id = ?, updated_at = ? WHERE appointment_id = ?')
      .run(newApptId, nowIso(), orig.id);

    // Record reschedule history
    db.prepare(`
      INSERT INTO reschedule_history (
        appointment_id, old_doctor_id, old_date, old_time_slot,
        new_doctor_id, new_date, new_time_slot, reason, confirmed_by_patient, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      newApptId,
      orig.doctor_id,
      orig.appointment_date,
      orig.time_slot,
      offer.suggested_doctor_id,
      offer.suggested_date,
      offer.suggested_time_slot,
      `Doctor leave #${offer.leave_id}`,
      nowIso()
    );

    // Mark accepted offer CONFIRMED and sibling offers DECLINED
    db.prepare("UPDATE reschedule_offers SET status = 'CONFIRMED', responded_at = ? WHERE id = ?")
      .run(nowIso(), offerId);
    db.prepare("UPDATE reschedule_offers SET status = 'DECLINED', responded_at = ? WHERE original_appointment_id = ? AND id != ? AND status = 'PENDING'")
      .run(nowIso(), orig.id, offerId);

    newAppointment = db.prepare('SELECT * FROM appointments WHERE id = ?').get(newApptId);
    return { confirmed: true, appointment: newAppointment, original_appointment_id: orig.id };
  });

  const outcome = tx();
  if (outcome.confirmed && newAppointment) {
    cancelAppointmentReminders(outcome.original_appointment_id);
    scheduleAppointmentReminders(
      newAppointment.id,
      patientId,
      newDoctorName,
      newAppointment.appointment_date,
      newAppointment.time_slot
    );
    createNotification({
      userId: patientId,
      type: 'RESCHEDULE_CONFIRMED',
      data: {
        doctorName: newDoctorName,
        date: newAppointment.appointment_date,
        timeSlot: newAppointment.time_slot
      },
      referenceType: 'appointment',
      referenceId: newAppointment.id,
      dedupeKey: `resched_conf:${newAppointment.id}`
    });
  }

  return outcome;
}

module.exports = {
  registerDoctorLeave,
  submitLeaveRequest,
  reviewLeaveRequest,
  confirmRescheduleOffer
};
