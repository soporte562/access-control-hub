'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');

// Cargador mínimo de .env (sin dependencias)
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf('=');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
loadEnv(path.join(ROOT, '.env'));

const env = process.env;
const config = {
  root: ROOT,
  port: Number(env.PORT || 3000),
  host: env.HOST || '0.0.0.0',
  dbPath: path.resolve(ROOT, env.DB_PATH || './data/ach.db'),
  uploadsDir: path.resolve(ROOT, env.UPLOADS_DIR || './data/uploads'),
  backupDir: path.resolve(ROOT, env.BACKUP_DIR || './data/backups'),
  encryptionKey: env.APP_ENCRYPTION_KEY || '',
  tzDefault: env.TZ_DEFAULT || 'America/Mexico_City',
  cookieSecure: env.COOKIE_SECURE === 'true',
  trustProxy: env.TRUST_PROXY === 'true',
  sessionIdleMin: Number(env.SESSION_IDLE_MINUTES || 30),
  sessionMaxHours: Number(env.SESSION_MAX_HOURS || 12),
  notifyWebhook: env.NOTIFY_WEBHOOK_URL || '',
};
module.exports = config;
