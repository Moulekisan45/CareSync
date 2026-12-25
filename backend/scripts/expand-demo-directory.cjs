const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { initializeDatabase, getDB, closeDB } = require('../db/database');
const { specialties } = require('../utils/specialties');

const databasePath = process.env.CARESYNC_DB_PATH;
if (process.env.NODE_ENV === 'production' || !databasePath || databasePath === ':memory:' ||
    !path.isAbsolute(databasePath) || !fs.existsSync(databasePath) ||
    path.resolve(databasePath) === path.resolve(__dirname, '../db/caresync.db')) {
  throw new Error('Use an existing disposable demo database with an absolute CARESYNC_DB_PATH in development mode.');
}

try {
  initializeDatabase(databasePath);
  const db = getDB();
  if (!db.prepare("SELECT 1 FROM hospitals WHERE code = 'DGH-01'").get() ||
      !db.prepare("SELECT 1 FROM hospitals WHERE code = 'GMC-01'").get() ||
      !db.prepare("SELECT 1 FROM users WHERE email = 'ananya@email.com' AND role = 'doctor'").get()) {
    throw new Error('Run the standard synthetic seed on a new database before expanding the directory.');
  }

  const extraHospitals = [
    ['DEMO-01', 'Demo District Hospital, Kanchipuram', 'DISTRICT_HOSPITAL', 'Kanchipuram'],
    ['DEMO-02', 'Demo District Hospital, Tiruvallur', 'DISTRICT_HOSPITAL', 'Tiruvallur'],
    ['DEMO-03', 'Demo District Hospital, Vellore', 'DISTRICT_HOSPITAL', 'Vellore'],
    ['DEMO-04', 'Demo District Hospital, Villupuram', 'DISTRICT_HOSPITAL', 'Villupuram'],
    ['DEMO-05', 'Demo Medical College Hospital, Chennai', 'MEDICAL_COLLEGE', 'Chennai'],
    ['DEMO-06', 'Demo Medical College Hospital, Madurai', 'MEDICAL_COLLEGE', 'Madurai'],
    ['DEMO-07', 'Demo Medical College Hospital, Coimbatore', 'MEDICAL_COLLEGE', 'Coimbatore'],
    ['DEMO-08', 'Demo Medical College Hospital, Tiruchirappalli', 'MEDICAL_COLLEGE', 'Tiruchirappalli']
  ];
  const departments = [
    ['GENMED', 'General Medicine'], ['PEDS', 'Paediatrics'],
    ['GYN', 'Obstetrics and Gynaecology'], ['ORTHO', 'Orthopaedics'],
    ['DERM', 'Dermatology'], ['CARD', 'Cardiology'], ['ENT', 'ENT'],
    ['OPHTH', 'Ophthalmology'], ['NEURO', 'Neurology'], ['DENT', 'Dentistry'],
    ['PSYCH', 'Psychiatry'], ['PULM', 'Pulmonology'], ['UROL', 'Urology'],
    ['GASTRO', 'Gastroenterology']
  ];
  const district = ['GENMED', 'PEDS', 'GYN', 'ORTHO', 'DERM', 'ENT', 'OPHTH', 'DENT'];
  const college = departments.map(([code]) => code);
  const names = ['Arun', 'Deepa', 'Farah', 'Hari', 'Jaya', 'Kiran', 'Leela', 'Manoj',
    'Nila', 'Omar', 'Pavithra', 'Rohan', 'Sana', 'Tejas', 'Uma', 'Varun'];
  const surnames = ['Arul', 'Balan', 'Das', 'Iyer', 'Kumar', 'Nair', 'Rao', 'Selvam'];
  const passwordHash = bcrypt.hashSync('password123', 10);
  const existing = db.prepare('SELECT id, code, type FROM hospitals WHERE code IN (?,?)')
    .all('DGH-01', 'GMC-01');
  const hospitalCodes = [...existing.map(row => row.code), ...extraHospitals.map(row => row[0])];
  const existingDemoHospital = db.prepare('SELECT name FROM hospitals WHERE code = ?');
  for (const [code, name] of extraHospitals) {
    const current = existingDemoHospital.get(code);
    if (current && current.name !== name) throw new Error('A demo hospital code is already used.');
  }
  const expansion = db.transaction(() => {
    const insertDepartment = db.prepare('INSERT OR IGNORE INTO departments (code, name) VALUES (?,?)');
    for (const [code, name] of departments) insertDepartment.run(code, name);
    const insertHospital = db.prepare(`INSERT OR IGNORE INTO hospitals
      (code,name,type,address,open_time,close_time,operating_days,is_active)
      VALUES (?,?,?,?,'08:00','18:00','Mon,Tue,Wed,Thu,Fri,Sat',1)`);
    for (const [code, name, type, location] of extraHospitals) {
      insertHospital.run(code, name, type, 'Fictional demo location, ' + location);
    }
    const findDepartment = db.prepare('SELECT id FROM departments WHERE code = ?');
    const findHospital = db.prepare('SELECT id, type FROM hospitals WHERE code = ?');
    const assign = db.prepare('INSERT OR IGNORE INTO hospital_departments (hospital_id,department_id,is_active) VALUES (?,?,1)');
    const findUser = db.prepare('SELECT id, role, hospital_id, name FROM users WHERE email = ?');
    const addUser = db.prepare(`INSERT INTO users
      (name,email,password_hash,role,phone_verified,preferred_language,hospital_id,department_id)
      VALUES (?,?,?,'doctor',1,'en',?,?)`);
    const addProfile = db.prepare(`INSERT INTO doctor_profiles
      (user_id,hospital_id,department_id,specialization,experience_years,consultation_fee,
       available_days,start_time,end_time,consultation_duration_mins,online_quota,walkin_quota,referral_quota,bio)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const addBreak = db.prepare(`INSERT INTO doctor_breaks (doctor_id,day_of_week,start_time,end_time,label)
      VALUES (?,'ALL','12:30','13:00','Break')`);
    let added = 0;
    hospitalCodes.forEach((code, hospitalIndex) => {
      const hospital = findHospital.get(code);
      // Approximate fictional map points only for the explicit synthetic directory.
      const [lat,lon]=[[12.92,80.12],[12.69,79.98],[12.83,79.71],[13.14,79.91],[12.91,79.13],
        [11.94,79.49],[13.07,80.25],[9.93,78.11],[11.02,76.96],[10.8,78.69]][hospitalIndex];
      db.prepare('INSERT OR IGNORE INTO demo_locations VALUES (?,?,?)').run(hospital.id,lat,lon);
      const offered = hospital.type === 'MEDICAL_COLLEGE' ? college : district;
      for (const departmentCode of offered) assign.run(hospital.id, findDepartment.get(departmentCode).id);
      // 104 new profiles, alongside the six standard synthetic doctors.
      const count = hospitalIndex < 4 ? 11 : 10;
      for (let index = 0; index < count; index++) {
        const departmentCode = offered[(index + (hospital.type === 'MEDICAL_COLLEGE' ? hospitalIndex * 3 : 0)) % offered.length];
        const departmentId = findDepartment.get(departmentCode).id;
        const [specialty] = specialties.find(([name], specialtyIndex) =>
          departments[specialtyIndex][0] === departmentCode);
        const email = `demo-doctor-${hospitalIndex + 1}-${index + 1}@example.invalid`;
        const name = `Dr. ${names[(hospitalIndex * 3 + index) % names.length]} ${surnames[(hospitalIndex + index) % surnames.length]}`;
        const prior = findUser.get(email);
        if (prior) {
          if (prior.role !== 'doctor' || prior.hospital_id !== hospital.id || prior.name !== name) {
            throw new Error('A demo doctor email is already used.');
          }
          continue;
        }
        const userId = addUser.run(name, email, passwordHash, hospital.id, departmentId).lastInsertRowid;
        const startHour = 9 + index % 3;
        const duration = index % 3 === 0 ? 20 : 30;
        const availableDays = index % 4 === 0 ? 'Mon,Tue,Wed,Thu,Fri' : 'Mon,Tue,Wed,Thu,Fri,Sat';
        const profileId = addProfile.run(userId, hospital.id, departmentId, specialty, 3 + index % 17,
          hospital.type === 'MEDICAL_COLLEGE' && index % 4 === 0 ? 100 : 0,
          availableDays, `${String(startHour).padStart(2,'0')}:00`, `${String(startHour + 6).padStart(2,'0')}:00`,
          duration, 5, 4, 2, 'Fictional demonstration profile for ' + specialty + '.').lastInsertRowid;
        if (startHour < 12) addBreak.run(profileId);
        added++;
      }
    });
    return added;
  });
  const added = expansion();
  console.log(`Added ${added} fictional doctors. Total demo hospitals: ${hospitalCodes.length}.`);
} finally {
  closeDB();
}
