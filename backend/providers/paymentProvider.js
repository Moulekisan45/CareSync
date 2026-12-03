const crypto = require('node:crypto');
const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET || crypto.randomBytes(32);

function sandboxPaymentsEnabled() {
  return !process.env.NODE_ENV || ['development', 'test'].includes(process.env.NODE_ENV);
}

function sign(domain, payload) {
  return crypto.createHmac('sha256', webhookSecret).update(domain).update(payload).digest('hex');
}

function matchesSignature(signature, expected) {
  return typeof signature === 'string' && /^[0-9a-f]{64}$/i.test(signature) &&
    crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'));
}

function verifyWebhook(rawBody, signature) {
  return sandboxPaymentsEnabled() && Buffer.isBuffer(rawBody) &&
    matchesSignature(signature, sign('caresync:sandbox:webhook:v1:', rawBody));
}

class MockPaymentProvider {
  createOrder({ amount, currency = 'INR', receipt }) {
    const orderId = `order_mock_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    return {
      provider: 'mock_sandbox',
      order_id: orderId,
      amount,
      currency,
      receipt,
      mock_signature: this.signOrder(orderId, amount, currency)
    };
  }

  signOrder(orderId, amount, currency) {
    return sign('caresync:sandbox:order:v1:', JSON.stringify([orderId, amount, currency]));
  }

  verifyPayment({ order_id, signature, amount, currency }) {
    return matchesSignature(signature, this.signOrder(order_id, amount, currency));
  }

  processRefund({ amount }) {
    const refundId = `rfnd_mock_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    return { provider: 'mock_sandbox', refund_id: refundId, amount, status: 'REFUNDED' };
  }
}

function getPaymentProvider() {
  return sandboxPaymentsEnabled() ? new MockPaymentProvider() : null;
}

module.exports = { getPaymentProvider, sandboxPaymentsEnabled, verifyWebhook };
