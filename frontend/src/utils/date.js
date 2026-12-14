export const HOSPITAL_TIMEZONE = 'Asia/Kolkata';

const hospitalDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: HOSPITAL_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
}).format;

export function getHospitalTodayDateStr() {
  return hospitalDate(new Date());
}
