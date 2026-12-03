const { getDB } = require('../db/database');
const {
  validateSlotForBooking,
  recordAppointmentStatusHistory,
  scheduleAppointmentReminders
} = require('./schedulingService');
const { initializePaymentForAppointment } = require('./paymentService');
const { createNotification } = require('./notificationService');
const { nowIso, isCalendarDate, getHospitalTodayDateStr, timeStringToMinutes, minutesToTime12 } = require('../utils/time');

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
  toHospitalId = null,
  patientId,
  sourceAppointmentId = null,
  notes,
  priority = 'ROUTINE'
}) {
  if (!toDepartmentId || !patientId || typeof notes !== 'string' || !notes.trim() || notes.length > 2000) {
    return { error: 'to_department_id, patient_id, and notes are required.', statusCode: 400 };
  }

  const db = getDB();
  const fromDoc = db.prepare('SELECT id, hospital_id FROM doctor_profiles WHERE user_id = ?').get(doctorUserId);
  if (!fromDoc) return { error: 'Referring doctor profile not found.', statusCode: 404 };

  const dept = db.prepare('SELECT * FROM departments WHERE id = ?').get(toDepartmentId);
  if (!dept) return { error: 'Target department not found.', statusCode: 404 };
  const source = db.prepare(`
    SELECT id, hospital_id FROM appointments WHERE doctor_id = ? AND patient_id = ? AND (? IS NULL OR id = ?)
    ORDER BY appointment_date DESC, id DESC LIMIT 1
  `).get(fromDoc.id, patientId, sourceAppointmentId, sourceAppointmentId);
  if (!source) return { error: 'A visit with the referring doctor is required.', statusCode: 403 };
  const target = toDoctorId ? db.prepare('SELECT * FROM doctor_profiles WHERE id = ? AND is_active = 1').get(toDoctorId) : null;
  const hospital = toHospitalId ?? target?.hospital_id ?? source.hospital_id ?? fromDoc.hospital_id;
  if (toDoctorId && (!target || target.department_id !== toDepartmentId || target.hospital_id !== hospital)) {
    return { error: 'Select a specialist in the chosen hospital and department.', statusCode: 400 };
  }
  if (hospital != null && !db.prepare(`
    SELECT 1 FROM hospital_departments hd JOIN hospitals h ON h.id = hd.hospital_id
    WHERE h.id = ? AND hd.department_id = ? AND h.is_active = 1 AND hd.is_active = 1
  `).get(hospital, toDepartmentId)) return { error: 'The target hospital does not offer this specialty.', statusCode: 400 };

  const res = db.prepare(`
    INSERT INTO referrals (
      from_doctor_id, to_department_id, to_doctor_id, to_hospital_id, patient_id, source_appointment_id, notes, priority, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)
  `).run(
    fromDoc.id,
    toDepartmentId,
    toDoctorId,
    hospital,
    patientId,
    source.id,
    notes.trim(),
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
  const minute = timeStringToMinutes(timeSlot);
  if (!isCalendarDate(dateStr) || dateStr < getHospitalTodayDateStr() || minute == null) {
    return { statusCode: 400, error: 'Choose a valid upcoming date for the referral.' };
  }
  const slot = minutesToTime12(minute);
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

    const check = validateSlotForBooking(db, targetDocId, dateStr, slot, { bookingType: 'REFERRAL' });
    if (!check.valid) return { error: check.error, statusCode: check.status };

    if (check.doctor.department_id !== ref.to_department_id ||
        (ref.to_doctor_id != null && ref.to_doctor_id !== targetDocId) ||
        (ref.to_hospital_id != null && ref.to_hospital_id !== check.doctor.hospital_id)) {
      return { error: 'Selected doctor does not match the referral destination.', statusCode: 400 };
    }

    const patient = db.prepare('SELECT fee_exempt FROM users WHERE id = ?').get(patientId);
    const source = db.prepare('SELECT family_member_id FROM appointments WHERE id = ?').get(ref.source_appointment_id);
    doctorName = check.doctor.doctor_name;

    const apptRes = db.prepare(`
      INSERT INTO appointments (
        patient_id, doctor_id, department_id, family_member_id, appointment_date, time_slot,
        duration_mins, start_minute, end_minute, status, booking_type, symptoms,
        original_appointment_date, original_time_slot, estimated_time_slot, priority_level, created_at, hospital_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', 'REFERRAL', ?, ?, ?, ?, ?, ?, ?)
    `).run(
      patientId,
      targetDocId,
      ref.to_department_id,
      source?.family_member_id ?? null,
      dateStr,
      slot,
      check.duration,
      check.startMinute,
      check.endMinute,
      `Referral: ${ref.notes}`,
      dateStr,
      slot,
      slot,
      ref.priority === 'PRIORITY' ? 25 : 10,
      nowIso(),
      check.doctor.hospital_id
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
    scheduleAppointmentReminders(newAppt.id, patientId, doctorName, dateStr, slot);
  }
  return outcome;
}

/**
 * Authorized access to relevant consultation history for a referral.
 * Strictly blocks unrelated doctors/patients (HTTP 403).
 */
function getReferralConsultationHistory({ referralId, requesterUserId, requesterRole, requesterHospitalId }) {
  const db = getDB();
  const ref = db.prepare('SELECT * FROM referrals WHERE id = ?').get(referralId);
  if (!ref) return { error: 'Referral not found.', statusCode: 404 };

  if (requesterRole === 'patient') {
    if (ref.patient_id !== requesterUserId) return { error: 'Access denied.', statusCode: 403 };
  } else if (requesterRole === 'doctor') {
    const doc = db.prepare('SELECT id, department_id, hospital_id FROM doctor_profiles WHERE user_id = ?').get(requesterUserId);
    const isFromDoc = doc && doc.id === ref.from_doctor_id;
    const isToDoc = doc && (ref.to_doctor_id === doc.id || (!ref.to_doctor_id && ref.to_hospital_id != null &&
      doc.hospital_id === ref.to_hospital_id && doc.department_id === ref.to_department_id));
    if (!isFromDoc && !isToDoc) {
      return { error: 'Access denied. You are not authorized to view this referred patient history.', statusCode: 403 };
    }
  } else if (['admin', 'staff'].includes(requesterRole)) {
    if (requesterHospitalId != null && !db.prepare(`
      SELECT 1 FROM doctor_profiles source
      LEFT JOIN appointments a ON a.id = ?
      LEFT JOIN doctor_profiles destination ON destination.id = ?
      WHERE source.id = ? AND (COALESCE(a.hospital_id, source.hospital_id) = ? OR COALESCE(?, destination.hospital_id) = ?)
    `).get(ref.source_appointment_id, ref.to_doctor_id, ref.from_doctor_id, requesterHospitalId, ref.to_hospital_id, requesterHospitalId)) {
      return { error: 'Access denied.', statusCode: 403 };
    }
  } else {
    return { error: 'Access denied.', statusCode: 403 };
  }

  const scope = ['staff', 'admin'].includes(requesterRole) ? requesterHospitalId : null;
  const pastPrescriptions = db.prepare(`
    SELECT p.diagnosis, p.medicines, p.notes, p.created_at, a.appointment_date, u.name as doctor_name
    FROM prescriptions p
    JOIN appointments a ON p.appointment_id = a.id
    JOIN doctor_profiles dp ON a.doctor_id = dp.id
    JOIN users u ON dp.user_id = u.id
    WHERE a.patient_id = ? AND (? IS NULL OR a.hospital_id = ?)
    ORDER BY p.created_at DESC LIMIT 10
  `).all(ref.patient_id, scope, scope);

  const pastRecommendations = db.prepare(`
    SELECT r.pre_consultation_instructions, r.required_reports, r.preparation_notes, r.created_at
    FROM doctor_recommendations r
    JOIN appointments a ON a.id = r.appointment_id
    WHERE r.patient_id = ? AND (? IS NULL OR a.hospital_id = ?)
    ORDER BY r.created_at DESC LIMIT 10
  `).all(ref.patient_id, scope, scope);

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
