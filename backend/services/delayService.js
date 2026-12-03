const { getActiveConsultation, getQueuePause, transitionQueueEntry, recalculateQueueWaitTimes } = require('./opdQueueService');
const { getDB } = require('../db/database');
const { getNumericSetting } = require('../config/hospital');
const {
  nowIso,
  timeStringToMinutes,
  minutesToTime12,
  hospitalLocalToUtcDate,
  addDaysToDateStr,
  getDayAbbrev,
  intervalsOverlap
} = require('../utils/time');
const {
  recordAppointmentStatusHistory,
  getDoctorBreaksForDay,
  getDoctorScheduleForDate
} = require('./schedulingService');
const { createNotification } = require('./notificationService');

function getHospitalLocalMinutesFromDate(dateObj) {
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: process.env.HOSPITAL_TIMEZONE || 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(dateObj);
  return timeStringToMinutes(formatted);
}

/**
 * Propagates consultation delays across remaining active appointments for a doctor on a given date.
 * Preserves original_appointment_date and original_time_slot while updating estimated_time_slot & delay_mins.
 */
function recalculateDelaysForDoctorDate(doctorId, dateStr, actualFinishMinute = null, hospitalId = null) {
  const db = getDB();
  const doctor = db.prepare(`
    SELECT dp.*, u.name as doctor_name
    FROM doctor_profiles dp
    JOIN users u ON dp.user_id = u.id
    WHERE dp.id = ?
  `).get(doctorId);
  if (!doctor) return { error: 'Doctor not found.', statusCode: 404 };

  const docEndMin = timeStringToMinutes(doctor.end_time);
  const dayAbbrev = getDayAbbrev(dateStr);
  const breaks = getDoctorBreaksForDay(db, doctorId, dayAbbrev);
  const thresholdMins = getNumericSetting('significant_delay_threshold_mins') || 15;

  const pendingAppts = db.prepare(`
    SELECT * FROM appointments
    WHERE doctor_id = ? AND appointment_date = ?
      AND status IN ('confirmed', 'checked_in', 'pending') AND (? IS NULL OR hospital_id = ?)
    ORDER BY start_minute ASC, id ASC
  `).all(doctorId, dateStr, hospitalId, hospitalId);

  // Determine running cursor: either actualFinishMinute or latest completed/in_consultation delay
  let cursorMin = actualFinishMinute;
  if (cursorMin === null) {
    const lastCompleted = db.prepare(`
      SELECT end_minute, actual_end_at FROM appointments
      WHERE doctor_id = ? AND appointment_date = ? AND status = 'completed' AND actual_end_at IS NOT NULL
        AND (? IS NULL OR hospital_id = ?)
      ORDER BY id DESC LIMIT 1
    `).get(doctorId, dateStr, hospitalId, hospitalId);

    if (lastCompleted && lastCompleted.actual_end_at) {
      cursorMin = getHospitalLocalMinutesFromDate(new Date(lastCompleted.actual_end_at));
    }
  }

  if (cursorMin === null) {
    return { doctor_id: doctorId, date: dateStr, updated: [] };
  }

  const affectedNotifications = [];
  const updated = [];

  const tx = db.transaction(() => {
    let runningCursor = cursorMin;

    for (const appt of pendingAppts) {
      const duration = appt.duration_mins || doctor.consultation_duration_mins || 30;
      const buffer = doctor.buffer_mins || 0;

      // Estimated start is max(scheduled start, runningCursor)
      let estStart = Math.max(appt.start_minute, runningCursor);

      // Push past any doctor break that overlaps [estStart, estStart + duration)
      for (const b of breaks) {
        const bStart = timeStringToMinutes(b.start_time);
        const bEnd = timeStringToMinutes(b.end_time);
        if (bStart !== null && bEnd !== null && intervalsOverlap(estStart, estStart + duration, bStart, bEnd)) {
          estStart = bEnd;
        }
      }

      const estEnd = estStart + duration;
      const delayMins = Math.max(0, estStart - appt.start_minute);
      const overflow = estEnd > docEndMin ? 1 : 0;
      const estLabel = minutesToTime12(estStart);

      db.prepare(`
        UPDATE appointments
        SET estimated_time_slot = ?, delay_mins = ?, overflow_reschedule_recommended = ?
        WHERE id = ?
      `).run(estLabel, delayMins, overflow, appt.id);

      // Also update OPD queue estimated wait if checked in
      if (delayMins > 0) {
        db.prepare(`
          UPDATE opd_queue SET estimated_wait_mins = MAX(estimated_wait_mins, ?)
          WHERE appointment_id = ? AND status = 'WAITING'
        `).run(delayMins, appt.id);
      }

      const item = {
        appointment_id: appt.id,
        patient_id: appt.patient_id,
        original_time_slot: appt.original_time_slot || appt.time_slot,
        estimated_time_slot: estLabel,
        delay_mins: delayMins,
        overflow: Boolean(overflow)
      };
      updated.push(item);

      if (delayMins >= thresholdMins || overflow) {
        affectedNotifications.push(item);
      }

      runningCursor = estEnd + buffer;
    }
  });

  tx();

  // Offer alternative slots for overflow patients and send notifications
  for (const item of affectedNotifications) {
    let alternatives = [];
    if (item.overflow) {
      const nextDay = findNextOpenSlots(doctorId, dateStr, 3);
      alternatives = nextDay;
    }

    createNotification({
      userId: item.patient_id,
      type: 'CONSULTATION_DELAY',
      data: {
        doctorName: doctor.doctor_name,
        originalSlot: item.original_time_slot,
        estimatedSlot: item.estimated_time_slot,
        delayMins: item.delay_mins,
        overflow: item.overflow,
        alternatives
      },
      referenceType: 'appointment',
      referenceId: item.appointment_id,
      dedupeKey: `delay:${item.appointment_id}:${item.delay_mins}:${item.overflow ? 1 : 0}`
    });
  }

  return { doctor_id: doctorId, date: dateStr, updated };
}

