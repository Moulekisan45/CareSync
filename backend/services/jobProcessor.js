const { getDB } = require('../db/database');
const { nowIso, addMinutesIso } = require('../utils/time');

const handlers = new Map();
let runnerTimer = null;

function registerJobHandler(jobType, fn) {
  handlers.set(jobType, fn);
}

/**
 * Persists a job into SQLite so it survives server restarts.
 */
function enqueueJob({ jobType, payload = {}, runAt = null, maxAttempts = 3, dedupeKey = null }) {
  const db = getDB();
  const scheduledAt = runAt || nowIso();
  try {
    const res = db.prepare(`
      INSERT INTO background_jobs (job_type, payload_json, run_at, status, max_attempts, dedupe_key, created_at, updated_at)
      VALUES (?, ?, ?, 'PENDING', ?, ?, ?, ?)
    `).run(jobType, JSON.stringify(payload), scheduledAt, maxAttempts, dedupeKey, nowIso(), nowIso());
    return Number(res.lastInsertRowid);
  } catch (err) {
    if (err.message && err.message.includes('UNIQUE constraint failed')) {
      return null;
    }
    throw err;
  }
}

/**
 * Cancels pending jobs matching a dedupe key prefix.
 */
function cancelJobsByDedupePrefix(prefix) {
  const db = getDB();
  db.prepare(`
    UPDATE background_jobs SET status = 'COMPLETED', updated_at = ?
    WHERE status = 'PENDING' AND dedupe_key LIKE ?
  `).run(nowIso(), `${prefix}%`);
}

function cancelJobByDedupeKey(key) {
  getDB().prepare(`
    UPDATE background_jobs SET status = 'COMPLETED', updated_at = ?
    WHERE status = 'PENDING' AND dedupe_key = ?
  `).run(nowIso(), key);
}

/**
 * Recovers interrupted jobs (stuck in PROCESSING before crash/restart) back to PENDING.
 */
function recoverInterruptedJobs() {
  const db = getDB();
  const res = db.prepare(`
    UPDATE background_jobs
    SET status = 'PENDING', updated_at = ?
    WHERE status = 'PROCESSING'
  `).run(nowIso());
  return res.changes;
}

/**
 * Processes all due pending jobs deterministically. Can be called manually in tests
 * or periodically by the background worker loop.
 */
async function processDueJobs(referenceNowIso = null) {
  const db = getDB();
  const cutoff = referenceNowIso || nowIso();

  const dueJobs = db.prepare(`
    SELECT * FROM background_jobs
    WHERE status = 'PENDING' AND run_at <= ?
    ORDER BY run_at ASC, id ASC
    LIMIT 50
  `).all(cutoff);

  let processed = 0;

  for (const job of dueJobs) {
    const claimed = db.prepare(`
      UPDATE background_jobs
      SET status = 'PROCESSING', attempts = attempts + 1, updated_at = ?
      WHERE id = ? AND status = 'PENDING'
    `).run(nowIso(), job.id);

    if (claimed.changes === 0) continue;

    const handler = handlers.get(job.job_type);
    if (!handler) {
      db.prepare(`
        UPDATE background_jobs SET status = 'FAILED', last_error = ?, updated_at = ? WHERE id = ?
      `).run(`No handler registered for ${job.job_type}`, nowIso(), job.id);
      continue;
    }

    try {
      const payload = JSON.parse(job.payload_json || '{}');
      await handler(payload, job);
      db.prepare(`
        UPDATE background_jobs SET status = 'COMPLETED', updated_at = ? WHERE id = ?
      `).run(nowIso(), job.id);
      processed++;
    } catch (err) {
      const fresh = db.prepare('SELECT attempts, max_attempts FROM background_jobs WHERE id = ?').get(job.id);
      if (fresh && fresh.attempts < fresh.max_attempts) {
        // Exponential backoff retry in persistent DB
        const nextRunAt = addMinutesIso(nowIso(), fresh.attempts);
        db.prepare(`
          UPDATE background_jobs SET status = 'PENDING', run_at = ?, last_error = ?, updated_at = ? WHERE id = ?
        `).run(nextRunAt, err.message, nowIso(), job.id);
      } else {
        db.prepare(`
          UPDATE background_jobs SET status = 'FAILED', last_error = ?, updated_at = ? WHERE id = ?
        `).run(err.message, nowIso(), job.id);
      }
    }
  }

  return processed;
}

function startJobRunner(intervalMs = 15000) {
  recoverInterruptedJobs();
  processDueJobs().catch((err) => console.error('Initial job sweep error:', err.message));
  if (runnerTimer) clearInterval(runnerTimer);
  runnerTimer = setInterval(() => {
    processDueJobs().catch((err) => console.error('Job runner error:', err.message));
  }, intervalMs);
  if (runnerTimer.unref) runnerTimer.unref();
}

function stopJobRunner() {
  if (runnerTimer) {
    clearInterval(runnerTimer);
    runnerTimer = null;
  }
}

module.exports = {
  registerJobHandler,
  enqueueJob,
  cancelJobsByDedupePrefix,
  cancelJobByDedupeKey,
  recoverInterruptedJobs,
  processDueJobs,
  startJobRunner,
  stopJobRunner
};
