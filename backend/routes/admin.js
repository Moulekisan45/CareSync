const express = require('express');
const { getDB } = require('../db/database');
const { getAllSettings, updateSetting } = require('../config/hospital');
const { authenticateToken, authorizeRole } = require('../middleware/auth');
const { registerUser } = require('../services/registrationService');
const { reviewExceptionalCancellation, overridePatientRestriction } = require('../services/cancellationService');
const { getHospitalAnalytics } = require('../services/analyticsService');
const { validateDoctorQuotas } = require('../services/hospitalService');
const { logAudit } = require('../services/auditService');
const { processDueJobs } = require('../services/jobProcessor');
const { nowIso } = require('../utils/time');

const router = express.Router();

// All admin/staff routes require authentication
router.use(authenticateToken);

// POST /api/admin/departments (Admin)
router.post('/departments', authorizeRole('admin'), (req, res) => {
  const { code, name, description, is_general_medicine = false, urgent_care_guidance = null } = req.body;
  if (!code || !name) return res.status(400).json({ error: 'code and name are required.' });
  const db = getDB();
  try {
    const r = db.prepare(`
      INSERT INTO departments (code, name, description, is_general_medicine, urgent_care_guidance)
      VALUES (?, ?, ?, ?, ?)
    `).run(code.toUpperCase(), name, description || '', is_general_medicine ? 1 : 0, urgent_care_guidance);
    logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'DEPARTMENT_CREATED', entityType: 'department', entityId: r.lastInsertRowid });
    res.status(201).json({ department: db.prepare('SELECT * FROM departments WHERE id = ?').get(r.lastInsertRowid) });
  } catch (err) {
    if (err.message && err.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'Department code or name already exists.' });
    }
    res.status(500).json({ error: 'Internal server error.' });
  }
});

