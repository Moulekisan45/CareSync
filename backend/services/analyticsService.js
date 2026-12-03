const { getDB } = require('../db/database');
const { getHospitalTodayDateStr } = require('../utils/time');
const { calculateDoctorDailyCapacity } = require('./hospitalService');

function toCounts(rows) {
  return Object.fromEntries(rows.map(row => [row.status, row.count]));
}

function getHospitalAnalytics(reportDate = null, hospitalId = null, departmentId = null) {
  const db = getDB();
  const targetDate = reportDate || getHospitalTodayDateStr();
  const params = { hospital: hospitalId, department: departmentId, date: reportDate };
  const appointmentScope = `($hospital IS NULL OR a.hospital_id = $hospital)
    AND ($department IS NULL OR a.department_id = $department)
    AND ($date IS NULL OR a.appointment_date = $date)`;
  const statusBreakdown = db.prepare(`
    SELECT a.status, COUNT(*) AS count FROM appointments a WHERE ${appointmentScope} GROUP BY a.status
  `).all(params);
  const total = statusBreakdown.reduce((sum, { count }) => sum + count, 0);
  const breakdown = toCounts(statusBreakdown);
  const completed = breakdown.completed || 0;
  const cancelled = breakdown.cancelled || 0;
  const no_show = breakdown.no_show || 0;
  const pct = value => total ? Math.round(value / total * 1000) / 10 : 0;

  const channelBreakdown = db.prepare(`
    SELECT a.booking_type AS status, COUNT(*) AS count FROM appointments a WHERE ${appointmentScope} GROUP BY a.booking_type
  `).all(params);
  const departmentWorkload = db.prepare(`
    SELECT a.department_id, COALESCE(d.name, 'Unassigned') AS department_name,
      COUNT(*) AS total, SUM(a.status = 'completed') AS completed
    FROM appointments a LEFT JOIN departments d ON a.department_id = d.id
    WHERE ${appointmentScope} GROUP BY a.department_id ORDER BY total DESC, department_name
  `).all(params);
  const queueScope = `($hospital IS NULL OR q.hospital_id = $hospital)
    AND ($department IS NULL OR q.department_id = $department)
    AND ($date IS NULL OR q.queue_date = $date)`;
  const queue = db.prepare(`
    SELECT q.status, COUNT(*) AS count FROM opd_queue q WHERE ${queueScope} GROUP BY q.status
  `).all(params);
  const wait = db.prepare(`
    SELECT ROUND(AVG((julianday(q.called_at) - julianday(q.checked_in_at)) * 1440), 1) AS minutes,
      COUNT(*) AS sample FROM opd_queue q
    WHERE ${queueScope} AND julianday(q.called_at) >= julianday(q.checked_in_at)
  `).get(params);

  const waitlist = toCounts(db.prepare(`
    SELECT w.status, COUNT(*) AS count FROM waiting_list w
    JOIN doctor_profiles dp ON dp.id = w.doctor_id
    LEFT JOIN appointments a ON a.id = w.accepted_appointment_id
    WHERE ($hospital IS NULL OR w.hospital_id = $hospital)
      AND ($department IS NULL OR COALESCE(a.department_id, dp.department_id) = $department)
      AND ($date IS NULL OR w.appointment_date = $date) GROUP BY w.status
  `).all(params));
  const reschedules = toCounts(db.prepare(`
    SELECT r.status, COUNT(*) AS count FROM reschedule_offers r JOIN appointments a ON a.id = r.original_appointment_id
    WHERE ${appointmentScope} GROUP BY r.status
  `).all(params));

  const doctors = db.prepare(`
    SELECT dp.*, u.name, d.name AS department_name, h.name AS hospital_name
    FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id
    LEFT JOIN departments d ON d.id = dp.department_id LEFT JOIN hospitals h ON h.id = dp.hospital_id
    WHERE dp.is_active = 1 AND ($hospital IS NULL OR dp.hospital_id = $hospital)
      AND ($department IS NULL OR dp.department_id = $department)
    ORDER BY u.name
  `).all({ hospital: hospitalId, department: departmentId });
  const doctorUtilization = doctors.map(doctor => {
    const cap = calculateDoctorDailyCapacity(db, doctor, targetDate, hospitalId);
    return {
      doctor_id: doctor.id, doctor_name: doctor.name, department_name: doctor.department_name,
      hospital_name: doctor.hospital_name, reporting_date: targetDate,
      available_working_minutes: cap.available_working_minutes, active_bookings: cap.booked.total,
      daily_slot_capacity: cap.max_daily_capacity,
      utilization_percent: cap.max_daily_capacity > 0
        ? Math.min(100, Math.round(cap.booked.total / cap.max_daily_capacity * 1000) / 10) : 0
    };
  });
  const paymentSummary = db.prepare(`
    SELECT p.status, COUNT(*) AS count, COALESCE(SUM(p.amount), 0) AS total_amount
    FROM payments p LEFT JOIN appointments a ON a.id = p.appointment_id
    WHERE ${appointmentScope} GROUP BY p.status
  `).all(params);

  return {
    reporting_date: targetDate,
    filters: { date: reportDate, hospital_id: hospitalId, department_id: departmentId },
    appointments: { total, completed, cancelled, no_show, breakdown, channels: toCounts(channelBreakdown) },
    metrics: {
      average_waiting_time_mins: wait.minutes ?? 0, measured_waits: wait.sample,
      cancellation_rate_percent: pct(cancelled), no_show_rate_percent: pct(no_show),
      recovered_cancelled_slots: waitlist.ACCEPTED || 0
    },
    queue: toCounts(queue), waitlist, reschedules, department_workload: departmentWorkload,
    doctor_utilization: doctorUtilization, payment_summary: paymentSummary
  };
}

module.exports = { getHospitalAnalytics };
