const { getDB } = require('../db/database');
const { getNumericSetting } = require('../config/hospital');
const {
  timeStringToMinutes,
  minutesToTime12,
  getDayAbbrev,
  intervalsOverlap,
  nowIso
} = require('../utils/time');

const VALID_HOSPITAL_TYPES = ['DISTRICT_HOSPITAL', 'MEDICAL_COLLEGE'];

function mergeIntervals(intervals) {
  if (!intervals.length) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], curr[1]);
    } else {
      merged.push([...curr]);
    }
  }
  return merged;
}

function listHospitals({ activeOnly = false, type = null } = {}) {
  const db = getDB();
  let sql = 'SELECT * FROM hospitals WHERE 1=1';
  const params = [];
  if (activeOnly) {
    sql += ' AND is_active = 1';
  }
  if (type) {
    sql += ' AND type = ?';
    params.push(type);
  }
  sql += ' ORDER BY name ASC';
  return db.prepare(sql).all(...params);
}

function getHospitalById(hospitalId) {
  const db = getDB();
  return db.prepare('SELECT * FROM hospitals WHERE id = ?').get(hospitalId);
}

function createHospital({
  code,
  name,
  type = 'DISTRICT_HOSPITAL',
  address,
  contact_phone = null,
  contact_email = null,
  open_time = '08:00',
  close_time = '17:00',
  operating_days = 'Mon,Tue,Wed,Thu,Fri,Sat',
  is_active = true
}) {
  if (!code || !name || !address) {
    return { error: 'code, name, and address are required.', statusCode: 400 };
  }
  if (!VALID_HOSPITAL_TYPES.includes(type)) {
    return { error: `type must be one of: ${VALID_HOSPITAL_TYPES.join(', ')}`, statusCode: 400 };
  }
  const openMin = timeStringToMinutes(open_time);
  const closeMin = timeStringToMinutes(close_time);
  if (openMin === null || closeMin === null || closeMin <= openMin) {
    return { error: 'Valid open_time and close_time (close_time > open_time) are required.', statusCode: 400 };
  }

  const db = getDB();
  try {
    const res = db.prepare(`
      INSERT INTO hospitals (
        code, name, type, address, contact_phone, contact_email,
        open_time, close_time, operating_days, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(code).trim().toUpperCase(),
      String(name).trim(),
      type,
      String(address).trim(),
      contact_phone ? String(contact_phone).trim() : null,
      contact_email ? String(contact_email).trim() : null,
      open_time,
      close_time,
      operating_days,
      is_active ? 1 : 0,
      nowIso(),
      nowIso()
    );
    return { hospital: getHospitalById(res.lastInsertRowid) };
  } catch (err) {
    if (err.message && err.message.includes('UNIQUE constraint failed')) {
      return { error: 'Hospital code already exists.', statusCode: 409 };
    }
    throw err;
  }
}

function updateHospital(hospitalId, updates = {}) {
  const db = getDB();
  const existing = getHospitalById(hospitalId);
  if (!existing) return { error: 'Hospital not found.', statusCode: 404 };

  if (updates.type && !VALID_HOSPITAL_TYPES.includes(updates.type)) {
    return { error: `type must be one of: ${VALID_HOSPITAL_TYPES.join(', ')}`, statusCode: 400 };
  }

  const nextOpen = updates.open_time ?? existing.open_time;
  const nextClose = updates.close_time ?? existing.close_time;
  const openMin = timeStringToMinutes(nextOpen);
  const closeMin = timeStringToMinutes(nextClose);
  if (openMin === null || closeMin === null || closeMin <= openMin) {
    return { error: 'close_time must be after open_time.', statusCode: 400 };
  }

  db.prepare(`
    UPDATE hospitals
    SET name = COALESCE(?, name),
        type = COALESCE(?, type),
        address = COALESCE(?, address),
        contact_phone = COALESCE(?, contact_phone),
        contact_email = COALESCE(?, contact_email),
        open_time = COALESCE(?, open_time),
        close_time = COALESCE(?, close_time),
        operating_days = COALESCE(?, operating_days),
        is_active = COALESCE(?, is_active),
        updated_at = ?
    WHERE id = ?
  `).run(
    updates.name ? String(updates.name).trim() : null,
    updates.type || null,
    updates.address ? String(updates.address).trim() : null,
    updates.contact_phone !== undefined ? updates.contact_phone : null,
    updates.contact_email !== undefined ? updates.contact_email : null,
    updates.open_time || null,
    updates.close_time || null,
    updates.operating_days || null,
    updates.is_active !== undefined ? (updates.is_active ? 1 : 0) : null,
    nowIso(),
    hospitalId
  );

  return { hospital: getHospitalById(hospitalId) };
}

function listHospitalDepartments(hospitalId, { activeOnly = true } = {}) {
  const db = getDB();
  let sql = `
    SELECT d.*, hd.hospital_id, hd.is_active as hospital_dept_active
    FROM hospital_departments hd
    JOIN departments d ON hd.department_id = d.id
    WHERE hd.hospital_id = ?
  `;
  if (activeOnly) {
    sql += ' AND hd.is_active = 1';
  }
  sql += ' ORDER BY d.is_general_medicine DESC, d.name ASC';
  return db.prepare(sql).all(hospitalId);
}

function assignDepartmentToHospital(hospitalId, departmentId, isActive = true) {
  const db = getDB();
  const hosp = getHospitalById(hospitalId);
  if (!hosp) return { error: 'Hospital not found.', statusCode: 404 };
  const dept = db.prepare('SELECT * FROM departments WHERE id = ?').get(departmentId);
  if (!dept) return { error: 'Department not found.', statusCode: 404 };

  db.prepare(`
    INSERT INTO hospital_departments (hospital_id, department_id, is_active, created_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(hospital_id, department_id) DO UPDATE SET is_active = excluded.is_active
  `).run(hospitalId, departmentId, isActive ? 1 : 0, nowIso());

  return {
    hospital_department: db.prepare(`
      SELECT hd.*, d.code, d.name
      FROM hospital_departments hd
      JOIN departments d ON hd.department_id = d.id
      WHERE hd.hospital_id = ? AND hd.department_id = ?
    `).get(hospitalId, departmentId)
  };
}

/**
 * Computes available working minutes, daily capacity, configured quotas,
 * and remaining capacity for a doctor on a given YYYY-MM-DD date.
 */
function getHospitalScheduleWindow(db, doctor, day) {
  if (doctor.hospital_id == null) return { start: 0, end: 1440 };
  const hospital = db.prepare('SELECT * FROM hospitals WHERE id = ?').get(doctor.hospital_id);
  if (!hospital?.is_active || !hospital.operating_days.split(',').map(item => item.trim()).includes(day)) return null;
  if (doctor.department_id && db.prepare(`
    SELECT 1 FROM hospital_departments WHERE hospital_id = ? AND department_id = ? AND is_active = 0
  `).get(hospital.id, doctor.department_id)) return null;
  return { start: timeStringToMinutes(hospital.open_time), end: timeStringToMinutes(hospital.close_time) };
}

function calculateDoctorDailyCapacity(db, doctor, dateStr, bookingHospitalId = null) {
  const startMin = timeStringToMinutes(doctor.start_time);
  const endMin = timeStringToMinutes(doctor.end_time);
  const duration = Number(doctor.consultation_duration_mins) || getNumericSetting('default_consultation_duration_mins') || 30;
  const buffer = Number(doctor.buffer_mins) || 0;

  if (startMin === null || endMin === null || endMin <= startMin || !doctor.is_active) {
    return {
      available_working_minutes: 0,
      consultation_duration_mins: duration,
      buffer_mins: buffer,
      max_daily_capacity: 0,
      quotas: { configured: false, online: null, walkin: null, referral: null },
      booked: { total: 0, online: 0, walkin: 0, referral: 0 },
      remaining: { total: 0, online: 0, walkin: 0, referral: 0 }
    };
  }

  const dayAbbrev = getDayAbbrev(dateStr);
  const window = getHospitalScheduleWindow(db, doctor, dayAbbrev);
  const availableDays = (doctor.available_days || '').split(',').map((d) => d.trim());
  const isWorkingDay = availableDays.includes(dayAbbrev);

  const holiday = db.prepare(`
    SELECT id FROM hospital_holidays
    WHERE holiday_date = ?
      AND (hospital_id IS NULL OR hospital_id = ?)
      AND (department_id IS NULL OR department_id = ?)
    LIMIT 1
  `).get(dateStr, doctor.hospital_id || -1, doctor.department_id || -1);

  const leave = db.prepare(`
    SELECT id FROM doctor_leaves
    WHERE doctor_id = ? AND status = 'ACTIVE' AND leave_date <= ? AND end_date >= ?
    LIMIT 1
  `).get(doctor.id, dateStr, dateStr);

  if (!isWorkingDay || !window || holiday || leave) {
    return {
      available_working_minutes: 0,
      consultation_duration_mins: duration,
      buffer_mins: buffer,
      max_daily_capacity: 0,
      quotas: { configured: false, online: null, walkin: null, referral: null },
      booked: { total: 0, online: 0, walkin: 0, referral: 0 },
      remaining: { total: 0, online: 0, walkin: 0, referral: 0 }
    };
  }

  const breaks = db.prepare(`
    SELECT start_time, end_time FROM doctor_breaks
    WHERE doctor_id = ? AND (day_of_week = 'ALL' OR day_of_week LIKE ?)
  `).all(doctor.id, `%${dayAbbrev}%`);

  const clampedBreakIntervals = [];
  const usableStart = Math.max(startMin, window.start);
  const usableEnd = Math.min(endMin, window.end);
  for (const b of breaks) {
    const bStart = timeStringToMinutes(b.start_time);
    const bEnd = timeStringToMinutes(b.end_time);
    if (bStart !== null && bEnd !== null && bEnd > bStart) {
      const cStart = Math.max(usableStart, bStart);
      const cEnd = Math.min(usableEnd, bEnd);
      if (cEnd > cStart) clampedBreakIntervals.push([cStart, cEnd]);
    }
  }

  const mergedBreaks = mergeIntervals(clampedBreakIntervals);
  const breakMins = mergedBreaks.reduce((acc, [s, e]) => acc + (e - s), 0);
  const availableWorkingMinutes = Math.max(0, (usableEnd - usableStart) - breakMins);

  // Count actual schedulable slots avoiding breaks
  let slotCount = 0;
  for (let cur = startMin; cur + duration <= endMin; cur += duration + buffer) {
    const slotEnd = cur + duration;
    if (cur < usableStart || slotEnd > usableEnd) continue;
    const onBreak = mergedBreaks.some(([bs, be]) => intervalsOverlap(cur, slotEnd, bs, be));
    if (!onBreak) slotCount++;
  }

  const maxDailyCapacity = Math.min(
    slotCount,
    Math.floor(availableWorkingMinutes / (duration + buffer))
  );

  const hasQuotas =
    doctor.online_quota !== null && doctor.online_quota !== undefined ||
    doctor.walkin_quota !== null && doctor.walkin_quota !== undefined ||
    doctor.referral_quota !== null && doctor.referral_quota !== undefined;

  const onlineQuota = hasQuotas ? Number(doctor.online_quota ?? 0) : null;
  const walkinQuota = hasQuotas ? Number(doctor.walkin_quota ?? 0) : null;
  const referralQuota = hasQuotas ? Number(doctor.referral_quota ?? 0) : null;

  const countsRows = db.prepare(`
    SELECT booking_type, COUNT(*) as cnt
    FROM appointments
    WHERE doctor_id = ? AND appointment_date = ? AND status NOT IN ('cancelled', 'rescheduled')
      AND (? IS NULL OR hospital_id = ?)
    GROUP BY booking_type
    UNION ALL
    SELECT 'WALK_IN' AS booking_type, COUNT(*) AS cnt FROM opd_queue
    WHERE doctor_id = ? AND queue_date = ? AND source = 'WALK_IN' AND appointment_id IS NULL
      AND (? IS NULL OR hospital_id = ?)
  `).all(doctor.id, dateStr, bookingHospitalId, bookingHospitalId, doctor.id, dateStr, bookingHospitalId, bookingHospitalId);

  const booked = { total: 0, online: 0, walkin: 0, referral: 0 };
  for (const row of countsRows) {
    booked.total += row.cnt;
    if (row.booking_type === 'ONLINE') booked.online += row.cnt;
    else if (row.booking_type === 'WALK_IN') booked.walkin += row.cnt;
    else if (row.booking_type === 'REFERRAL') booked.referral += row.cnt;
  }

  const remainingTotal = Math.max(0, maxDailyCapacity - booked.total);
  const remaining = {
    total: remainingTotal,
    online: hasQuotas ? Math.max(0, Math.min(remainingTotal, onlineQuota - booked.online)) : remainingTotal,
    walkin: hasQuotas ? Math.max(0, Math.min(remainingTotal, walkinQuota - booked.walkin)) : remainingTotal,
    referral: hasQuotas ? Math.max(0, Math.min(remainingTotal, referralQuota - booked.referral)) : remainingTotal
  };

  return {
    available_working_minutes: availableWorkingMinutes,
    consultation_duration_mins: duration,
    buffer_mins: buffer,
    max_daily_capacity: maxDailyCapacity,
    quotas: {
      configured: hasQuotas,
      online: onlineQuota,
      walkin: walkinQuota,
      referral: referralQuota
    },
    booked,
    remaining
  };
}

/**
 * Validates that configured quotas are non-negative integers and their sum
 * does not exceed the doctor's max daily capacity (computed from working minutes).
 */
function validateDoctorQuotas({ startTime, endTime, consultationDurationMins, bufferMins = 0, breaks = [], onlineQuota, walkinQuota, referralQuota }) {
  const startMin = timeStringToMinutes(startTime);
  const endMin = timeStringToMinutes(endTime);
  if (startMin === null || endMin === null || endMin <= startMin) {
    return { valid: false, error: 'end_time must be after start_time.' };
  }

  const duration = Number(consultationDurationMins);
  if (!Number.isInteger(duration) || duration < 5 || duration > 120) {
    return { valid: false, error: 'consultation_duration_mins must be an integer between 5 and 120.' };
  }

  const buffer = Number(bufferMins) || 0;
  const clampedBreaks = [];
  for (const b of breaks) {
    const bs = timeStringToMinutes(b.start_time);
    const be = timeStringToMinutes(b.end_time);
    if (bs !== null && be !== null && be > bs) {
      const cs = Math.max(startMin, bs);
      const ce = Math.min(endMin, be);
      if (ce > cs) clampedBreaks.push([cs, ce]);
    }
  }
  const merged = mergeIntervals(clampedBreaks);
  const breakMins = merged.reduce((acc, [s, e]) => acc + (e - s), 0);
  const availableWorkingMinutes = Math.max(0, (endMin - startMin) - breakMins);

  let slotCount = 0;
  for (let cur = startMin; cur + duration <= endMin; cur += duration + buffer) {
    const slotEnd = cur + duration;
    const onBreak = merged.some(([bs, be]) => intervalsOverlap(cur, slotEnd, bs, be));
    if (!onBreak) slotCount++;
  }
  const maxDailyCapacity = Math.min(slotCount, Math.floor(availableWorkingMinutes / (duration + buffer)));

  const hasAnyQuota =
    onlineQuota !== null && onlineQuota !== undefined ||
    walkinQuota !== null && walkinQuota !== undefined ||
    referralQuota !== null && referralQuota !== undefined;

  if (!hasAnyQuota) {
    return { valid: true, availableWorkingMinutes, maxDailyCapacity };
  }

  const oq = Number(onlineQuota ?? 0);
  const wq = Number(walkinQuota ?? 0);
  const rq = Number(referralQuota ?? 0);

  if (!Number.isInteger(oq) || oq < 0 || !Number.isInteger(wq) || wq < 0 || !Number.isInteger(rq) || rq < 0) {
    return { valid: false, error: 'Quotas (online_quota, walkin_quota, referral_quota) must be non-negative integers.' };
  }

  if (oq + wq + rq > maxDailyCapacity) {
    return {
      valid: false,
      error: `Total allocated quotas (${oq + wq + rq}) exceed available daily capacity (${maxDailyCapacity} slots from ${availableWorkingMinutes} working minutes).`
    };
  }

  return { valid: true, availableWorkingMinutes, maxDailyCapacity };
}

/**
 * Automatically selects the best eligible doctor in a hospital + department
 * for a given date (and optional preferred time_slot) based on availability,
 * specialization, lowest current workload, and remaining channel capacity.
 */
function autoAllocateDoctor(db, { hospitalId, departmentId, dateStr, timeSlot = null, bookingType = 'ONLINE' }) {
  if (!hospitalId || !departmentId || !dateStr) {
    return { error: 'hospital_id, department_id, and appointment_date are required for auto-allocation.', statusCode: 400 };
  }

  const hospital = db.prepare('SELECT * FROM hospitals WHERE id = ? AND is_active = 1').get(hospitalId);
  if (!hospital) {
    return { error: 'Selected hospital not found or is currently inactive.', statusCode: 404 };
  }

  const hospDept = db.prepare(`
    SELECT hd.*, d.name as department_name
    FROM hospital_departments hd
    JOIN departments d ON hd.department_id = d.id
    WHERE hd.hospital_id = ? AND hd.department_id = ? AND hd.is_active = 1
  `).get(hospitalId, departmentId);

  if (!hospDept) {
    return { error: 'Selected department is not available at this hospital.', statusCode: 400 };
  }

  const doctors = db.prepare(`
    SELECT dp.*, u.name as doctor_name
    FROM doctor_profiles dp
    JOIN users u ON dp.user_id = u.id
    WHERE dp.hospital_id = ? AND dp.department_id = ? AND dp.is_active = 1 AND u.role = 'doctor'
  `).all(hospitalId, departmentId);

  if (doctors.length === 0) {
    return { error: `No active doctors available in ${hospDept.department_name} at ${hospital.name}.`, statusCode: 404 };
  }

  const dayAbbrev = getDayAbbrev(dateStr);
  const candidates = [];

  for (const doc of doctors) {
    const cap = calculateDoctorDailyCapacity(db, doc, dateStr);
    const channelKey = bookingType === 'WALK_IN' ? 'walkin' : bookingType === 'REFERRAL' ? 'referral' : 'online';
    const remainingForChannel = bookingType === 'EMERGENCY' ? cap.remaining.total : cap.remaining[channelKey];

    if (cap.max_daily_capacity <= 0 || remainingForChannel <= 0) continue;

    const startMin = timeStringToMinutes(doc.start_time);
    const endMin = timeStringToMinutes(doc.end_time);
    const duration = cap.consultation_duration_mins;
    const buffer = cap.buffer_mins;
    const window = getHospitalScheduleWindow(db, doc, dayAbbrev);

    const breaks = db.prepare(`
      SELECT start_time, end_time FROM doctor_breaks
      WHERE doctor_id = ? AND (day_of_week = 'ALL' OR day_of_week LIKE ?)
    `).all(doc.id, `%${dayAbbrev}%`);

    const activeBookings = db.prepare(`
      SELECT start_minute, end_minute FROM appointments
      WHERE doctor_id = ? AND appointment_date = ? AND status NOT IN ('cancelled', 'rescheduled')
    `).all(doc.id, dateStr);

    const activeHolds = db.prepare(`
      SELECT time_slot FROM waiting_list
      WHERE doctor_id = ? AND appointment_date = ? AND status = 'OFFERED' AND offer_expires_at > ?
    `).all(doc.id, dateStr, nowIso());

    let chosenSlot = null;
    if (timeSlot) {
      const reqStart = timeStringToMinutes(timeSlot);
      if (reqStart === null) continue;
      const reqEnd = reqStart + duration;
      if (reqStart < Math.max(startMin, window.start) || reqEnd > Math.min(endMin, window.end)) continue;
      const hitsBreak = breaks.some((b) => {
        const bs = timeStringToMinutes(b.start_time);
        const be = timeStringToMinutes(b.end_time);
        return bs !== null && be !== null && intervalsOverlap(reqStart, reqEnd, bs, be);
      });
      if (hitsBreak) continue;
      const overlaps = activeBookings.some((b) => intervalsOverlap(reqStart, reqEnd, b.start_minute, b.end_minute));
      const held = activeHolds.some((h) => h.time_slot === timeSlot);
      if (!overlaps && !held) chosenSlot = minutesToTime12(reqStart);
    } else {
      for (let cur = startMin; cur + duration <= endMin; cur += duration + buffer) {
        const slotEnd = cur + duration;
        if (cur < window.start || slotEnd > window.end) continue;
        const label = minutesToTime12(cur);
        const hitsBreak = breaks.some((b) => {
          const bs = timeStringToMinutes(b.start_time);
          const be = timeStringToMinutes(b.end_time);
          return bs !== null && be !== null && intervalsOverlap(cur, slotEnd, bs, be);
        });
        if (hitsBreak) continue;
        const overlaps = activeBookings.some((b) => intervalsOverlap(cur, slotEnd, b.start_minute, b.end_minute));
        const held = activeHolds.some((h) => h.time_slot === label);
        if (!overlaps && !held) {
          chosenSlot = label;
          break;
        }
      }
    }

    if (chosenSlot) {
      candidates.push({
        doctor: doc,
        timeSlot: chosenSlot,
        capacity: cap,
        workload: cap.booked.total,
        remainingForChannel
      });
    }
  }

  if (candidates.length === 0) {
    return {
      error: timeSlot
        ? `No eligible doctor in ${hospDept.department_name} at ${hospital.name} has capacity at ${timeSlot} on ${dateStr}.`
        : `All doctors in ${hospDept.department_name} at ${hospital.name} are fully booked on ${dateStr}.`,
      statusCode: 409
    };
  }

  // Load-balance: lowest workload first, then highest remaining channel capacity, then experience
  candidates.sort((a, b) => {
    if (a.workload !== b.workload) return a.workload - b.workload;
    if (b.remainingForChannel !== a.remainingForChannel) return b.remainingForChannel - a.remainingForChannel;
    if (b.doctor.experience_years !== a.doctor.experience_years) return b.doctor.experience_years - a.doctor.experience_years;
    return a.doctor.id - b.doctor.id;
  });

  return candidates[0];
}

module.exports = {
  VALID_HOSPITAL_TYPES,
  listHospitals,
  getHospitalById,
  createHospital,
  updateHospital,
  listHospitalDepartments,
  assignDepartmentToHospital,
  calculateDoctorDailyCapacity,
  getHospitalScheduleWindow,
  validateDoctorQuotas,
  autoAllocateDoctor
};
