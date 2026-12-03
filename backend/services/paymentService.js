const crypto = require('crypto');
const { HttpError } = require('../middleware/errors');
const { hasHospitalAccess } = require('../middleware/auth');
const { getDB } = require('../db/database');
const { getNumericSetting } = require('../config/hospital');
const { getPaymentProvider } = require('../providers/paymentProvider');
const { createNotification } = require('./notificationService');
const { logAudit } = require('./auditService');
const { nowIso } = require('../utils/time');

function generateReceiptNumber(paymentId) {
  const yr = new Date().getFullYear();
  return `RCPT-${yr}-${String(paymentId).padStart(6, '0')}`;
}

/**
 * Initializes payment record for an appointment atomically.
 * Government hospital rules: Emergency care & fee-exempt patients are FREE / WAIVED.
 */
function initializePaymentForAppointment(db, {
  appointmentId,
  patientId,
  consultationFee,
  paymentMode = 'FREE',
  isEmergency = false,
  feeExempt = false
}) {
  let effectiveMode = paymentMode || 'FREE';
  let status = 'NOT_REQUIRED';
  let amount = Number(consultationFee || 0);
  let gatewayOrder = null;

  if (!['FREE', 'PAY_AT_HOSPITAL', 'ONLINE'].includes(effectiveMode)) {
    throw new HttpError(400, 'Invalid payment mode.');
  }

  if (isEmergency || feeExempt || effectiveMode === 'FREE' || amount <= 0) {
    effectiveMode = 'FREE';
    amount = 0;
    status = feeExempt ? 'WAIVED' : 'NOT_REQUIRED';
  } else if (effectiveMode === 'PAY_AT_HOSPITAL') {
    status = 'PENDING';
  } else if (effectiveMode === 'ONLINE') {
    status = 'PENDING';
    const provider = getPaymentProvider();
    if (!provider) throw new HttpError(503, 'Online payments are unavailable.');
    gatewayOrder = provider.createOrder({
      amount,
      currency: 'INR',
      receipt: `appt_${appointmentId}`
    });
  }

  const res = db.prepare(`
    INSERT INTO payments (
      appointment_id, patient_id, amount, currency, payment_mode, status,
      gateway_order_id, created_at, updated_at
    ) VALUES (?, ?, ?, 'INR', ?, ?, ?, ?, ?)
  `).run(
    appointmentId,
    patientId,
    amount,
    effectiveMode,
    status,
    gatewayOrder ? gatewayOrder.order_id : null,
    nowIso(),
    nowIso()
  );

  const paymentId = Number(res.lastInsertRowid);
  let receiptNumber = null;
  if (status === 'NOT_REQUIRED' || status === 'WAIVED') {
    receiptNumber = generateReceiptNumber(paymentId);
    db.prepare('UPDATE payments SET receipt_number = ? WHERE id = ?').run(receiptNumber, paymentId);
  }

  db.prepare(`
    INSERT INTO payment_transactions (payment_id, event_type, status, gateway_event_id, amount, payload_json, created_at)
    VALUES (?, 'PAYMENT_INITIATED', ?, ?, ?, ?, ?)
  `).run(
    paymentId,
    status,
    `init_${paymentId}_${crypto.randomBytes(4).toString('hex')}`,
    amount,
    JSON.stringify({ payment_mode: effectiveMode, is_emergency: isEmergency, fee_exempt: feeExempt }),
    nowIso()
  );

  db.prepare('UPDATE appointments SET payment_mode = ?, payment_status = ? WHERE id = ?')
    .run(effectiveMode, status, appointmentId);

  return {
    payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId),
    gateway_order: gatewayOrder
  };
}

/**
 * Confirms an online payment idempotently using gateway_event_id and signature validation.
 */
