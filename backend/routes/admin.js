const express = require('express');
const { randomBytes } = require('node:crypto');
const { asyncRoute, HttpError } = require('../middleware/errors');
const { getDB } = require('../db/database');
const { getAllSettings, updateSetting } = require('../config/hospital');
const { authenticateToken, authorizeRole, hasHospitalAccess, requireAccess, resolveScopedHospitalId } = require('../middleware/auth');
const { registerUser } = require('../services/registrationService');
const { reviewExceptionalCancellation, overridePatientRestriction } = require('../services/cancellationService');
const { getHospitalAnalytics } = require('../services/analyticsService');
const { validateSchedule, assertDoctorScheduleSafe, assertNoUpcomingAppointments } = require('../services/scheduleProtection');
const { logAudit } = require('../services/auditService');
const { processDueJobs } = require('../services/jobProcessor');
const { nowIso, isCalendarDate } = require('../utils/time');

const router = express.Router();

// All admin/staff routes require authentication
router.use(authenticateToken);

function requireGlobalAdmin(req, _res, next) {
  requireAccess(req.user.role === 'admin' && req.user.hospital_id == null);
  next();
}

function accountAssignment(db, actor, hospital, department) {
  const hospitalId = hospital == null ? actor.hospital_id : Number(hospital);
  const departmentId = Number(department);
  requireAccess(hasHospitalAccess(actor, hospitalId));
  if (!Number.isSafeInteger(hospitalId) || !Number.isSafeInteger(departmentId) || !db.prepare(`
    SELECT 1 FROM hospital_departments hd JOIN hospitals h ON h.id = hd.hospital_id
    WHERE h.id = ? AND hd.department_id = ? AND h.is_active = 1 AND hd.is_active = 1
  `).get(hospitalId, departmentId)) throw new HttpError(400, 'Choose an active department at the assigned hospital.');
  return { hospitalId, departmentId };
}

function validateInitialPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || Buffer.byteLength(password) > 72) {
    throw new HttpError(400, 'Use an initial password of at least 12 characters and at most 72 bytes.');
  }
}

// POST /api/admin/departments (Admin)
router.post('/departments', requireGlobalAdmin, (req, res) => {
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
      throw new HttpError(409, 'Department code or name already exists.');
    }
    throw err;
  }
});

router.patch('/departments/:id', requireGlobalAdmin, (req, res) => {
  const { name, description } = req.body;
  if (typeof name !== 'string' || !name.trim() || (description != null && typeof description !== 'string')) {
    throw new HttpError(400, 'Department name is required.');
  }
  const db = getDB();
  const id = Number(req.params.id);
  if (!db.prepare('SELECT id FROM departments WHERE id = ?').get(id)) throw new HttpError(404, 'Department not found.');
  if (db.prepare('SELECT id FROM departments WHERE name = ? AND id <> ?').get(name.trim(), id)) {
    throw new HttpError(409, 'Department name already exists.');
  }
  db.prepare('UPDATE departments SET name = ?, description = COALESCE(?, description) WHERE id = ?')
    .run(name.trim(), description ?? null, id);
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'DEPARTMENT_UPDATED', entityType: 'department', entityId: id });
  res.json({ department: db.prepare('SELECT * FROM departments WHERE id = ?').get(id) });
});

// POST /api/admin/holidays (Admin / Staff)
router.post('/holidays', authorizeRole('admin', 'staff'), (req, res) => {
  const { holiday_date, title, department_id = null, hospital_id = null } = req.body;
  if (!isCalendarDate(holiday_date) || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'A valid holiday date and title are required.' });
  }
  const effectiveHospitalId = resolveScopedHospitalId(req.user, hospital_id ?? null);
  const db = getDB();
  if (effectiveHospitalId != null && !db.prepare('SELECT id FROM hospitals WHERE id = ?').get(effectiveHospitalId)) {
    throw new HttpError(404, 'Hospital not found.');
  }
  if (department_id != null && !db.prepare('SELECT id FROM departments WHERE id = ?').get(department_id)) {
    throw new HttpError(404, 'Department not found.');
  }
  const r = db.transaction(() => {
    assertNoUpcomingAppointments(db, { hospital: effectiveHospitalId, department: department_id, date: holiday_date });
    return db.prepare(`
    INSERT INTO hospital_holidays (holiday_date, title, department_id, hospital_id, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    `).run(holiday_date, title.trim(), department_id, effectiveHospitalId, req.user.id, nowIso());
  })();
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'HOLIDAY_ADDED', entityType: 'holiday', entityId: r.lastInsertRowid, details: { holiday_date, title, hospital_id: effectiveHospitalId } });
  res.status(201).json({ holiday: db.prepare('SELECT * FROM hospital_holidays WHERE id = ?').get(r.lastInsertRowid) });
});

