const express = require('express');
const { authenticateToken, authorizeRole, hasHospitalAccess, requireAccess, requireHospitalParam } = require('../middleware/auth');
const {
  listHospitals,
  getHospitalById,
  createHospital,
  updateHospital,
  listHospitalDepartments,
  assignDepartmentToHospital
} = require('../services/hospitalService');
const { logAudit } = require('../services/auditService');
const { getDB } = require('../db/database');
const { assertNoUpcomingAppointments, assertHospitalScheduleSafe, validWorkingDays } = require('../services/scheduleProtection');

const router = express.Router();

// GET /api/hospitals - List hospitals (optional ?active=true&type=DISTRICT_HOSPITAL|MEDICAL_COLLEGE)
router.get('/', (req, res) => {
  const activeOnly = req.query.active === 'true' || req.query.active === '1';
  const type = req.query.type || null;
  res.json({ hospitals: listHospitals({ activeOnly, type }) });
});

// GET /api/hospitals/:id - Get hospital details + active departments
router.get('/:id', (req, res) => {
  const hospital = getHospitalById(Number(req.params.id));
  if (!hospital) return res.status(404).json({ error: 'Hospital not found.' });
  const departments = listHospitalDepartments(hospital.id, { activeOnly: true });
  res.json({ hospital, departments });
});

// GET /api/hospitals/:id/departments - List departments offered at a hospital
router.get('/:id/departments', (req, res) => {
  const hospital = getHospitalById(Number(req.params.id));
  if (!hospital) return res.status(404).json({ error: 'Hospital not found.' });
  const activeOnly = req.query.include_inactive !== 'true';
  const departments = listHospitalDepartments(hospital.id, { activeOnly });
  res.json({ hospital_id: hospital.id, departments });
});

// POST /api/hospitals - Create hospital (Admin only)
router.post('/', authenticateToken, authorizeRole('admin'), (req, res) => {
  requireAccess(hasHospitalAccess(req.user, null));
  if (req.body.operating_days !== undefined && !validWorkingDays(req.body.operating_days)) {
    return res.status(400).json({ error: 'Choose valid hospital operating days.' });
  }
  const result = createHospital(req.body || {});
  if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
  logAudit({
    actorUserId: req.user.id,
    actorRole: req.user.role,
    action: 'HOSPITAL_CREATED',
    entityType: 'hospital',
    entityId: result.hospital.id,
    details: { code: result.hospital.code, type: result.hospital.type }
  });
  res.status(201).json(result);
});

// PATCH /api/hospitals/:id - Update hospital or toggle active status (Admin only)
router.patch('/:id', authenticateToken, authorizeRole('admin'), requireHospitalParam('id'), (req, res) => {
  const hospitalId = Number(req.params.id);
  const db = getDB();
  const result = db.transaction(() => {
    const previous = getHospitalById(hospitalId);
    const updated = updateHospital(hospitalId, req.body || {});
    if (!updated.error) assertHospitalScheduleSafe(db, previous, updated.hospital);
    return updated;
  })();
  if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
  logAudit({
    actorUserId: req.user.id,
    actorRole: req.user.role,
    action: 'HOSPITAL_UPDATED',
    entityType: 'hospital',
    entityId: hospitalId
  });
  res.json(result);
});

// POST /api/hospitals/:id/departments - Assign or toggle department for a hospital (Admin / scoped Staff)
router.post('/:id/departments', authenticateToken, authorizeRole('admin', 'staff'), requireHospitalParam('id'), (req, res) => {
  const hospitalId = Number(req.params.id);
  const { department_id, is_active = true } = req.body || {};
  if (!department_id) {
    return res.status(400).json({ error: 'department_id is required.' });
  }
  if (typeof is_active !== 'boolean') return res.status(400).json({ error: 'Department status must be true or false.' });
  const db = getDB();
  const result = db.transaction(() => {
    if (is_active === false) assertNoUpcomingAppointments(db, { hospital: hospitalId, department: Number(department_id) });
    return assignDepartmentToHospital(hospitalId, Number(department_id), Boolean(is_active));
  })();
  if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
  logAudit({
    actorUserId: req.user.id,
    actorRole: req.user.role,
    action: 'HOSPITAL_DEPARTMENT_UPDATED',
    entityType: 'hospital_department',
    entityId: `${hospitalId}:${department_id}`,
    details: { is_active: Boolean(is_active) }
  });
  res.status(201).json(result);
});

module.exports = router;
