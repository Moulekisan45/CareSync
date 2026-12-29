const express = require('express');
const { getDB } = require('../db/database');
const { authenticateToken, authorizeRole, hasHospitalAccess, requireAccess } = require('../middleware/auth');
const { recordAppointmentStatusHistory } = require('../services/schedulingService');
const { nowIso } = require('../utils/time');

const router = express.Router();

function activeProfile(db, user) {
  // Older doctor accounts store the hospital only on the clinical profile.
  return db.prepare(`SELECT id, hospital_id FROM doctor_profiles
    WHERE user_id = ? AND is_active = 1 AND hospital_id = COALESCE(?, hospital_id)`)
    .get(user.id, user.hospital_id);
}

// POST /api/prescriptions - Create prescription (Doctor only)
router.post('/', authenticateToken, authorizeRole('doctor'), (req, res) => {
  const { appointment_id, diagnosis, medicines, notes } = req.body;

  if (!appointment_id || !diagnosis || !medicines) {
    return res.status(400).json({ error: 'appointment_id, diagnosis, and medicines are required.' });
  }

  const db = getDB();

  // Verify the appointment belongs to this doctor
  const profile = activeProfile(db, req.user);
  const appointment = profile && db.prepare(
    'SELECT id, status FROM appointments WHERE id = ? AND doctor_id = ? AND hospital_id = ?'
  ).get(appointment_id, profile.id, profile.hospital_id);

  if (!appointment) {
    return res.status(404).json({ error: 'Appointment not found or access denied.' });
  }
  if (!['pending', 'confirmed', 'checked_in', 'in_consultation', 'completed'].includes(appointment.status)) {
    return res.status(409).json({ error: 'A prescription cannot be added to this appointment status.' });
  }

  // Check if prescription already exists
  const existing = db.prepare('SELECT id FROM prescriptions WHERE appointment_id = ?').get(appointment_id);
  if (existing) {
    return res.status(409).json({ error: 'Prescription already exists for this appointment.' });
  }

  const result = db.transaction(() => {
    const saved = db.prepare(
      'INSERT INTO prescriptions (appointment_id, diagnosis, medicines, notes) VALUES (?, ?, ?, ?)'
    ).run(appointment_id, diagnosis, medicines, notes || null);
    if(req.body.items!==undefined)require('../services/pharmacy').attach(req.user,Number(appointment_id),saved.lastInsertRowid,req.body.items);
    const queued = db.prepare('SELECT 1 FROM opd_queue WHERE appointment_id = ?').get(appointment_id);
    const completed = !queued && appointment.status !== 'completed';
    if (completed) {
      db.prepare("UPDATE appointments SET status = 'completed', actual_end_at = ? WHERE id = ?").run(nowIso(), appointment_id);
      recordAppointmentStatusHistory(db, appointment.id, appointment.status, 'completed', req.user.id, 'Prescription saved');
    }
    return { saved, completed };
  })();

  res.status(201).json({
    message: result.completed ? 'Prescription created and appointment marked as completed.' : 'Prescription created.',
    prescription: { id: result.saved.lastInsertRowid, appointment_id, diagnosis, medicines, notes }
  });
});

// GET /api/prescriptions - Get prescriptions for the logged-in user
router.get('/', authenticateToken, (req, res) => {
  const db = getDB();
  let prescriptions;

  if (req.user.role === 'patient') {
    prescriptions = db.prepare(`
      SELECT p.*, a.appointment_date, a.time_slot, a.symptoms,
             u.name as doctor_name, dp.specialization
      FROM prescriptions p
      JOIN appointments a ON p.appointment_id = a.id
      JOIN doctor_profiles dp ON a.doctor_id = dp.id
      JOIN users u ON dp.user_id = u.id
      WHERE a.patient_id = ?
      ORDER BY p.created_at DESC
    `).all(req.user.id);
  } else if (req.user.role === 'doctor') {
    const profile = activeProfile(db, req.user);
    if (!profile) return res.status(404).json({ error: 'Doctor profile not found.' });
    prescriptions = db.prepare(`
      SELECT p.*, a.appointment_date, a.time_slot, a.symptoms,
             u.name as patient_name
      FROM prescriptions p
      JOIN appointments a ON p.appointment_id = a.id
      JOIN users u ON a.patient_id = u.id
      WHERE a.doctor_id = ? AND a.hospital_id = ?
      ORDER BY p.created_at DESC
    `).all(profile.id, profile.hospital_id);
  } else {
    const hospitalScope = req.user.hospital_id ?? null;
    requireAccess(hasHospitalAccess(req.user, hospitalScope));
    prescriptions = db.prepare(`
      SELECT p.appointment_id, a.appointment_date, a.hospital_id
      FROM prescriptions p JOIN appointments a ON p.appointment_id = a.id
      WHERE (? IS NULL OR a.hospital_id = ?)
      ORDER BY p.created_at DESC
      LIMIT 200
    `).all(hospitalScope, hospitalScope);
  }

  if(['patient','doctor'].includes(req.user.role)){
    const history=db.prepare('SELECT version,reason,correction,at,author FROM prescription_amendments WHERE rx=? ORDER BY version DESC');
    for(const rx of prescriptions)rx.amendments=history.all(rx.id);
  }
  res.json({ prescriptions });
});

module.exports = router;
