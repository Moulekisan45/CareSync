import PatientQueue from '../components/PatientQueue';
import Workspace, { LoadingPanel } from '../components/Workspace';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import api from '../api/axios';
import PaymentChoice from '../components/PaymentChoice';
import PatientReferrals from './PatientReferrals';
import StatusBadge from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { HOSPITAL_TIMEZONE, getHospitalTodayDateStr } from '../utils/date';

const views = {
  appointments: { label: 'Appointments', endpoints: ['/appointments'] },
  offers: { label: 'Waitlist & rescheduling', endpoints: ['/waitlist', '/reschedules', '/payments/options'] },
  family: { label: 'Family', endpoints: ['/auth/family'] },
  referrals: { label: 'Referrals & instructions', endpoints: ['/referrals', '/recommendations'] },
  payments: { label: 'Payments & receipts', endpoints: ['/payments', '/payments/options'] },
  notifications: { label: 'Notifications', endpoints: ['/notifications'] }
};

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const dateTime = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: HOSPITAL_TIMEZONE });
const statusText = value => value?.toLowerCase().replaceAll('_', ' ');
const errorText = error => error.response?.data?.error || 'The request failed. Please try again.';

function formatTime(value) {
  if (!value) return '';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T') + 'Z';
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : dateTime.format(date) + ' IST';
}

function Appointments({ appointments, run, pending }) {
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState('');
  const actionControl = useRef(null);
  useEffect(() => {
    if (action) actionControl.current?.focus();
  }, [action]);

  function openAction(id, exceptional) {
    setReason('');
    setAction({ id, exceptional });
  }

  function keepAppointment() {
    setAction(null);
    requestAnimationFrame(() => {
      document.querySelector('#appointment-' + action.id + ' [data-cancel-action=' + (action.exceptional ? 'exceptional' : 'standard') + ']')?.focus();
    });
  }
  const today = getHospitalTodayDateStr();
  const upcoming = [];
  const earlier = [];
  const clinics = new Set();
  for (const item of appointments) {
    if (item.appointment_date >= today && ['pending', 'confirmed', 'checked_in', 'in_consultation'].includes(item.status)) {
      upcoming.push(item);
      if (item.appointment_date === today) clinics.add(item.doctor_id);
    } else {
      earlier.push(item);
    }
  }
  const clinicsToday = [...clinics];

  if (!appointments.length) return <p className="card text-gray-600">No appointments yet.</p>;

  function appointmentCard(item) {
    const canCancel = item.appointment_date >= today && ['pending', 'confirmed'].includes(item.status);
    const request = item.cancellation_request_status;
    const open = action?.id === item.id;
    return (
      <article id={'appointment-' + item.id} className="visit-card card space-y-3" key={item.id}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold text-gray-900">{item.doctor_name}</h3>
          <StatusBadge status={item.status} />
        </div>
        <p className="text-sm text-gray-700">{item.appointment_date} · {item.time_slot} IST · {item.family_member_name || 'Myself'}</p>
        <p className="text-sm text-gray-600">{[item.department_name || item.specialization, item.hospital_name].filter(Boolean).join(' · ')}</p>
        {item.estimated_time_slot && item.estimated_time_slot !== item.time_slot && <p className="text-sm text-gray-700">Estimated time {item.estimated_time_slot} IST</p>}
        {item.payment_status && <p className="text-sm text-gray-700 capitalize">Payment {statusText(item.payment_status)}</p>}
        {request && <p className="text-sm font-medium text-medical-800 capitalize">Exceptional cancellation {statusText(request)}</p>}
        {canCancel && request !== 'PENDING' && !open && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary text-sm" disabled={pending}
              data-cancel-action="standard" onClick={() => openAction(item.id, false)}>Cancel appointment</button>
            <button type="button" className="btn-secondary text-sm" disabled={pending}
              data-cancel-action="exceptional" onClick={() => openAction(item.id, true)}>Request exceptional cancellation</button>
          </div>
        )}
        {open && (
          <form className="space-y-3 rounded-lg bg-gray-50 p-3" onSubmit={async event => {
            event.preventDefault();
            const exceptional = action.exceptional;
            const ok = await run(
              () => exceptional
                ? api.post('/appointments/' + item.id + '/exceptional-cancel', { reason })
                : api.delete('/appointments/' + item.id),
              exceptional ? 'Exceptional cancellation request submitted.' : 'Appointment cancelled.',
              error => {
                if (!exceptional && error.response?.data?.requires_exceptional_request) {
                  setAction({ id: item.id, exceptional: true });
                  setReason('');
                }
              }
            );
            if (ok) setAction(null);
          }}>
            {action.exceptional ? (
              <label className="block text-sm font-medium">Reason for staff review
                <textarea ref={actionControl} className="input-field mt-1" minLength={5} maxLength={500} required value={reason} onChange={event => setReason(event.target.value)} />
              </label>
            ) : <p className="text-sm text-gray-700">Confirm cancellation for {item.appointment_date} at {item.time_slot} IST.</p>}
            <div className="flex flex-wrap gap-2">
              <button ref={action.exceptional ? undefined : actionControl} className="btn-danger text-sm" disabled={pending}>{action.exceptional ? 'Submit request' : 'Confirm cancellation'}</button>
              <button className="btn-secondary text-sm" type="button" disabled={pending} onClick={keepAppointment}>Keep appointment</button>
            </div>
          </form>
        )}
      </article>
    );
  }

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-xl font-bold text-gray-900">Upcoming visits</h2>
        {clinicsToday.map(id => <PatientQueue key={id} doctorId={id} date={today} />)}
        {upcoming.length ? <div className="appointment-grid">{[...upcoming].reverse().map(appointmentCard)}</div> : <p className="card text-gray-600">No upcoming visits.</p>}
      </section>
      {earlier.length > 0 && <section className="space-y-3"><h2 className="text-xl font-bold text-gray-900">Appointment history</h2><div className="appointment-grid">{earlier.map(appointmentCard)}</div></section>}
    </div>
  );
}

