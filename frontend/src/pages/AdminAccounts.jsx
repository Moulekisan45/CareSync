import ConfirmDialog from '../components/ConfirmDialog';
import { useEffect, useState } from 'react';
import api from '../api/axios';
import { DashboardMessage, dashboardError } from '../components/DashboardParts';

export function DepartmentOptions({ departments }) {
  return departments.map(item => <option key={item.id} value={item.id}>{item.name}</option>);
}

export default function AdminAccounts({ hospital, hospitals, departments, accounts, run, pending }) {
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const visible = accounts.filter(account => (!roleFilter || account.role === roleFilter) &&
    (!statusFilter || Boolean(account.is_active) === (statusFilter === 'active')) &&
    (account.name + ' ' + account.email).toLowerCase().includes(search.trim().toLowerCase()));
  const [role, setRole] = useState('staff');
  const [edit, setEdit] = useState(null);
  const [targetHospital, setTargetHospital] = useState(hospital);
  const [assignment, setAssignment] = useState(null);
  useEffect(() => {
    if (targetHospital === hospital || edit?.mode !== 'department') return undefined;
    const controller = new AbortController();
    setAssignment(null);
    api.get('/hospitals/' + targetHospital + '/departments', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setAssignment({ id: targetHospital, departments: data.departments }); })
      .catch(error => { if (!controller.signal.aborted) setAssignment({ id: targetHospital, error: dashboardError(error) }); });
    return () => controller.abort();
  }, [edit, hospital, targetHospital]);
  const targets = targetHospital === hospital ? departments : assignment?.id === targetHospital ? assignment.departments || [] : [];
  return <div className="space-y-4">
    {creating && <ConfirmDialog title="Create staff or doctor account" onClose={() => setCreating(false)}><form className="space-y-3" onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      if (await run(() => api.post(role === 'doctor' ? '/admin/doctors' : '/admin/users', { ...values, role, hospital_id: hospital }), 'Account created.')) setCreating(false);
    }}>

      {!departments.length && <DashboardMessage message="Enable a department at this hospital before creating accounts." />}
      <label className="block text-sm font-medium">Account role<select className="input-field mt-1" value={role} onChange={event => setRole(event.target.value)}>
        <option value="staff">Staff</option><option value="doctor">Doctor</option>
      </select></label>
      <label className="block text-sm font-medium">Full name<input className="input-field mt-1" name="name" autoComplete="off" required /></label>
      <label className="block text-sm font-medium">Work email<input className="input-field mt-1" type="email" name="email" autoComplete="off" required /></label>
      <label className="block text-sm font-medium">Initial password<input className="input-field mt-1" type="password" name="password" autoComplete="new-password" minLength="12" maxLength="72" required /></label>
      <label className="block text-sm font-medium">Department<select className="input-field mt-1" name="department_id" defaultValue="" required>
        <option value="">Choose department</option><DepartmentOptions departments={departments} />
      </select></label>
      {role === 'doctor' && <label className="block text-sm font-medium">Specialization<input className="input-field mt-1" name="specialization" required /></label>}
      <button className="btn-primary" disabled={pending || !departments.length}>Create account</button>
    </form></ConfirmDialog>}
    <section className="card min-w-0 space-y-3">
      <div className="page-heading compact-heading"><h2>Hospital accounts</h2>
        <button type="button" className="btn-primary" onClick={() => setCreating(true)}>Create staff or doctor account</button></div>
      <div className="filters">
        <label className="field-label">Find account<input className="input-field" type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label className="field-label">Role<select className="input-field" value={roleFilter} onChange={event => setRoleFilter(event.target.value)}><option value="">All roles</option><option value="staff">Staff</option><option value="doctor">Doctor</option></select></label>
        <label className="field-label">Status<select className="input-field" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
      </div>
      {!accounts.length && <p className="text-sm text-gray-600">No staff or doctor accounts assigned.</p>}
      {accounts.length > 0 && !visible.length && <p role="status">No accounts match these filters.</p>}
      {visible.map(account => <article key={account.id} className="space-y-2 rounded-lg border p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="break-words font-semibold">{account.name}</h3>
          <span className={account.is_active ? 'badge-confirmed' : 'badge-cancelled'}>{account.is_active ? 'Active' : 'Inactive'}</span>
        </div>
        <p className="break-all text-gray-600">{account.email}</p>
        <p className="capitalize">{account.role} · {account.department_name || 'Unassigned department'}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-secondary text-sm" type="button" disabled={pending} onClick={() => { setTargetHospital(hospital); setEdit({ id: account.id, mode: 'department' }); }}>Change assignment</button>
          <button className="btn-secondary text-sm" type="button" disabled={pending} onClick={() => setEdit({ id: account.id, mode: 'status' })}>{account.is_active ? 'Deactivate' : 'Activate'}</button>
        </div>
        {edit?.id === account.id && <form className="space-y-2 rounded bg-gray-50 p-2" onSubmit={async event => {
          event.preventDefault();
          const values = edit.mode === 'department' ? { ...Object.fromEntries(new FormData(event.currentTarget)), hospital_id: targetHospital } : { is_active: !account.is_active };
          if (await run(() => api.patch('/admin/users/' + account.id, values), 'Account updated.')) setEdit(null);
        }}>
          {edit.mode === 'department' ? <>
            {hospitals.length > 0 && <label className="block">New hospital<select className="input-field mt-1" value={targetHospital} onChange={event => setTargetHospital(event.target.value)}>
              {hospitals.filter(item => item.is_active || String(item.id) === hospital).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select></label>}
            <DashboardMessage error={assignment?.id === targetHospital ? assignment.error : undefined} />
            <label className="block">New department
              <select className="input-field mt-1" required name="department_id" key={targetHospital} defaultValue={targetHospital === hospital ? account.department_id || '' : ''}>
                <option value="">Choose department</option><DepartmentOptions departments={targets} />
              </select>
            </label>
          </> : <p>{account.is_active ? 'Deactivate' : 'Activate'} {account.name}?</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary text-sm" disabled={pending}>Confirm account change</button>
            <button className="btn-secondary text-sm" type="button" onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </form>}
      </article>)}
    </section>
  </div>;
}
