import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';

export function DashboardMessage({ error, message }) {
  const content = error || message;
  useEffect(() => {
    if (!message || error) return undefined;
    const id = toast.success(message);
    return () => toast.dismiss(id);
  }, [message,error]);
  if (!content) return null;
  return <p role={error ? 'alert' : undefined} className={error ? 'rounded-lg bg-red-50 p-3 text-sm text-red-800' : 'rounded-lg bg-medical-50 p-3 text-sm text-medical-800'}>{content}</p>;
}

export function DashboardStats({ items, label, className = "metric-grid" }) {
  return <dl aria-label={label} className={className}>
    {items.map(([label, value]) => <div key={label} className="metric">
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

export function useDashboardAction() {
  const [feedback, setFeedback] = useState({});
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(false);

  async function run(action, message) {
    if (pending) return false;
    setPending(true);
    setFeedback({});
    try {
      const result = await action();
      setFeedback({ message: message || result });
      setRefresh(previous => previous + 1);
      return true;
    } catch (error) {
      setFeedback({ error: dashboardError(error) });
      return false;
    } finally {
      setPending(false);
    }
  }

  return { feedback, setFeedback, refresh, setRefresh, pending, run };
}
