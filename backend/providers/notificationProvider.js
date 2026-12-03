function sandboxEnabled() {
  return !process.env.NODE_ENV || ['development', 'test'].includes(process.env.NODE_ENV);
}

function getSmsProvider() {
  return sandboxEnabled() ? {
    async sendSms() {
      return { provider: 'mock_sms', status: 'SIMULATED' };
    }
  } : null;
}

function getEmailProvider() {
  return sandboxEnabled() ? {
    async sendEmail() {
      return { provider: 'mock_email', status: 'SIMULATED' };
    }
  } : null;
}

module.exports = { getSmsProvider, getEmailProvider };
