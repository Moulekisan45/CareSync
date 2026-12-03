export function DashboardMessage({ error, message }) {
  const content = error || message;
  if (!content) return null;
  return <p role={error ? 'alert' : 'status'} className={error ? 'rounded-lg bg-red-50 p-3 text-sm text-red-800' : 'rounded-lg bg-medical-50 p-3 text-sm text-medical-800'}>{content}</p>;
}

export function DashboardStats({ items }) {
  return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
    {items.map(([label, value]) => <div key={label} className="card min-w-0 !p-3">
      <dt className="text-sm text-gray-600">{label}</dt><dd className="mt-1 text-xl font-semibold text-medical-800">{value ?? '—'}</dd>
    </div>)}
  </dl>;
}

export function DashboardTabs({ items, value, onChange, label }) {
  return <nav aria-label={label} className="flex flex-wrap gap-2 border-b pb-3">
    {items.map(([key, title]) => <button key={key} type="button" aria-pressed={key === value}
      className={key === value ? 'btn-primary text-sm' : 'btn-secondary text-sm'} onClick={() => onChange(key)}>{title}</button>)}
  </nav>;
}

export const statusLabel = status => String(status || '').toLowerCase().replaceAll('_', ' ');
export const dashboardError = error => error.response?.data?.error || 'Could not complete the request. Please try again.';
