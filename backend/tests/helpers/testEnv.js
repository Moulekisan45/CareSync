const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');

const { createApp } = require('../../server');
const { getDB, closeDB } = require('../../db/database');
const { JWT_SECRET } = require('../../middleware/auth');
const { addDaysToDateStr, getDayAbbrev, getHospitalTodayDateStr } = require('../../utils/time');

async function startIsolatedApp(t, prefix, { memory = false } = {}) {
  const tmpDir = memory ? null : mkdtempSync(path.join(tmpdir(), prefix));
  const dbPath = memory ? ':memory:' : path.join(tmpDir, 'test.db');
  let server;
  t.after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    closeDB();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  server = createApp({ dbPath, startJobs: false }).listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function request(method, urlPath, { token = null, body = undefined, headers = {} } = {}) {
    const route = urlPath.startsWith('/api/') ? urlPath : '/api' + urlPath;
    const response = await fetch(baseUrl + route, {
      method,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...headers
      },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
    });
    return { status: response.status, data: await response.json(), headers: response.headers };
  }

  return { db: getDB(), request, baseUrl };
}

function signToken(id, extra = {}, expiresIn = '1h') {
  return jwt.sign({ id, ...extra }, JWT_SECRET, { expiresIn });
}

function nextWeekday(targetDay = 'Mon', minOffset = 1, from = getHospitalTodayDateStr()) {
  let d = addDaysToDateStr(from, minOffset);
  for (let offset = 0; offset < 7; offset++) {
    if (getDayAbbrev(d) === targetDay) return d;
    d = addDaysToDateStr(d, 1);
  }
  throw new Error('Invalid weekday: ' + targetDay);
}

module.exports = { startIsolatedApp, signToken, nextWeekday };
