const { getDB } = require('../db/database');
const { getQueuePause } = require('../services/opdQueueService');
const { getDoctorScheduleForDate } = require('../services/schedulingService');
const { calculateDoctorDailyCapacity } = require('../services/hospitalService');
const { HttpError } = require('../middleware/errors');
const { getHospitalTodayDateStr, isCalendarDate, timeStringToMinutes } = require('../utils/time');
const { specialties, descriptionForSpecialty } = require('../utils/specialties');

function directory(queryParams,profilesOnly=false){
  const db = getDB();
  const { specialization, specialty, department_id, hospital_id, date, district, available_time } = queryParams;
  const capacityDate = date || getHospitalTodayDateStr();
  const requestedMinute = available_time === undefined ? null : timeStringToMinutes(available_time);
  if (available_time !== undefined && requestedMinute === null) {
    throw new HttpError(400,'Choose a valid appointment time.');
  }

  let query = `
    SELECT u.name,
           dp.id as profile_id, dp.id, dp.hospital_id, dp.department_id, dp.specialization, dp.experience_years,
           dp.consultation_fee, dp.available_days, dp.start_time, dp.end_time,
           dp.consultation_duration_mins, dp.buffer_mins, dp.is_active, dp.bio,
           dp.online_quota, dp.walkin_quota, dp.referral_quota,
           d.name as department_name, d.code as department_code,
           h.name as hospital_name, h.code as hospital_code, h.type as hospital_type, h.address as hospital_address
    FROM users u
    JOIN doctor_profiles dp ON u.id = dp.user_id
    LEFT JOIN departments d ON dp.department_id = d.id
    LEFT JOIN hospitals h ON dp.hospital_id = h.id
    WHERE u.role = 'doctor' AND u.is_active = 1 AND dp.is_active = 1 AND (h.id IS NULL OR h.is_active = 1)
      AND NOT EXISTS (SELECT 1 FROM hospital_departments hd
        WHERE hd.hospital_id = dp.hospital_id AND hd.department_id = dp.department_id AND hd.is_active = 0)
  `;
  const params = [];

  const cleanSpec = typeof specialization === 'string' ? specialization.trim() : '';
  const exactCare = specialties.find(pair => pair.some(text => text.toLowerCase() === cleanSpec.toLowerCase()));
  if (cleanSpec && !exactCare) {
    const matched = specialties.filter(([name, description]) =>
      `${name} ${description}`.toLowerCase().includes(cleanSpec.toLowerCase()));
    const terms = [cleanSpec, ...matched.map(([name]) => name)];
    query += ` AND (${terms.map(() => "LOWER(u.name) LIKE LOWER(?) OR LOWER(dp.specialization) LIKE LOWER(?) OR LOWER(COALESCE(d.name, '')) LIKE LOWER(?)").join(' OR ')})`;
    for (const term of terms) params.push(`%${term}%`, `%${term}%`, `%${term}%`);
  }
  const selectedName = typeof specialty === 'string' ? specialty.trim() : '';
  if (selectedName) {
    const selected = specialties.find(([name]) => name === selectedName);
    if (!selected) throw new HttpError(400,'Choose a valid specialty.');
    if (exactCare && selected !== exactCare) return [];
  }
  const care = selectedName || exactCare?.[0];
  if (care) {
    // Match whole specialty names. Substring searches mix ENT with Dentistry and Urology with Neurology.
    const aliases = {
      Cardiology: ['Cardiologist'], Paediatrics: ['Paediatrician'],
      Orthopaedics: ['Orthopaedic Surgeon'], Dermatology: ['Dermatologist'],
      'Obstetrics and Gynaecology': ['Gynaecology', 'Obstetrics']
    };
    const names = [care, ...(aliases[care] || [])];
    const marks = names.map(() => '?').join(',');
    query += ' AND (dp.specialization COLLATE NOCASE IN (' + marks + ') OR d.name COLLATE NOCASE IN (' + marks + '))';
    params.push(...names, ...names);
  }
  if (typeof district === 'string' && district.trim()) {
    query += ' AND LOWER(h.address) LIKE LOWER(?)';
    params.push(`%${district.trim()}%`);
  }
  if (department_id) {
    query += ' AND dp.department_id = ?';
    params.push(Number(department_id));
  }
  if (hospital_id) {
    query += ' AND dp.hospital_id = ?';
    params.push(Number(hospital_id));
  }

  query += ' ORDER BY dp.experience_years DESC';
  const rows=db.prepare(query).all(...params);
  if(profilesOnly)return rows;
  const doctors = rows.map((doc) => ({
    ...doc,
    queue_paused: Number(Boolean(getQueuePause(db, doc.id, doc.hospital_id, capacityDate))),
    capacity_date: capacityDate,
    capacity: calculateDoctorDailyCapacity(db, doc, capacityDate),
    specialty_description: descriptionForSpecialty(doc.specialization, doc.department_name)
  })).filter(doc => requestedMinute === null || (doc.capacity.remaining.online > 0 &&
    getDoctorScheduleForDate(doc.id, capacityDate).slots?.some(slot =>
      slot.available && timeStringToMinutes(slot.time) === requestedMinute)));
  return doctors;
}
module.exports={directory};
