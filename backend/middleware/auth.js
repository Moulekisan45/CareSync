const { randomBytes } = require('node:crypto');
const jwt = require('jsonwebtoken');
const { getDB } = require('../db/database');
const { HttpError } = require('./errors');

function resolveJwtSecret() {
  const secret = process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' &&
      (!secret || Buffer.byteLength(secret) < 32 || new Set(secret).size < 12 ||
       /(?:change[-_ ]?(?:me|in[-_ ]?prod)|caresync.*secret|example|placeholder)/i.test(secret))) {
    throw new Error('Production requires a strong, unique JWT_SECRET of at least 32 bytes.');
  }
  return secret || randomBytes(32).toString('hex');
}

const JWT_SECRET = resolveJwtSecret();

function readIdentity(req) {
  const match = /^Bearer ([^\s]+)$/i.exec(req.headers.authorization || '');
  if (!match) return null;
  let claims;
  try {
    claims = jwt.verify(match[1], JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  if (!claims || !Number.isSafeInteger(claims.id) || !Number.isFinite(claims.exp)) return null;
  const version = claims.session_version ?? 0;
  if (!Number.isSafeInteger(version)) return null;
  return getDB().prepare(`
    SELECT id, name, email, COALESCE(c.specialty,role) role, hospital_id, department_id,c.verifier
    FROM users LEFT JOIN care_staff c ON c.user_id=users.id AND users.role='staff' WHERE id = ? AND is_active = 1 AND session_version = ?
  `).get(claims.id, version);
}

function authenticateToken(req, res, next) {
  req.user = readIdentity(req);
  if (!req.user) return res.status(401).json({ error: 'A valid access token is required.' });
  if (['staff','pharmacist','laboratory'].includes(req.user.role) && req.user.hospital_id == null) {
    return res.status(403).json({ error: 'Staff must be assigned to a hospital.' });
  }
  if (['pharmacist','laboratory'].includes(req.user.role) &&
      !['/api/auth','/api/care'].includes(req.baseUrl)) return res.status(403).json({error:'Access denied.'});
  return next();
}

function authorizeRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Access denied. Insufficient permissions.' });
    }
    return next();
  };
}

function optionalAuth(req, _res, next) {
  req.user = readIdentity(req);
  return next();
}

function hasHospitalAccess(user, hospitalId) {
  if (user.role === 'admin' && user.hospital_id == null) return true;
  return ['staff', 'admin'].includes(user.role) && user.hospital_id != null && user.hospital_id === hospitalId;
}

function requireAccess(allowed) {
  if (!allowed) throw new HttpError(403, 'Access denied.');
}

function resolveScopedHospitalId(user, requestedHospitalId = null) {
  let targetHospitalId;
  if (requestedHospitalId != null && requestedHospitalId !== '') {
    targetHospitalId = Number(requestedHospitalId);
    if (!Number.isSafeInteger(targetHospitalId) || targetHospitalId < 1) {
      throw new HttpError(400, 'Invalid hospital_id parameter.');
    }
  } else {
    targetHospitalId = user.hospital_id ?? null;
  }
  requireAccess(hasHospitalAccess(user, targetHospitalId));
  return targetHospitalId;
}

function requireHospitalParam(param = 'id') {
  return (req, _res, next) => {
    const hospitalId = Number(req.params[param]);
    if (!Number.isSafeInteger(hospitalId) || hospitalId < 1) {
      throw new HttpError(400, 'Invalid hospital id.');
    }
    requireAccess(hasHospitalAccess(req.user, hospitalId));
    next();
  };
}

function hasAppointmentAccess(user, appointment) {
  if (user.role === 'patient') return appointment.patient_id === user.id;
  if (user.role === 'doctor') {
    const doctor = getDB().prepare('SELECT user_id FROM doctor_profiles WHERE id = ?').get(appointment.doctor_id);
    return doctor?.user_id === user.id;
  }
  return hasHospitalAccess(user, appointment.hospital_id);
}

function requireDoctorAccess(db, user, doctorId) {
  const doctor = db.prepare('SELECT id, user_id, hospital_id, department_id FROM doctor_profiles WHERE id = ?').get(doctorId);
  if (!doctor) throw new HttpError(404, 'Doctor not found.');
  requireAccess(user.role === 'doctor' ? doctor.user_id === user.id : hasHospitalAccess(user, doctor.hospital_id));
  return doctor;
}

function requirePatientFamilyMember(db, patientId, familyMemberId) {
  if (!db.prepare("SELECT id FROM users WHERE id = ? AND role = 'patient'").get(patientId)) {
    throw new HttpError(404, 'Patient not found.');
  }
  if (familyMemberId != null) {
    requireAccess(Boolean(db.prepare('SELECT id FROM family_members WHERE id = ? AND primary_user_id = ?')
      .get(familyMemberId, patientId)));
  }
}

module.exports = {
  readIdentity,
  authenticateToken, authorizeRole, optionalAuth, JWT_SECRET,
  hasHospitalAccess, hasAppointmentAccess, requireAccess,
  resolveScopedHospitalId, requireHospitalParam, requireDoctorAccess, requirePatientFamilyMember
};
