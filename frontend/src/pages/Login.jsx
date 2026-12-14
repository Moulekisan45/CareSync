import PasswordField from '../components/PasswordField';
import { BrandMark } from '../components/Brand';
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { login } = useAuth();
  const { state } = useLocation();
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const user = await login(email, password);
      if (user.role === 'doctor') navigate('/doctor/dashboard');
      else if (user.role === 'staff') navigate('/staff/opd');
      else if (user.role === 'admin') navigate('/admin/dashboard');
      else navigate(/^\/(?:book\/\d+|doctors|hub|prescriptions)(?:\?|$)/.test(state?.returnPath || '') ? state.returnPath : '/patient/dashboard');
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-layout">
      <div className="max-w-md w-full">
        <div className="text-center mb-8">
          <BrandMark />
          <h1 className="text-3xl font-bold text-gray-900 mt-4">Welcome Back</h1>
          <p className="text-gray-500 mt-2">Sign in to your CareSync account</p>
        </div>

        <div className="card">
          {error && (
            <div id="login-error" role="alert" className="bg-red-50 text-red-700 px-4 py-3 rounded-lg mb-4 text-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="login-fields space-y-5">
            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-gray-700 mb-1">Email</label>
              <input
                id="login-email" aria-describedby={error ? "login-error" : undefined}
                autoComplete="username"
                type="email"
                className="input-field"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-sm font-medium text-gray-700 mb-1">Password</label>
              <PasswordField
                id="login-password" aria-describedby={error ? "login-error" : undefined}
                autoComplete="current-password"
                type="password"
                className="input-field"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn-primary w-full" disabled={loading}>
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <p className="text-center text-sm text-gray-500 mt-6">
            Don't have an account?{' '}
            <Link to="/register" className="text-medical-600 hover:text-medical-700 font-medium">
              Register here
            </Link>
          </p>

          {import.meta.env.DEV && <div className="mt-6 pt-5 border-t border-gray-100">
            <p className="text-xs text-gray-400 text-center mb-3">Demo Credentials (password: password123)</p>
            <div className="grid grid-cols-2 gap-2">
              {[
                ['Patient (Rahul)', 'rahul@email.com'],
                ['Doctor (Ananya)', 'ananya@email.com'],
                ['Hospital Staff', 'staff@hospital.gov.in'],
                ['Hospital Admin', 'admin@hospital.gov.in']
              ].map(([label, email]) => (
                <button key={email} type="button"
                  onClick={() => { setEmail(email); setPassword('password123'); }}
                  className="text-xs bg-gray-50 hover:bg-gray-100 text-gray-600 py-2 px-3 rounded-lg transition-colors">
                  {label}
                </button>
              ))}
            </div>
          </div>}
        </div>
      </div>
    </div>
  );
}
