import { useAuth } from '../context/AuthContext';
export default function PaymentChoice({ fee, sandboxOnline, value, onChange }) {
  const { t } = useAuth();
  if (!(fee > 0)) return <p className="text-sm text-gray-600">{t("Free doctor consultation")}</p>;

  return (
    <label className="block text-sm font-medium text-gray-700">
      {t("Payment method")}
      <select className="input-field mt-1" value={value} onChange={event => onChange(event.target.value)}>
        <option value="PAY_AT_HOSPITAL">{t("Pay at the hospital · ₹")}{fee}</option>
        {sandboxOnline && <option value="ONLINE">{t("Test online payment · ₹")}{fee}</option>}
      </select>
    </label>
  );
}
