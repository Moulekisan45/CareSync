import PasswordField from '../components/PasswordField';
import { BrandMark } from '../components/Brand';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function Login() {
  const { t, login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);


  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await login(email, password);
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
          <h1 className="text-3xl font-bold text-gray-900 mt-4">{t("Welcome Back")}</h1>
          <p className="text-gray-500 mt-2">{t("Sign in to your CareSync account")}</p>
        </div>

        <div className="card">
          {error && (
            <div id="login-error" role="alert" className="bg-red-50 text-red-700 px-4 py-3 rounded-lg mb-4 text-sm">
              {t(error)}
            </div>
          )}

          <form onSubmit={handleSubmit} className="login-fields space-y-5">
            <div>
              <label htmlFor="login-email" className="block text-sm font-medium text-gray-700 mb-1">{t("Email")}</label>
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
              <label htmlFor="login-password" className="block text-sm font-medium text-gray-700 mb-1">{t("Password")}</label>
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
              {loading ? t("Signing in...") : t("Sign In")}
            </button>
          </form>

          <p className="text-center text-sm text-gray-500 mt-6">
            {t("Don't have an account?")}{' '}
            <Link to="/register" className="text-medical-600 hover:text-medical-700 font-medium">
              {t("Register here")}
            </Link>
          </p>

          {import.meta.env.DEV && <div className="mt-6 pt-5 border-t border-gray-100">
            <p className="text-xs text-gray-400 text-center mb-3">{t("Demo login details (password: password123)")}</p>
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
                  {t(label)}
                </button>
              ))}
            </div>
          </div>}
        </div>
      </div>
    </div>
  );
}
