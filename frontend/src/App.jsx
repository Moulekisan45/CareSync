import { lazy, Suspense } from 'react';
import { Toaster } from 'react-hot-toast';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Navbar from './components/Navbar';
import ProtectedRoute from './components/ProtectedRoute';
import Home from './pages/Home';
import Login from './pages/Login';
import Register from './pages/Register';

const Care=lazy(()=>import('./pages/Care'));
const QueueDisplay=lazy(()=>import('./pages/QueueDisplay'));
const DoctorsList = lazy(() => import('./pages/DoctorsList'));
const BookAppointment = lazy(() => import('./pages/BookAppointment'));
const PatientDashboard = lazy(() => import('./pages/PatientDashboard'));
const DoctorDashboard = lazy(() => import('./pages/DoctorDashboard'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const Prescriptions = lazy(() => import('./pages/Prescriptions'));
const StaffOpdDashboard = lazy(() => import('./pages/StaffOpdDashboard'));
const HospitalHub = lazy(() => import('./pages/HospitalHub'));

export default function App() {
  const { user, loading } = useAuth();

  const { state, pathname } = useLocation();
  if(pathname==='/queue-display')return <Suspense fallback={<p role='status'>Loading…</p>}><QueueDisplay/></Suspense>;
  const dashboard = user?.role === 'staff' ? '/staff/opd' : '/' + (user?.role || 'patient') + '/dashboard';
  const loginDestination = user?.role === 'patient' && /^\/(?:book\/\d+|doctors|hub|prescriptions)(?:\?|$)/.test(state?.returnPath || '')
    ? state.returnPath : dashboard;

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-screen">
        <div role="status" aria-label="Loading CareSync" className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-medical-600"></div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-[60] focus:rounded focus:bg-white focus:p-3">Skip to main content</a>
      <Navbar />
      <Toaster position="bottom-center" toastOptions={{ duration: 3200, style: { color: "#123e3b", border: "1px solid #c8dbd3" } }} />
      <main id="main-content" tabIndex={-1}>
        <Suspense fallback={<p role="status">Loading…</p>}><Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={user ? <Navigate to={loginDestination} replace /> : <Login />} />
          <Route path="/register" element={user ? <Navigate to={dashboard} replace /> : <Register />} />

          {/* Patient Routes */}
          <Route path="/doctors" element={
            <ProtectedRoute role="patient"><DoctorsList /></ProtectedRoute>
          } />
          <Route path="/book/:doctorId" element={
            <ProtectedRoute role="patient"><BookAppointment /></ProtectedRoute>
          } />
          <Route path="/my-appointments" element={
            <ProtectedRoute role="patient"><PatientDashboard /></ProtectedRoute>
          } />
          <Route path="/patient/dashboard" element={
            <ProtectedRoute role="patient"><PatientDashboard /></ProtectedRoute>
          } />

          <Route path="/staff/opd" element={
            <ProtectedRoute role="staff"><StaffOpdDashboard /></ProtectedRoute>
          } />

          {/* Doctor Routes */}
          <Route path="/doctor/dashboard" element={
            <ProtectedRoute role="doctor"><DoctorDashboard /></ProtectedRoute>
          } />
          <Route path="/admin/dashboard" element={
            <ProtectedRoute role="admin"><AdminDashboard /></ProtectedRoute>
          } />

          {['pharmacist','laboratory','doctor','patient','admin'].map(role=><Route key={role} path={'/'+role+(['laboratory','pharmacist'].includes(role)?'/dashboard':'/care')} element={<ProtectedRoute role={role}><Care key={user?.id}/></ProtectedRoute>}/>)}
          <Route path="/prescriptions" element={
            <ProtectedRoute><Prescriptions /></ProtectedRoute>
          } />
          <Route path="/hub" element={
            <ProtectedRoute><HospitalHub /></ProtectedRoute>
          } />

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" />} />
        </Routes></Suspense>
      </main>
    </div>
  );
}
