const express = require('express');
const { getDB } = require('../db/database');
const { authenticateToken, authorizeRole, hasAppointmentAccess } = require('../middleware/auth');
const { createRateLimiter } = require('../middleware/rateLimit');
const { recordAppointmentStatusHistory } = require('../services/schedulingService');
const { advanceQueueStatus, getActiveConsultation, getQueuePause } = require('../services/opdQueueService');
const { bookAppointment } = require('../services/appointmentBookingService');
const {
  cancelAppointment,
  submitExceptionalCancellation,
  markAppointmentNoShow
} = require('../services/cancellationService');
const { startConsultation, endConsultation } = require('../services/delayService');

const { nowIso, isCalendarDate } = require('../utils/time');

const router = express.Router();
const bookingLimiter = createRateLimiter({ windowMs: 60000, max: 20, keyPrefix: 'booking' });

// POST /api/appointments - Book an appointment (Patient or Staff/Admin on behalf)
router.post('/', authenticateToken, authorizeRole('patient', 'staff', 'admin'), bookingLimiter, (req, res, next) => {
  try {
    const outcome = bookAppointment(req.user, req.body);
    if (outcome.error) return res.status(outcome.statusCode || 409).json({ error: outcome.error });
    res.status(201).json({ message: 'Appointment booked successfully!', ...outcome });
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.errcode === 2067) {
      return res.status(409).json({
        error: 'This time slot was just booked by another patient. Please choose a different slot or join the waiting list.'
      });
    }
    next(err);
  }
});

// GET /api/appointments
router.get('/', authenticateToken, (req, res, next) => {
  try {
    const db = getDB();
    let appointments;

    if (req.user.role === 'patient') {
      appointments = db.prepare(`
        SELECT a.*, u.name as doctor_name, dp.specialization, dp.consultation_fee,
               d.name as department_name, h.name as hospital_name, h.code as hospital_code,
               fm.name as family_member_name,
               (SELECT cr.status FROM cancellation_requests cr
                WHERE cr.appointment_id = a.id AND cr.patient_id = a.patient_id
                ORDER BY cr.id DESC LIMIT 1) AS cancellation_request_status
        FROM appointments a
        JOIN doctor_profiles dp ON a.doctor_id = dp.id
        JOIN users u ON dp.user_id = u.id
        LEFT JOIN departments d ON a.department_id = d.id
        LEFT JOIN hospitals h ON a.hospital_id = h.id
        LEFT JOIN family_members fm ON a.family_member_id = fm.id
        WHERE a.patient_id = ?
        ORDER BY a.appointment_date DESC, a.start_minute DESC
      `).all(req.user.id);
    } else if (req.user.role === 'doctor') {
      const date = req.query.date ?? null;
      if (date != null && !isCalendarDate(date)) return res.status(400).json({ error: 'Enter a valid appointment date.' });
      const profile = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
      if (!profile) return res.status(404).json({ error: 'Doctor profile not found.' });
      appointments = db.prepare(`
        SELECT a.*, u.name as patient_name, u.phone as patient_phone, u.email as patient_email, u.patient_uid,
               h.name as hospital_name, fm.name as family_member_name
        FROM appointments a
        JOIN users u ON a.patient_id = u.id
        LEFT JOIN hospitals h ON a.hospital_id = h.id
        LEFT JOIN family_members fm ON a.family_member_id = fm.id
        WHERE a.doctor_id = ? AND (? IS NULL OR a.appointment_date = ?)
        ORDER BY a.appointment_date ASC, a.start_minute ASC
      `).all(profile.id, date, date);
    } else {
      // staff / admin view (scoped to hospital_id if assigned)
      if (req.user.hospital_id) {
        appointments = db.prepare(`
          SELECT a.*, u.name as patient_name, u.patient_uid, du.name as doctor_name, dp.specialization,
                 h.name as hospital_name, d.name as department_name
          FROM appointments a
          JOIN users u ON a.patient_id = u.id
          JOIN doctor_profiles dp ON a.doctor_id = dp.id
          JOIN users du ON dp.user_id = du.id
          LEFT JOIN hospitals h ON a.hospital_id = h.id
          LEFT JOIN departments d ON a.department_id = d.id
          WHERE a.hospital_id = ?
          ORDER BY a.appointment_date DESC, a.start_minute ASC
          LIMIT 200
        `).all(req.user.hospital_id);
      } else {
        appointments = db.prepare(`
          SELECT a.*, u.name as patient_name, u.patient_uid, du.name as doctor_name, dp.specialization,
                 h.name as hospital_name, d.name as department_name
          FROM appointments a
          JOIN users u ON a.patient_id = u.id
          JOIN doctor_profiles dp ON a.doctor_id = dp.id
          JOIN users du ON dp.user_id = du.id
          LEFT JOIN hospitals h ON a.hospital_id = h.id
          LEFT JOIN departments d ON a.department_id = d.id
          ORDER BY a.appointment_date DESC, a.start_minute ASC
          LIMIT 200
        `).all();
      }
    }

    res.json({ appointments });
  } catch (err) {
    next(err);
  }
});