router.delete('/holidays/:id', authorizeRole('admin'), (req, res) => {
  const db = getDB();
  const holiday = db.prepare('SELECT * FROM hospital_holidays WHERE id = ?').get(req.params.id);
  if (!holiday) throw new HttpError(404, 'Holiday not found.');
  requireAccess(hasHospitalAccess(req.user, holiday.hospital_id));
  db.prepare('DELETE FROM hospital_holidays WHERE id = ?').run(holiday.id);
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'HOLIDAY_REMOVED', entityType: 'holiday', entityId: holiday.id });
  res.json({ message: 'Holiday removed.' });
});

router.get('/holidays', authorizeRole('admin', 'staff', 'doctor', 'patient'), (req, res) => {
  const db = getDB();
  const scope = ['staff', 'admin'].includes(req.user.role) ? req.user.hospital_id : null;
  res.json({ holidays: db.prepare(`
    SELECT * FROM hospital_holidays
    WHERE hospital_id IS NULL OR ? IS NULL OR hospital_id = ? ORDER BY holiday_date ASC
  `).all(scope, scope) });
});

// POST /api/admin/users (Admin provisions staff or admin accounts)
router.post('/users', authorizeRole('admin'), asyncRoute(async (req, res) => {
  const { name,email,password,role,phone,hospital_id=null,department_id,specialty=null,verifier=false }=req.body;
  if (specialty!==null && (role!=='staff'||!['pharmacist','laboratory'].includes(specialty)) ||
      typeof verifier!=='boolean' || (verifier && specialty!=='laboratory')) throw new HttpError(400,'Invalid staff permission.');
  if(specialty) validateInitialPassword(password);
  if (!['staff', 'admin'].includes(role)) {
    return res.status(400).json({ error: "role must be 'staff' or 'admin'." });
  }
  if (role === 'admin') requireAccess(req.user.hospital_id == null);
  validateInitialPassword(password);
  const { hospitalId, departmentId } = role === 'staff'
    ? accountAssignment(getDB(), req.user, hospital_id, department_id)
    : { hospitalId: hospital_id == null ? null : Number(hospital_id), departmentId: null };
  if (role === 'admin' && hospitalId != null && !getDB().prepare('SELECT id FROM hospitals WHERE id = ?').get(hospitalId)) {
    throw new HttpError(404, 'Hospital not found.');
  }
  const result = await registerUser({
    name,
    email,
    password,
    role, specialty, verifier,
    hospitalId,
    departmentId,
    allowPrivileged: true,
    phone
  });
  if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'PRIVILEGED_USER_CREATED', entityType: 'user', entityId: result.user.id, details: { role, hospital_id } });
  res.status(201).json({ user: result.user });
}));

router.get('/users', authorizeRole('admin'), (req, res) => {
  const hospital = resolveScopedHospitalId(req.user, req.query.hospital_id ?? null);
  res.json({ users: getDB().prepare(`
    SELECT u.id, u.name, u.email, u.role, u.is_active, u.hospital_id,
           (SELECT specialty FROM care_staff WHERE user_id=u.id) specialty,
           (SELECT verifier FROM care_staff WHERE user_id=u.id) verifier,
      COALESCE(dp.department_id, u.department_id) AS department_id, dp.id AS doctor_id,
      h.name AS hospital_name, d.name AS department_name
    FROM users u LEFT JOIN doctor_profiles dp ON u.id = dp.user_id
    LEFT JOIN hospitals h ON h.id = u.hospital_id
    LEFT JOIN departments d ON d.id = COALESCE(dp.department_id, u.department_id)
    WHERE u.role IN ('staff','doctor') AND (? IS NULL OR u.hospital_id = ?) ORDER BY u.name
  `).all(hospital, hospital) });
});

