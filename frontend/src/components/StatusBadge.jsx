import { useAuth } from '../context/AuthContext';
export default function StatusBadge({ status }) {
  const { t, user } = useAuth();
  const styles = {
    confirmed: 'badge-confirmed',
    pending: 'badge-pending',
    completed: 'badge-completed',
    cancelled: 'badge-cancelled'
  };

  return (
    <span className={styles[status] || 'badge-pending'}>
      {user?.role === 'patient' ? t(status === 'no_show' ? 'missed appointment' : status.replaceAll('_', ' ')) : status.charAt(0).toUpperCase() + status.slice(1).replaceAll('_', ' ')}
    </span>
  );
}
