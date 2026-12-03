const { hasHospitalAccess, hasAppointmentAccess } = require('../middleware/auth');
const { getDB } = require('../db/database');
const { getNumericSetting } = require('../config/hospital');
const { nowIso, addMinutesIso, hospitalLocalToUtcDate } = require('../utils/time');
const { recordAppointmentStatusHistory, cancelAppointmentReminders } = require('./schedulingService');
const { offerNextInWaitlist } = require('./waitlistService');
const { processRefundForAppointment } = require('./paymentService');
const { createNotification } = require('./notificationService');
const { logAudit } = require('./auditService');

function applyPenaltyIfThresholdReached(db, userId, fieldName, thresholdKey) {
  const threshold = getNumericSetting(thresholdKey) || 3;
  const restrictDays = getNumericSetting('restriction_days') || 14;
  const user = db.prepare('SELECT id, late_cancellation_count, no_show_count FROM users WHERE id = ?').get(userId);
  if (!user) return;

  const newCount = (user[fieldName] || 0) + 1;
  if (newCount >= threshold) {
    const until = addMinutesIso(nowIso(), restrictDays * 24 * 60);
    db.prepare(`UPDATE users SET ${fieldName} = ?, booking_restricted_until = ? WHERE id = ?`)
      .run(newCount, until, userId);
  } else {
    db.prepare(`UPDATE users SET ${fieldName} = ? WHERE id = ?`).run(newCount, userId);
  }
}

/**
 * Cancels an appointment. Enforces 24-hour cutoff for normal patient cancellation.
 */
function cancelAppointment({
  appointmentId,
  actorUserId,
  actorRole,
  actorHospitalId = null,
  approvedRequest = null,
  reason = 'Cancelled by user',
  isExceptionalApproved = false,
  ipAddress = null
}) {
  const db = getDB();
  let releasedSlot = null;
  let cancelledAppt = null;
  let doctorName = 'Doctor';

  const tx = db.transaction(() => {
    const appt = db.prepare(`
      SELECT a.*, u.name as doctor_name
      FROM appointments a
      JOIN doctor_profiles dp ON a.doctor_id = dp.id
      JOIN users u ON dp.user_id = u.id
      WHERE a.id = ?
    `).get(appointmentId);

    if (!appt) return { error: 'Appointment not found.', statusCode: 404 };
    if (!hasAppointmentAccess({ id: actorUserId, role: actorRole, hospital_id: actorHospitalId }, appt)) {
      return { error: 'Access denied.', statusCode: 403 };
    }
    if (['completed', 'cancelled', 'no_show'].includes(appt.status)) {
      return { error: `Appointment cannot be cancelled (current status: ${appt.status}).`, statusCode: 400 };
    }

    doctorName = appt.doctor_name;
    const cutoffHours = getNumericSetting('cancellation_cutoff_hours') || 24;
    const apptUtc = hospitalLocalToUtcDate(appt.appointment_date, appt.time_slot);
    const hoursBefore = apptUtc ? (apptUtc.getTime() - Date.now()) / (3600 * 1000) : 999;

    const isLate = hoursBefore < cutoffHours;
    if (actorRole === 'patient' && isLate && !isExceptionalApproved) {
      return {
        error: `Normal cancellation is only allowed at least ${cutoffHours} hours before the appointment. Please submit an exceptional cancellation request with a reason for staff approval.`,
        statusCode: 400,
        requires_exceptional_request: true,
        hours_remaining: Math.max(0, Math.round(hoursBefore * 10) / 10)
      };
    }

    if (approvedRequest) {
      const updated = updateCancellationDecision(db, approvedRequest.id, actorUserId, 'APPROVED', approvedRequest.notes);
      if (!updated) return { error: 'Cancellation request is no longer pending.', statusCode: 409 };
    }
    const oldStatus = appt.status;
    db.prepare(`
      UPDATE appointments
      SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?
      WHERE id = ?
    `).run(nowIso(), reason, appt.id);

    recordAppointmentStatusHistory(db, appt.id, oldStatus, 'cancelled', actorUserId, reason);

    // Track late cancellation if within 24h window and not staff-approved exceptional waiver
    if (isLate && !isExceptionalApproved && actorRole === 'patient') {
      applyPenaltyIfThresholdReached(db, appt.patient_id, 'late_cancellation_count', 'late_cancel_threshold');
    } else if (isLate && (actorRole === 'staff' || actorRole === 'admin') && !isExceptionalApproved) {
      applyPenaltyIfThresholdReached(db, appt.patient_id, 'late_cancellation_count', 'late_cancel_threshold');
    }

    const refundInfo = processRefundForAppointment(db, appt.id, {
      isExceptionalApproved,
      hoursBefore,
      reason
    });

    releasedSlot = { doctorId: appt.doctor_id, dateStr: appt.appointment_date, timeSlot: appt.time_slot };
    cancelledAppt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appt.id);
    return { cancelled: true, appointment: cancelledAppt, refund: refundInfo };
  });

  const outcome = tx();
  if (outcome.error) return outcome;

  cancelAppointmentReminders(appointmentId);

  // Release cancelled slot immediately to FIFO waiting list
  let waitlistOffer = null;
  if (releasedSlot) {
    waitlistOffer = offerNextInWaitlist(releasedSlot.doctorId, releasedSlot.dateStr, releasedSlot.timeSlot);
  }

  createNotification({
    userId: cancelledAppt.patient_id,
    type: 'APPOINTMENT_CANCELLED',
    data: {
      doctorName,
      date: cancelledAppt.appointment_date,
      timeSlot: cancelledAppt.time_slot,
      reason
    },
    referenceType: 'appointment',
    referenceId: cancelledAppt.id,
    dedupeKey: `appt_cancel:${cancelledAppt.id}`
  });

  logAudit({
    actorUserId,
    actorRole,
    action: 'APPOINTMENT_CANCELLED',
    entityType: 'appointment',
    entityId: cancelledAppt.id,
    details: { reason, isExceptionalApproved, waitlistTriggered: Boolean(waitlistOffer) },
    ipAddress
  });

  return { ...outcome, waitlist_offer_triggered: Boolean(waitlistOffer) };
}

