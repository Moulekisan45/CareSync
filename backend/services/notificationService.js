const { getDB } = require('../db/database');
const { renderNotification } = require('./notificationTemplates');
const { getSmsProvider, getEmailProvider } = require('../providers/notificationProvider');
const { nowIso } = require('../utils/time');

/**
 * Creates a persistent in-app notification with deduplication, and dispatches
 * optional SMS/Email providers safely.
 */
function createNotification({
  userId,
  type,
  data = {},
  language = null,
  channel = 'IN_APP',
  referenceType = null,
  referenceId = null,
  dedupeKey = null
}) {
  const db = getDB();
  const user = db.prepare('SELECT id, preferred_language, phone, email FROM users WHERE id = ?').get(userId);
  if (!user) return null;

  const lang = language || user.preferred_language || 'en';
  const rendered = renderNotification(type, lang, data);

  try {
    const result = db.prepare(`
      INSERT INTO notifications (
        user_id, type, title, message, language, channel, reference_type, reference_id, dedupe_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      type,
      rendered.title,
      rendered.message,
      lang,
      channel,
      referenceType,
      referenceId !== null && referenceId !== undefined ? String(referenceId) : null,
      dedupeKey,
      nowIso()
    );

    // Optional external channel dispatch (fire-and-forget mock in dev)
    if (!type.startsWith('CARE_') && user.phone && (channel === 'SMS' || channel === 'IN_APP')) {
      getSmsProvider()?.sendSms(user.phone, `[CareSync] ${rendered.title}: ${rendered.message}`).catch(() => {});
    }
    if (user.email && channel === 'EMAIL') {
      getEmailProvider()?.sendEmail(user.email, rendered.title, rendered.message).catch(() => {});
    }

    return {
      id: Number(result.lastInsertRowid),
      user_id: userId,
      type,
      title: rendered.title,
      message: rendered.message,
      language: lang
    };
  } catch (err) {
    // Duplicate notification prevented cleanly via dedupe_key UNIQUE index
    if (err.message && err.message.includes('UNIQUE constraint failed')) {
      return null;
    }
    throw err;
  }
}

module.exports = { createNotification };
