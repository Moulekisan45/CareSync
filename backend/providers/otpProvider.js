const crypto = require('crypto');

class MockOtpProvider {
  async sendOtp(_maskedPhone, otpCode) {
    return { provider: 'mock', delivered: true, dev_otp: otpCode };
  }
}

function getOtpProvider() {
  const mode = process.env.OTP_PROVIDER || 'mock';
  const sandbox = !process.env.NODE_ENV || ['development', 'test'].includes(process.env.NODE_ENV);
  return mode === 'mock' && sandbox ? new MockOtpProvider() : null;
}

function generateOtpCode() {
  return String(crypto.randomInt(100000, 999999));
}

function hashOtp(otp) {
  return crypto.createHash('sha256').update(String(otp)).digest('hex');
}

function maskPhone(phone) {
  if (!phone || phone.length < 4) return '****';
  return `${'*'.repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}`;
}

module.exports = { getOtpProvider, generateOtpCode, hashOtp, maskPhone };
