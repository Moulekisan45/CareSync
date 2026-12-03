// A patient is visible at a hospital with a registration or an existing encounter there.
function findHospitalPatient(db, hospitalId, { id = null, uid = null }) {
  return db.prepare(`
    SELECT u.id, u.name, u.patient_uid
    FROM users u
    WHERE u.role = 'patient' AND (? IS NULL OR u.id = ?) AND (? IS NULL OR u.patient_uid = ?) AND (
      u.hospital_id = ? OR EXISTS (
        SELECT 1 FROM users registrar WHERE registrar.id = u.registered_by_staff_id AND registrar.hospital_id = ?
      ) OR EXISTS (
        SELECT 1 FROM appointments a WHERE a.hospital_id = ? AND a.patient_id = u.id
      ) OR EXISTS (
        SELECT 1 FROM opd_queue q WHERE q.hospital_id = ? AND q.patient_id = u.id
      )
    )
  `).get(id, id, uid, uid, hospitalId, hospitalId, hospitalId, hospitalId);
}

module.exports = { findHospitalPatient };
