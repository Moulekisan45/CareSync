import { useEffect, useState } from 'react';
import api from '../api/axios';
import { dashboardError, DashboardMessage } from '../components/DashboardParts';

const recommendationFields = [
  ['pre_consultation_instructions', 'Pre-consultation instructions'], ['required_reports', 'Required reports'],
  ['preparation_notes', 'Preparation notes'], ['follow_up_notes', 'Follow-up notes']
];
const prescriptionFields = [['diagnosis', 'Diagnosis'], ['medicines', 'Medicines'], ['notes', 'Notes (optional)']];

export default function DoctorClinicalForms({ action, visit, pending, save, close }) {
  const [item,setItem]=useState(false);
  const [directory, setDirectory] = useState(null);
  const [recommendation, setRecommendation] = useState(null);
  const [error, setError] = useState('');
  const [hospital, setHospital] = useState(String(visit.hospital_id || ''));
  const [department, setDepartment] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    if (action === 'referral') {
      Promise.all(['/hospitals?active=true', '/doctors'].map(url => api.get(url, { signal: controller.signal })))
        .then(([h, d]) => setDirectory({ hospitals: h.data.hospitals, doctors: d.data.doctors }))
        .catch(failure => { if (!controller.signal.aborted) setError(dashboardError(failure)); });
    } else if (action === 'recommendation') {
      api.get('/recommendations', { params: { appointment_id: visit.id }, signal: controller.signal })
        .then(({ data }) => setRecommendation(data.recommendations[0] || {}))
        .catch(failure => { if (!controller.signal.aborted) setError(dashboardError(failure)); });
    }
    return () => controller.abort();
  }, [action, visit.id]);

  const eligible = directory?.doctors.filter(doctor => String(doctor.hospital_id) === hospital && doctor.department_id) || [];
  const departments = [...new Map(eligible.map(doctor => [doctor.department_id, doctor.department_name || doctor.specialization])).entries()];
  const ready = action === 'prescription' || (action === 'recommendation' ? recommendation !== null : directory !== null);
  const title = { prescription: 'Write prescription', recommendation: 'Clinical instructions', referral: 'Create specialist referral' }[action];

  async function submit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (action === 'prescription') {
      if(item){
        values.items=[{medicine:Number(values.medicine),quantity:Number(values.quantity),instructions:values.instructions}];
        delete values.medicine;delete values.quantity;delete values.instructions;
      }
      await save('/prescriptions', { appointment_id: visit.id, ...values }, 'Prescription saved.');
    } else if (action === 'recommendation') {
      await save('/recommendations', { appointment_id: visit.id, ...values,
        referral_department_id: recommendation.referral_department_id, referral_notes: recommendation.referral_notes,
        follow_up_days: values.follow_up_days ? Number(values.follow_up_days) : null }, 'Clinical instructions saved.');
    } else {
      await save('/referrals', { ...values, to_hospital_id: hospital, to_department_id: department,
        source_appointment_id: visit.id, patient_id: visit.patient_id }, 'Specialist referral sent.');
    }
  }

  return <form onSubmit={submit} className="clinical-form mt-3 space-y-4 rounded-lg p-4">
    <h4 className="font-bold">{title}</h4>
    <DashboardMessage error={error} />
    {!ready && !error && <p role="status">Loading…</p>}
    {ready && <>
      {(action === 'prescription' || action === 'recommendation') &&
        (action === 'prescription' ? prescriptionFields : recommendationFields).map(([key, label]) =>
          <label className="block text-sm font-medium" key={key}>{label}
            <textarea className="input-field mt-1" name={key} rows="3" defaultValue={recommendation?.[key] || ''}
              required={action === 'prescription' && key !== 'notes'} />
          </label>)}
      {action==='prescription'&&!visit.family_member_id&&['completed','in_consultation'].includes(visit.status)&&<>
        <label><input type="checkbox" checked={item} onChange={e=>setItem(e.target.checked)}/> Send an item to pharmacy</label>
        {item&&<><label>Medicine ID from Care orders<input className="input-field" name="medicine" type="number" min="1" required/></label>
        <label>Quantity<input className="input-field" name="quantity" type="number" min="1" required/></label>
        <label>Instructions<input className="input-field" name="instructions" required/></label></>}
      </>}
      {action === 'recommendation' && <label className="block text-sm font-medium">Follow-up interval in days
        <input className="input-field mt-1" type="number" min="1" name="follow_up_days" defaultValue={recommendation.follow_up_days || ''} />
      </label>}
      {action === 'referral' && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">Destination hospital
            <select className="input-field mt-1" required name="to_hospital_id" value={hospital} onChange={event => { setHospital(event.target.value); setDepartment(''); }}>
              <option value="">Select hospital</option>
              {directory.hospitals.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">Destination department
            <select className="input-field mt-1" required name="to_department_id" value={department} onChange={event => setDepartment(event.target.value)}>
              <option value="">{hospital && !departments.length ? 'No departments with active specialists' : 'Select department'}</option>
              {departments.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">Specialist (optional)
            <select className="input-field mt-1" key={hospital + department} name="to_doctor_id">
              <option value="">Any eligible specialist</option>
              {eligible.filter(doctor => String(doctor.department_id) === department).map(doctor => <option value={doctor.id} key={doctor.id}>{doctor.name}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium">Priority
            <select className="input-field mt-1" name="priority"><option value="ROUTINE">Routine</option><option value="PRIORITY">Priority</option></select>
          </label>
        </div>
        <label className="block text-sm font-medium">Referral notes
          <textarea className="input-field mt-1" name="notes" rows="3" required maxLength="2000" />
        </label>
      </>}
    </>}
    <div className="flex flex-wrap gap-2">
      {ready && <button className="btn-primary text-sm" disabled={pending}>{action === 'referral' ? 'Send referral' : 'Save'}</button>}
      <button className="btn-secondary text-sm" type="button" onClick={close}>Close</button>
    </div>
  </form>;
}
