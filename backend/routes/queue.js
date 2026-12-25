const express = require('express');
const { getDB } = require('../db/database');
const {
  authenticateToken, authorizeRole, optionalAuth,
  hasHospitalAccess, requireAccess, requireDoctorAccess, requirePatientFamilyMember
} = require('../middleware/auth');
const { getDoctorScheduleForDate } = require('../services/schedulingService');
const { findHospitalPatient } = require('../services/opdPatientService');
const { HttpError } = require('../middleware/errors');
const { createRateLimiter } = require('../middleware/rateLimit');
const { getHospitalTodayDateStr } = require('../utils/time');
const {
  checkInAppointment, registerWalkIn, insertEmergency, changeQueuePause, getQueuePause,
  adjustQueuePriority, advanceQueueStatus, callNextPatient, getLiveQueueStatus, QUEUE_ORDER
} = require('../services/opdQueueService');

const router = express.Router();
const deskRoles = authorizeRole('staff', 'admin');
const clinicalRoles = authorizeRole('doctor', 'staff', 'admin');
const lookupLimiter = createRateLimiter({ windowMs: 60000, max: 30, keyPrefix: 'opd-lookup' });

function requiredId(value, label) {
  const id = Number(value);
  if (!['number', 'string'].includes(typeof value) || !Number.isSafeInteger(id) || id < 1) {
    throw new HttpError(400, label + ' must be a positive ID.');
  }
  return id;
}

function queueDay(value = getHospitalTodayDateStr()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, 'Date must be a valid YYYY-MM-DD calendar date.');
  }
  const date = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, 'Date must be a valid YYYY-MM-DD calendar date.');
  }
  return value;
}

function requiredReason(value) {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (reason.length < 5 || reason.length > 250) {
    throw new HttpError(400, 'Enter a reason between 5 and 250 characters.');
  }
  return reason;
}

function assignedHospital(req) {
  const id = req.user.hospital_id ?? requiredId(req.query.hospital_id, 'Hospital');
  if (req.query.hospital_id != null) requireAccess(Number(req.query.hospital_id) === id);
  requireAccess(hasHospitalAccess(req.user, id));
  return id;
}

function patientUid(value) {
  const uid = typeof value === 'string' ? value.trim() : '';
  if (!uid || uid.length > 64) throw new HttpError(400, 'Enter a valid patient UID.');
  return uid;
}

function sendOutcome(res, outcome, status = 200) {
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  return res.status(status).json(outcome);
}

router.get('/patients', authenticateToken, deskRoles, lookupLimiter, (req, res) => {
  const hospitalId = assignedHospital(req);
  const patient = findHospitalPatient(getDB(), hospitalId, { uid: patientUid(req.query.patient_uid) });
  if (!patient) throw new HttpError(404, 'Patient UID was not found in records for this hospital.');
  res.json({ patient });
});

router.get('/appointments', authenticateToken, deskRoles, lookupLimiter, (req, res) => {
  const hospitalId = assignedHospital(req);
  const date = queueDay(req.query.date);
  const direct = req.query.appointment_id != null;
  const identifier = direct ? requiredId(req.query.appointment_id, 'Appointment') : patientUid(req.query.patient_uid);
  const appointments = getDB().prepare(`
    SELECT a.id, a.appointment_date, a.time_slot, a.status, a.doctor_id,
           patient.name AS patient_name, patient.patient_uid, doctor.name AS doctor_name,
           d.name AS department_name, f.name AS family_member_name, q.token_number
    FROM appointments a
    JOIN users patient ON patient.id = a.patient_id
    JOIN doctor_profiles dp ON dp.id = a.doctor_id
    JOIN users doctor ON doctor.id = dp.user_id
    LEFT JOIN departments d ON d.id = a.department_id
    LEFT JOIN family_members f ON f.id = a.family_member_id AND f.primary_user_id = a.patient_id
    LEFT JOIN opd_queue q ON q.appointment_id = a.id AND q.hospital_id = a.hospital_id
    WHERE a.hospital_id = ? AND a.appointment_date = ? AND ${direct ? 'a.id = ?' : 'patient.patient_uid = ?'}
    ORDER BY a.start_minute, a.id
    LIMIT 30
  `).all(hospitalId, date, identifier);
  res.json({ appointments });
});

router.post('/check-in', authenticateToken, authorizeRole('patient', 'staff', 'admin'), (req, res) => {
  const outcome = checkInAppointment({
    appointmentId: requiredId(req.body.appointment_id, 'Appointment'),
    actor: req.user
  });
  sendOutcome(res, outcome, outcome.already_checked_in ? 200 : 201);
});

router.post('/walk-in', authenticateToken, deskRoles, (req, res) => {
  const { doctor_id, department_id, hospital_id, patient_id, family_member_id, queue_date, time_slot } = req.body;
  const db = getDB();
  const doctorId = doctor_id == null ? null : requiredId(doctor_id, 'Doctor');
  const departmentId = department_id == null ? null : requiredId(department_id, 'Department');
  const hospitalId = hospital_id == null ? req.user.hospital_id : requiredId(hospital_id, 'Hospital');
  if (doctorId != null) requireDoctorAccess(db, req.user, doctorId);
  if (doctorId == null && (hospitalId == null || departmentId == null)) {
    throw new HttpError(400, 'Select a hospital and department for automatic allocation.');
  }
  if (hospitalId != null) requireAccess(hasHospitalAccess(req.user, hospitalId));
  const patientId = requiredId(patient_id, 'Patient');
  const familyMemberId = family_member_id == null ? null : requiredId(family_member_id, 'Family member');
  requirePatientFamilyMember(db, patientId, familyMemberId);
  const outcome = registerWalkIn({
    doctorId, departmentId, hospitalId, patientId, familyMemberId,
    queueDate: queueDay(queue_date), timeSlot: time_slot, actor: req.user, ipAddress: req.ip
  });
  sendOutcome(res, outcome, 201);
});