function submitExceptionalCancellation({ appointmentId, patientId, reason }) {
  const db = getDB();
  if (typeof reason !== 'string' || reason.trim().length < 5) {
    return { error: 'Please provide a valid reason (minimum 5 characters).', statusCode: 400 };
  }

  const appt = db.prepare('SELECT * FROM appointments WHERE id = ? AND patient_id = ?').get(appointmentId, patientId);
  if (!appt) return { error: 'Appointment not found.', statusCode: 404 };
  if (['completed', 'cancelled', 'no_show', 'rescheduled'].includes(appt.status)) {
    return { error: `Appointment is already ${appt.status}.`, statusCode: 400 };
  }

  const pending = db.prepare(`
    SELECT id FROM cancellation_requests WHERE appointment_id = ? AND status = 'PENDING'
  `).get(appointmentId);
  if (pending) {
    return { error: 'An exceptional cancellation request is already pending for this appointment.', statusCode: 409 };
  }

  const res = db.prepare(`
    INSERT INTO cancellation_requests (appointment_id, patient_id, reason, status, created_at)
    VALUES (?, ?, ?, 'PENDING', ?)
  `).run(appointmentId, patientId, reason.trim(), nowIso());

  return { request: db.prepare('SELECT * FROM cancellation_requests WHERE id = ?').get(res.lastInsertRowid) };
}

function updateCancellationDecision(db, requestId, staffUserId, decision, notes) {
  return db.prepare(`
    UPDATE cancellation_requests SET status = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ?
    WHERE id = ? AND status = 'PENDING'
  `).run(decision, staffUserId, notes, nowIso(), requestId).changes > 0;
}

function reviewExceptionalCancellation({ requestId, staff, decision, notes = '', ipAddress = null }) {
  const { id: staffUserId, role: staffRole } = staff;
  const db = getDB();
  if (!['APPROVED', 'REJECTED'].includes(decision)) {
    return { error: 'Decision must be APPROVED or REJECTED.', statusCode: 400 };
  }

  const reqRow = db.prepare(`
    SELECT cr.*, a.hospital_id FROM cancellation_requests cr
    JOIN appointments a ON a.id = cr.appointment_id WHERE cr.id = ?
  `).get(requestId);
  if (!reqRow) return { error: 'Cancellation request not found.', statusCode: 404 };
  if (!hasHospitalAccess(staff, reqRow.hospital_id)) return { error: 'Access denied.', statusCode: 403 };
  if (reqRow.status !== 'PENDING') {
    return { error: `Request is already ${reqRow.status}.`, statusCode: 409 };
  }

  let cancellationOutcome = null;
  if (decision === 'APPROVED') {
    cancellationOutcome = cancelAppointment({
      appointmentId: reqRow.appointment_id,
      actorUserId: staffUserId,
      actorRole: staffRole,
      actorHospitalId: staff.hospital_id,
      approvedRequest: { id: requestId, notes },
      reason: `Exceptional cancellation approved: ${reqRow.reason}`,
      isExceptionalApproved: true,
      ipAddress
    });
    if (cancellationOutcome.error) return cancellationOutcome;
  } else if (!updateCancellationDecision(db, requestId, staffUserId, decision, notes)) {
    return { error: 'Cancellation request is no longer pending.', statusCode: 409 };
  }

  logAudit({
    actorUserId: staffUserId,
    actorRole: staffRole,
    action: `EXCEPTIONAL_CANCEL_${decision}`,
    entityType: 'cancellation_request',
    entityId: requestId,
    details: { appointmentId: reqRow.appointment_id, notes },
    ipAddress
  });

  return {
    request: db.prepare('SELECT * FROM cancellation_requests WHERE id = ?').get(requestId),
    cancellation: cancellationOutcome
  };
}

