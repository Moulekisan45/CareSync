const { getDB } = require('../db/database');
const {
  validateSlotForBooking,
  recordAppointmentStatusHistory,
  scheduleAppointmentReminders
} = require('./schedulingService');
const { initializePaymentForAppointment } = require('./paymentService');
const { createNotification } = require('./notificationService');
const { nowIso } = require('../utils/time');

const URGENT_SYMPTOM_KEYWORDS = [
  'chest pain', 'difficulty breathing', 'shortness of breath', 'unconscious',
  'severe bleeding', 'stroke', 'paralysis', 'seizure', 'anaphylaxis', 'poison'
];

/**
 * "Not Sure Which Doctor to Consult?" guidance.
 * Never performs automated medical diagnosis — routes routine uncertain cases to General Medicine
 * and shows static urgent-care red-flag guidance when appropriate.
 */
function getDepartmentGuidance({ symptomsText = '', isUrgentFlag = false, hospitalId = null }) {
  const db = getDB();
  const genMed = db.prepare('SELECT * FROM departments WHERE is_general_medicine = 1 LIMIT 1').get()
    || db.prepare('SELECT * FROM departments LIMIT 1').get();

  const lower = String(symptomsText || '').toLowerCase();
  const matchesRedFlag = isUrgentFlag || URGENT_SYMPTOM_KEYWORDS.some((kw) => lower.includes(kw));

  let doctorsInGenMed = [];
  if (genMed) {
    if (hospitalId) {
      doctorsInGenMed = db.prepare(`
        SELECT dp.id as profile_id, dp.hospital_id, u.name, dp.specialization, dp.experience_years, dp.consultation_fee
        FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id
        WHERE dp.department_id = ? AND dp.hospital_id = ? AND dp.is_active = 1
      `).all(genMed.id, hospitalId);
    } else {
      doctorsInGenMed = db.prepare(`
        SELECT dp.id as profile_id, dp.hospital_id, u.name, dp.specialization, dp.experience_years, dp.consultation_fee
        FROM doctor_profiles dp JOIN users u ON dp.user_id = u.id
        WHERE dp.department_id = ? AND dp.is_active = 1
      `).all(genMed.id);
    }
  }

  return {
    disclaimer: 'This guidance assists department selection only and is NOT a medical diagnosis.',
    urgent_care_recommended: matchesRedFlag,
    urgent_care_guidance: matchesRedFlag
      ? 'If you are experiencing a medical emergency (chest pain, breathing difficulty, severe trauma, or sudden neurological symptoms), please proceed immediately to the Hospital Emergency / Casualty Ward. No Aadhaar or advance payment is required.'
      : genMed?.urgent_care_guidance || null,
    recommended_department: genMed,
    available_doctors: doctorsInGenMed
  };
}

function createReferral({
  doctorUserId,
  toDepartmentId,
  toDoctorId = null,
  patientId,
  sourceAppointmentId = null,
  notes,
  priority = 'ROUTINE'
}) {
  if (!toDepartmentId || !patientId || !notes) {
    return { error: 'to_department_id, patient_id, and notes are required.', statusCode: 400 };
  }

  const db = getDB();
  const fromDoc = db.prepare('SELECT id FROM doctor_profiles WHERE user_id = ?').get(doctorUserId);
  if (!fromDoc) return { error: 'Referring doctor profile not found.', statusCode: 404 };

  const dept = db.prepare('SELECT * FROM departments WHERE id = ?').get(toDepartmentId);
  if (!dept) return { error: 'Target department not found.', statusCode: 404 };

  const res = db.prepare(`
    INSERT INTO referrals (
      from_doctor_id, to_department_id, to_doctor_id, patient_id, source_appointment_id, notes, priority, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)
  `).run(
    fromDoc.id,
    toDepartmentId,
    toDoctorId,
    patientId,
    sourceAppointmentId,
    notes,
    priority === 'PRIORITY' ? 'PRIORITY' : 'ROUTINE',
    nowIso()
  );

  const referral = db.prepare('SELECT * FROM referrals WHERE id = ?').get(res.lastInsertRowid);

  createNotification({
    userId: patientId,
    type: 'REFERRAL_CREATED',
    data: { departmentName: dept.name },
    referenceType: 'referral',
    referenceId: referral.id,
    dedupeKey: `ref:${referral.id}`
  });

  return { referral };
}

