const express = require('express');
const path = require('node:path');
const { getAbsoluteFSPath } = require('swagger-ui-dist');

const router = express.Router();
const docsDirectory = path.join(__dirname, '../docs');

router.use(['/openapi.json', '/docs'], (_req, res, next) => {
  if (process.env.NODE_ENV === 'production' || process.env.CARESYNC_ENABLE_API_DOCS === 'false') {
    return res.status(404).json({ error: 'API documentation is unavailable.' });
  }
  next();
});

router.get('/openapi.json', (_req, res) => res.sendFile(path.join(docsDirectory, 'openapi.json')));
router.get('/docs', (_req, res) => res.sendFile(path.join(docsDirectory, 'index.html')));
router.get('/docs/init.js', (_req, res) => res.sendFile(path.join(docsDirectory, 'swagger-init.js')));
router.get('/docs/style.css', (_req, res) => res.sendFile(path.join(docsDirectory, 'swagger.css')));
router.use('/docs/assets', express.static(getAbsoluteFSPath()));

module.exports = router;
