const express = require('express');
const { getDB } = require('../db/database');
const { authenticateToken, authorizeRole, requireDoctorAccess, requireAccess, hasHospitalAccess } = require('../middleware/auth');
const { HttpError } = require('../middleware/errors');
const { registerDoctorLeave, confirmRescheduleOffer, submitLeaveRequest, reviewLeaveRequest } = require('../services/leaveService');

const router = express.Router();

// POST /api/leaves - Register doctor leave & trigger displaced patient reschedule offers
router.post('/leaves', authenticateToken, authorizeRole('doctor', 'admin'), (req, res, next) => {
  try {
    const { doctor_id, leave_date, end_date, leave_type = 'PLANNED', reason = '' } = req.body;
    const db = getDB();

    let targetDocId = doctor_id;
    if (req.user.role === 'doctor') {
      const profile = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
      if (!profile) return res.status(404).json({ error: 'Doctor profile not found.' });
      if (targetDocId && Number(targetDocId) !== profile.id) {
        return res.status(403).json({ error: 'Doctors can only register their own leave.' });
      }
      targetDocId = profile.id;
    }

    if (!targetDocId || !leave_date) {
      return res.status(400).json({ error: 'doctor_id and leave_date are required.' });
    }

    const doctor = requireDoctorAccess(db, req.user, Number(targetDocId));
    if (req.user.role === 'doctor') {
      const outcome = submitLeaveRequest({ doctor, leaveDate: leave_date, endDate: end_date || leave_date, leaveType: leave_type, reason });
      if (outcome.error) return res.status(outcome.statusCode).json({ error: outcome.error });
      return res.status(201).json(outcome);
    }
    const result = registerDoctorLeave({
      doctorId: Number(targetDocId),
      leaveDate: leave_date,
      endDate: end_date || leave_date,
      leaveType: leave_type === 'UNEXPECTED' ? 'UNEXPECTED' : 'PLANNED',
      reason,
      actorUserId: req.user.id,
      actorRole: req.user.role,
      actorHospitalId: req.user.hospital_id,
      ipAddress: req.ip
    });

    if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
    res.status(201).json({ message: 'Doctor leave registered and affected patients notified.', ...result });
  } catch (err) {
    next(err);
  }
});

router.get('/leave-requests', authenticateToken, authorizeRole('doctor', 'admin'), (req, res) => {
  const doctorId = req.user.role === 'doctor' ? req.user.id : null;
  const hospitalId = req.user.role === 'admin' ? req.user.hospital_id : null;
  res.json({ requests: getDB().prepare(`
    SELECT r.*, u.name AS doctor_name, h.name AS hospital_name,
      (SELECT COUNT(*) FROM doctor_leave_impacts WHERE leave_id = r.leave_id) AS affected_appointments_count,
      (SELECT COUNT(DISTINCT original_appointment_id) FROM reschedule_offers WHERE leave_id = r.leave_id) AS appointments_with_offers
    FROM doctor_leave_requests r JOIN doctor_profiles d ON d.id = r.doctor_id
    JOIN users u ON u.id = d.user_id LEFT JOIN hospitals h ON h.id = r.hospital_id
    WHERE (? IS NULL OR d.user_id = ?) AND (? IS NULL OR r.hospital_id = ?)
    ORDER BY r.created_at DESC, r.id DESC
  `).all(doctorId, doctorId, hospitalId, hospitalId) });
});

router.patch('/leave-requests/:id', authenticateToken, authorizeRole('admin'), (req, res) => {
  const outcome = reviewLeaveRequest({ id: Number(req.params.id), actor: req.user, decision: req.body.decision, notes: req.body.notes, ipAddress: req.ip });
  if (outcome.error) return res.status(outcome.statusCode).json({ error: outcome.error });
  res.json(outcome);
});

router.get('/leave-requests/:id/appointments', authenticateToken, authorizeRole('doctor', 'admin'), (req, res) => {
  const db = getDB();
  const record = db.prepare(`
    SELECT r.leave_id, r.hospital_id, d.user_id FROM doctor_leave_requests r
    JOIN doctor_profiles d ON d.id = r.doctor_id WHERE r.id = ?
  `).get(req.params.id);
  if (!record) throw new HttpError(404, 'Leave request not found.');
  requireAccess(req.user.role === 'doctor' ? record.user_id === req.user.id : hasHospitalAccess(req.user, record.hospital_id));
  res.json({ appointments: db.prepare(`
    SELECT a.id, a.appointment_date, a.time_slot, a.status,
      (SELECT COUNT(*) FROM reschedule_offers o WHERE o.leave_id = i.leave_id AND o.original_appointment_id = a.id) AS offers
    FROM doctor_leave_impacts i JOIN appointments a ON a.id = i.appointment_id
    WHERE i.leave_id = ? ORDER BY a.appointment_date, a.start_minute, a.id
  `).all(record.leave_id) });
});

// GET /api/leaves
router.get('/leaves', authenticateToken, authorizeRole('doctor', 'staff', 'admin'), (req, res) => {
  const db = getDB();
  const doctorUserId = req.user.role === 'doctor' ? req.user.id : null;
  const hospitalId = req.user.role === 'doctor' ? null : req.user.hospital_id;
  const leaves = db.prepare(`
    SELECT dl.*, u.name as doctor_name
    FROM doctor_leaves dl
    JOIN doctor_profiles dp ON dl.doctor_id = dp.id
    JOIN users u ON dp.user_id = u.id
    WHERE (? IS NULL OR dp.user_id = ?) AND (? IS NULL OR dl.hospital_id = ?)
    ORDER BY dl.leave_date DESC
  `).all(doctorUserId, doctorUserId, hospitalId, hospitalId);
  res.json({ leaves });
});

// GET /api/reschedules - Patient views pending/past reschedule offers & history
router.get('/reschedules', authenticateToken, authorizeRole('patient'), (req, res) => {
  const db = getDB();
  const offers = db.prepare(`
    SELECT ro.*, u.name as suggested_doctor_name, dp.specialization as suggested_specialization,
           a.appointment_date as original_date, a.time_slot as original_time_slot
    FROM reschedule_offers ro
    JOIN doctor_profiles dp ON ro.suggested_doctor_id = dp.id
    JOIN users u ON dp.user_id = u.id
    JOIN appointments a ON ro.original_appointment_id = a.id
    WHERE ro.patient_id = ?
    ORDER BY ro.created_at DESC
  `).all(req.user.id);

  const history = db.prepare(`
    SELECT rh.*
    FROM reschedule_history rh
    JOIN appointments a ON rh.appointment_id = a.id
    WHERE a.patient_id = ?
    ORDER BY rh.created_at DESC
  `).all(req.user.id);

  res.json({ offers, history });
});

// POST /api/reschedules/:offerId/respond - Patient explicitly confirms or declines
router.post('/reschedules/:offerId/respond', authenticateToken, authorizeRole('patient'), (req, res) => {
  try {
    const { action = 'confirm' } = req.body;
    if (!['confirm', 'decline'].includes(action)) {
      return res.status(400).json({ error: "action must be 'confirm' or 'decline'." });
    }
    const result = confirmRescheduleOffer({
      offerId: Number(req.params.offerId),
      patientId: req.user.id,
      action
    });
    if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
    res.json(result);
  } catch (err) {
    console.error('Reschedule respond error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  }
});

module.exports = router;
