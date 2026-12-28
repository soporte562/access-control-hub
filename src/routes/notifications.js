'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const rt = require('../lib/realtime');
const audit = require('../lib/audit');
const T = require('../lib/time');
const { route } = H;

route('GET', '/api/notifications', {}, (ctx) => {
  const unreadOnly = ctx.query.unread === '1';
  return {
    notifications: db.all(`SELECT * FROM notifications WHERE user_id=? ${unreadOnly ? 'AND read_at IS NULL' : ''} ORDER BY id DESC LIMIT 200`, ctx.user.id),
    unread: db.one('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND read_at IS NULL', ctx.user.id).c,
  };
});
route('POST', '/api/notifications/read', {}, (ctx) => {
  const now = new Date().toISOString();
  if (Array.isArray(ctx.body.ids) && ctx.body.ids.length) {
    for (const id of ctx.body.ids.slice(0, 500)) db.run('UPDATE notifications SET read_at=? WHERE id=? AND user_id=? AND read_at IS NULL', now, Number(id), ctx.user.id);
  } else db.run('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', now, ctx.user.id);
  return { ok: true };
});
route('DELETE', '/api/notifications', {}, (ctx) => {
  db.run('DELETE FROM notifications WHERE user_id=? AND read_at IS NOT NULL', ctx.user.id);
  return { ok: true };
});

// Preferencias por usuario y por departamento
route('GET', '/api/notifications/preferences', {}, (ctx) => {
  const prefs = db.all('SELECT event, enabled, department_id FROM notification_prefs WHERE user_id=?', ctx.user.id);
  return {
    events: Object.entries(rt.EVENTS).map(([id, e]) => {
      const g = prefs.find((p) => p.event === id && p.department_id === null);
      return { id, label: e.label, enabled: g ? !!g.enabled : e.defaultOn, departments: prefs.filter((p) => p.event === id && p.department_id !== null).map((p) => ({ department_id: p.department_id, enabled: !!p.enabled })) };
    }),
  };
});
route('PUT', '/api/notifications/preferences', {}, (ctx) => {
  const list = Array.isArray(ctx.body.preferences) ? ctx.body.preferences : [];
  db.tx(() => {
    for (const p of list) {
      if (!rt.EVENTS[p.event]) continue;
      const dep = p.department_id ? Number(p.department_id) : null;
      if (p.remove) { db.run('DELETE FROM notification_prefs WHERE user_id=? AND event=? AND department_id IS ?', ctx.user.id, p.event, dep); continue; }
      db.run('DELETE FROM notification_prefs WHERE user_id=? AND event=? AND department_id IS ?', ctx.user.id, p.event, dep);
      db.run('INSERT INTO notification_prefs(user_id,event,enabled,department_id) VALUES (?,?,?,?)', ctx.user.id, p.event, p.enabled ? 1 : 0, dep);
    }
  });
  audit.log({ user: ctx.user, action: 'notificaciones.preferencias', changes: { cambios: list.length }, ip: ctx.ip });
  return { ok: true };
});

// ---------- Bitácora de auditoría ----------
route('GET', '/api/audit', { perm: 'audit.view' }, (ctx) => {
  const q = ctx.query; const where = []; const p = [];
  if (q.q) { where.push('(action LIKE ? OR user_email LIKE ? OR entity LIKE ? OR changes LIKE ?)'); const l = `%${q.q}%`; p.push(l, l, l, l); }
  if (q.action) { where.push('action LIKE ?'); p.push(q.action + '%'); }
  if (q.user_id) { where.push('user_id=?'); p.push(Number(q.user_id)); }
  const tz = db.setting('timezone', 'America/Mexico_City');
  if (T.isDate(q.from)) { where.push('ts>=?'); p.push(T.zoned(q.from, '00:00', tz).toISOString()); }
  if (T.isDate(q.to)) { where.push('ts<?'); p.push(T.zoned(T.addDays(q.to, 1), '00:00', tz).toISOString()); }
  const page = Math.max(1, Number(q.page) || 1);
  const total = db.one(`SELECT COUNT(*) c FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`, ...p).c;
  const rows = db.all(`SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 100 OFFSET ?`, ...p, (page - 1) * 100);
  return { rows, total, page, pages: Math.ceil(total / 100) };
});
route('GET', '/api/audit/verify', { perm: 'audit.view' }, (ctx) => {
  const r = audit.verifyChain();
  audit.log({ user: ctx.user, action: 'auditoria.verificar_integridad', changes: r, ip: ctx.ip });
  return r;
});
