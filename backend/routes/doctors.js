const express = require('express');
const { getDB } = require('../db/database');
const { authenticateToken, authorizeRole, requireDoctorAccess } = require('../middleware/auth');
const { getQueuePause } = require('../services/opdQueueService');
const { getDoctorScheduleForDate } = require('../services/schedulingService');
const { recalculateDelaysForDoctorDate } = require('../services/delayService');
const { calculateDoctorDailyCapacity } = require('../services/hospitalService');
const { validateSchedule, assertDoctorScheduleSafe, validWorkingDays } = require('../services/scheduleProtection');
const { HttpError } = require('../middleware/errors');
const { logAudit } = require('../services/auditService');
const { getHospitalTodayDateStr, isCalendarDate, timeStringToMinutes } = require('../utils/time');
const { specialties, descriptionForSpecialty } = require('../utils/specialties');

const router = express.Router();

// GET /api/doctors
router.get('/', (req, res) => {
  const db = getDB();
  const { specialization, specialty, department_id, hospital_id, date, district, available_time } = req.query;
  const capacityDate = date || getHospitalTodayDateStr();
  const requestedMinute = available_time === undefined ? null : timeStringToMinutes(available_time);
  if (available_time !== undefined && requestedMinute === null) {
    return res.status(400).json({ error: 'Choose a valid appointment time.' });
  }

  let query = `
    SELECT u.name,
           dp.id as profile_id, dp.id, dp.hospital_id, dp.department_id, dp.specialization, dp.experience_years,
           dp.consultation_fee, dp.available_days, dp.start_time, dp.end_time,
           dp.consultation_duration_mins, dp.buffer_mins, dp.is_active, dp.bio,
           dp.online_quota, dp.walkin_quota, dp.referral_quota,
           d.name as department_name, d.code as department_code,
           h.name as hospital_name, h.code as hospital_code, h.type as hospital_type, h.address as hospital_address
    FROM users u
    JOIN doctor_profiles dp ON u.id = dp.user_id
    LEFT JOIN departments d ON dp.department_id = d.id
    LEFT JOIN hospitals h ON dp.hospital_id = h.id
    WHERE u.role = 'doctor' AND u.is_active = 1 AND dp.is_active = 1 AND (h.id IS NULL OR h.is_active = 1)
      AND NOT EXISTS (SELECT 1 FROM hospital_departments hd
        WHERE hd.hospital_id = dp.hospital_id AND hd.department_id = dp.department_id AND hd.is_active = 0)
  `;
  const params = [];

  const cleanSpec = typeof specialization === 'string' ? specialization.trim() : '';
  const exactCare = specialties.find(pair => pair.some(text => text.toLowerCase() === cleanSpec.toLowerCase()));
  if (cleanSpec && !exactCare) {
    const matched = specialties.filter(([name, description]) =>
      `${name} ${description}`.toLowerCase().includes(cleanSpec.toLowerCase()));
    const terms = [cleanSpec, ...matched.map(([name]) => name)];
    query += ` AND (${terms.map(() => "LOWER(u.name) LIKE LOWER(?) OR LOWER(dp.specialization) LIKE LOWER(?) OR LOWER(COALESCE(d.name, '')) LIKE LOWER(?)").join(' OR ')})`;
    for (const term of terms) params.push(`%${term}%`, `%${term}%`, `%${term}%`);
  }
  const selectedName = typeof specialty === 'string' ? specialty.trim() : '';
  if (selectedName) {
    const selected = specialties.find(([name]) => name === selectedName);
    if (!selected) return res.status(400).json({ error: 'Choose a valid specialty.' });
    if (exactCare && selected !== exactCare) return res.json({ doctors: [] });
  }
  const care = selectedName || exactCare?.[0];
  if (care) {
    // Match whole specialty names. Substring searches mix ENT with Dentistry and Urology with Neurology.
    const aliases = {
      Cardiology: ['Cardiologist'], Paediatrics: ['Paediatrician'],
      Orthopaedics: ['Orthopaedic Surgeon'], Dermatology: ['Dermatologist'],
      'Obstetrics and Gynaecology': ['Gynaecology', 'Obstetrics']
    };
    const names = [care, ...(aliases[care] || [])];
    const marks = names.map(() => '?').join(',');
    query += ' AND (dp.specialization COLLATE NOCASE IN (' + marks + ') OR d.name COLLATE NOCASE IN (' + marks + '))';
    params.push(...names, ...names);
  }
  if (typeof district === 'string' && district.trim()) {
    query += ' AND LOWER(h.address) LIKE LOWER(?)';
    params.push(`%${district.trim()}%`);
  }
  if (department_id) {
    query += ' AND dp.department_id = ?';
    params.push(Number(department_id));
  }
  if (hospital_id) {
    query += ' AND dp.hospital_id = ?';
    params.push(Number(hospital_id));
  }

  query += ' ORDER BY dp.experience_years DESC';
  const doctors = db.prepare(query).all(...params).map((doc) => ({
    ...doc,
    queue_paused: Number(Boolean(getQueuePause(db, doc.id, doc.hospital_id, capacityDate))),
    capacity_date: capacityDate,
    capacity: calculateDoctorDailyCapacity(db, doc, capacityDate),
    specialty_description: descriptionForSpecialty(doc.specialization, doc.department_name)
  })).filter(doc => requestedMinute === null || (doc.capacity.remaining.online > 0 &&
    getDoctorScheduleForDate(doc.id, capacityDate).slots?.some(slot =>
      slot.available && timeStringToMinutes(slot.time) === requestedMinute)));
  res.json({ doctors });
});

