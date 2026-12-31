'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const config = require('./lib/config');
const db = require('./lib/db');
const H = require('./lib/http');
const sec = require('./lib/security');
const perms = require('./lib/permissions');

// Registrar rutas
for (const f of fs.readdirSync(path.join(__dirname, 'routes')).sort()) require(path.join(__dirname, 'routes', f));

const SESSION_COOKIE = 'ach_session';

function loadSession(req) {
  const token = H.parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const s = db.one('SELECT * FROM sessions WHERE token_hash=? AND revoked=0', sec.sha256(token));
  if (!s) return null;
  const now = new Date();
  const idleLimit = new Date(Date.parse(s.last_seen_at) + config.sessionIdleMin * 60000);
  if (now > new Date(s.expires_at) || now > idleLimit) { db.run('UPDATE sessions SET revoked=1 WHERE id=?', s.id); return null; }
  const u = db.one('SELECT id,email,name,role,employee_id,active,must_change_password,theme,is_demo FROM users WHERE id=?', s.user_id);
  if (!u || !u.active) return null;
  // Las peticiones de sondeo (eventos, notificaciones en segundo plano) no renuevan la inactividad
  if (!req.headers['x-background'] && now - Date.parse(s.last_seen_at) > 30000) db.run('UPDATE sessions SET last_seen_at=? WHERE id=?', now.toISOString(), s.id);
  return { ...u, sessionId: s.id };
}

function loadDevice(req) {
  const key = req.headers['x-device-key'];
  if (!key) return null;
  const d = db.one("SELECT * FROM devices WHERE key_hash=? AND status='activo'", sec.sha256(String(key)));
  if (d) db.run('UPDATE devices SET last_seen_at=? WHERE id=?', new Date().toISOString(), d.id);
  return d || null;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://local');
  const pathname = url.pathname;
  try {
    if (!pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new H.HttpError(405, 'Método no permitido');
      if (pathname === '/kiosco' || pathname === '/kiosco/') return H.serveStatic(req, res, '/kiosk.html');
      if (pathname.startsWith('/pase/')) return H.serveStatic(req, res, '/pass.html');
      if (H.serveStatic(req, res, pathname)) return;
      return H.serveStatic(req, res, '/index.html');
    }
    const m = H.match(req.method, pathname);
    if (!m) throw new H.HttpError(404, 'Ruta no encontrada');
    const { r, params } = m;
    const opts = r.opts;
    const ctx = { req, res, params, query: Object.fromEntries(url.searchParams), ip: H.clientIp(req), url };

    if (opts.auth === 'device') {
      ctx.device = loadDevice(req);
      if (!ctx.device) throw new H.HttpError(401, 'Dispositivo no autorizado');
    } else if (opts.auth !== 'public') {
      ctx.user = loadSession(req);
      if (!ctx.user) throw new H.HttpError(401, 'Su sesión expiró. Inicie sesión nuevamente.');
      if (ctx.user.must_change_password && !opts.allowPasswordChange) throw new H.HttpError(403, 'Debe cambiar su contraseña antes de continuar');
      if (opts.perm) {
        const list = Array.isArray(opts.perm) ? opts.perm : [opts.perm];
        if (!list.some((p) => perms.can(ctx.user, p))) throw H.forbidden();
      }
    }
    // Protección CSRF: las mutaciones desde el navegador deben incluir el encabezado personalizado
    if (req.method !== 'GET' && opts.auth !== 'device' && req.headers['x-requested-with'] !== 'ach') throw new H.HttpError(403, 'Solicitud rechazada (CSRF)');

    if (req.method !== 'GET' && !opts.raw) {
      const buf = await H.readBody(req, opts.maxBody);
      if (buf.length) {
        try { ctx.body = JSON.parse(buf.toString('utf8')); } catch { throw H.bad('JSON no válido'); }
      } else ctx.body = {};
    }
    const out = await r.handler(ctx);
    if (res.writableEnded || res.headersSent) return;
    H.json(res, out?.__status || 200, out === undefined ? { ok: true } : out);
  } catch (e) {
    if (res.headersSent) { try { res.end(); } catch {} return; }
    const status = e.status || (e.code === 'ERR_SQLITE_ERROR' && /UNIQUE/.test(e.message) ? 409 : 500);
    let message = e.status ? e.message : 'Error interno del servidor';
    if (status === 409 && !e.status) message = 'Ya existe un registro con esos datos';
    if (/inmutable|no se pueden eliminar/.test(e.message || '')) { H.json(res, 409, { error: e.message.replace(/^.*?: /, '') }); return; }
    if (status === 500) console.error('[error]', req.method, pathname, e);
    H.json(res, status, { error: message, details: e.details });
  }
}

async function start({ port = config.port, host = config.host, dbFile } = {}) {
  const cloud = require('./lib/cloudsync');
  await cloud.restore(dbFile || config.dbPath);
  db.open(dbFile);
  sec.masterKey();
  perms.load(db.get());
  const att = require('./lib/attendance');
  const jobs = require('./lib/jobs');
  const server = http.createServer(handle);
  server.headersTimeout = 15000; server.requestTimeout = 60000;
  return new Promise((resolve) => server.listen(port, host, () => {
    try { att.closePendingDays(); } catch (e) { console.error('[cierre]', e.message); }
    jobs.start();
    cloud.start();
    server.on('close', () => { jobs.stop(); cloud.stop(); });
    resolve(server);
  }));
}

if (require.main === module) {
  start().catch((e) => { console.error('[inicio]', e.message); process.exit(1); }).then((s) => {
    if (!s) return;
    const a = s.address();
    console.log(`ACCESS CONTROL HUB escuchando en http://${a.address === '0.0.0.0' ? 'localhost' : a.address}:${a.port}`);
    if (!db.one('SELECT 1 FROM users LIMIT 1')) console.log('No hay usuarios. Ejecute "npm run setup" para crear el superadministrador.');
  });
}

module.exports = { start, handle, SESSION_COOKIE };
