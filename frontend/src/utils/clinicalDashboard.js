export function filterClinicAppointments(appointments, filter) {
  return appointments.filter(item =>
    filter === 'all' || item.status === filter || (filter === 'pending' && item.status === 'confirmed'));
}

export function meanConsultationMinutes(appointments) {
  const measured = appointments.filter(item => item.status === 'completed' && item.actual_start_at && item.actual_end_at)
    .map(item => (Date.parse(item.actual_end_at) - Date.parse(item.actual_start_at)) / 60000)
    .filter(value => Number.isFinite(value) && value >= 0);
  return measured.length ? Math.round(measured.reduce((sum, time) => sum + time, 0) / measured.length) : null;
}

export function matchesReferral(doctor, referral) {
  return doctor.department_id === referral.to_department_id &&
    (referral.to_hospital_id == null || doctor.hospital_id === referral.to_hospital_id) &&
    (referral.to_doctor_id == null || doctor.id === referral.to_doctor_id);
}