// GET /api/doctors/:id
router.get('/:id', (req, res) => {
  const db = getDB();
  const capacityDate = req.query.date || getHospitalTodayDateStr();
  const doctor = db.prepare(`
    SELECT u.name,
           dp.id as profile_id, dp.id, dp.hospital_id, dp.department_id, dp.specialization, dp.experience_years,
           dp.consultation_fee, dp.available_days, dp.start_time, dp.end_time,
           dp.consultation_duration_mins, dp.buffer_mins, dp.is_active, dp.queue_paused, dp.bio,
           dp.online_quota, dp.walkin_quota, dp.referral_quota,
           d.name as department_name, d.code as department_code,
           h.name as hospital_name, h.code as hospital_code, h.type as hospital_type
    FROM users u
    JOIN doctor_profiles dp ON u.id = dp.user_id
    LEFT JOIN departments d ON dp.department_id = d.id
    LEFT JOIN hospitals h ON dp.hospital_id = h.id
    WHERE dp.id = ? AND u.role = 'doctor'
  `).get(req.params.id);

  if (!doctor) return res.status(404).json({ error: 'Doctor not found.' });

  doctor.breaks = db.prepare('SELECT * FROM doctor_breaks WHERE doctor_id = ?').all(doctor.profile_id);
  doctor.queue_paused = Number(Boolean(getQueuePause(db, doctor.id, doctor.hospital_id, capacityDate)));
  doctor.capacity_date = capacityDate;
  doctor.capacity = calculateDoctorDailyCapacity(db, doctor, capacityDate);
  res.json({ doctor });
});

// GET /api/doctors/:id/slots?date=YYYY-MM-DD
router.get('/:id/slots', (req, res) => {
  const { date } = req.query;
  if (!isCalendarDate(date)) {
    return res.status(400).json({ error: 'Date query parameter is required (YYYY-MM-DD).' });
  }
  const schedule = getDoctorScheduleForDate(req.params.id, date);
  if (schedule.error) return res.status(schedule.status || 404).json({ error: schedule.error });
  res.json(schedule);
});

// POST /api/doctors/:id/breaks - Add break window
router.post('/:id/breaks', authenticateToken, authorizeRole('doctor', 'staff', 'admin'), (req, res, next) => {
  try {
    const { day_of_week = 'ALL', start_time, end_time, label = 'Break' } = req.body;
    const start = timeStringToMinutes(start_time);
    const end = timeStringToMinutes(end_time);
    if (start == null || end == null || end <= start ||
      (day_of_week !== 'ALL' && !validWorkingDays(day_of_week)) ||
      typeof label !== 'string' || label.length > 100) throw new HttpError(400, 'Choose valid break hours and working days.');
    const db = getDB();
    requireDoctorAccess(db, req.user, Number(req.params.id));

    const r = db.transaction(() => {
      const doctor = db.prepare('SELECT * FROM doctor_profiles WHERE id = ?').get(req.params.id);
      const addedBreak = { day_of_week, start_time, end_time };
      const breaks = [...db.prepare('SELECT * FROM doctor_breaks WHERE doctor_id = ?').all(doctor.id), addedBreak];
      validateSchedule(doctor, breaks);
      assertDoctorScheduleSafe(db, doctor, doctor, { addedBreak });
      return db.prepare(`
      INSERT INTO doctor_breaks (doctor_id, day_of_week, start_time, end_time, label)
      VALUES (?, ?, ?, ?, ?)
      `).run(doctor.id, day_of_week, start_time, end_time, label);
    })();
    logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'DOCTOR_BREAK_ADDED', entityType: 'doctor_break', entityId: r.lastInsertRowid });

    res.status(201).json({ break: db.prepare('SELECT * FROM doctor_breaks WHERE id = ?').get(r.lastInsertRowid) });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id/breaks/:breakId', authenticateToken, authorizeRole('admin', 'staff', 'doctor'), (req, res) => {
  const db = getDB();
  const doctor = requireDoctorAccess(db, req.user, Number(req.params.id));
  if (!db.prepare('DELETE FROM doctor_breaks WHERE id = ? AND doctor_id = ?').run(req.params.breakId, doctor.id).changes) {
    throw new HttpError(404, 'Break not found.');
  }
  logAudit({ actorUserId: req.user.id, actorRole: req.user.role, action: 'DOCTOR_BREAK_REMOVED', entityType: 'doctor_break', entityId: req.params.breakId });
  res.json({ message: 'Break removed.' });
});

// POST /api/doctors/:id/recalculate-delays
router.post('/:id/recalculate-delays', authenticateToken, authorizeRole('doctor', 'staff', 'admin'), (req, res, next) => {
  try {
    const { date, actual_finish_minute } = req.body;
    if (!isCalendarDate(date) || (actual_finish_minute != null &&
        (!Number.isInteger(actual_finish_minute) || actual_finish_minute < 0 || actual_finish_minute >= 1440))) {
      return res.status(400).json({ error: 'Enter a valid date and estimated finish time.' });
    }
    requireDoctorAccess(getDB(), req.user, Number(req.params.id));
    const result = recalculateDelaysForDoctorDate(Number(req.params.id), date, actual_finish_minute ?? null, req.user.hospital_id);
    if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
