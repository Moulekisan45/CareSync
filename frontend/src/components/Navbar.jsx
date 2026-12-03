import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <nav className="bg-white border-b border-gray-200 shadow-sm sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          {/* Logo */}
          <Link to="/" className="flex items-center space-x-2">
            <span className="text-2xl">🏥</span>
            <span className="text-xl font-bold text-medical-700">CareSync</span>
          </Link>

          {/* Navigation Links */}
          {user ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm sm:text-base">
              {user.role === 'patient' && (
                <>
                  <Link to="/doctors" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                    Find Doctors
                  </Link>
                  <Link to="/patient/dashboard" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                    Patient Dashboard
                  </Link>
                  <Link to="/prescriptions" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                    Prescriptions
                  </Link>
                  <Link to="/hub" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                    Hospital Hub
                  </Link>
                </>
              )}
              {user.role === 'doctor' && (
                <>
                  <Link to="/doctor/dashboard" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                    Dashboard
                  </Link>
                  <Link to="/prescriptions" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                    Prescriptions
                  </Link>
                  <Link to="/hub" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                    Hospital Hub
                  </Link>
                </>
              )}
              {user.role === 'staff' && (
                <Link to="/staff/opd" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                  Staff OPD
                </Link>
              )}
              {user.role === 'admin' && (
                <Link to="/admin/dashboard" className="text-gray-600 hover:text-medical-600 font-medium transition-colors">
                  Administrator Dashboard
                </Link>
              )}

              {/* User Info & Logout */}
              <div className="flex items-center gap-3">
                <div className="hidden text-right sm:block">
                  <p className="text-sm font-semibold text-gray-800">{user.name}</p>
                  <p className="text-xs text-medical-600 capitalize">{user.role}</p>
                </div>
                <button
                  onClick={handleLogout}
                  className="text-sm text-red-500 hover:text-red-700 font-medium transition-colors"
                >
                  Logout
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center space-x-3">
              <Link to="/login" className="btn-secondary text-sm py-2 px-4">
                Sign In
              </Link>
              <Link to="/register" className="btn-primary text-sm py-2 px-4">
                Register
              </Link>
            </div>
          )}
        </div>
      </div>
    </nav>
  );
}