function Offers({ waitlist, reschedules, sandboxOnline, run, pending }) {
  const { user } = useAuth();
  const [modes, setModes] = useState({});
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className="card space-y-4">
        <h2 className="text-lg font-bold">Waitlist</h2>
        {!waitlist.length && <p className="text-sm text-gray-600">Join an occupied slot from the booking page.</p>}
        {waitlist.map(item => (
          <article key={item.id} className="space-y-2 rounded-lg border p-3">
            <h3 className="font-semibold">{item.doctor_name} · {item.family_member_name || 'Myself'}</h3>
            <p className="text-sm">{item.appointment_date} · {item.time_slot} IST</p>
            <p className="text-sm capitalize">{statusText(item.status)}</p>
            {item.status === 'OFFERED' && <>
              <p className="text-sm text-amber-800">Offer deadline {formatTime(item.offer_expires_at)}</p>
              <PaymentChoice fee={user.fee_exempt ? 0 : item.consultation_fee} value={modes[item.id] || 'PAY_AT_HOSPITAL'} sandboxOnline={sandboxOnline}
                onChange={value => setModes(previous => ({ ...previous, [item.id]: value }))} />
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary text-sm" disabled={pending} onClick={() => run(() => api.post('/waitlist/' + item.id + '/respond', {
                  action: 'accept', payment_mode: !user.fee_exempt && item.consultation_fee > 0 ? modes[item.id] || 'PAY_AT_HOSPITAL' : 'FREE'
                }), 'Waitlist offer accepted. See Appointments and Payments & receipts.')}>Accept waitlist offer</button>
                <button className="btn-secondary text-sm" disabled={pending} onClick={() => run(() => api.post('/waitlist/' + item.id + '/respond', { action: 'reject' }), 'Waitlist offer declined.')}>Decline</button>
              </div>
            </>}
          </article>
        ))}
      </section>
      <section className="card space-y-4">
        <h2 className="text-lg font-bold">Rescheduling</h2>
        {!reschedules.offers.length && <p className="text-sm text-gray-600">No reschedule offers.</p>}
        {reschedules.offers.map(offer => (
          <article key={offer.id} className="space-y-2 rounded-lg border p-3">
            <h3 className="font-semibold">{offer.suggested_doctor_name}</h3>
            <p className="text-sm">Original visit {offer.original_date} · {offer.original_time_slot} IST</p>
            <p className="text-sm">Proposed visit {offer.suggested_date} · {offer.suggested_time_slot} IST</p>
            <p className="text-sm capitalize">{statusText(offer.status)}</p>
            {offer.status === 'PENDING' && <>
              {offer.expires_at && <p className="text-sm">Offer deadline {formatTime(offer.expires_at)}</p>}
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary text-sm" disabled={pending} onClick={() => run(() => api.post('/reschedules/' + offer.id + '/respond', { action: 'confirm' }), 'Reschedule confirmed.')}>Confirm reschedule</button>
                <button className="btn-secondary text-sm" disabled={pending} onClick={() => run(() => api.post('/reschedules/' + offer.id + '/respond', { action: 'decline' }), 'Reschedule declined.')}>Decline</button>
              </div>
            </>}
          </article>
        ))}
        {reschedules.history.length > 0 && <div className="border-t pt-3">
          <h3 className="font-semibold">Rescheduling history</h3>
          <ul className="mt-2 space-y-2 text-sm text-gray-700">
            {reschedules.history.map(item => <li key={item.id}>{item.old_date} {item.old_time_slot} → {item.new_date} {item.new_time_slot} IST</li>)}
          </ul>
        </div>}
      </section>
    </div>
  );
}

