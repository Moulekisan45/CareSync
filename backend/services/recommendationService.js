const { getDB } = require('../db/database');
const { createNotification } = require('./notificationService');
const { nowIso } = require('../utils/time');

/**
 * Allows authorized doctors to provide pre-consultation instructions, report requirements,
 * preparation notes, referrals, and follow-up guidance (never automated diagnosis).
 */
function upsertRecommendation({
  appointmentId,
  doctorUserId,
  preConsultationInstructions = null,
  requiredReports = null,
  preparationNotes = null,
  referralDepartmentId = null,
  referralNotes = null,
  followUpDays = null,
  followUpNotes = null
}) {
  const db = getDB();
  const profile = db.prepare(`
    SELECT dp.id, u.name as doctor_name
    FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id
    WHERE dp.user_id = ?
  `).get(doctorUserId);
  if (!profile) return { error: 'Doctor profile not found.', statusCode: 404 };

  const appt = db.prepare('SELECT * FROM appointments WHERE id = ? AND doctor_id = ?').get(appointmentId, profile.id);
  if (!appt) return { error: 'Appointment not found or access denied.', statusCode: 404 };

  let recId;
  let version = 1;
  let isUpdate = false;

  const tx = db.transaction(() => {
    const existing = db.prepare('SELECT * FROM doctor_recommendations WHERE appointment_id = ?').get(appointmentId);
    const now = nowIso();

    if (existing) {
      isUpdate = true;
      version = existing.version + 1;
      recId = existing.id;
      db.prepare(`
        UPDATE doctor_recommendations
        SET pre_consultation_instructions = ?, required_reports = ?, preparation_notes = ?,
            referral_department_id = ?, referral_notes = ?, follow_up_days = ?, follow_up_notes = ?,
            version = ?, updated_at = ?
        WHERE id = ?
      `).run(
        preConsultationInstructions,
        requiredReports,
        preparationNotes,
        referralDepartmentId,
        referralNotes,
        followUpDays,
        followUpNotes,
        version,
        now,
        existing.id
      );
    } else {
      const res = db.prepare(`
        INSERT INTO doctor_recommendations (
          appointment_id, doctor_id, patient_id, pre_consultation_instructions,
          required_reports, preparation_notes, referral_department_id, referral_notes,
          follow_up_days, follow_up_notes, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `).run(
        appointmentId,
        profile.id,
        appt.patient_id,
        preConsultationInstructions,
        requiredReports,
        preparationNotes,
        referralDepartmentId,
        referralNotes,
        followUpDays,
        followUpNotes,
        now,
        now
      );
      recId = Number(res.lastInsertRowid);
    }

    const updated = db.prepare('SELECT * FROM doctor_recommendations WHERE id = ?').get(recId);
    db.prepare(`
      INSERT INTO doctor_recommendation_history (recommendation_id, appointment_id, doctor_id, version, snapshot_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(recId, appointmentId, profile.id, version, JSON.stringify(updated), now);

    return updated;
  });

  const recommendation = tx();

  createNotification({
    userId: appt.patient_id,
    type: 'RECOMMENDATION_UPDATED',
    data: { doctorName: profile.doctor_name, date: appt.appointment_date },
    referenceType: 'doctor_recommendation',
    referenceId: recommendation.id,
    dedupeKey: `rec:${recommendation.id}:v${version}`
  });

  return { recommendation, updated: isUpdate };
}

function getRecommendationsForUser({ userId, role, hospitalId, appointmentId = null }) {
  const db = getDB();
  let query = `
    SELECT r.*, a.appointment_date, a.time_slot, u.name as doctor_name, d.name as referral_department_name
    FROM doctor_recommendations r
    JOIN appointments a ON r.appointment_id = a.id
    JOIN doctor_profiles dp ON r.doctor_id = dp.id
    JOIN users u ON dp.user_id = u.id
    LEFT JOIN departments d ON r.referral_department_id = d.id
    WHERE 1=1
  `;
  const params = [];

  if (role === 'patient') {
    query += ' AND r.patient_id = ?';
    params.push(userId);
  } else if (role === 'doctor') {
    const profile = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(userId);
    if (!profile) return [];
    query += ' AND r.doctor_id = ?';
    params.push(profile.id);
  } else if (hospitalId != null) {
    query += ' AND a.hospital_id = ?';
    params.push(hospitalId);
  }

  if (appointmentId) {
    query += ' AND r.appointment_id = ?';
    params.push(appointmentId);
  }

  query += ' ORDER BY r.updated_at DESC';
  const rows = db.prepare(query).all(...params);

  return rows.map((r) => ({
    ...r,
    history: db.prepare('SELECT id, version, snapshot_json, created_at FROM doctor_recommendation_history WHERE recommendation_id = ? ORDER BY version DESC').all(r.id)
  }));
}

module.exports = { upsertRecommendation, getRecommendationsForUser };