function markAppointmentNoShow({ appointmentId, actorUserId, actorRole, actorHospitalId = null, ipAddress = null }) {
  const db = getDB();
  let releasedSlot = null;

  const tx = db.transaction(() => {
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appointmentId);
    if (!appt) return { error: 'Appointment not found.', statusCode: 404 };
    if (!hasAppointmentAccess({ id: actorUserId, role: actorRole, hospital_id: actorHospitalId }, appt)) {
      return { error: 'Access denied.', statusCode: 403 };
    }
    if (['completed', 'cancelled', 'no_show'].includes(appt.status)) {
      return { error: `Cannot mark no-show from status ${appt.status}.`, statusCode: 400 };
    }

    const oldStatus = appt.status;
    db.prepare("UPDATE appointments SET status = 'no_show' WHERE id = ?").run(appt.id);
    recordAppointmentStatusHistory(db, appt.id, oldStatus, 'no_show', actorUserId, 'Marked as no-show');

    // Sync OPD queue if entry exists
    db.prepare("UPDATE opd_queue SET status = 'NO_SHOW' WHERE appointment_id = ?").run(appt.id);

    applyPenaltyIfThresholdReached(db, appt.patient_id, 'no_show_count', 'no_show_threshold');
    releasedSlot = { doctorId: appt.doctor_id, dateStr: appt.appointment_date, timeSlot: appt.time_slot };
    return { appointment: db.prepare('SELECT * FROM appointments WHERE id = ?').get(appt.id) };
  });

  const outcome = tx();
  if (outcome.error) return outcome;

  if (releasedSlot) {
    offerNextInWaitlist(releasedSlot.doctorId, releasedSlot.dateStr, releasedSlot.timeSlot);
  }

  logAudit({
    actorUserId,
    actorRole,
    action: 'APPOINTMENT_NO_SHOW',
    entityType: 'appointment',
    entityId: appointmentId,
    details: { patientId: outcome.appointment.patient_id },
    ipAddress
  });

  return outcome;
}

function overridePatientRestriction({ patientId, staff, reason, ipAddress = null }) {
  const { id: staffUserId, role: staffRole, hospital_id: hospitalId } = staff;
  const db = getDB();
  const user = db.prepare("SELECT id FROM users WHERE id = ? AND role = 'patient'").get(patientId);
  if (!user) return { error: 'Patient not found.', statusCode: 404 };
  if (hospitalId != null && !db.prepare('SELECT 1 FROM appointments WHERE patient_id = ? AND hospital_id = ? LIMIT 1')
    .get(patientId, hospitalId)) return { error: 'Access denied.', statusCode: 403 };

  db.prepare(`
    UPDATE users
    SET booking_restricted_until = NULL,
        late_cancellation_count = 0,
        no_show_count = 0,
        restriction_override_by = ?,
        restriction_override_reason = ?
    WHERE id = ?
  `).run(staffUserId, reason || 'Staff override', patientId);

  logAudit({
    actorUserId: staffUserId,
    actorRole: staffRole,
    action: 'BOOKING_RESTRICTION_OVERRIDDEN',
    entityType: 'user',
    entityId: patientId,
    details: { reason },
    ipAddress
  });

  return { message: 'Patient booking restriction cleared.' };
}

module.exports = {
  cancelAppointment,
  submitExceptionalCancellation,
  reviewExceptionalCancellation,
  markAppointmentNoShow,
  overridePatientRestriction
};