function Family({ members, run, pending }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section className="card space-y-3">
        <h2 className="text-lg font-bold">Family members</h2>
        {!members.length && <p className="text-sm text-gray-600">Add a family member to book visits for them.</p>}
        {members.map(member => <p key={member.id} className="rounded-lg border p-3"><strong>{member.name}</strong> · {member.relationship}</p>)}
      </section>
      <form className="card space-y-3" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = Object.fromEntries(new FormData(form));
        if (await run(() => api.post('/auth/family', data), 'Family member added.')) form.reset();
      }}>
        <h2 className="text-lg font-bold">Add a family member</h2>
        <label className="block text-sm font-medium">Full name<input className="input-field mt-1" name="name" required maxLength={120} /></label>
        <label className="block text-sm font-medium">Relationship<input className="input-field mt-1" name="relationship" required maxLength={60} /></label>
        <label className="block text-sm font-medium">Date of birth (optional)<input className="input-field mt-1" name="date_of_birth" type="date" max={getHospitalTodayDateStr()} /></label>
        <button className="btn-primary" disabled={pending}>Add family member</button>
      </form>
    </div>
  );
}

function downloadReceipt(payment, transactions) {
  const lines = [
    'CareSync payment receipt', payment.receipt_number, 'Appointment #' + payment.appointment_id,
    'Status ' + statusText(payment.status), 'Amount ' + money.format(payment.amount),
    ...(payment.refund_amount > 0 ? ['Refund ' + money.format(payment.refund_amount)] : []),
    ...transactions.map(item => [formatTime(item.created_at), statusText(item.event_type), statusText(item.status), money.format(item.amount)].join(' · '))
  ];
  const href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = payment.receipt_number + '.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function Payments({ payments, sandboxOnline, run, pending }) {
  const [receipt, setReceipt] = useState(null);
  if (!payments.length) return <p className="card text-gray-600">No payments or receipts yet.</p>;
  return (
    <section className="space-y-3" aria-label="Payments and receipts">
      {payments.map(payment => (
        <article className="card space-y-3" key={payment.id}>
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="font-semibold">Appointment #{payment.appointment_id}</h2>
            <p className="font-semibold">{money.format(payment.amount)}</p>
          </div>
          <p className="text-sm capitalize">{statusText(payment.payment_mode)} · {statusText(payment.status)}</p>
          {payment.refund_amount > 0 && <p className="text-sm">Refund {money.format(payment.refund_amount)}</p>}
          <div className="flex flex-wrap gap-2">
            {sandboxOnline && payment.payment_mode === 'ONLINE' && ['PENDING', 'FAILED'].includes(payment.status) && (
              <button className="btn-primary text-sm" disabled={pending} onClick={() => run(() => api.post('/payments/' + payment.id + '/sandbox-checkout'), 'Test payment completed.')}>Complete test payment</button>
            )}
            {payment.receipt_number && (
              <button className="btn-secondary text-sm" disabled={pending} onClick={() => run(async () => {
                const { data } = await api.get('/payments/' + payment.id + '/receipt');
                setReceipt(data);
              })}>View receipt</button>
            )}
          </div>
          {receipt?.payment.id === payment.id && <div className="space-y-2 rounded-lg bg-gray-50 p-3 text-sm">
            <p className="font-semibold">{receipt.payment.receipt_number}</p>
            <ul className="space-y-1">
              {receipt.transactions.map(item => <li key={item.id} className="capitalize">{statusText(item.event_type)} · {statusText(item.status)} · {money.format(item.amount)}<span className="block text-gray-600">{formatTime(item.created_at)}</span></li>)}
            </ul>
            <button className="btn-secondary text-sm" onClick={() => downloadReceipt(receipt.payment, receipt.transactions)}>Download receipt</button>
          </div>}
        </article>
      ))}
    </section>
  );
}

