require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { handleError } = require('./middleware/errors');
const { initializeDatabase } = require('./db/database');
const { registerAllJobHandlers } = require('./services/jobHandlers');
const { startJobRunner } = require('./services/jobProcessor');
const { formatInHospitalTimezone, HOSPITAL_TIMEZONE } = require('./utils/time');

const authRoutes = require('./routes/auth');
const hospitalRoutes = require('./routes/hospitals');
const doctorRoutes = require('./routes/doctors');
const appointmentRoutes = require('./routes/appointments');
const prescriptionRoutes = require('./routes/prescriptions');
const waitlistRoutes = require('./routes/waitlist');
const flowRoutes = require('./routes/flow');
const queueRoutes = require('./routes/queue');
const leaveRoutes = require('./routes/leaves');
const paymentRoutes = require('./routes/payments');
const clinicalRoutes = require('./routes/clinical');
const notificationRoutes = require('./routes/notifications');
const adminRoutes = require('./routes/admin');
const apiDocs = require('./routes/apiDocs');

function createApp({ dbPath = null, startJobs = false } = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(self)'
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    if (/^\/api(?:\/|$)/i.test(req.path)) res.set('Cache-Control', 'no-store');
    next();
  });
  const allowedOrigins = (process.env.CARESYNC_CORS_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean);
  const origin = allowedOrigins.length ? allowedOrigins : process.env.NODE_ENV === 'production' ? false : true;
  app.use(cors({ origin }));
  app.use(express.json({
    verify(req, _res, buffer) {
      if (/^\/api\/payments\/webhook\/?$/i.test(req.path)) req.rawBody = buffer;
    }
  }));

  // Initialize database & incremental migrations
  initializeDatabase(dbPath);
  registerAllJobHandlers();

  if (startJobs) {
    startJobRunner(15000);
  }

  // Health check (before static catch-all)
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      message: 'CareSync Government Hospital API is running',
      timezone: HOSPITAL_TIMEZONE,
      hospital_local_time: formatInHospitalTimezone(new Date()),
      timestamp: new Date().toISOString()
    });
  });

  // API Routes
  const careRoutes = require('./routes/care');
  app.use('/api/care', careRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/hospitals', hospitalRoutes);
  app.use('/api/doctors', doctorRoutes);
  app.use('/api/appointments', appointmentRoutes);
  app.use('/api/prescriptions', prescriptionRoutes);
  app.use('/api/waitlist', waitlistRoutes);
  app.use('/api/flow', flowRoutes);
  app.use('/api/queue', queueRoutes);
  app.use('/api', leaveRoutes); // /api/leaves, /api/reschedules
  app.use('/api/payments', paymentRoutes);
  app.use('/api', clinicalRoutes); // /api/departments, /api/recommendations, /api/referrals
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', apiDocs);

  // Serve static frontend build if available
  const distPath = path.join(__dirname, '../frontend/dist');
  if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (/^\/api(?:\/|$)/i.test(req.path)) return next();
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.send('<h1>🏥 CareSync Government Hospital API is running</h1><p>Frontend dev server: <a href="http://localhost:5173">http://localhost:5173</a></p>');
    });
  }

  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
  app.use(handleError);

  return app;
}

if (require.main === module) {
  const PORT = process.env.PORT || 5000;
  const app = createApp({ startJobs: true });
  const server = app.listen(PORT, () => {
    console.log(`\n🏥 CareSync Government Hospital Server running on http://localhost:${PORT}`);
    console.log(`   API Health: http://localhost:${PORT}/api/health\n`);
  });
  const shutdown = () => { require('./services/flowStream').stopStreams(); server.close(() => process.exit(0)); };
  process.once('SIGINT',shutdown);
  process.once('SIGTERM',shutdown);
}

module.exports = { createApp };
