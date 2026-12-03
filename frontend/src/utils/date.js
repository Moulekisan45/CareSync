export const HOSPITAL_TIMEZONE = 'Asia/Kolkata';

/**
 * Returns today's YYYY-MM-DD date string in the Asia/Kolkata hospital timezone.
 */
export function getHospitalTodayDateStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: HOSPITAL_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}
