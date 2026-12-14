import { Suspense } from 'react';
import { LoadingPanel } from './Workspace';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function ProtectedRoute({ children, role }) {
  const location = useLocation();
  const { user } = useAuth();

  if (!user) {
    return <Navigate to="/login" state={{ returnPath: location.pathname + location.search }} replace />;
  }

  if (role && user.role !== role) {
    return <Navigate to="/" replace />;
  }

  return <Suspense fallback={<LoadingPanel />}>{children}</Suspense>;
}
