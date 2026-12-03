const express = require('express');
const { getDB } = require('../db/database');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const { upsertRecommendation, getRecommendationsForUser } = require('../services/recommendationService');
const {
  getDepartmentGuidance,
  createReferral,
  bookReferralAppointment,
  getReferralConsultationHistory
} = require('../services/referralService');

const router = express.Router();

// GET /api/departments (optional ?hospital_id=...)
router.get('/departments', (req, res) => {
  const db = getDB();
  const { hospital_id } = req.query;
  if (hospital_id) {
    const departments = db.prepare(`
      SELECT d.*, hd.hospital_id, hd.is_active as hospital_dept_active
      FROM hospital_departments hd
      JOIN departments d ON hd.department_id = d.id
      WHERE hd.hospital_id = ? AND hd.is_active = 1
      ORDER BY d.is_general_medicine DESC, d.name ASC
    `).all(Number(hospital_id));
    return res.json({ departments });
  }
  const departments = db.prepare('SELECT * FROM departments ORDER BY is_general_medicine DESC, name ASC').all();
  res.json({ departments });
});

// POST /api/departments/guidance - "Not Sure Which Doctor to Consult?"
router.post('/departments/guidance', (req, res) => {
  const result = getDepartmentGuidance({
    symptomsText: req.body.symptoms || '',
    isUrgentFlag: Boolean(req.body.is_urgent),
    hospitalId: req.body.hospital_id ? Number(req.body.hospital_id) : null
  });
  res.json(result);
});

// POST /api/recommendations - Doctor creates/updates pre-consultation instructions & referrals
router.post('/recommendations', authenticateToken, authorizeRole('doctor'), (req, res) => {
  const {
    appointment_id,
    pre_consultation_instructions,
    required_reports,
    preparation_notes,
    referral_department_id,
    referral_notes,
    follow_up_days,
    follow_up_notes
  } = req.body;

  if (!appointment_id) return res.status(400).json({ error: 'appointment_id is required.' });

  const outcome = upsertRecommendation({
    appointmentId: Number(appointment_id),
    doctorUserId: req.user.id,
    preConsultationInstructions: pre_consultation_instructions || null,
    requiredReports: required_reports || null,
    preparationNotes: preparation_notes || null,
    referralDepartmentId: referral_department_id || null,
    referralNotes: referral_notes || null,
    followUpDays: follow_up_days || null,
    followUpNotes: follow_up_notes || null
  });

  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.status(outcome.updated ? 200 : 201).json(outcome);
});

// GET /api/recommendations
router.get('/recommendations', authenticateToken, (req, res) => {
  const rows = getRecommendationsForUser({
    userId: req.user.id,
    role: req.user.role,
    hospitalId: req.user.hospital_id,
    appointmentId: req.query.appointment_id ? Number(req.query.appointment_id) : null
  });
  res.json({ recommendations: rows });
});

// POST /api/referrals - Doctor issues specialist referral
router.post('/referrals', authenticateToken, authorizeRole('doctor'), (req, res) => {
  const { to_department_id, to_doctor_id, to_hospital_id, patient_id, source_appointment_id, notes, priority } = req.body;
  const outcome = createReferral({
    doctorUserId: req.user.id,
    toDepartmentId: Number(to_department_id),
    toDoctorId: to_doctor_id ? Number(to_doctor_id) : null,
    toHospitalId: to_hospital_id ? Number(to_hospital_id) : null,
    patientId: Number(patient_id),
    sourceAppointmentId: source_appointment_id ? Number(source_appointment_id) : null,
    notes,
    priority
  });
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.status(201).json(outcome);
});

// GET /api/referrals
router.get('/referrals', authenticateToken, (req, res) => {
  const db = getDB();
  let referrals = [];
  if (req.user.role === 'patient') {
    referrals = db.prepare(`
      SELECT r.*, d.name as to_department_name, fu.name as from_doctor_name,
             h.name AS to_hospital_name, tu.name AS to_doctor_name, fm.name AS family_member_name
      FROM referrals r
      JOIN departments d ON r.to_department_id = d.id
      JOIN doctor_profiles fp ON r.from_doctor_id = fp.id
      JOIN users fu ON fp.user_id = fu.id
      LEFT JOIN hospitals h ON h.id = r.to_hospital_id
      LEFT JOIN doctor_profiles tp ON tp.id = r.to_doctor_id
      LEFT JOIN users tu ON tu.id = tp.user_id
      LEFT JOIN appointments a ON a.id = r.source_appointment_id
      LEFT JOIN family_members fm ON fm.id = a.family_member_id AND fm.primary_user_id = r.patient_id
      WHERE r.patient_id = ?
      ORDER BY r.created_at DESC
    `).all(req.user.id);
  } else if (req.user.role === 'doctor') {
    const doc = db.prepare('SELECT id, department_id, hospital_id FROM doctor_profiles WHERE user_id = ?').get(req.user.id);
    if (doc) {
      referrals = db.prepare(`
        SELECT r.*, d.name as to_department_name, pu.name as patient_name
        FROM referrals r
        JOIN departments d ON r.to_department_id = d.id
        JOIN users pu ON r.patient_id = pu.id
        WHERE r.from_doctor_id = ? OR r.to_doctor_id = ? OR
          (r.to_doctor_id IS NULL AND r.to_department_id = ? AND r.to_hospital_id = ?)
        ORDER BY r.created_at DESC
      `).all(doc.id, doc.id, doc.department_id ?? -1, doc.hospital_id ?? -1);
    }
  } else {
    referrals = db.prepare(`
      SELECT r.* FROM referrals r
      JOIN doctor_profiles source ON source.id = r.from_doctor_id
      LEFT JOIN appointments a ON a.id = r.source_appointment_id
      LEFT JOIN doctor_profiles destination ON destination.id = r.to_doctor_id
      WHERE (? IS NULL OR COALESCE(a.hospital_id, source.hospital_id) = ? OR COALESCE(r.to_hospital_id, destination.hospital_id) = ?)
      ORDER BY r.created_at DESC LIMIT 100
    `).all(req.user.hospital_id, req.user.hospital_id, req.user.hospital_id);
  }
  res.json({ referrals });
});

// POST /api/referrals/:id/book - Patient books appointment from referral
router.post('/referrals/:id/book', authenticateToken, authorizeRole('patient'), (req, res) => {
  const { doctor_id, appointment_date, time_slot, payment_mode = 'FREE' } = req.body;
  if (!appointment_date || !time_slot) {
    return res.status(400).json({ error: 'appointment_date and time_slot are required.' });
  }
  const outcome = bookReferralAppointment({
    referralId: Number(req.params.id),
    patientId: req.user.id,
    doctorId: doctor_id ? Number(doctor_id) : null,
    dateStr: appointment_date,
    timeSlot: time_slot,
    paymentMode: payment_mode
  });
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.status(201).json(outcome);
});

// GET /api/referrals/:id/history - Authorized consultation history access
router.get('/referrals/:id/history', authenticateToken, (req, res) => {
  const outcome = getReferralConsultationHistory({
    referralId: Number(req.params.id),
    requesterUserId: req.user.id,
    requesterRole: req.user.role,
    requesterHospitalId: req.user.hospital_id
  });
  if (outcome.error) return res.status(outcome.statusCode || 403).json({ error: outcome.error });
  res.json(outcome);
});

module.exports = router;
