const { getHospitalTodayDateStr, getDayAbbrev, timeStringToMinutes, intervalsOverlap } = require('../utils/time');
const { HttpError } = require('../middleware/errors');
const { validateDoctorQuotas } = require('./hospitalService');

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const daysOf = value => typeof value === 'string' ? value.split(',').map(day => day.trim()) : [];
const validWorkingDays = value => {
  const days = daysOf(value);
  return days.length > 0 && new Set(days).size === days.length && days.every(day => weekdays.includes(day));
};
const relevantBreaks = (breaks, day) => breaks.filter(item => item.day_of_week === 'ALL' || daysOf(item.day_of_week).includes(day));
const liveAppointments = "status IN ('pending','confirmed','checked_in','in_consultation')";

function assertNoUpcomingAppointments(db, { hospital, department = null, date = null }) {
  const conflict = db.prepare(`
    SELECT id FROM appointments WHERE ${liveAppointments} AND appointment_date >= ?
      AND (? IS NULL OR appointment_date = ?)
      AND (? IS NULL OR hospital_id = ?) AND (? IS NULL OR department_id = ?) LIMIT 1
  `).get(getHospitalTodayDateStr(), date, date, hospital, hospital, department, department);
  if (conflict) throw new HttpError(409, 'Existing appointments would be affected. Resolve them before closing this schedule.');
}

function validateSchedule(profile, breaks) {
  if (!validWorkingDays(profile.available_days) || !Number.isInteger(Number(profile.buffer_mins ?? 0)) ||
      Number(profile.buffer_mins ?? 0) < 0 || Number(profile.buffer_mins ?? 0) > 120) {
    throw new HttpError(400, 'Choose valid working days and a buffer between 0 and 120 minutes.');
  }
  const checks = daysOf(profile.available_days).map(day => validateDoctorQuotas({
    startTime: profile.start_time, endTime: profile.end_time, consultationDurationMins: profile.consultation_duration_mins,
    bufferMins: profile.buffer_mins, breaks: relevantBreaks(breaks, day), onlineQuota: profile.online_quota,
    walkinQuota: profile.walkin_quota, referralQuota: profile.referral_quota
  }));
  const invalid = checks.find(check => !check.valid);
  if (invalid) throw new HttpError(400, invalid.error);
  return checks.reduce((lowest, check) => check.maxDailyCapacity < lowest.maxDailyCapacity ? check : lowest);
}

function assertDoctorScheduleSafe(db, previous, profile, { addedBreak = null } = {}) {
  const upcoming = db.prepare(`
    SELECT * FROM appointments WHERE doctor_id = ? AND appointment_date >= ? AND ${liveAppointments}
    ORDER BY appointment_date, start_minute
  `).all(profile.id, getHospitalTodayDateStr());
  if (!upcoming.length) return;
  if (['hospital_id', 'department_id', 'is_active'].some(key => previous[key] !== profile[key])) {
    throw new HttpError(409, 'Resolve existing appointments before moving or deactivating this doctor.');
  }
  const changesTiming = daysOf(previous.available_days).sort().join() !== daysOf(profile.available_days).sort().join() ||
    ['start_time', 'end_time', 'consultation_duration_mins', 'buffer_mins'].some(key => previous[key] !== profile[key]);
  const start = timeStringToMinutes(profile.start_time);
  const end = timeStringToMinutes(profile.end_time);
  const step = Number(profile.consultation_duration_mins) + Number(profile.buffer_mins || 0);
  const counters = new Map();
  const quotaKeys = { ONLINE: 'online_quota', WALK_IN: 'walkin_quota', REFERRAL: 'referral_quota' };
  const hasQuotas = Object.values(quotaKeys).some(key => profile[key] != null);
  for (const item of upcoming) {
    const day = getDayAbbrev(item.appointment_date);
    const startMinute = item.start_minute ?? timeStringToMinutes(item.time_slot);
    const endMinute = item.end_minute ?? startMinute + Number(item.duration_mins || 30);
    if (changesTiming && (!daysOf(profile.available_days).includes(day) || startMinute < start ||
        endMinute > end || (startMinute - start) % step !== 0 ||
        endMinute - startMinute !== Number(profile.consultation_duration_mins))) {
      throw new HttpError(409, 'Schedule changes would invalidate an existing appointment.');
    }
    if (addedBreak && relevantBreaks([addedBreak], day).some(item => intervalsOverlap(
      startMinute, endMinute, timeStringToMinutes(item.start_time), timeStringToMinutes(item.end_time)
    ))) throw new HttpError(409, 'The break overlaps an existing appointment.');
    const key = quotaKeys[item.booking_type];
    if (!hasQuotas || !key || (!changesTiming && !addedBreak && profile[key] === previous[key] &&
        Object.values(quotaKeys).some(item => previous[item] != null))) continue;
    const counter = item.appointment_date + key;
    const count = (counters.get(counter) || 0) + 1;
    counters.set(counter, count);
    if (count > Number(profile[key] ?? 0)) throw new HttpError(409, 'The new quota is below existing bookings.');
  }
}

function assertHospitalScheduleSafe(db, previous, profile) {
  if (!validWorkingDays(profile.operating_days)) throw new HttpError(400, 'Choose valid hospital operating days.');
  if (previous.is_active && !profile.is_active) assertNoUpcomingAppointments(db, { hospital: previous.id });
  if (['open_time', 'close_time', 'operating_days'].every(key => profile[key] === previous[key])) return;
  const start = timeStringToMinutes(profile.open_time);
  const end = timeStringToMinutes(profile.close_time);
  const upcoming = db.prepare(`
    SELECT * FROM appointments WHERE hospital_id = ? AND appointment_date >= ? AND ${liveAppointments}
  `).all(previous.id, getHospitalTodayDateStr());
  if (upcoming.some(item => !daysOf(profile.operating_days).includes(getDayAbbrev(item.appointment_date)) ||
      (item.start_minute ?? timeStringToMinutes(item.time_slot)) < start ||
      (item.end_minute ?? timeStringToMinutes(item.time_slot) + Number(item.duration_mins || 30)) > end)) {
    throw new HttpError(409, 'Hospital hours would invalidate an existing appointment.');
  }
}

module.exports = { assertNoUpcomingAppointments, validateSchedule, assertDoctorScheduleSafe, assertHospitalScheduleSafe, validWorkingDays };
