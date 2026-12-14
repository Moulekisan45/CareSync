import ConfirmDialog from '../components/ConfirmDialog';
import { useState } from 'react';
import api from '../api/axios';
import { DayOptions } from './AdminSchedule';
import { DepartmentOptions } from './AdminAccounts';

function HospitalEditor({ hospital, run, pending, close }) {
  const creating = !hospital;
  return <form className="card space-y-3" onSubmit={async event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(data);
    delete values.days;
    values.operating_days = data.getAll('days').join(',');
    values.is_active = data.has('is_active');
    const saved = await run(() => creating ? api.post('/hospitals', values) : api.patch('/hospitals/' + hospital.id, values),
      creating ? 'Hospital created.' : 'Hospital updated.');
    if (saved) close?.();
  }}>
    <h2 className="text-lg font-bold">{creating ? 'Create hospital' : 'Edit hospital'}</h2>
    <div className="grid gap-3 sm:grid-cols-2">
      {creating && <label className="block text-sm font-medium">Hospital code<input className="input-field mt-1" name="code" required /></label>}
      <label className="block text-sm font-medium">Hospital name<input className="input-field mt-1" name="name" defaultValue={hospital?.name} required /></label>
      <label className="block text-sm font-medium">Hospital type<select className="input-field mt-1" name="type" defaultValue={hospital?.type || 'DISTRICT_HOSPITAL'}>
        <option value="DISTRICT_HOSPITAL">District hospital</option><option value="MEDICAL_COLLEGE">Medical college</option>
      </select></label>
      <label className="block text-sm font-medium">Address<input className="input-field mt-1" name="address" defaultValue={hospital?.address} required /></label>
      <label className="block text-sm font-medium">Contact phone<input className="input-field mt-1" name="contact_phone" type="tel" defaultValue={hospital?.contact_phone || ''} /></label>
      <label className="block text-sm font-medium">Contact email<input className="input-field mt-1" name="contact_email" type="email" defaultValue={hospital?.contact_email || ''} /></label>
      <label className="block text-sm font-medium">Opens (IST)<input className="input-field mt-1" name="open_time" type="time" defaultValue={hospital?.open_time || '08:00'} required /></label>
      <label className="block text-sm font-medium">Closes (IST)<input className="input-field mt-1" name="close_time" type="time" defaultValue={hospital?.close_time || '17:00'} required /></label>
    </div>
    <DayOptions value={hospital?.operating_days || 'Mon,Tue,Wed,Thu,Fri,Sat'} />
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_active" defaultChecked={creating || Boolean(hospital.is_active)} /> Hospital active</label>
    <div className="flex flex-wrap gap-2">
      <button className="btn-primary" disabled={pending}>{creating ? 'Create hospital' : 'Save hospital'}</button>
      {creating && <button className="btn-secondary" type="button" onClick={close}>Cancel</button>}
    </div>
  </form>;
}

export default function AdminResources({ hospital, assigned, departments, global, run, pending }) {
  const [disableTarget, setDisableTarget] = useState(null);
  const changeDepartment = item => run(
    () => api.post('/hospitals/' + hospital.id + '/departments', { department_id: item.id, is_active: !item.hospital_dept_active }),
    'Hospital department updated.'
  );
  const [creating, setCreating] = useState(false);
  const [editingDepartment, setEditingDepartment] = useState('');
  const unassigned = departments.filter(item => !assigned.some(entry => entry.id === item.id));
  const selectedDepartment = departments.find(item => String(item.id) === editingDepartment);
  return <div className="grid gap-4 lg:grid-cols-2">
    {disableTarget && <ConfirmDialog title="Disable hospital department" onClose={() => setDisableTarget(null)}>
      <p className="mb-4">Disable {disableTarget.name} at {hospital.name}?</p>
      <button type="button" className="btn-danger" disabled={pending} onClick={async () => {
        if (await changeDepartment(disableTarget)) setDisableTarget(null);
      }}>Confirm disable</button>
    </ConfirmDialog>}
    <div className="space-y-4">
      {global && !creating && <button type="button" className="btn-secondary" onClick={() => setCreating(true)}>New hospital</button>}
      {creating && <HospitalEditor run={run} pending={pending} close={() => setCreating(false)} />}
      {hospital && <HospitalEditor key={hospital.id} hospital={hospital} run={run} pending={pending} />}
    </div>
    <div className="space-y-4">
      {hospital && <section className="card space-y-3">
        <h2 className="text-lg font-bold">Hospital departments</h2>
        {!assigned.length && <p className="text-sm text-gray-600">No departments assigned.</p>}
        {assigned.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm">
          <span>{item.name} · {item.hospital_dept_active ? 'Active' : 'Inactive'}</span>
          <button type="button" className="btn-secondary text-sm" disabled={pending} onClick={() => item.hospital_dept_active ? setDisableTarget(item) : changeDepartment(item)}>{item.hospital_dept_active ? 'Disable department' : 'Enable department'}</button>
        </div>)}
        {unassigned.length > 0 && <form className="space-y-2 border-t pt-3" onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const department = new FormData(form).get('department_id');
          if (await run(() => api.post('/hospitals/' + hospital.id + '/departments', { department_id: department }), 'Department assigned.')) form.reset();
        }}>
          <label className="block text-sm font-medium">Department to assign<select className="input-field mt-1" name="department_id" defaultValue="" required>
            <option value="">Select department</option><DepartmentOptions departments={unassigned} />
          </select></label>
          <button className="btn-primary" disabled={pending}>Assign department</button>
        </form>}
      </section>}
      {global && <form className="card space-y-3" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        if (await run(() => api.post('/admin/departments', Object.fromEntries(new FormData(form))), 'Department created.')) form.reset();
      }}>
        <h2 className="text-lg font-bold">Create department</h2>
        <label className="block text-sm font-medium">Department code<input className="input-field mt-1" name="code" required /></label>
        <label className="block text-sm font-medium">Department name<input className="input-field mt-1" name="name" required /></label>
        <label className="block text-sm font-medium">Description<textarea className="input-field mt-1" name="description" rows="2" /></label>
        <button className="btn-primary" disabled={pending}>Create department</button>
      </form>}
      {global && departments.length > 0 && <section className="card space-y-3">
        <h2 className="text-lg font-bold">Edit department</h2>
        <label className="block text-sm font-medium">Department to edit<select className="input-field mt-1" value={editingDepartment}
          onChange={event => setEditingDepartment(event.target.value)}>
          <option value="">Select department</option><DepartmentOptions departments={departments} />
        </select></label>
        {selectedDepartment && <form key={selectedDepartment.id} className="space-y-3" onSubmit={event => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(event.currentTarget));
          run(() => api.patch('/admin/departments/' + selectedDepartment.id, values), 'Department updated.');
        }}>
          <label className="block text-sm font-medium">Updated department name<input className="input-field mt-1" name="name" defaultValue={selectedDepartment.name} required /></label>
          <label className="block text-sm font-medium">Updated description<textarea className="input-field mt-1" name="description" rows="2" defaultValue={selectedDepartment.description || ''} /></label>
          <button className="btn-primary" disabled={pending}>Save department</button>
        </form>}
      </section>}
    </div>
  </div>;
}
