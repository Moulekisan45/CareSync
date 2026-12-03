const { getDB } = require('../db/database');
const { getNumericSetting } = require('../config/hospital');
const {
  nowIso,
  timeStringToMinutes,
  minutesToTime12,
  hospitalLocalToUtcDate,
  getDayAbbrev,
  intervalsOverlap
} = require('../utils/time');
const { enqueueJob, cancelJobsByDedupePrefix } = require('./jobProcessor');
const { calculateDoctorDailyCapacity, getHospitalScheduleWindow } = require('./hospitalService');

function recordAppointmentStatusHistory(db, appointmentId, oldStatus, newStatus, changedBy = null, reason = null) {
  db.prepare(`
    INSERT INTO appointment_status_history (appointment_id, old_status, new_status, changed_by, reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(appointmentId, oldStatus, newStatus, changedBy, reason, nowIso());
}

function getDoctorBreaksForDay(db, doctorId, dayAbbrev) {
  return db.prepare(`
    SELECT * FROM doctor_breaks
    WHERE doctor_id = ? AND (day_of_week = 'ALL' OR day_of_week LIKE ?)
  `).all(doctorId, `%${dayAbbrev}%`);
}

function getHolidayForDate(db, dateStr, departmentId, hospitalId = null) {
  return db.prepare(`
    SELECT * FROM hospital_holidays
    WHERE holiday_date = ?
      AND (hospital_id IS NULL OR hospital_id = ?)
      AND (department_id IS NULL OR department_id = ?)
    LIMIT 1
  `).get(dateStr, hospitalId || -1, departmentId || -1);
}

function getActiveLeaveForDate(db, doctorId, dateStr) {
  return db.prepare(`
    SELECT * FROM doctor_leaves
    WHERE doctor_id = ? AND status = 'ACTIVE' AND leave_date <= ? AND end_date >= ?
    LIMIT 1
  `).get(doctorId, dateStr, dateStr);
}

function getDoctorScheduleForDate(doctorId, dateStr) {
  const db = getDB();
  const doctor = db.prepare(`
    SELECT dp.*, u.name, d.name as department_name, d.code as department_code,
           h.name as hospital_name, h.is_active as hospital_is_active
    FROM doctor_profiles dp
    JOIN users u ON dp.user_id = u.id
    LEFT JOIN departments d ON dp.department_id = d.id
    LEFT JOIN hospitals h ON dp.hospital_id = h.id
    WHERE dp.id = ?
  `).get(doctorId);

  if (!doctor) return { error: 'Doctor not found', status: 404 };
  if (doctor.hospital_id && !doctor.hospital_is_active) {
    return { doctor_name: doctor.name, date: dateStr, available: false, reason: 'HOSPITAL_INACTIVE', message: 'Hospital is currently inactive.', slots: [] };
  }
  if (!doctor.is_active) {
    return { doctor_name: doctor.name, date: dateStr, available: false, message: 'Doctor is currently inactive.', slots: [] };
  }

  const holiday = getHolidayForDate(db, dateStr, doctor.department_id, doctor.hospital_id);
  if (holiday) {
    return {
      doctor_name: doctor.name,
      date: dateStr,
      available: false,
      reason: 'HOLIDAY',
      message: `Hospital/Department holiday: ${holiday.title}`,
      slots: []
    };
  }

  const leave = getActiveLeaveForDate(db, doctorId, dateStr);
  if (leave) {
    return {
      doctor_name: doctor.name,
      date: dateStr,
      available: false,
      reason: 'DOCTOR_LEAVE',
      message: `${doctor.name} is unavailable on ${dateStr}.`,
      slots: []
    };
  }

  const dayAbbrev = getDayAbbrev(dateStr);
  const window = getHospitalScheduleWindow(db, doctor, dayAbbrev);
  if (!window) return { date: dateStr, available: false, reason: 'HOSPITAL_CLOSED', message: 'The hospital or department is closed for this date.', slots: [] };
  const availableDays = (doctor.available_days || '').split(',').map((d) => d.trim());
  if (!availableDays.includes(dayAbbrev)) {
    return {
      doctor_name: doctor.name,
      date: dateStr,
      available: false,
      reason: 'NON_WORKING_DAY',
      message: `${doctor.name} is not available on ${dayAbbrev}s.`,
      slots: []
    };
  }

  const duration = doctor.consultation_duration_mins || getNumericSetting('default_consultation_duration_mins') || 30;
  const buffer = doctor.buffer_mins || 0;
  const startMin = timeStringToMinutes(doctor.start_time);
  const endMin = timeStringToMinutes(doctor.end_time);
  const breaks = getDoctorBreaksForDay(db, doctorId, dayAbbrev);

  const activeBookings = db.prepare(`
    SELECT id, time_slot, start_minute, end_minute FROM appointments
    WHERE doctor_id = ? AND appointment_date = ? AND status NOT IN ('cancelled', 'rescheduled')
  `).all(doctorId, dateStr);

  const now = nowIso();
  const activeHolds = db.prepare(`
    SELECT id, time_slot FROM waiting_list
    WHERE doctor_id = ? AND appointment_date = ? AND status = 'OFFERED' AND offer_expires_at > ?
  `).all(doctorId, dateStr, now);

  const slots = [];
  for (let cur = startMin; cur + duration <= endMin; cur += duration + buffer) {
    const slotEnd = cur + duration;
    if (cur < window.start || slotEnd > window.end) continue;
    const slotLabel = minutesToTime12(cur);

    const onBreak = breaks.some((b) => {
      const bStart = timeStringToMinutes(b.start_time);
      const bEnd = timeStringToMinutes(b.end_time);
      return bStart !== null && bEnd !== null && intervalsOverlap(cur, slotEnd, bStart, bEnd);
    });

    if (onBreak) {
      slots.push({ time: slotLabel, available: false, reason: 'BREAK', waitlist_eligible: false });
      continue;
    }

    const overlapsBooking = activeBookings.some((b) =>
      intervalsOverlap(cur, slotEnd, b.start_minute, b.end_minute)
    );
    const hasHold = activeHolds.some((h) => h.time_slot === slotLabel);

    slots.push({
      time: slotLabel,
      start_minute: cur,
      end_minute: slotEnd,
      duration_mins: duration,
      available: !overlapsBooking && !hasHold,
      reason: overlapsBooking ? 'BOOKED' : hasHold ? 'WAITLIST_HOLD' : null,
      waitlist_eligible: activeBookings.some(booking => booking.time_slot === slotLabel)
    });
  }

  return {
    doctor_name: doctor.name,
    hospital_id: doctor.hospital_id,
    hospital_name: doctor.hospital_name,
    department_id: doctor.department_id,
    department_name: doctor.department_name,
    date: dateStr,
    consultation_duration_mins: duration,
    available: true,
    capacity: calculateDoctorDailyCapacity(db, doctor, dateStr),
    slots
  };
}

/**
 * Strict server-side validation inside a transaction before booking/rescheduling.
 */
function validateSlotForBooking(db, doctorId, dateStr, timeSlot, { bypassWaitlistHoldId = null, customDuration = null, bookingType = 'ONLINE' } = {}) {
  const doctor = db.prepare(`
    SELECT dp.*, u.name as doctor_name, h.is_active as hospital_is_active
    FROM doctor_profiles dp
    JOIN users u ON dp.user_id = u.id
    LEFT JOIN hospitals h ON dp.hospital_id = h.id
    WHERE dp.id = ?
  `).get(doctorId);

  if (!doctor) {
    return { valid: false, status: 404, error: 'Doctor not found.' };
  }
  if (doctor.hospital_id && !doctor.hospital_is_active) {
    return { valid: false, status: 400, error: 'Selected hospital is currently inactive.' };
  }
  if (doctor.hospital_id && doctor.department_id) {
    const hd = db.prepare(`
      SELECT is_active FROM hospital_departments
      WHERE hospital_id = ? AND department_id = ?
    `).get(doctor.hospital_id, doctor.department_id);
    if (hd && !hd.is_active) {
      return { valid: false, status: 400, error: 'Selected department is not active at this hospital.' };
    }
  }
  if (!doctor.is_active) {
    return { valid: false, status: 400, error: 'Doctor is currently inactive.' };
  }

  const holiday = getHolidayForDate(db, dateStr, doctor.department_id, doctor.hospital_id);
  if (holiday) {
    return { valid: false, status: 400, error: `Cannot book on holiday: ${holiday.title}.` };
  }

  const leave = getActiveLeaveForDate(db, doctorId, dateStr);
  if (leave) {
    return { valid: false, status: 400, error: `${doctor.doctor_name} is on leave on ${dateStr}.` };
  }

  const dayAbbrev = getDayAbbrev(dateStr);
  const window = getHospitalScheduleWindow(db, doctor, dayAbbrev);
  if (!window) return { valid: false, status: 400, error: 'The hospital or department is closed for this date.' };
  const availableDays = (doctor.available_days || '').split(',').map((d) => d.trim());
  if (!availableDays.includes(dayAbbrev)) {
    return { valid: false, status: 400, error: `${doctor.doctor_name} does not consult on ${dayAbbrev}s.` };
  }

  const slotStartMin = timeStringToMinutes(timeSlot);
  if (slotStartMin === null) {
    return { valid: false, status: 400, error: 'Invalid time_slot format. Expected e.g. "10:00 AM".' };
  }

  const duration = customDuration || doctor.consultation_duration_mins || getNumericSetting('default_consultation_duration_mins') || 30;
  const slotEndMin = slotStartMin + duration;
  const docStartMin = timeStringToMinutes(doctor.start_time);
  const docEndMin = timeStringToMinutes(doctor.end_time);

  if (slotStartMin < Math.max(docStartMin, window.start) || slotEndMin > Math.min(docEndMin, window.end)) {
    return {
      valid: false,
      status: 400,
      error: `Requested slot falls outside doctor working hours (${doctor.start_time} - ${doctor.end_time}).`
    };
  }

  const breaks = getDoctorBreaksForDay(db, doctorId, dayAbbrev);
  const hitsBreak = breaks.find((b) => {
    const bStart = timeStringToMinutes(b.start_time);
    const bEnd = timeStringToMinutes(b.end_time);
    return bStart !== null && bEnd !== null && intervalsOverlap(slotStartMin, slotEndMin, bStart, bEnd);
  });
  if (hitsBreak) {
    return { valid: false, status: 400, error: `Requested slot overlaps scheduled break (${hitsBreak.label}).` };
  }

  // Check overlapping active bookings
  const overlapping = db.prepare(`
    SELECT id, time_slot FROM appointments
    WHERE doctor_id = ? AND appointment_date = ? AND status NOT IN ('cancelled', 'rescheduled')
      AND start_minute < ? AND end_minute > ?
    LIMIT 1
  `).get(doctorId, dateStr, slotEndMin, slotStartMin);

  if (overlapping) {
    return {
      valid: false,
      status: 409,
      error: 'This time slot is already booked or overlaps an existing appointment. You may join the waiting list.'
    };
  }

  // Check active waitlist hold
  const activeHold = db.prepare(`
    SELECT id FROM waiting_list
    WHERE doctor_id = ? AND appointment_date = ? AND time_slot = ?
      AND status = 'OFFERED' AND offer_expires_at > ?
    LIMIT 1
  `).get(doctorId, dateStr, timeSlot, nowIso());

  if (activeHold && activeHold.id !== bypassWaitlistHoldId) {
    return {
      valid: false,
      status: 409,
      error: 'This slot is currently reserved for a waiting-list patient.'
    };
  }

  // Check daily capacity & channel quota
  if (!bypassWaitlistHoldId) {
    const cap = calculateDoctorDailyCapacity(db, doctor, dateStr);
    if (cap.remaining.total <= 0) {
      return {
        valid: false,
        status: 409,
        error: `${doctor.doctor_name} has reached maximum daily capacity (${cap.max_daily_capacity}) for ${dateStr}.`
      };
    }
    if (cap.quotas.configured && bookingType !== 'EMERGENCY') {
      const channelKey = bookingType === 'WALK_IN' ? 'walkin' : bookingType === 'REFERRAL' ? 'referral' : 'online';
      if (cap.remaining[channelKey] <= 0) {
        return {
          valid: false,
          status: 409,
          error: `${bookingType} booking quota for ${doctor.doctor_name} on ${dateStr} is full.`
        };
      }
    }
  }

  return {
    valid: true,
    doctor,
    duration,
    startMinute: slotStartMin,
    endMinute: slotEndMin
  };
}

function scheduleAppointmentReminders(appointmentId, patientId, doctorName, dateStr, timeSlot) {
  const apptUtc = hospitalLocalToUtcDate(dateStr, timeSlot);
  if (!apptUtc) return;

  const nowMs = Date.now();
  const r24Ms = apptUtc.getTime() - 24 * 3600 * 1000;
  const r2Ms = apptUtc.getTime() - 2 * 3600 * 1000;

  if (r24Ms > nowMs) {
    enqueueJob({
      jobType: 'APPOINTMENT_REMINDER',
      payload: { appointmentId, patientId, doctorName, date: dateStr, timeSlot, reminderType: 'REMINDER_24H' },
      runAt: new Date(r24Ms).toISOString(),
      dedupeKey: `rem24:appt:${appointmentId}`
    });
  }

  if (r2Ms > nowMs) {
    enqueueJob({
      jobType: 'APPOINTMENT_REMINDER',
      payload: { appointmentId, patientId, doctorName, date: dateStr, timeSlot, reminderType: 'REMINDER_2H' },
      runAt: new Date(r2Ms).toISOString(),
      dedupeKey: `rem2:appt:${appointmentId}`
    });
  }
}

function cancelAppointmentReminders(appointmentId) {
  cancelJobsByDedupePrefix(`rem24:appt:${appointmentId}`);
  cancelJobsByDedupePrefix(`rem2:appt:${appointmentId}`);
}

module.exports = {
  recordAppointmentStatusHistory,
  getDoctorBreaksForDay,
  getHolidayForDate,
  getActiveLeaveForDate,
  getDoctorScheduleForDate,
  validateSlotForBooking,
  scheduleAppointmentReminders,
  cancelAppointmentReminders
};
