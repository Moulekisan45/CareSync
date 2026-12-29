const { findHospitalPatient } = require('./opdPatientService');
const { getDB } = require('../db/database');
const { getNumericSetting } = require('../config/hospital');
const { hasHospitalAccess, requireDoctorAccess } = require('../middleware/auth');
const {
  getDoctorScheduleForDate, validateSlotForBooking, recordAppointmentStatusHistory, scheduleAppointmentReminders
} = require('./schedulingService');
const { initializePaymentForAppointment } = require('./paymentService');
const { createNotification } = require('./notificationService');
const { autoAllocateDoctor } = require('./hospitalService');
const { nowIso } = require('../utils/time');

function bookAppointment(actor, input, { onBooked = null } = {}) {
  const {
    doctor_id,
    hospital_id = null,
    department_id = null,
    auto_assign = false,
    appointment_date,
    time_slot,
    symptoms,
    family_member_id = null,
    payment_mode = 'FREE',
    booking_type = 'ONLINE',
    is_emergency = false,
    patient_id: bodyPatientId
  } = input;

  const useAutoAssign = Boolean(auto_assign) || (!doctor_id && hospital_id && department_id);
  if (!appointment_date) {
    return { statusCode: 400, error: 'appointment_date is required.' };
  }
  if (!useAutoAssign && (!doctor_id || (!time_slot && !onBooked))) {
    return { statusCode: 400, error: 'doctor_id and time_slot are required (or provide hospital_id, department_id, and auto_assign=true).' };
  }
  if (useAutoAssign && (!hospital_id || !department_id)) {
    return { statusCode: 400, error: 'hospital_id and department_id are required for automatic doctor allocation.' };
  }

  if (is_emergency && actor.role === 'patient') {
    return { error: 'Only authorized hospital staff can mark an emergency.', statusCode: 403 };
  }

  const effectiveBookingType = is_emergency
    ? 'EMERGENCY'
    : (['staff', 'admin'].includes(actor.role) && ['ONLINE', 'WALK_IN', 'REFERRAL'].includes(booking_type))
      ? booking_type
      : 'ONLINE';

  if (['staff', 'admin'].includes(actor.role) && hospital_id && !hasHospitalAccess(actor, Number(hospital_id))) {
    return { statusCode: 403, error: 'Access denied. Staff can only book appointments at their assigned hospital.' };
  }

  const db = getDB();
  const targetPatientId = (['staff', 'admin'].includes(actor.role) && bodyPatientId)
    ? Number(bodyPatientId)
    : actor.id;

  const patient = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'patient'").get(targetPatientId);
  if (!patient) return { statusCode: 404, error: 'Patient not found.' };

  // Validate family member belongs to patient if specified
  if (family_member_id) {
    const fm = db.prepare('SELECT id FROM family_members WHERE id = ? AND primary_user_id = ?').get(family_member_id, targetPatientId);
    if (!fm) return { statusCode: 404, error: 'Family member profile not found.' };
  }

  let created = null;
  let paymentInfo = null;
  let doctorName = 'Doctor';
  let finalTimeSlot = time_slot;

  const bookTransaction = db.transaction(() => {
    // Check booking restrictions & active booking limit (exempt for emergency care)
    if (!is_emergency) {
      if (patient.booking_restricted_until && patient.booking_restricted_until > nowIso()) {
        return { statusCode: 403, error: `Booking temporarily restricted until ${patient.booking_restricted_until} due to repeated late cancellations or no-shows. Contact hospital staff for override.` };
      }

      const maxActive = getNumericSetting('max_active_bookings_per_patient') || 3;
      const activeCount = db.prepare(`
        SELECT COUNT(*) as c FROM appointments
        WHERE patient_id = ? AND status IN ('pending', 'confirmed', 'checked_in')
      `).get(targetPatientId).c;

      if (activeCount >= maxActive) {
        return { statusCode: 429, error: `Active booking limit (${maxActive}) reached. Complete or cancel an existing appointment first.` };
      }
    }

    let targetDoctorId = doctor_id ? Number(doctor_id) : null;
    let targetTimeSlot = time_slot || null;

    if (useAutoAssign) {
      const allocated = autoAllocateDoctor(db, {
        hospitalId: Number(hospital_id),
        departmentId: Number(department_id),
        dateStr: appointment_date,
        timeSlot: targetTimeSlot,
        bookingType: effectiveBookingType
      });
      if (allocated.error) {
        return { error: allocated.error, statusCode: allocated.statusCode || 409 };
      }
      targetDoctorId = allocated.doctor.id;
      targetTimeSlot = allocated.timeSlot;
    }

    if (onBooked && !useAutoAssign) {
      const doctor = requireDoctorAccess(db, actor, targetDoctorId);
      if (department_id && doctor.department_id !== Number(department_id)) {
        return { error: 'The doctor is outside the selected department.', statusCode: 400 };
      }
      if (!targetTimeSlot) {
        const schedule = getDoctorScheduleForDate(targetDoctorId, appointment_date);
        targetTimeSlot = schedule.slots?.find(slot => slot.available)?.time;
        if (!targetTimeSlot) return { error: schedule.message || 'No walk-in slots are available.', statusCode: 409 };
      }
    }

    const check = validateSlotForBooking(db, targetDoctorId, appointment_date, targetTimeSlot, {
      bookingType: effectiveBookingType
    });
    if (!check.valid) {
      return { error: check.error, statusCode: check.status };
    }

    if (['staff', 'admin'].includes(actor.role) && !hasHospitalAccess(actor, check.doctor.hospital_id)) {
      return { error: 'Access denied. Staff can only book appointments at their assigned hospital.', statusCode: 403 };
    }

    if (onBooked) {
      if (actor.hospital_id != null && !findHospitalPatient(db, check.doctor.hospital_id, { id: targetPatientId })) {
        return { error: 'Patient was not found in records for this hospital.', statusCode: 404 };
      }
      const active = db.prepare(`
        SELECT id FROM opd_queue
        WHERE patient_id = ? AND family_member_id IS ? AND hospital_id IS ?
          AND (doctor_id = ? OR (source = 'WALK_IN' AND department_id = ?))
          AND queue_date = ? AND status IN ('WAITING', 'IN_CONSULTATION')
      `).get(targetPatientId, family_member_id, check.doctor.hospital_id, targetDoctorId, check.doctor.department_id, appointment_date);
      if (active) return { error: 'This patient already has an active token in the selected queue.', statusCode: 409 };
    }

    doctorName = check.doctor.doctor_name;
    finalTimeSlot = targetTimeSlot;

    const apptRes = db.prepare(`
      INSERT INTO appointments (
        patient_id, doctor_id, hospital_id, department_id, family_member_id, appointment_date, time_slot,
        duration_mins, start_minute, end_minute, status, booking_type, symptoms,
        original_appointment_date, original_time_slot, estimated_time_slot,
        is_emergency, priority_level, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      targetPatientId,
      targetDoctorId,
      check.doctor.hospital_id || (hospital_id ? Number(hospital_id) : null),
      check.doctor.department_id || (department_id ? Number(department_id) : null),
      family_member_id,
      appointment_date,
      targetTimeSlot,
      check.duration,
      check.startMinute,
      check.endMinute,
      effectiveBookingType,
      symptoms || null,
      appointment_date,
      targetTimeSlot,
      targetTimeSlot,
      is_emergency ? 1 : 0,
      is_emergency ? 100 : 0,
      nowIso()
    );

    const apptId = Number(apptRes.lastInsertRowid);
    recordAppointmentStatusHistory(db, apptId, null, 'confirmed', actor.id, useAutoAssign ? 'Appointment booked (auto-allocated doctor)' : 'Appointment booked');

    paymentInfo = initializePaymentForAppointment(db, {
      appointmentId: apptId,
      patientId: targetPatientId,
      consultationFee: check.doctor.consultation_fee,
      paymentMode: payment_mode,
      isEmergency: Boolean(is_emergency),
      feeExempt: Boolean(patient.fee_exempt)
    });

    if (input.follow_plan != null) require("./followCare").link(actor,input,apptId);
    const extra = onBooked ? onBooked(db, apptId) : {};
    created = db.prepare(`
      SELECT a.*, u.name as doctor_name, dp.specialization, dp.consultation_fee,
             d.name as department_name, h.name as hospital_name, h.code as hospital_code
      FROM appointments a
      JOIN doctor_profiles dp ON a.doctor_id = dp.id
      JOIN users u ON dp.user_id = u.id
      LEFT JOIN departments d ON a.department_id = d.id
      LEFT JOIN hospitals h ON a.hospital_id = h.id
      WHERE a.id = ?
    `).get(apptId);

    return { appointment: created, auto_allocated: useAutoAssign, ...extra };
  });

  const outcome = bookTransaction();
  if (outcome.error) return outcome;

  if (!onBooked) {
    scheduleAppointmentReminders(created.id, targetPatientId, doctorName, appointment_date, finalTimeSlot);
    createNotification({
      userId: targetPatientId,
      type: 'APPOINTMENT_CONFIRMED',
      data: { doctorName, date: appointment_date, timeSlot: finalTimeSlot },
      referenceType: 'appointment',
      referenceId: created.id,
      dedupeKey: `appt_conf:${created.id}`
    });
  }

  return { ...outcome, payment: paymentInfo.payment, gateway_order: paymentInfo.gateway_order || undefined };
}

module.exports = { bookAppointment };
