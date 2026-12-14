import { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import Brand from './Brand';
import ConfirmDialog from './ConfirmDialog';

const patientLinks = [
  ['/doctors', 'Find Doctors'], ['/patient/dashboard', 'Patient Dashboard'],
  ['/prescriptions', 'Prescriptions'], ['/hub', 'Hospital Hub']
];
const links = {
  patient: patientLinks,
  doctor: [['/doctor/dashboard', 'Dashboard'], ['/prescriptions', 'Prescriptions'], ['/hub', 'Hospital Hub']],
  staff: [['/staff/opd', 'Staff OPD'], ['/hub', 'Hospital Hub']],
  admin: [['/admin/dashboard', 'Administrator Dashboard'], ['/hub', 'Hospital Hub']]
};

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [account, setAccount] = useState(false);
  useEffect(() => { setDrawer(false); setAccount(false); }, [pathname]);
  const signOut = () => { logout(); navigate('/login'); };
  const renderLinks = () => (links[user.role] || []).map(([url, label]) => <NavLink key={url} to={url} onClick={() => setDrawer(false)}>{label}</NavLink>);
  return <header className="topbar">
    <div className="topbar-inner">
      <Brand />
      {user ? <>
        <nav aria-label="Main navigation" className="desktop-nav">{renderLinks()}</nav>
        <button type="button" className="btn-secondary mobile-menu" onClick={() => setDrawer(true)} aria-haspopup="dialog">Menu</button>
        <div className="account-actions">
          <button type="button" className="account-button" onClick={() => setAccount(true)} aria-haspopup="dialog">
            Account
          </button>
          <button type="button" className="logout-button" onClick={signOut}>Logout</button>
        </div>
        {drawer && <ConfirmDialog title="Navigation" onClose={() => setDrawer(false)}>
          <nav className="drawer-links" aria-label="Mobile navigation">{renderLinks()}</nav>
        </ConfirmDialog>}
        {account && <ConfirmDialog title="Your account" onClose={() => setAccount(false)}>
          <p className="font-semibold">{user.name}</p><p className="capitalize text-sm text-gray-600">{user.role}</p>
          <button type="button" className="btn-secondary mt-4" onClick={signOut}>Sign out</button>
        </ConfirmDialog>}
      </> : <nav aria-label="Main navigation" className="public-nav">
        <a href="/#find-care" className="public-link">Find care</a>
        <NavLink to="/login" className="btn-secondary">Sign In</NavLink>
        <NavLink to="/register" className="btn-primary">Register</NavLink>
      </nav>}
    </div>
  </header>;
}