// GET /api/appointments/:id/history
router.get('/:id/history', authenticateToken, (req, res) => {
  const db = getDB();
  const appt = db.prepare('SELECT id, patient_id, doctor_id, hospital_id FROM appointments WHERE id = ?').get(req.params.id);
  if (!appt) return res.status(404).json({ error: 'Appointment not found.' });

  if (!hasAppointmentAccess(req.user, appt)) return res.status(403).json({ error: 'Access denied.' });

  const history = db.prepare(`
    SELECT * FROM appointment_status_history WHERE appointment_id = ? ORDER BY id ASC
  `).all(req.params.id);
  res.json({ history });
});

// PATCH /api/appointments/:id/status (Doctor/Staff/Admin)
router.patch('/:id/status', authenticateToken, authorizeRole('doctor', 'staff', 'admin'), (req, res, next) => {
  try {
    const { status, reason } = req.body;
    const validStatuses = ['confirmed', 'checked_in', 'in_consultation', 'completed', 'cancelled', 'no_show'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${validStatuses.join(', ')}` });
    }

    if (status === 'cancelled') {
      const outcome = cancelAppointment({
        appointmentId: Number(req.params.id),
        actorUserId: req.user.id,
        actorRole: req.user.role,
        actorHospitalId: req.user.hospital_id,
        reason: reason || 'Cancelled by medical staff',
        ipAddress: req.ip
      });
      if (outcome.error) return res.status(outcome.statusCode || 400).json(outcome);
      return res.json({ message: `Appointment status updated to 'cancelled'.`, ...outcome });
    }

    if (status === 'no_show') {
      const outcome = markAppointmentNoShow({
        appointmentId: Number(req.params.id),
        actorUserId: req.user.id,
        actorRole: req.user.role,
        actorHospitalId: req.user.hospital_id,
        ipAddress: req.ip
      });
      if (outcome.error) return res.status(outcome.statusCode || 400).json(outcome);
      return res.json({ message: "Appointment marked as 'no_show'.", ...outcome });
    }

    const db = getDB();
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(req.params.id);
    if (!appt) return res.status(404).json({ error: 'Appointment not found.' });
    if (!hasAppointmentAccess(req.user, appt)) return res.status(403).json({ error: 'Access denied.' });

    if (['in_consultation', 'completed'].includes(status)) {
      const entry = db.prepare('SELECT id FROM opd_queue WHERE appointment_id = ?').get(appt.id);
      if (entry) {
        const result = advanceQueueStatus({ queueId: entry.id, status: status.toUpperCase(), actor: req.user });
        if (result.error) return res.status(result.statusCode || 400).json(result);
        return res.json({ message: `Appointment status updated to '${status}'.` });
      }
    }

    const outcome = db.transaction(() => {
      const current = db.prepare('SELECT * FROM appointments WHERE id = ?').get(appt.id);
      if (!current) return { statusCode: 404, error: 'Appointment not found.' };
      if (!hasAppointmentAccess(req.user, current)) return { statusCode: 403, error: 'Access denied.' };
      if (status === current.status) return {};
      if (status === 'in_consultation') {
        if (!['pending', 'confirmed', 'checked_in'].includes(current.status)) {
          return { statusCode: 409, error: 'Appointment cannot enter consultation.' };
        }
        if (getQueuePause(db, current.doctor_id, current.hospital_id, current.appointment_date) && !current.is_emergency) {
          return { statusCode: 409, error: 'Routine queue is paused.' };
        }
        if (getActiveConsultation(db, current.doctor_id, current.hospital_id, current.appointment_date)) {
          return { statusCode: 409, error: 'Finish the current consultation before starting another.' };
        }
        db.prepare('UPDATE appointments SET status = ?, actual_start_at = ? WHERE id = ?').run(status, nowIso(), current.id);
      } else {
        db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(status, current.id);
      }
      recordAppointmentStatusHistory(db, current.id, current.status, status, req.user.id, reason || 'Status updated');
      return {};
    })();
    if (outcome.error) return res.status(outcome.statusCode).json(outcome);

    res.json({ message: `Appointment status updated to '${status}'.` });
  } catch (err) {
    next(err);
  }
});

// POST /api/appointments/:id/start - Doctor starts consultation
router.post('/:id/start', authenticateToken, authorizeRole('doctor'), (req, res) => {
  const outcome = startConsultation({ appointmentId: Number(req.params.id), doctorUserId: req.user.id });
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.json(outcome);
});

// POST /api/appointments/:id/end - Doctor ends consultation & triggers delay check
router.post('/:id/end', authenticateToken, authorizeRole('doctor'), (req, res) => {
  const outcome = endConsultation({
    appointmentId: Number(req.params.id),
    doctorUserId: req.user.id,
    overrideActualEndAt: process.env.NODE_ENV === 'test' ? req.body?.actual_end_at || null : null,
    simulatedOverrunMins: process.env.NODE_ENV === 'test' ? req.body?.simulated_overrun_mins ?? null : null
  });
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.json(outcome);
});

// POST /api/appointments/:id/no-show
router.post('/:id/no-show', authenticateToken, authorizeRole('doctor', 'staff', 'admin'), (req, res) => {
  const outcome = markAppointmentNoShow({
    appointmentId: Number(req.params.id),
    actorUserId: req.user.id,
    actorRole: req.user.role,
    actorHospitalId: req.user.hospital_id,
    ipAddress: req.ip
  });
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.json(outcome);
});

// POST /api/appointments/:id/exceptional-cancel
router.post('/:id/exceptional-cancel', authenticateToken, authorizeRole('patient'), (req, res) => {
  const outcome = submitExceptionalCancellation({
    appointmentId: Number(req.params.id),
    patientId: req.user.id,
    reason: req.body.reason
  });
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.status(201).json({ message: 'Exceptional cancellation request submitted for staff review.', ...outcome });
});

// DELETE /api/appointments/:id - Cancel appointment (enforces 24h cutoff for patients)
router.delete('/:id', authenticateToken, (req, res) => {
  const outcome = cancelAppointment({
    appointmentId: Number(req.params.id),
    actorUserId: req.user.id,
    actorRole: req.user.role,
    actorHospitalId: req.user.hospital_id,
    reason: req.body?.reason || 'Cancelled by user',
    ipAddress: req.ip
  });
  if (outcome.error) return res.status(outcome.statusCode || 400).json(outcome);
  res.json({ message: 'Appointment cancelled successfully.', ...outcome });
});

module.exports = router;