router.patch('/users/:id', authorizeRole('admin'), (req, res) => {
  const db = getDB();
  const account = db.prepare("SELECT id, role, hospital_id, department_id, is_active FROM users WHERE id = ? AND role IN ('staff','doctor')").get(req.params.id);
  if (!account) throw new HttpError(404, 'Staff or doctor account not found.');
  requireAccess(hasHospitalAccess(req.user, account.hospital_id));
  const { is_active, hospital_id, department_id } = req.body;
  if (is_active !== undefined && typeof is_active !== 'boolean') throw new HttpError(400, 'Account status must be true or false.');
  const assignment = hospital_id !== undefined || department_id !== undefined
    ? accountAssignment(db, req.user, hospital_id ?? account.hospital_id, department_id ?? account.department_id)
    : { hospitalId: account.hospital_id, departmentId: account.department_id };
  const active = is_active === undefined ? account.is_active : Number(is_active);
  db.transaction(() => {
    const specialist=db.prepare('SELECT * FROM care_staff WHERE user_id=?').get(account.id);
    if (specialist && assignment.hospitalId!==account.hospital_id) throw new HttpError(409,'Deactivate and provision a separate hospital account.');
    if (req.body.verifier!==undefined) {
      if (specialist?.specialty!=='laboratory'||typeof req.body.verifier!=='boolean') throw new HttpError(400,'Laboratory account required.');
      db.prepare('UPDATE care_staff SET verifier=? WHERE user_id=?').run(Number(req.body.verifier),account.id);
      db.prepare('UPDATE users SET session_version=session_version+1 WHERE id=?').run(account.id);
      db.prepare("INSERT INTO care_events(hospital,actor,action,resource) VALUES(?,?,?,?)").run(account.hospital_id,req.user.id,req.body.verifier?'verification granted':'verification revoked',account.id);
    }
    if (account.role === 'doctor') {
      const doctor = db.prepare('SELECT * FROM doctor_profiles WHERE user_id = ?').get(account.id);
      if (!doctor) throw new HttpError(404, 'Doctor profile not found.');
      requireAccess(hasHospitalAccess(req.user, doctor.hospital_id));
      const next = { ...doctor, hospital_id: assignment.hospitalId, department_id: assignment.departmentId, is_active: is_active === undefined ? doctor.is_active : active };
      assertDoctorScheduleSafe(db, doctor, next);
      db.prepare('UPDATE doctor_profiles SET hospital_id = ?, department_id = ?, is_active = ? WHERE id = ?')
        .run(next.hospital_id, next.department_id, next.is_active, doctor.id);
    }
    db.prepare(`
      UPDATE users SET hospital_id = ?, department_id = ?, is_active = ?,
        session_version = session_version + CASE WHEN is_active = 1 AND ? = 0 THEN 1 ELSE 0 END
      WHERE id = ?
    `).run(assignment.hospitalId, assignment.departmentId, active, active, account.id);
  })();
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'ACCOUNT_UPDATED', entityType: 'user', entityId: account.id,
    details: { hospitalId: assignment.hospitalId, departmentId: assignment.departmentId, active } });
  res.json({ message: 'Account updated.' });
});

// POST /api/admin/doctors (Admin creates doctor account + schedule)
router.post('/doctors', authorizeRole('admin'), asyncRoute(async (req, res) => {
  const {
    name, email, password, phone, specialization, hospital_id, department_id,
    experience_years, consultation_fee, available_days = 'Mon,Tue,Wed,Thu,Fri',
    start_time = '09:00', end_time = '17:00', consultation_duration_mins = 30,
    online_quota = null, walkin_quota = null, referral_quota = null, bio
  } = req.body;

  const { hospitalId: effectiveHospitalId, departmentId } = accountAssignment(getDB(), req.user, hospital_id, department_id);
  validateInitialPassword(password);
  validateSchedule({
    available_days, start_time, end_time, consultation_duration_mins, online_quota, walkin_quota, referral_quota
  }, []);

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
      department_id: departmentId,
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
  res.status(201).json({ user: result.user, doctor_id: getDB().prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(result.user.id).id });
}));

