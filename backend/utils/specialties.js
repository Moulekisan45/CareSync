const specialties = [
  ['General Medicine', 'General health, fever and infections'],
  ['Paediatrics', "Children's health"],
  ['Obstetrics and Gynaecology', 'Pregnancy and women’s health'],
  ['Orthopaedics', 'Bones and joints'],
  ['Dermatology', 'Skin and hair'],
  ['Cardiology', 'Heart health'],
  ['ENT', 'Ear, nose and throat'],
  ['Ophthalmology', 'Eye care'],
  ['Neurology', 'Brain and nerve conditions'],
  ['Dentistry', 'Teeth and oral health'],
  ['Psychiatry', 'Mental health'],
  ['Pulmonology', 'Lung and breathing conditions'],
  ['Urology', 'Urinary system health'],
  ['Gastroenterology', 'Digestive system health']
];

function descriptionForSpecialty(specialty, department) {
  const name = `${specialty || ''} ${department || ''}`.toLowerCase();
  return specialties.find(([formal]) => (formal === 'ENT' ? /\bent\b/.test(name) : name.includes(formal.toLowerCase())) ||
    (formal === 'Obstetrics and Gynaecology' && /gynaecolog|obstetric/.test(name)))?.[1] || null;
}

module.exports = { specialties, descriptionForSpecialty };