function Notifications({ inbox, run, pending }) {
  return (
    <section className="space-y-3" aria-label="Notifications">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">{inbox.unread_count} unread</h2>
        {inbox.unread_count > 0 && <button className="btn-secondary text-sm" disabled={pending}
          onClick={() => run(() => api.patch('/notifications/read-all'), 'Notifications marked as read.')}>Mark all as read</button>}
      </div>
      {!inbox.notifications.length && <p className="card text-gray-600">No notifications yet.</p>}
      {inbox.notifications.map(item => (
        <article className="card space-y-2" key={item.id}>
          <h3 className="font-semibold">{item.title}</h3>
          <p className="break-words text-sm text-gray-700">{item.message}</p>
          <p className="text-xs text-gray-600">{formatTime(item.created_at)}{!item.is_read && ' · Unread'}</p>
          {!item.is_read && <button className="btn-secondary text-sm" disabled={pending}
            onClick={() => run(() => api.patch('/notifications/' + item.id + '/read'), 'Notification marked as read.')}>Mark as read</button>}
        </article>
      ))}
    </section>
  );
}

export default function PatientDashboard() {
  const { user } = useAuth();
  const location = useLocation();
  const [params] = useSearchParams();
  const requested = params.get('view');
  const view = Object.hasOwn(views, requested) ? requested : 'appointments';
  const [snapshot, setSnapshot] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [message, setMessage] = useState(null);
  const [pending, setPending] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    Promise.all(views[view].endpoints.map(endpoint => api.get(endpoint, { signal: controller.signal })))
      .then(responses => { if (!controller.signal.aborted) setSnapshot({ view, data: responses.map(response => response.data) }); })
      .catch(error => { if (!controller.signal.aborted) setLoadError({ view, text: errorText(error) }); });
    return () => controller.abort();
  }, [view, refresh]);

  async function run(request, success, onFailure) {
    if (pending) return false;
    setPending(true);
    setMessage({ view, text: '' });
    try {
      await request();
      setMessage({ view, text: success || '' });
      if (success) setRefresh(previous => previous + 1);
      return true;
    } catch (error) {
      setMessage({ view, text: errorText(error), error: true });
      onFailure?.(error);
      if (error.response?.status === 410) setRefresh(previous => previous + 1);
      return false;
    } finally {
      setPending(false);
    }
  }

  const data = snapshot?.view === view ? snapshot.data : null;
  const feedback = message?.view === view ? message : { text: location.state?.message };
  const actions = { run, pending };
  return (
    <Workspace title="Patient workspace" navigation={<nav aria-label="Patient dashboard views" className="flex flex-wrap gap-2 border-b pb-3">
        {Object.entries(views).map(([key, item]) => (
          <Link key={key} to={'/patient/dashboard?view=' + key} aria-current={view === key ? 'page' : undefined}
            className={view === key ? 'btn-primary text-sm' : 'btn-secondary text-sm'}>{item.label}</Link>
        ))}
      </nav>}>
      <header className="page-heading">
        <div><h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">Patient dashboard</h1><p className="workspace-subtitle">Welcome, {user.name}</p></div>
        <Link to="/doctors" className="btn-primary">Book a visit</Link>
      </header>

      {feedback.text && <p role={feedback.error ? 'alert' : 'status'} className={'rounded-lg p-3 text-sm ' + (feedback.error ? 'bg-red-50 text-red-700' : 'bg-medical-50 text-medical-900')}>{feedback.text}</p>}
      {loadError?.view === view && <p role="alert" className="text-sm text-red-700">{loadError.text}{' '}
        <button className="underline" onClick={() => setRefresh(previous => previous + 1)}>Retry</button></p>}
      {!data && loadError?.view !== view && <LoadingPanel>Loading {views[view].label.toLowerCase()}…</LoadingPanel>}
      {data && view === 'appointments' && <Appointments appointments={data[0].appointments} {...actions} />}
      {data && view === 'offers' && <Offers waitlist={data[0].waiting_list} reschedules={data[1]} sandboxOnline={data[2].sandbox_online} {...actions} />}
      {data && view === 'family' && <Family members={data[0].family_members} {...actions} />}
      {data && view === 'referrals' && <PatientReferrals referrals={data[0].referrals} recommendations={data[1].recommendations} />}
      {data && view === 'payments' && <Payments payments={data[0].payments} sandboxOnline={data[1].sandbox_online} {...actions} />}
      {data && view === 'notifications' && <Notifications inbox={data[0]} {...actions} />}
    </Workspace>
  );
}