function confirmOnlinePayment({ orderId, gatewayPaymentId, signature, gatewayEventId, status, patientId }) {
  const db = getDB();
  const provider = getPaymentProvider();
  if (!provider) return { error: 'Online payments are unavailable.', statusCode: 503 };
  if (typeof orderId !== 'string' || !orderId.trim() ||
      typeof gatewayPaymentId !== 'string' || !gatewayPaymentId.trim() ||
      !['PAID', 'FAILED'].includes(status)) {
    return { error: 'Valid order_id, payment_id and status are required.', statusCode: 400 };
  }

  const tx = db.transaction(() => {
    const payment = db.prepare('SELECT * FROM payments WHERE gateway_order_id = ? AND payment_mode = ?')
      .get(orderId, 'ONLINE');
    if (!payment) return { error: 'Payment order not found.', statusCode: 404 };

    if (patientId != null) {
      if (payment.patient_id !== patientId) return { error: 'Access denied.', statusCode: 403 };
      if (!provider.verifyPayment({ order_id: orderId, signature, amount: payment.amount, currency: payment.currency })) {
        return { error: 'Invalid payment signature.', statusCode: 401 };
      }
    }

    const eventKey = gatewayEventId ? 'webhook:' + gatewayEventId : 'sandbox-confirm:' + payment.id;
    const event = db.prepare('SELECT payment_id, status, payload_json FROM payment_transactions WHERE gateway_event_id = ?').get(eventKey);
    if (event) {
      if (event.payment_id !== payment.id || event.status !== status ||
          JSON.parse(event.payload_json).gatewayPaymentId !== gatewayPaymentId) {
        return { error: 'Payment event conflicts with an existing event.', statusCode: 409 };
      }
      return { idempotent: true, payment, message: 'Duplicate payment event ignored.' };
    }

    if (payment.status === status && status === 'PAID' && payment.gateway_payment_id === gatewayPaymentId) {
      return { idempotent: true, payment, message: 'Payment already confirmed.' };
    }
    if (!['PENDING', 'FAILED'].includes(payment.status)) {
      return { error: 'Payment is no longer awaiting confirmation.', statusCode: 409 };
    }

    if (status === 'FAILED') {
      db.prepare('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?').run('FAILED', nowIso(), payment.id);
      if (payment.appointment_id) {
        db.prepare('UPDATE appointments SET payment_status = ? WHERE id = ?').run('FAILED', payment.appointment_id);
      }
      db.prepare(`
        INSERT INTO payment_transactions (payment_id, event_type, status, gateway_event_id, amount, payload_json, created_at)
        VALUES (?, 'ONLINE_CALLBACK', 'FAILED', ?, ?, ?, ?)
      `).run(payment.id, eventKey, payment.amount, JSON.stringify({ orderId, gatewayPaymentId }), nowIso());

      const updated = db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
      return { idempotent: false, payment: updated };
    }

    const receiptNumber = payment.receipt_number || generateReceiptNumber(payment.id);
    db.prepare(`
      UPDATE payments
      SET status = 'PAID', gateway_payment_id = ?, receipt_number = ?, updated_at = ?
      WHERE id = ?
    `).run(gatewayPaymentId, receiptNumber, nowIso(), payment.id);

    if (payment.appointment_id) {
      db.prepare("UPDATE appointments SET payment_status = 'PAID' WHERE id = ?").run(payment.appointment_id);
    }

    db.prepare(`
      INSERT INTO payment_transactions (payment_id, event_type, status, gateway_event_id, amount, payload_json, created_at)
      VALUES (?, 'ONLINE_CONFIRMED', 'PAID', ?, ?, ?, ?)
    `).run(
      payment.id,
      eventKey,
      payment.amount,
      JSON.stringify({ orderId, gatewayPaymentId }),
      nowIso()
    );

    const updated = db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);
    return { idempotent: false, payment: updated };
  });

  const outcome = tx();
  if (outcome.error) return outcome;

  if (!outcome.idempotent && outcome.payment) {
    createNotification({
      userId: outcome.payment.patient_id,
      type: 'PAYMENT_UPDATE',
      data: {
        appointmentId: outcome.payment.appointment_id,
        status: outcome.payment.status,
        amount: outcome.payment.amount
      },
      referenceType: 'payment',
      referenceId: outcome.payment.id,
      dedupeKey: `pay:${outcome.payment.id}:${outcome.payment.status}`
    });

    logAudit({
      actorUserId: patientId ?? null,
      actorRole: patientId == null ? 'gateway' : 'patient',
      action: 'PAYMENT_ONLINE_CONFIRMED',
      entityType: 'payment',
      entityId: outcome.payment.id,
      details: { status: outcome.payment.status, amount: outcome.payment.amount }
    });
  }

  return outcome;
}

/**
 * Staff-confirmed offline payment at hospital counter.
 */
