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
  pharmacist:[['/pharmacist/dashboard','Pharmacy']],
  laboratory:[['/laboratory/dashboard','Laboratory']],
  patient: [...patientLinks,['/patient/care','My care']],
  doctor: [['/doctor/care','Care orders'],['/doctor/dashboard', 'Dashboard'], ['/prescriptions', 'Prescriptions'], ['/hub', 'Hospital Hub']],
  staff: [['/staff/opd', 'Staff OPD'], ['/hub', 'Hospital Hub']],
  admin: [['/admin/care','Care operations'],['/admin/dashboard', 'Administrator Dashboard'], ['/hub', 'Hospital Hub']]
};

export default function Navbar() {
  const { t, user, logout, language, setGuestLanguage } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [drawer, setDrawer] = useState(false);
  const [account, setAccount] = useState(false);
  useEffect(() => { setDrawer(false); setAccount(false); }, [pathname]);
  const signOut = () => { logout(); navigate('/login'); };
  const renderLinks = () => (links[user.role] || []).map(([url, label]) => <NavLink key={url} to={url} onClick={() => setDrawer(false)}>{t(label)}</NavLink>);
  return <header className="topbar">
    <div className="topbar-inner">
      <Brand />
      {user ? <>
        <nav aria-label={t("Main navigation")} className="desktop-nav">{renderLinks()}</nav>
        <button type="button" className="btn-secondary mobile-menu" onClick={() => setDrawer(true)} aria-haspopup="dialog">{t("Menu")}</button>
        <div className="account-actions">
          <button type="button" className="account-button" onClick={() => setAccount(true)} aria-haspopup="dialog">
            {t("Account")}
          </button>
          <button type="button" className="logout-button" onClick={signOut}>{t("Logout")}</button>
        </div>
        {drawer && <ConfirmDialog title={t("Navigation")} onClose={() => setDrawer(false)}>
          <nav className="drawer-links" aria-label={t("Mobile navigation")}>{renderLinks()}</nav>
        </ConfirmDialog>}
        {account && <ConfirmDialog title={t("Your account")} onClose={() => setAccount(false)}>
          <p className="font-semibold">{user.name}</p><p className="capitalize text-sm text-gray-600">{t(user.role)}</p>
          <button type="button" className="btn-secondary mt-4" onClick={signOut}>{t("Sign out")}</button>
        </ConfirmDialog>}
      </> : <nav aria-label={t("Main navigation")} className="public-nav">
        <button type="button" className="min-h-11 text-sm underline" onClick={() => setGuestLanguage(language === 'ta' ? 'en' : 'ta')}>{language === 'ta' ? 'English' : 'தமிழ்'}</button>
        <a href="/#find-care" className="public-link">{t("Find care")}</a>
        <NavLink to="/login" className="btn-secondary">{t("Sign In")}</NavLink>
        <NavLink to="/register" className="btn-primary">{t("Register")}</NavLink>
      </nav>}
    </div>
  </header>;
}