router.post('/emergency', authenticateToken, clinicalRoles, (req, res) => {
  const { doctor_id, patient_id, family_member_id, queue_date, pause_routine = true, priority_score = 100, reason } = req.body;
  const db = getDB();
  const doctorId = requiredId(doctor_id, 'Doctor');
  const patientId = requiredId(patient_id, 'Patient');
  const familyMemberId = family_member_id == null ? null : requiredId(family_member_id, 'Family member');
  requireDoctorAccess(db, req.user, doctorId);
  requirePatientFamilyMember(db, patientId, familyMemberId);
  const priorityScore = Number(priority_score);
  if (!Number.isSafeInteger(priorityScore) || priorityScore < 1 || priorityScore > 1000) {
    throw new HttpError(400, 'Priority must be an integer from 1 to 1000.');
  }
  if (typeof pause_routine !== 'boolean') throw new HttpError(400, 'Pause routine must be true or false.');
  const outcome = insertEmergency({
    doctorId, patientId, familyMemberId, queueDate: queueDay(queue_date), pauseRoutine: pause_routine,
    priorityScore, reason: requiredReason(reason), actor: req.user, ipAddress: req.ip
  });
  sendOutcome(res, outcome, 201);
});

function setPause(paused) {
  return (req, res) => {
    const doctorId = requiredId(req.body.doctor_id, 'Doctor');
    requireDoctorAccess(getDB(), req.user, doctorId);
    sendOutcome(res, changeQueuePause({
      doctorId, queueDate: queueDay(req.body.queue_date), paused, reason: requiredReason(req.body.reason),
      actor: req.user, ipAddress: req.ip
    }));
  };
}

router.post('/pause', authenticateToken, clinicalRoles, setPause(true));
router.post('/resume', authenticateToken, clinicalRoles, setPause(false));
router.post('/call-next', authenticateToken, clinicalRoles, (req, res) => {
  sendOutcome(res, callNextPatient({
    doctorId: requiredId(req.body.doctor_id, 'Doctor'), queueDate: queueDay(req.body.queue_date),
    actor: req.user, ipAddress: req.ip
  }));
});

router.patch('/:id/priority', authenticateToken, deskRoles, (req, res) => {
  const queueId = requiredId(req.params.id, 'Queue entry');
  const priorityScore = Number(req.body.priority_score);
  if (!Number.isSafeInteger(priorityScore)) throw new HttpError(400, 'priority_score must be an integer.');
  sendOutcome(res, adjustQueuePriority({
    queueId, priorityScore, reason: req.body.reason, actor: req.user, ipAddress: req.ip
  }));
});

router.patch('/:id/status', authenticateToken, clinicalRoles, (req, res) => {
  sendOutcome(res, advanceQueueStatus({
    queueId: requiredId(req.params.id, 'Queue entry'), status: req.body.status, actor: req.user
  }));
});

router.get('/doctor/:doctorId', authenticateToken, clinicalRoles, (req, res) => {
  const db = getDB();
  const doctor = requireDoctorAccess(db, req.user, requiredId(req.params.doctorId, 'Doctor'));
  const date = queueDay(req.query.date);
  const hospitalId = req.user.role === 'doctor' ? null : req.user.hospital_id;
  const entries = db.prepare(`
    SELECT opd_queue.*, u.name AS patient_name, u.patient_uid, a.status AS appointment_status, a.time_slot
    FROM opd_queue
    JOIN users u ON u.id = opd_queue.patient_id
    LEFT JOIN appointments a ON a.id = opd_queue.appointment_id
    WHERE opd_queue.doctor_id = ? AND opd_queue.queue_date = ?
      AND (? IS NULL OR opd_queue.hospital_id = ?)
    ORDER BY ${QUEUE_ORDER}
  `)
    .all(doctor.id, date, hospitalId, hospitalId);

  const isActive = entry => entry.appointment_id == null || ['checked_in', 'in_consultation'].includes(entry.appointment_status);
  const completed = db.prepare(`
    SELECT count(*) AS total FROM appointments
    WHERE doctor_id = ? AND appointment_date = ? AND status = 'completed'
      AND (? IS NULL OR hospital_id = ?)
  `).get(doctor.id, date, hospitalId, hospitalId).total;
  const pause = getQueuePause(db, doctor.id, doctor.hospital_id, date);
  res.json({
    queue: entries,
    queue_paused: Boolean(pause),
    pause,
    ...(req.query.include_schedule === 'true' && { schedule: getDoctorScheduleForDate(doctor.id, date) }),
    current_entry_id: entries.find(entry => entry.status === 'IN_CONSULTATION' && isActive(entry))?.id ?? null,
    stats: {
      checked_in: entries.length,
      waiting: entries.filter(entry => entry.status === 'WAITING' && isActive(entry)).length,
      completed: completed + entries.filter(entry => entry.appointment_id == null && entry.status === 'COMPLETED').length
    }
  });
});

router.get('/live/:doctorId', optionalAuth, (req, res) => {
  sendOutcome(res, getLiveQueueStatus(
    requiredId(req.params.doctorId, 'Doctor'), queueDay(req.query.date), req.user?.id || null, req.query.appointment_id ? requiredId(req.query.appointment_id, "Appointment") : null
  ));
});

module.exports = router;
