import PasswordField from '../components/PasswordField';
import { BrandMark } from '../components/Brand';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';

export default function Register() {
  const { t, language, register } = useAuth();
  const [form, setForm] = useState({
    name: '', email: '', password: '', phone: '', otp_code: ''
  });
  const [otpAvailable, setOtpAvailable] = useState(false);
  const [otp, setOtp] = useState(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);


  useEffect(() => {
    const controller = new AbortController();
    api.get('/auth/registration-options', { signal: controller.signal })
      .then(({ data }) => setOtpAvailable(data.mobile_otp))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === 'phone') {
      setOtp(null);
      setForm(previous => ({ ...previous, phone: value, otp_code: '' }));
    } else {
      setForm(previous => ({ ...previous, [name]: value }));
    }
  };

  async function requestCode() {
    setSending(true);
    setError('');
    setOtp(null);
    setForm(previous => ({ ...previous, otp_code: '' }));
    try {
      const { data } = await api.post('/auth/otp/request', { phone: form.phone.trim(), purpose: 'registration' });
      setOtp(data);
    } catch (failure) {
      setError(failure.response?.data?.error || 'Could not request a verification code.');
    } finally {
      setSending(false);
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      await register({ ...form, preferred_language: language, phone: form.phone.trim(), role: 'patient', require_otp: Boolean(otp) });
    } catch (err) {
      setError(err.response?.data?.error || 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-layout">
      <div className="max-w-lg w-full">
        <div className="text-center mb-8">
          <BrandMark />
          <h1 className="text-3xl font-bold text-gray-900 mt-4">{t("Create Patient Account")}</h1>
          <p className="text-gray-500 mt-2">{t("Patients can register here. Hospital staff arrange doctor and staff accounts.")}</p>
        </div>

        <div className="card">
          {error && (
            <div role="alert" className="bg-red-50 text-red-700 px-4 py-3 rounded-lg mb-4 text-sm">{t(error)}</div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="register-name" className="block text-sm font-medium text-gray-700 mb-1">{t("Full Name")}</label>
              <input autoComplete="name" id="register-name" name="name" className="input-field" placeholder="John Doe" value={form.name} onChange={handleChange} required />
            </div>

            <div>
              <label htmlFor="register-email" className="block text-sm font-medium text-gray-700 mb-1">{t("Email")}</label>
              <input autoComplete="email" id="register-email" name="email" type="email" className="input-field" placeholder="you@example.com" value={form.email} onChange={handleChange} required />
            </div>

            <div>
              <label htmlFor="register-password" className="block text-sm font-medium text-gray-700 mb-1">{t("Password")}</label>
              <PasswordField autoComplete="new-password" id="register-password" name="password" type="password" className="input-field" placeholder={t("Min 6 characters")} value={form.password} onChange={handleChange} required minLength={6} />
            </div>

            <div>
              <label htmlFor="register-phone" className="block text-sm font-medium text-gray-700 mb-1">{t("Phone")}</label>
              <input autoComplete="tel" id="register-phone" name="phone" type="tel" className="input-field" placeholder="9876543210" value={form.phone} onChange={handleChange} disabled={sending} />
            </div>

            {otpAvailable && (
              <div className="space-y-2">
                <button type="button" className="btn-secondary text-sm" onClick={requestCode}
                  disabled={sending || loading || !/^\d{10,15}$/.test(form.phone.trim())}>
                  {sending ? t("Requesting code…") : otp ? t("Send a new code") : t("Verify phone with a code")}
                </button>
                {otp && <>
                  <p className="text-sm text-gray-700" role="status">{t("Code requested for")} {otp.masked_phone}.{otp.dev_otp && ' ' + t('Demo only. Test code:') + ' ' + otp.dev_otp}</p>
                  <label className="block text-sm font-medium text-gray-700">{t("Verification code")}
                    <input name="otp_code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" required className="input-field mt-1" value={form.otp_code} onChange={handleChange} />
                  </label>
                </>}
              </div>
            )}
            <button type="submit" className="btn-primary w-full" disabled={loading || sending}>
              {loading ? t("Creating Account...") : t("Create Account")}
            </button>
          </form>

          <p className="text-center text-sm text-gray-500 mt-6">
            {t("Already have an account?")}{' '}
            <Link to="/login" className="text-medical-600 hover:text-medical-700 font-medium">{t("Sign in")}</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