// POST /api/admin/holidays (Admin / Staff)
router.post('/holidays', authorizeRole('admin', 'staff'), (req, res) => {
  const { holiday_date, title, department_id = null, hospital_id = null } = req.body;
  if (!holiday_date || !title) return res.status(400).json({ error: 'holiday_date and title are required.' });
  const effectiveHospitalId = req.user.hospital_id || (hospital_id ? Number(hospital_id) : null);
  if (req.user.hospital_id && hospital_id && Number(hospital_id) !== req.user.hospital_id) {
    return res.status(403).json({ error: 'Access denied. You can only manage holidays for your assigned hospital.' });
  }
  const db = getDB();
  const r = db.prepare(`
    INSERT INTO hospital_holidays (holiday_date, title, department_id, hospital_id, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(holiday_date, title, department_id, effectiveHospitalId, req.user.id, nowIso());
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'HOLIDAY_ADDED', entityType: 'holiday', entityId: r.lastInsertRowid, details: { holiday_date, title, hospital_id: effectiveHospitalId } });
  res.status(201).json({ holiday: db.prepare('SELECT * FROM hospital_holidays WHERE id = ?').get(r.lastInsertRowid) });
});

router.get('/holidays', authorizeRole('admin', 'staff', 'doctor', 'patient'), (_req, res) => {
  const db = getDB();
  res.json({ holidays: db.prepare('SELECT * FROM hospital_holidays ORDER BY holiday_date ASC').all() });
});

// POST /api/admin/users (Admin provisions staff or admin accounts)
router.post('/users', authorizeRole('admin'), async (req, res) => {
  const { name, email, password, role, phone, hospital_id = null } = req.body;
  if (!['staff', 'admin'].includes(role)) {
    return res.status(400).json({ error: "role must be 'staff' or 'admin'." });
  }
  const result = await registerUser({
    name,
    email,
    password,
    role,
    hospitalId: hospital_id ? Number(hospital_id) : null,
    allowPrivileged: true,
    phone
  });
  if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'PRIVILEGED_USER_CREATED', entityType: 'user', entityId: result.user.id, details: { role, hospital_id } });
  res.status(201).json(result);
});

// POST /api/admin/doctors (Admin creates doctor account + schedule)
router.post('/doctors', authorizeRole('admin'), async (req, res) => {
  const {
    name, email, password, phone, specialization, hospital_id, department_id,
    experience_years, consultation_fee, available_days = 'Mon,Tue,Wed,Thu,Fri',
    start_time = '09:00', end_time = '17:00', consultation_duration_mins = 30,
    online_quota = null, walkin_quota = null, referral_quota = null, bio
  } = req.body;

  const effectiveHospitalId = req.user.hospital_id || (hospital_id ? Number(hospital_id) : null);
  const quotaCheck = validateDoctorQuotas({
    startTime: start_time,
    endTime: end_time,
    consultationDurationMins: consultation_duration_mins,
    onlineQuota: online_quota,
    walkinQuota: walkin_quota,
    referralQuota: referral_quota
  });
  if (!quotaCheck.valid) {
    return res.status(400).json({ error: quotaCheck.error });
  }

  const result = await registerUser({
    name,
    email,
    password,
    role: 'doctor',
    hospitalId: effectiveHospitalId,
    allowPrivileged: true,
    phone,
    doctorProfile: {
      hospital_id: effectiveHospitalId,
      specialization,
      department_id,
      experience_years,
      consultation_fee,
      available_days,
      start_time,
      end_time,
      consultation_duration_mins,
      online_quota,
      walkin_quota,
      referral_quota,
      bio
    }
  });
  if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'DOCTOR_CREATED', entityType: 'user', entityId: result.user.id });
  res.status(201).json(result);
});

// PATCH /api/admin/doctors/:id/schedule (Admin / Staff)
router.patch('/doctors/:id/schedule', authorizeRole('admin', 'staff'), (req, res) => {
  const {
    available_days, start_time, end_time, consultation_duration_mins, buffer_mins, is_active,
    hospital_id, department_id, online_quota, walkin_quota, referral_quota
  } = req.body;
  const db = getDB();
  const doc = db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Doctor profile not found.' });

  if (req.user.hospital_id && doc.hospital_id && doc.hospital_id !== req.user.hospital_id) {
    return res.status(403).json({ error: 'Access denied. Doctor belongs to another hospital.' });
  }

  const nextStart = start_time || doc.start_time;
  const nextEnd = end_time || doc.end_time;
  const nextDuration = consultation_duration_mins || doc.consultation_duration_mins;
  const nextBuffer = buffer_mins ?? doc.buffer_mins;
  const nextOnline = online_quota !== undefined ? online_quota : doc.online_quota;
  const nextWalkin = walkin_quota !== undefined ? walkin_quota : doc.walkin_quota;
  const nextReferral = referral_quota !== undefined ? referral_quota : doc.referral_quota;

  const breaks = db.prepare('SELECT start_time, end_time FROM doctor_breaks WHERE doctor_id = ?').all(doc.id);
  const quotaCheck = validateDoctorQuotas({
    startTime: nextStart,
    endTime: nextEnd,
    consultationDurationMins: nextDuration,
    bufferMins: nextBuffer,
    breaks,
    onlineQuota: nextOnline,
    walkinQuota: nextWalkin,
    referralQuota: nextReferral
  });
  if (!quotaCheck.valid) {
    return res.status(400).json({ error: quotaCheck.error });
  }

  db.prepare(`
    UPDATE doctor_profiles
    SET available_days = COALESCE(?, available_days),
        start_time = COALESCE(?, start_time),
        end_time = COALESCE(?, end_time),
        consultation_duration_mins = COALESCE(?, consultation_duration_mins),
        buffer_mins = COALESCE(?, buffer_mins),
        is_active = COALESCE(?, is_active),
        hospital_id = COALESCE(?, hospital_id),
        department_id = COALESCE(?, department_id),
        online_quota = ?,
        walkin_quota = ?,
        referral_quota = ?
    WHERE id = ?
  `).run(
    available_days || null,
    start_time || null,
    end_time || null,
    consultation_duration_mins || null,
    buffer_mins ?? null,
    is_active !== undefined ? (is_active ? 1 : 0) : null,
    hospital_id !== undefined ? hospital_id : null,
    department_id !== undefined ? department_id : null,
    nextOnline,
    nextWalkin,
    nextReferral,
    req.params.id
  );

  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'DOCTOR_SCHEDULE_UPDATED', entityType: 'doctor_profile', entityId: req.params.id });
  res.json({
    doctor: db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(req.params.id),
    capacity_validation: {
      available_working_minutes: quotaCheck.availableWorkingMinutes,
      max_daily_capacity: quotaCheck.maxDailyCapacity
    }
  });
});

// POST /api/admin/staff/register-patient - Staff-assisted registration
router.post('/staff/register-patient', authorizeRole('staff', 'admin'), async (req, res) => {
  const { name, email, password, phone, date_of_birth, gender, preferred_language, fee_exempt, exemption_reason, deposit_paid } = req.body;
  const result = await registerUser({
    name,
    email,
    password: password || 'CareSync@123',
    role: 'patient',
    phone,
    dateOfBirth: date_of_birth || null,
    gender: gender || null,
    preferredLanguage: preferred_language || 'en',
    feeExempt: Boolean(fee_exempt),
    exemptionReason: exemption_reason || null,
    depositPaid: Boolean(deposit_paid),
    registeredByStaffId: req.user.id
  });
  if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
  res.status(201).json(result);
});

// GET /api/admin/cancellation-requests (Staff / Admin)
router.get('/cancellation-requests', authorizeRole('staff', 'admin'), (_req, res) => {
  const db = getDB();
  const requests = db.prepare(`
    SELECT cr.*, u.name as patient_name, u.patient_uid, a.appointment_date, a.time_slot
    FROM cancellation_requests cr
    JOIN users u ON cr.patient_id = u.id
    JOIN appointments a ON cr.appointment_id = a.id
    ORDER BY cr.created_at DESC
  `).all();
  res.json({ cancellation_requests: requests });
});

// PATCH /api/admin/cancellation-requests/:id (Staff / Admin)
router.patch('/cancellation-requests/:id', authorizeRole('staff', 'admin'), (req, res) => {
  const { decision, notes } = req.body;
  const outcome = reviewExceptionalCancellation({
    requestId: Number(req.params.id),
    staffUserId: req.user.id,
    staffRole: req.user.role,
    decision,
    notes,
    ipAddress: req.ip
  });
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.json(outcome);
});

// POST /api/admin/patients/:id/override-restriction (Staff / Admin)
router.post('/patients/:id/override-restriction', authorizeRole('staff', 'admin'), (req, res) => {
  const outcome = overridePatientRestriction({
    patientId: Number(req.params.id),
    staffUserId: req.user.id,
    staffRole: req.user.role,
    reason: req.body.reason,
    ipAddress: req.ip
  });
  if (outcome.error) return res.status(outcome.statusCode || 400).json({ error: outcome.error });
  res.json(outcome);
});

// GET & PUT /api/admin/settings (Admin)
router.get('/settings', authorizeRole('admin', 'staff'), (_req, res) => {
  res.json({ settings: getAllSettings() });
});

router.put('/settings', authorizeRole('admin'), (req, res) => {
  const updates = req.body || {};
  for (const [k, v] of Object.entries(updates)) {
    updateSetting(k, v);
  }
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'SETTINGS_UPDATED', entityType: 'hospital_settings', details: updates });
  res.json({ settings: getAllSettings() });
});

// GET /api/admin/analytics (Admin / Staff)
router.get('/analytics', authorizeRole('admin', 'staff'), (_req, res) => {
  res.json(getHospitalAnalytics());
});

// GET /api/admin/audit-logs (Admin)
router.get('/audit-logs', authorizeRole('admin'), (_req, res) => {
  const db = getDB();
  const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200').all();
  res.json({ audit_logs: logs });
});

// POST /api/admin/jobs/run - Execute due persistent background jobs
router.post('/jobs/run', authorizeRole('admin', 'staff'), async (req, res) => {
  const processed = await processDueJobs(req.body?.reference_now || null);
  res.json({ processed_jobs: processed });
});

module.exports = router;