function findNextOpenSlots(doctorId, afterDateStr, maxSlots = 3) {
  const results = [];
  for (let offset = 1; offset <= 7 && results.length < maxSlots; offset++) {
    const nextStr = addDaysToDateStr(afterDateStr, offset);
    const sched = getDoctorScheduleForDate(doctorId, nextStr);
    if (sched.available && sched.slots) {
      for (const s of sched.slots) {
        if (s.available) {
          results.push({ date: nextStr, time_slot: s.time });
          if (results.length >= maxSlots) break;
        }
      }
    }
  }
  return results;
}

function startConsultation({ appointmentId, doctorUserId }) {
  const db = getDB();
  const profile = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(doctorUserId);
  if (!profile) return { error: 'Doctor profile not found.', statusCode: 404 };

  return db.transaction(() => {
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ? AND doctor_id = ?').get(appointmentId, profile.id);
    if (!appt) return { error: 'Appointment not found or access denied.', statusCode: 404 };
    if (appt.status === 'in_consultation') return { appointment: appt };
    if (!['confirmed', 'pending', 'checked_in'].includes(appt.status)) {
      return { error: `Cannot start consultation from status ${appt.status}.`, statusCode: 400 };
    }

    const entry = db.prepare('SELECT * FROM opd_queue WHERE appointment_id = ?').get(appt.id);
    if (entry) {
      const outcome = transitionQueueEntry(db, entry, 'IN_CONSULTATION', { id: doctorUserId, role: 'doctor' });
      if (outcome.error) return outcome;
    } else {
      if (getQueuePause(db, profile.id, appt.hospital_id, appt.appointment_date) && !appt.is_emergency) {
        return { error: 'Routine queue is paused.', statusCode: 409 };
      }
      if (getActiveConsultation(db, profile.id, appt.hospital_id, appt.appointment_date)) {
        return { error: 'Finish the current consultation before starting another.', statusCode: 409 };
      }
      db.prepare("UPDATE appointments SET status = 'in_consultation', actual_start_at = ? WHERE id = ?").run(nowIso(), appt.id);
      recordAppointmentStatusHistory(db, appt.id, appt.status, 'in_consultation', doctorUserId, 'Consultation started');
      recalculateQueueWaitTimes(db, profile.id, appt.appointment_date, appt.hospital_id);
    }

    return { appointment: db.prepare('SELECT * FROM appointments WHERE id = ?').get(appt.id) };
  })();
}

function endConsultation({ appointmentId, doctorUserId, overrideActualEndAt = null, simulatedOverrunMins = null }) {
  const db = getDB();
  const profile = db.prepare('SELECT id, consultation_duration_mins FROM doctor_profiles WHERE user_id = ?').get(doctorUserId);
  if (!profile) return { error: 'Doctor profile not found.', statusCode: 404 };

  const now = overrideActualEndAt || nowIso();
  const outcome = db.transaction(() => {
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ? AND doctor_id = ?').get(appointmentId, profile.id);
    if (!appt) return { error: 'Appointment not found or access denied.', statusCode: 404 };
    if (appt.status === 'completed') return { appointment: appt, alreadyCompleted: true };
    if (!['in_consultation', 'checked_in', 'confirmed', 'pending'].includes(appt.status)) {
      return { error: 'Appointment can no longer be completed.', statusCode: 409 };
    }
    const entry = db.prepare('SELECT * FROM opd_queue WHERE appointment_id = ?').get(appt.id);
    if (entry) {
      const result = transitionQueueEntry(db, entry, 'COMPLETED', { id: doctorUserId, role: 'doctor' }, now);
      if (result.error) return result;
    } else {
      db.prepare("UPDATE appointments SET status = 'completed', actual_end_at = ? WHERE id = ?").run(now, appt.id);
      recordAppointmentStatusHistory(db, appt.id, appt.status, 'completed', doctorUserId, 'Consultation completed');
      recalculateQueueWaitTimes(db, profile.id, appt.appointment_date, appt.hospital_id);
    }
    return { appointment: appt };
  })();
  if (outcome.error) return outcome;
  const appt = outcome.appointment;
  if (outcome.alreadyCompleted) return { appointment: appt, overrun_detected: false, delay_propagation: null };

  // Determine finish minute in hospital timezone or via explicit overrun for deterministic testing
  let finishMin;
  if (simulatedOverrunMins !== null && simulatedOverrunMins !== undefined) {
    finishMin = appt.end_minute + Number(simulatedOverrunMins);
  } else {
    const apptEndUtc = hospitalLocalToUtcDate(appt.appointment_date, minutesToTime12(appt.end_minute));
    const endUtc = new Date(now);
    const diffMins = apptEndUtc ? Math.round((endUtc.getTime() - apptEndUtc.getTime()) / 60000) : 0;
    finishMin = diffMins > 0 ? appt.end_minute + diffMins : appt.end_minute;
  }

  let delayResult = null;
  if (finishMin > appt.end_minute) {
    delayResult = recalculateDelaysForDoctorDate(profile.id, appt.appointment_date, finishMin, appt.hospital_id);
  }

  return {
    appointment: db.prepare('SELECT * FROM appointments WHERE id = ?').get(appt.id),
    overrun_detected: finishMin > appt.end_minute,
    delay_propagation: delayResult
  };
}

module.exports = {
  recalculateDelaysForDoctorDate,
  findNextOpenSlots,
  startConsultation,
  endConsultation
};
