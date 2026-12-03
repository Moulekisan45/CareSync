export default function PaymentChoice({ fee, sandboxOnline, value, onChange }) {
  if (!(fee > 0)) return <p className="text-sm text-gray-600">Free OPD visit</p>;

  return (
    <label className="block text-sm font-medium text-gray-700">
      Payment method
      <select className="input-field mt-1" value={value} onChange={event => onChange(event.target.value)}>
        <option value="PAY_AT_HOSPITAL">Pay at the hospital · ₹{fee}</option>
        {sandboxOnline && <option value="ONLINE">Test online payment · ₹{fee}</option>}
      </select>
    </label>
  );
}
