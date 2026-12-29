import { LoadingPanel } from '../components/Workspace';
import { useState, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';

export default function Prescriptions() {
  const { t, user } = useAuth();
  const [prescriptions, setPrescriptions] = useState([]);
  const [loading, setLoading] = useState(true);

  const [failure,setFailure] = useState(false);
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    setLoading(true);
    setFailure(false);
    api.get('/prescriptions')
      .then((res) => setPrescriptions(res.data.prescriptions))
      .catch(() => setFailure(true))
      .finally(() => setLoading(false));
  }, [attempt]);

  if (loading) {
    return (
      <LoadingPanel>{t("Loading prescriptions…")}</LoadingPanel>
    );
  }

  if (failure) return <div className="card m-5" role="alert">{t("Prescriptions could not be loaded.")} <button className="underline" onClick={()=>setAttempt(value=>value+1)}>{t("Retry")}</button></div>;
  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-gray-900 mb-2">
        {user?.role === 'doctor' ? 'Issued Prescriptions' : t("My Prescriptions")}
      </h1>
      <p className="text-gray-500 mb-8">
        {user?.role === 'doctor' ? 'History of prescriptions you have issued' : t("View your prescriptions and your doctor’s findings")}
      </p>

      {prescriptions.length === 0 ? (
        <div className="card text-gray-600">

          <p className="text-lg">{t("No prescriptions yet.")}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {prescriptions.map((rx) => (
            <div key={rx.id} className="card visit-card">
              <div className="flex flex-col sm:flex-row justify-between gap-2 mb-4">
                <div>
                  <h3 className="font-semibold text-gray-900 text-lg">
                    {user?.role === 'patient' ? `Dr. ${rx.doctor_name}` : rx.patient_name}
                  </h3>
                  {user?.role === 'patient' && (
                    <p className="text-medical-600 text-sm">{rx.specialization}</p>
                  )}
                </div>
                <div className="text-sm text-gray-500">
                  <span>{rx.appointment_date}</span>
                  <span className="ml-3">{rx.time_slot}</span>
                </div>
              </div>

              {rx.amendments?.length>0&&<section className="p-3 bg-amber-50">
                {rx.amendments.map((a,i)=><p key={a.version}><strong>{t(i?'Previous version':'Current amendment')} v{a.version}</strong> · {a.at} · {a.reason} — {a.correction}</p>)}
                <strong>{t('Original prescription below')}</strong>
              </section>}
              {rx.symptoms && (
                <div className="mb-3 p-3 bg-yellow-50 rounded-lg">
                  <p className="text-sm"><span className="font-medium text-yellow-800">{t("Symptoms:")}</span> <span className="text-yellow-700">{rx.symptoms}</span></p>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="p-3 bg-red-50 rounded-lg">
                  <p className="text-xs font-semibold text-red-800 uppercase tracking-wider mb-1">{t("Diagnosis")}</p>
                  <p className="text-red-700 font-medium">{rx.diagnosis}</p>
                </div>
                <div className="p-3 bg-green-50 rounded-lg">
                  <p className="text-xs font-semibold text-green-800 uppercase tracking-wider mb-1">{t("Medicines")}</p>
                  <p className="text-green-700">{rx.medicines}</p>
                </div>
              </div>

              {rx.notes && (
                <div className="mt-3 p-3 bg-blue-50 rounded-lg">
                  <p className="text-xs font-semibold text-blue-800 uppercase tracking-wider mb-1">{t("Doctor's Notes")}</p>
                  <p className="text-blue-700 text-sm">{rx.notes}</p>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
