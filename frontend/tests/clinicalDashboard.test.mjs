import test from 'node:test';
import assert from 'node:assert/strict';
import { filterClinicAppointments, meanConsultationMinutes, matchesReferral } from '../src/utils/clinicalDashboard.js';

test('clinic filters preserve cancellations and distinguish pending from completed and no-shows', () => {
  const visits = ['pending', 'confirmed', 'in_consultation', 'completed', 'cancelled', 'no_show']
    .map((status, id) => ({ id, status }));
  assert.deepEqual(filterClinicAppointments(visits, 'pending').map(item => item.id), [0, 1]);
  assert.deepEqual(filterClinicAppointments(visits, 'cancelled').map(item => item.id), [4]);
  assert.deepEqual(filterClinicAppointments(visits, 'no_show').map(item => item.id), [5]);
  assert.equal(filterClinicAppointments(visits, 'all').length, 6);
});

test('consultation duration uses completed visits with valid observed measurements', () => {
  const minutes = (end, status = 'completed') => ({ status, actual_start_at: '2026-01-01T04:00:00Z', actual_end_at: end });
  assert.equal(meanConsultationMinutes([
    minutes('2026-01-01T04:15:00Z'), minutes('2026-01-01T04:26:00Z'),
    minutes('2026-01-01T05:00:00Z', 'in_consultation'), minutes('2026-01-01T03:00:00Z'), minutes('invalid')
  ]), 21);
  assert.equal(meanConsultationMinutes([{ status: 'completed' }]), null);
});

test('referral links preserve destination hospital, department and optional specialist', () => {
  const doctor = { id: 1, hospital_id: 2, department_id: 3 };
  assert.equal(matchesReferral(doctor, { to_department_id: 3, to_hospital_id: 2, to_doctor_id: 1 }), true);
  assert.equal(matchesReferral(doctor, { to_department_id: 3, to_hospital_id: 9 }), false);
  assert.equal(matchesReferral(doctor, { to_department_id: 9, to_hospital_id: 2 }), false);
  assert.equal(matchesReferral(doctor, { to_department_id: 3, to_hospital_id: 2, to_doctor_id: 8 }), false);
  assert.equal(matchesReferral(doctor, { to_department_id: 3 }), true);
});