// PATCH /api/admin/doctors/:id/schedule (Admin / Staff)
router.patch('/doctors/:id/schedule', authorizeRole('admin', 'staff'), (req, res) => {
  const {
    available_days, start_time, end_time, consultation_duration_mins, buffer_mins, is_active,
    hospital_id, department_id, online_quota, walkin_quota, referral_quota
  } = req.body;
  const db = getDB();
  const doc = db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(req.params.id);
  if (!doc) return res.status(404).json({ error: 'Doctor profile not found.' });

  requireAccess(hasHospitalAccess(req.user, doc.hospital_id));
  if (hospital_id != null) {
    requireAccess(hasHospitalAccess(req.user, Number(hospital_id)));
  }

  if (is_active !== undefined && typeof is_active !== 'boolean') throw new HttpError(400, 'Schedule status must be true or false.');
  const assignment = hospital_id != null || department_id != null
    ? accountAssignment(db, req.user, hospital_id ?? doc.hospital_id, department_id ?? doc.department_id)
    : { hospitalId: doc.hospital_id, departmentId: doc.department_id };
  const profile = {
    ...doc, available_days: available_days ?? doc.available_days, start_time: start_time ?? doc.start_time,
    end_time: end_time ?? doc.end_time, consultation_duration_mins: consultation_duration_mins ?? doc.consultation_duration_mins,
    buffer_mins: buffer_mins ?? doc.buffer_mins, is_active: is_active === undefined ? doc.is_active : Number(is_active),
    hospital_id: assignment.hospitalId, department_id: assignment.departmentId,
    online_quota: online_quota === undefined ? doc.online_quota : online_quota,
    walkin_quota: walkin_quota === undefined ? doc.walkin_quota : walkin_quota,
    referral_quota: referral_quota === undefined ? doc.referral_quota : referral_quota
  };
  if (profile.is_active && !db.prepare('SELECT is_active FROM users WHERE id = ?').get(doc.user_id).is_active) {
    throw new HttpError(409, 'Reactivate the doctor account before opening its schedule.');
  }
  const breaks = db.prepare('SELECT day_of_week, start_time, end_time FROM doctor_breaks WHERE doctor_id = ?').all(doc.id);
  const quotaCheck = validateSchedule(profile, breaks);

  db.transaction(() => {
    assertDoctorScheduleSafe(db, doc, profile);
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
    `).run(profile.available_days, profile.start_time, profile.end_time, profile.consultation_duration_mins,
      profile.buffer_mins, profile.is_active, profile.hospital_id, profile.department_id,
      profile.online_quota, profile.walkin_quota, profile.referral_quota, doc.id);
    db.prepare('UPDATE users SET hospital_id = ?, department_id = ? WHERE id = ?')
      .run(profile.hospital_id, profile.department_id, doc.user_id);
  })();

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
router.post('/staff/register-patient', authorizeRole('staff', 'admin'), asyncRoute(async (req, res) => {
  const { name, email, password, phone, date_of_birth, gender, preferred_language, fee_exempt, exemption_reason, deposit_paid } = req.body;
  const result = await registerUser({
    name,
    email,
    password: password || randomBytes(18).toString('base64url'),
    role: 'patient',
    hospitalId: req.user.hospital_id,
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
}));

// GET /api/admin/cancellation-requests (Staff / Admin)
router.get('/cancellation-requests', authorizeRole('staff', 'admin'), (req, res) => {
  const db = getDB();
  const requests = db.prepare(`
    SELECT cr.*, u.name as patient_name, u.patient_uid, a.appointment_date, a.time_slot
    FROM cancellation_requests cr
    JOIN users u ON cr.patient_id = u.id
    JOIN appointments a ON cr.appointment_id = a.id
    WHERE (? IS NULL OR a.hospital_id = ?)
    ORDER BY cr.created_at DESC
  `).all(req.user.hospital_id, req.user.hospital_id);
  res.json({ cancellation_requests: requests });
});

// PATCH /api/admin/cancellation-requests/:id (Staff / Admin)
router.patch('/cancellation-requests/:id', authorizeRole('staff', 'admin'), (req, res) => {
  const { decision, notes } = req.body;
  const outcome = reviewExceptionalCancellation({
    requestId: Number(req.params.id),
    staff: req.user,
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
    staff: req.user,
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

router.put('/settings', requireGlobalAdmin, (req, res) => {
  const updates = req.body || {};
  for (const [k, v] of Object.entries(updates)) {
    updateSetting(k, v);
  }
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'SETTINGS_UPDATED', entityType: 'hospital_settings', details: updates });
  res.json({ settings: getAllSettings() });
});

// GET /api/admin/analytics (Admin / Staff)
router.get('/analytics', authorizeRole('admin', 'staff'), (req, res) => {
  const date = req.query.date ?? null;
  const hospital = req.query.hospital_id ? Number(req.query.hospital_id) : req.user.hospital_id;
  const department = req.query.department_id ? Number(req.query.department_id) : null;
  if ((date != null && !isCalendarDate(date)) ||
      [hospital, department].some(value => value != null && (!Number.isSafeInteger(value) || value < 1))) {
    throw new HttpError(400, 'Enter valid report filters.');
  }
  resolveScopedHospitalId(req.user, hospital);
  res.json(getHospitalAnalytics(date, hospital, department));
});

// GET /api/admin/audit-logs (Admin)
router.get('/audit-logs', requireGlobalAdmin, (_req, res) => {
  const db = getDB();
  const logs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200').all();
  res.json({ audit_logs: logs });
});

// POST /api/admin/jobs/run - Execute due persistent background jobs
router.post('/jobs/run', requireGlobalAdmin, asyncRoute(async (req, res) => {
  const processed = await processDueJobs(req.body?.reference_now || null);
  res.json({ processed_jobs: processed });
}));

module.exports = router;
