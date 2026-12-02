const { getDB } = require('../db/database');
const { timeStringToMinutes } = require('../utils/time');

function getHospitalAnalytics() {
  const db = getDB();

  const totalAppts = db.prepare('SELECT COUNT(*) as c FROM appointments').get().c;
  const statusBreakdown = db.prepare(`
    SELECT status, COUNT(*) as count FROM appointments GROUP BY status
  `).all();

  const countByStatus = {};
  for (const row of statusBreakdown) countByStatus[row.status] = row.count;

  const cancelledCount = countByStatus.cancelled || 0;
  const noShowCount = countByStatus.no_show || 0;
  const completedCount = countByStatus.completed || 0;

  const cancellationRate = totalAppts > 0 ? Math.round((cancelledCount / totalAppts) * 1000) / 10 : 0;
  const noShowRate = totalAppts > 0 ? Math.round((noShowCount / totalAppts) * 1000) / 10 : 0;

  // Average OPD wait time (minutes between checked_in_at and called_at, or estimated_wait_mins)
  const waitRow = db.prepare(`
    SELECT AVG(
      CASE
        WHEN called_at IS NOT NULL AND checked_in_at IS NOT NULL
        THEN (julianday(called_at) - julianday(checked_in_at)) * 1440.0
        ELSE estimated_wait_mins
      END
    ) as avg_wait
    FROM opd_queue
  `).get();
  const avgWaitTimeMins = waitRow && waitRow.avg_wait !== null ? Math.round(waitRow.avg_wait * 10) / 10 : 0;

  // Recovered cancelled slots via FIFO waiting list
  const recoveredSlots = db.prepare(`
    SELECT COUNT(*) as c FROM waiting_list WHERE status = 'ACCEPTED'
  `).get().c;

  // Doctor utilization (booked active minutes vs daily capacity minutes across active appointments)
  const doctors = db.prepare(`
    SELECT dp.id, u.name, dp.start_time, dp.end_time, dp.consultation_duration_mins,
           (SELECT COUNT(*) FROM appointments a WHERE a.doctor_id = dp.id AND a.status IN ('confirmed','checked_in','in_consultation','completed')) as active_bookings
    FROM doctor_profiles dp
    JOIN users u ON dp.user_id = u.id
    WHERE dp.is_active = 1
  `).all();

  const doctorUtilization = doctors.map((d) => {
    const startM = timeStringToMinutes(d.start_time) || 540;
    const endM = timeStringToMinutes(d.end_time) || 1020;
    const dailyCapacitySlots = Math.max(1, Math.floor((endM - startM) / (d.consultation_duration_mins || 30)));
    const utilPct = Math.min(100, Math.round((d.active_bookings / dailyCapacitySlots) * 1000) / 10);
    return {
      doctor_id: d.id,
      doctor_name: d.name,
      active_bookings: d.active_bookings,
      daily_slot_capacity: dailyCapacitySlots,
      utilization_percent: utilPct
    };
  });

  const paymentSummary = db.prepare(`
    SELECT status, COUNT(*) as count, COALESCE(SUM(amount), 0) as total_amount
    FROM payments GROUP BY status
  `).all();

  return {
    appointments: {
      total: totalAppts,
      completed: completedCount,
      cancelled: cancelledCount,
      no_show: noShowCount,
      breakdown: countByStatus
    },
    metrics: {
      average_waiting_time_mins: avgWaitTimeMins,
      cancellation_rate_percent: cancellationRate,
      no_show_rate_percent: noShowRate,
      recovered_cancelled_slots: recoveredSlots
    },
    doctor_utilization: doctorUtilization,
    payment_summary: paymentSummary
  };
}

module.exports = { getHospitalAnalytics };
