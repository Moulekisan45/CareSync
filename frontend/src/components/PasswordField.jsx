import { useAuth } from '../context/AuthContext';
import { useState } from 'react';

export default function PasswordField(props) {
  const { t } = useAuth();
  const [visible, setVisible] = useState(false);
  return <div className="password-field">
    <input {...props} type={visible ? 'text' : 'password'} />
    <button type="button" aria-label={visible ? t("Hide password") : t("Show password")} aria-pressed={visible}
      onClick={() => setVisible(value => !value)}>{visible ? t("Hide") : t("Show")}</button>
  </div>;
}
