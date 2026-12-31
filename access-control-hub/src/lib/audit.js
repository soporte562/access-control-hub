'use strict';
const crypto = require('node:crypto');
const db = require('./db');

// Bitácora encadenada: cada registro incluye el hash del anterior. Alterar uno rompe la cadena.
function hashRow(r) {
  return crypto.createHash('sha256')
    .update([r.prev_hash, r.ts, r.user_id ?? '', r.user_email ?? '', r.action, r.entity ?? '', r.entity_id ?? '', r.changes ?? '', r.ip ?? ''].join('|'))
    .digest('hex');
}

function log({ user, action, entity = null, entityId = null, changes = null, ip = null }) {
  const last = db.one('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1');
  const row = {
    ts: new Date().toISOString(),
    user_id: user?.id ?? null,
    user_email: user?.email ?? (user?.device ? `dispositivo:${user.device}` : null),
    action, entity, entity_id: entityId === null ? null : String(entityId),
    changes: changes ? JSON.stringify(redact(changes)) : null,
    ip, prev_hash: last ? last.hash : 'GENESIS',
  };
  row.hash = hashRow(row);
  db.run(`INSERT INTO audit_log(ts,user_id,user_email,action,entity,entity_id,changes,ip,prev_hash,hash)
    VALUES (?,?,?,?,?,?,?,?,?,?)`, row.ts, row.user_id, row.user_email, row.action, row.entity, row.entity_id, row.changes, row.ip, row.prev_hash, row.hash);
}

const SECRET_KEYS = /pass|pin|nip|token|key|curp|document|biometric/i;
function redact(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [] : {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SECRET_KEYS.test(k) ? (v ? '[protegido]' : v) : (v && typeof v === 'object' ? redact(v) : v);
  }
  return out;
}

// Diferencias entre dos objetos (solo campos modificados)
function diff(before, after) {
  const ch = {};
  for (const k of Object.keys(after)) {
    if (before[k] !== after[k] && !(before[k] == null && after[k] == null)) ch[k] = { antes: before[k] ?? null, despues: after[k] ?? null };
  }
  return ch;
}

function verifyChain() {
  let prev = 'GENESIS', n = 0;
  for (const r of db.get().prepare('SELECT * FROM audit_log ORDER BY id').iterate()) {
    if (r.prev_hash !== prev || hashRow(r) !== r.hash) return { ok: false, brokenAt: r.id, checked: n };
    prev = r.hash; n++;
  }
  return { ok: true, checked: n };
}

module.exports = { log, diff, verifyChain };