function confirmOfflinePayment({ paymentId, staff, ipAddress = null }) {
  const { id: staffUserId, role: staffRole } = staff;
  const db = getDB();
  const tx = db.transaction(() => {
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
    if (!payment) return { error: 'Payment not found.', statusCode: 404 };
    const appointment = db.prepare('SELECT hospital_id FROM appointments WHERE id = ?').get(payment.appointment_id);
    if (!hasHospitalAccess(staff, appointment?.hospital_id)) return { error: 'Access denied.', statusCode: 403 };
    if (payment.status === 'PAID') return { idempotent: true, payment };
    if (!['PENDING', 'FAILED'].includes(payment.status)) {
      return { error: 'Payment is no longer awaiting confirmation.', statusCode: 409 };
    }
    if (payment.payment_mode !== 'PAY_AT_HOSPITAL' && payment.payment_mode !== 'ONLINE') {
      return { error: `Cannot confirm offline payment for mode ${payment.payment_mode}.`, statusCode: 400 };
    }

    const receiptNumber = payment.receipt_number || generateReceiptNumber(payment.id);
    db.prepare(`
      UPDATE payments
      SET status = 'PAID', receipt_number = ?, confirmed_by_staff_id = ?, updated_at = ?
      WHERE id = ?
    `).run(receiptNumber, staffUserId, nowIso(), payment.id);

    if (payment.appointment_id) {
      db.prepare("UPDATE appointments SET payment_status = 'PAID' WHERE id = ?").run(payment.appointment_id);
    }

    db.prepare(`
      INSERT INTO payment_transactions (payment_id, event_type, status, gateway_event_id, amount, payload_json, created_at)
      VALUES (?, 'OFFLINE_CONFIRMED', 'PAID', ?, ?, ?, ?)
    `).run(
      payment.id,
      `offline_${payment.id}_${Date.now()}`,
      payment.amount,
      JSON.stringify({ confirmed_by_staff_id: staffUserId }),
      nowIso()
    );

    return { idempotent: false, payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id) };
  });

  const outcome = tx();
  if (outcome.error) return outcome;

  if (!outcome.idempotent) {
    createNotification({
      userId: outcome.payment.patient_id,
      type: 'PAYMENT_UPDATE',
      data: {
        appointmentId: outcome.payment.appointment_id,
        status: 'PAID',
        amount: outcome.payment.amount
      },
      referenceType: 'payment',
      referenceId: outcome.payment.id,
      dedupeKey: `pay:${outcome.payment.id}:PAID`
    });
    logAudit({
      actorUserId: staffUserId,
      actorRole: staffRole,
      action: 'PAYMENT_OFFLINE_CONFIRMED',
      entityType: 'payment',
      entityId: outcome.payment.id,
      details: { amount: outcome.payment.amount, receipt: outcome.payment.receipt_number },
      ipAddress
    });
  }

  return outcome;
}

/**
 * Applies configurable refund rules on cancellation or doctor leave.
 */
function processRefundForAppointment(db, appointmentId, { isExceptionalApproved = false, isDoctorLeave = false, hoursBefore = 0, reason = 'Cancelled' }) {
  const payment = db.prepare('SELECT * FROM payments WHERE appointment_id = ?').get(appointmentId);
  if (!payment || payment.status !== 'PAID' || payment.amount <= 0) {
    if (payment && payment.status === 'PENDING') {
      db.prepare("UPDATE payments SET status = 'NOT_REQUIRED', updated_at = ? WHERE id = ?").run(nowIso(), payment.id);
      db.prepare("UPDATE appointments SET payment_status = 'NOT_REQUIRED' WHERE id = ?").run(appointmentId);
    }
    return null;
  }

  const fullCutoff = getNumericSetting('refund_full_cutoff_hours') || 24;
  const latePercent = getNumericSetting('refund_late_cancel_percent') || 0;

  let refundPercent = 0;
  if (isDoctorLeave || isExceptionalApproved || hoursBefore >= fullCutoff) {
    refundPercent = 100;
  } else {
    refundPercent = latePercent;
  }

  const refundAmount = Math.round((payment.amount * refundPercent) / 100 * 100) / 100;
  if (refundAmount <= 0) {
    return { refunded: false, refund_amount: 0, payment };
  }

  const online = payment.payment_mode === 'ONLINE' && !payment.confirmed_by_staff_id;
  const provider = online ? getPaymentProvider() : null;
  const refundStatus = online && !provider ? 'REFUND_PENDING' : 'REFUNDED';
  const refundId = provider
    ? provider.processRefund({ amount: refundAmount }).refund_id
    : refundStatus === 'REFUNDED' ? 'cash_rfnd_' + payment.id : null;

  db.prepare(`
    UPDATE payments SET status = ?, refund_amount = ?, refund_reason = ?, updated_at = ?
    WHERE id = ?
  `).run(refundStatus, refundAmount, reason, nowIso(), payment.id);

  db.prepare('UPDATE appointments SET payment_status = ? WHERE id = ?').run(refundStatus, appointmentId);

  db.prepare(`
    INSERT INTO payment_transactions (payment_id, event_type, status, gateway_event_id, amount, payload_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    payment.id,
    refundId ? 'REFUND_PROCESSED' : 'REFUND_PENDING',
    refundStatus,
    refundId,
    refundAmount,
    JSON.stringify({ reason, refundPercent }),
    nowIso()
  );

  return { refunded: refundStatus === 'REFUNDED', refund_amount: refundAmount, payment: db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id) };
}

module.exports = {
  initializePaymentForAppointment,
  confirmOnlinePayment,
  confirmOfflinePayment,
  processRefundForAppointment
};
