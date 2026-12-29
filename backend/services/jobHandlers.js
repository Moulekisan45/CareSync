const { getDB } = require('../db/database');
const { registerJobHandler } = require('./jobProcessor');
const { expireOverdueOffer } = require('./waitlistService');
const { createNotification } = require('./notificationService');

function registerAllJobHandlers() {
  registerJobHandler('CARE_NOTICE',require('./followCare').delivery);
  // 1. Waitlist 10-minute reservation expiry
  registerJobHandler('WAITLIST_OFFER_EXPIRE', async (payload) => {
    if (!payload.waitlistId) return;
    expireOverdueOffer(payload.waitlistId);
  });

  // 2. 24-hour and 2-hour appointment reminders
  registerJobHandler('APPOINTMENT_REMINDER', async (payload) => {
    const db = getDB();
    const appt = db.prepare('SELECT id, status, patient_id FROM appointments WHERE id = ?').get(payload.appointmentId);
    if (!appt || !['confirmed', 'pending', 'checked_in'].includes(appt.status)) {
      return;
    }

    createNotification({
      userId: appt.patient_id,
      type: payload.reminderType,
      data: {
        doctorName: payload.doctorName,
        date: payload.date,
        timeSlot: payload.timeSlot
      },
      referenceType: 'appointment',
      referenceId: appt.id,
      dedupeKey: `${payload.reminderType}:appt:${appt.id}`
    });
  });
}

module.exports = { registerAllJobHandlers };
