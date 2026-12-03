const express = require('express');
const { getDB } = require('../db/database');
const { authenticateToken, authorizeRole, hasHospitalAccess } = require('../middleware/auth');
const { HttpError } = require('../middleware/errors');
const { getPaymentProvider, sandboxPaymentsEnabled, verifyWebhook } = require('../providers/paymentProvider');
const { confirmOnlinePayment, confirmOfflinePayment } = require('../services/paymentService');

const router = express.Router();

router.get('/options', authenticateToken, authorizeRole('patient'), (_req, res) => {
  res.json({ sandbox_online: sandboxPaymentsEnabled() });
});

router.get('/', authenticateToken, authorizeRole('patient', 'staff', 'admin'), (req, res) => {
  const db = getDB();
  const payments = req.user.role === 'patient'
    ? db.prepare('SELECT * FROM payments WHERE patient_id = ? ORDER BY created_at DESC').all(req.user.id)
    : db.prepare(`
      SELECT p.*, u.name AS patient_name, u.patient_uid
      FROM payments p
      JOIN users u ON p.patient_id = u.id
      LEFT JOIN appointments a ON p.appointment_id = a.id
      WHERE (? IS NULL OR a.hospital_id = ?)
      ORDER BY p.created_at DESC LIMIT 200
    `).all(req.user.hospital_id, req.user.hospital_id);
  res.json({ payments });
});

function requireSandbox(_req, _res, next) {
  if (!sandboxPaymentsEnabled()) throw new HttpError(503, 'Online payments are unavailable.');
  next();
}

router.post('/:id/sandbox-checkout', requireSandbox, authenticateToken, authorizeRole('patient'), (req, res) => {
  const payment = getDB().prepare(`
    SELECT * FROM payments WHERE id = ? AND patient_id = ? AND payment_mode = 'ONLINE'
  `).get(req.params.id, req.user.id);
  if (!payment) throw new HttpError(404, 'Online payment not found.');
  if (!['PENDING', 'FAILED', 'PAID'].includes(payment.status)) {
    throw new HttpError(409, 'This payment cannot be completed.');
  }
  const outcome = confirmOnlinePayment({
    orderId: payment.gateway_order_id,
    gatewayPaymentId: payment.gateway_payment_id || `sandbox_payment_${payment.id}`,
    signature: getPaymentProvider().signOrder(payment.gateway_order_id, payment.amount, payment.currency),
    status: 'PAID',
    patientId: req.user.id
  });
  if (outcome.error) throw new HttpError(outcome.statusCode, outcome.error);
  res.json(outcome);
});

router.post('/confirm-online', requireSandbox, authenticateToken, authorizeRole('patient'), (req, res) => {
  const { order_id, payment_id, signature, status = 'PAID' } = req.body;
  if (status !== 'PAID') throw new HttpError(400, 'Only PAID can be confirmed here.');
  const outcome = confirmOnlinePayment({
    orderId: order_id,
    gatewayPaymentId: payment_id,
    signature,
    status,
    patientId: req.user.id
  });
  if (outcome.error) throw new HttpError(outcome.statusCode, outcome.error);
  res.json(outcome);
});

router.post('/webhook', requireSandbox, (req, res) => {
  if (!verifyWebhook(req.rawBody, req.get('X-CareSync-Webhook-Signature'))) {
    throw new HttpError(401, 'Invalid webhook signature.');
  }
  const { order_id, payment_id, event_id, status } = req.body;
  if (typeof event_id !== 'string' || !event_id.trim()) throw new HttpError(400, 'event_id is required.');
  const outcome = confirmOnlinePayment({
    orderId: order_id,
    gatewayPaymentId: payment_id,
    gatewayEventId: event_id,
    status
  });
  if (outcome.error) throw new HttpError(outcome.statusCode, outcome.error);
  res.json(outcome);
});

router.post('/:id/confirm-offline', authenticateToken, authorizeRole('staff', 'admin'), (req, res) => {
  const outcome = confirmOfflinePayment({ paymentId: Number(req.params.id), staff: req.user, ipAddress: req.ip });
  if (outcome.error) throw new HttpError(outcome.statusCode, outcome.error);
  res.json(outcome);
});

router.get('/:id/receipt', authenticateToken, authorizeRole('patient', 'staff', 'admin'), (req, res) => {
  const db = getDB();
  const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(req.params.id);
  if (!payment) throw new HttpError(404, 'Payment not found.');
  const appointment = db.prepare('SELECT hospital_id FROM appointments WHERE id = ?').get(payment.appointment_id);
  const allowed = req.user.role === 'patient'
    ? payment.patient_id === req.user.id
    : hasHospitalAccess(req.user, appointment?.hospital_id);
  if (!allowed) throw new HttpError(403, 'Access denied.');

  const transactions = db.prepare('SELECT * FROM payment_transactions WHERE payment_id = ? ORDER BY id ASC').all(payment.id);
  res.json({ payment, transactions });
});

module.exports = router;