function bookReferralAppointment({ referralId, patientId, doctorId, dateStr, timeSlot, paymentMode = 'FREE' }) {
  const db = getDB();

  let newAppt = null;
  let doctorName = 'Doctor';

  const tx = db.transaction(() => {
    const ref = db.prepare('SELECT * FROM referrals WHERE id = ?').get(referralId);
    if (!ref) return { error: 'Referral not found.', statusCode: 404 };
    if (ref.patient_id !== patientId) return { error: 'Access denied.', statusCode: 403 };
    if (ref.status !== 'OPEN') return { error: `Referral is already ${ref.status}.`, statusCode: 409 };

    const targetDocId = doctorId || ref.to_doctor_id;
    if (!targetDocId) return { error: 'Please select a specialist doctor in the referred department.', statusCode: 400 };

    const check = validateSlotForBooking(db, targetDocId, dateStr, timeSlot);
    if (!check.valid) return { error: check.error, statusCode: check.status };

    if (check.doctor.department_id && check.doctor.department_id !== ref.to_department_id) {
      return { error: 'Selected doctor does not belong to the referred department.', statusCode: 400 };
    }

    const patient = db.prepare('SELECT fee_exempt FROM users WHERE id = ?').get(patientId);
    doctorName = check.doctor.doctor_name;

    const apptRes = db.prepare(`
      INSERT INTO appointments (
        patient_id, doctor_id, department_id, appointment_date, time_slot,
        duration_mins, start_minute, end_minute, status, booking_type, symptoms,
        original_appointment_date, original_time_slot, estimated_time_slot, priority_level, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'REFERRAL', ?, ?, ?, ?, ?, ?)
    `).run(
      patientId,
      targetDocId,
      ref.to_department_id,
      dateStr,
      timeSlot,
      check.duration,
      check.startMinute,
      check.endMinute,
      `Referral: ${ref.notes}`,
      dateStr,
      timeSlot,
      timeSlot,
      ref.priority === 'PRIORITY' ? 25 : 10,
      nowIso()
    );

    const apptId = Number(apptRes.lastInsertRowid);
    recordAppointmentStatusHistory(db, apptId, null, 'confirmed', patientId, `Booked via referral #${referralId}`);

    initializePaymentForAppointment(db, {
      appointmentId: apptId,
      patientId,
      consultationFee: check.doctor.consultation_fee,
      paymentMode,
      feeExempt: Boolean(patient?.fee_exempt)
    });

    db.prepare("UPDATE referrals SET status = 'BOOKED', booked_appointment_id = ?, to_doctor_id = ? WHERE id = ?")
      .run(apptId, targetDocId, referralId);

    newAppt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
    return { appointment: newAppt, referral: db.prepare('SELECT * FROM referrals WHERE id = ?').get(referralId) };
  });

  const outcome = tx();
  if (!outcome.error && newAppt) {
    scheduleAppointmentReminders(newAppt.id, patientId, doctorName, dateStr, timeSlot);
  }
  return outcome;
}

/**
 * Authorized access to relevant consultation history for a referral.
 * Strictly blocks unrelated doctors/patients (HTTP 403).
 */
function getReferralConsultationHistory({ referralId, requesterUserId, requesterRole }) {
  const db = getDB();
  const ref = db.prepare('SELECT * FROM referrals WHERE id = ?').get(referralId);
  if (!ref) return { error: 'Referral not found.', statusCode: 404 };

  if (requesterRole === 'patient') {
    if (ref.patient_id !== requesterUserId) return { error: 'Access denied.', statusCode: 403 };
  } else if (requesterRole === 'doctor') {
    const doc = db.prepare('SELECT id, department_id FROM doctor_profiles WHERE user_id = ?').get(requesterUserId);
    const isFromDoc = doc && doc.id === ref.from_doctor_id;
    const isToDoc = doc && ((ref.to_doctor_id && doc.id === ref.to_doctor_id) || (!ref.to_doctor_id && doc.department_id === ref.to_department_id));
    if (!isFromDoc && !isToDoc) {
      return { error: 'Access denied. You are not authorized to view this referred patient history.', statusCode: 403 };
    }
  } else if (!['admin', 'staff'].includes(requesterRole)) {
    return { error: 'Access denied.', statusCode: 403 };
  }

  const pastPrescriptions = db.prepare(`
    SELECT p.diagnosis, p.medicines, p.notes, p.created_at, a.appointment_date, u.name as doctor_name
    FROM prescriptions p
    JOIN appointments a ON p.appointment_id = a.id
    JOIN doctor_profiles dp ON a.doctor_id = dp.id
    JOIN users u ON dp.user_id = u.id
    WHERE a.patient_id = ?
    ORDER BY p.created_at DESC LIMIT 10
  `).all(ref.patient_id);

  const pastRecommendations = db.prepare(`
    SELECT r.pre_consultation_instructions, r.required_reports, r.preparation_notes, r.created_at
    FROM doctor_recommendations r
    WHERE r.patient_id = ?
    ORDER BY r.created_at DESC LIMIT 10
  `).all(ref.patient_id);

  return {
    referral: ref,
    consultation_history: {
      prescriptions: pastPrescriptions,
      recommendations: pastRecommendations
    }
  };
}

module.exports = {
  getDepartmentGuidance,
  createReferral,
  bookReferralAppointment,
  getReferralConsultationHistory
};
