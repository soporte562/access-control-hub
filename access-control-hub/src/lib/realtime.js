'use strict';
const db = require('./db');
const perms = require('./permissions');
const config = require('./config');

// ---- Server-Sent Events ----
const clients = new Map(); // userId -> Set<res>
function subscribe(user, res) {
  if (!clients.has(user.id)) clients.set(user.id, new Set());
  clients.get(user.id).add(res);
  res.on('close', () => { clients.get(user.id)?.delete(res); });
}
function send(res, event, data) { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {} }
// Difunde un evento de cambio a usuarios conectados que tengan alguno de los permisos indicados
function broadcast(topic, data = {}, anyPerm = null) {
  for (const [uid, set] of clients) {
    if (anyPerm) {
      const u = db.one('SELECT id, role FROM users WHERE id=?', uid);
      if (!u || !anyPerm.some((p) => perms.can(u, p))) continue;
    }
    for (const res of set) send(res, 'change', { topic, ...data });
  }
}
setInterval(() => { for (const set of clients.values()) for (const res of set) { try { res.write(': ping\n\n'); } catch {} } }, 25000).unref();

// ---- Notificaciones ----
const EVENTS = {
  entrada: { label: 'Entrada de empleado', defaultOn: false },
  salida: { label: 'Salida de empleado', defaultOn: false },
  retardo: { label: 'Retardo detectado', defaultOn: true },
  acceso_rechazado: { label: 'Acceso rechazado', defaultOn: true },
  visitante_llego: { label: 'Llegada de visitante', defaultOn: true },
  visita_por_autorizar: { label: 'Visita pendiente de autorización', defaultOn: true },
  solicitud_permiso: { label: 'Nueva solicitud de permiso', defaultOn: true },
  solicitud_resuelta: { label: 'Solicitud aprobada o rechazada', defaultOn: true },
  incidencias_pendientes: { label: 'Incidencias pendientes', defaultOn: true },
};

function wants(userId, event, departmentId) {
  const rows = db.all('SELECT enabled, department_id FROM notification_prefs WHERE user_id=? AND event=?', userId, event);
  const dep = departmentId != null ? rows.find((r) => r.department_id === departmentId) : null;
  if (dep) return !!dep.enabled;
  const gen = rows.find((r) => r.department_id === null);
  if (gen) return !!gen.enabled;
  return EVENTS[event]?.defaultOn ?? true;
}

/**
 * notify(event, {title, body, link}, { permission, userIds, departmentId })
 * - permission: notifica a todos los usuarios activos con ese permiso
 * - userIds: destinatarios directos (ej. el anfitrión o el solicitante)
 */
function notify(event, msg, { permission = null, userIds = [], departmentId = null, excludeUserId = null } = {}) {
  const targets = new Set(userIds.filter(Boolean));
  if (permission) {
    for (const u of db.all('SELECT id, role FROM users WHERE active=1')) if (perms.can(u, permission)) targets.add(u.id);
  }
  if (excludeUserId) targets.delete(excludeUserId);
  const ins = db.get().prepare('INSERT INTO notifications(user_id,event,title,body,link) VALUES (?,?,?,?,?)');
  let n = 0;
  for (const uid of targets) {
    // Las notificaciones directas (userIds) solo se silencian si el usuario lo desactivó explícitamente
    if (!wants(uid, event, departmentId)) continue;
    const r = ins.run(uid, event, msg.title, msg.body || null, msg.link || null);
    n++;
    for (const res of clients.get(uid) || []) send(res, 'notification', { id: Number(r.lastInsertRowid), event, ...msg });
  }
  if (config.notifyWebhook && n) {
    fetch(config.notifyWebhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event, ...msg, recipients: [...targets] }) }).catch(() => {});
  }
  return n;
}

module.exports = { subscribe, broadcast, notify, EVENTS, clientCount: () => [...clients.values()].reduce((a, s) => a + s.size, 0) };
