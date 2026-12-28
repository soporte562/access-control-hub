'use strict';
const fs = require('node:fs');
const path = require('node:path');
const db = require('../lib/db');
const H = require('../lib/http');
const sec = require('../lib/security');
const audit = require('../lib/audit');
const perms = require('../lib/permissions');
const rt = require('../lib/realtime');
const config = require('../lib/config');
const T = require('../lib/time');
const { route } = H;

const COOKIE = 'ach_session';
function setCookie(res, token, maxAgeSec) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${config.cookieSecure ? '; Secure' : ''}`);
}

function publicUser(u) {
  const emp = u.employee_id ? db.one(`SELECT e.id, e.emp_no, e.first_name, e.last_name, e.photo, d.name department, p.name position
    FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id WHERE e.id=?`, u.employee_id) : null;
  return {
    id: u.id, email: u.email, name: u.name, role: u.role, roleLabel: perms.ROLES[u.role], employee: emp,
    permissions: [...perms.permsFor(u.role)], mustChangePassword: !!u.must_change_password, theme: u.theme,
  };
}

route('POST', '/api/auth/login', { auth: 'public' }, (ctx) => {
  H.rateLimit('login-ip:' + ctx.ip, 30, 10 * 60000);
  const email = H.str(ctx.body.email, { name: 'Correo', required: true, max: 160 }).toLowerCase();
  const password = String(ctx.body.password || '');
  H.rateLimit('login-email:' + email, 10, 10 * 60000);
  const u = db.one('SELECT * FROM users WHERE email=?', email);
  const generic = new H.HttpError(401, 'Correo o contraseña incorrectos');
  if (!u) { sec.verifySecret(password, sec.DUMMY_HASH); audit.log({ user: { email }, action: 'auth.login_fallido', changes: { motivo: 'usuario inexistente' }, ip: ctx.ip }); throw generic; }
  if (u.locked_until && u.locked_until > new Date().toISOString()) throw new H.HttpError(423, 'Cuenta bloqueada temporalmente por intentos fallidos. Intente más tarde.');
  if (!u.active) throw new H.HttpError(403, 'Cuenta desactivada. Contacte al administrador.');
  if (!sec.verifySecret(password, u.password_hash)) {
    const max = Number(db.setting('max_failed_logins', 5));
    const fails = u.failed_attempts + 1;
    const lock = fails >= max ? new Date(Date.now() + Number(db.setting('lockout_minutes', 15)) * 60000).toISOString() : null;
    db.run('UPDATE users SET failed_attempts=?, locked_until=? WHERE id=?', lock ? 0 : fails, lock, u.id);
    audit.log({ user: u, action: lock ? 'auth.cuenta_bloqueada' : 'auth.login_fallido', entity: 'users', entityId: u.id, ip: ctx.ip });
    throw generic;
  }
  const token = sec.randomToken(32);
  const now = new Date();
  const expires = new Date(now.getTime() + config.sessionMaxHours * 3600000);
  db.run('INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at,expires_at,ip,user_agent) VALUES (?,?,?,?,?,?,?)',
    sec.sha256(token), u.id, now.toISOString(), now.toISOString(), expires.toISOString(), ctx.ip, String(ctx.req.headers['user-agent'] || '').slice(0, 250));
  db.run('UPDATE users SET failed_attempts=0, locked_until=NULL, last_login_at=? WHERE id=?', now.toISOString(), u.id);
  audit.log({ user: u, action: 'auth.login', entity: 'users', entityId: u.id, ip: ctx.ip });
  setCookie(ctx.res, token, config.sessionMaxHours * 3600);
  return { user: publicUser(u) };
});

route('POST', '/api/auth/logout', { allowPasswordChange: true }, (ctx) => {
  db.run('UPDATE sessions SET revoked=1 WHERE id=?', ctx.user.sessionId);
  audit.log({ user: ctx.user, action: 'auth.logout', ip: ctx.ip });
  setCookie(ctx.res, '', 0);
  return { ok: true };
});

route('GET', '/api/auth/me', { allowPasswordChange: true }, (ctx) => ({
  user: publicUser(ctx.user),
  company: { name: db.setting('company_name'), logo: db.setting('company_logo'), timezone: db.setting('timezone') },
  demo: !!db.one('SELECT 1 FROM employees WHERE is_demo=1 LIMIT 1') || !!db.one('SELECT 1 FROM users WHERE is_demo=1 LIMIT 1'),
  sessionIdleMin: config.sessionIdleMin,
}));

route('POST', '/api/auth/password', { allowPasswordChange: true }, (ctx) => {
  H.rateLimit('pw:' + ctx.user.id, 10, 10 * 60000);
  const u = db.one('SELECT * FROM users WHERE id=?', ctx.user.id);
  if (!sec.verifySecret(String(ctx.body.current || ''), u.password_hash)) throw H.bad('La contraseña actual es incorrecta');
  const pw = String(ctx.body.password || '');
  const probs = sec.passwordProblems(pw, Number(db.setting('password_min_length', 10)));
  if (probs.length) throw H.bad('La contraseña debe tener ' + probs.join(', '));
  if (pw === ctx.body.current) throw H.bad('La nueva contraseña debe ser diferente');
  db.run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', sec.hashSecret(pw), u.id);
  db.run('UPDATE sessions SET revoked=1 WHERE user_id=? AND id<>?', u.id, ctx.user.sessionId);
  audit.log({ user: ctx.user, action: 'auth.cambio_contrasena', entity: 'users', entityId: u.id, ip: ctx.ip });
  return { ok: true };
});

route('GET', '/api/auth/sessions', {}, (ctx) => ({
  sessions: db.all('SELECT id, created_at, last_seen_at, expires_at, ip, user_agent FROM sessions WHERE user_id=? AND revoked=0 ORDER BY last_seen_at DESC', ctx.user.id)
    .map((s) => ({ ...s, current: s.id === ctx.user.sessionId })),
}));
route('DELETE', '/api/auth/sessions/:id', {}, (ctx) => {
  db.run('UPDATE sessions SET revoked=1 WHERE id=? AND user_id=?', Number(ctx.params.id), ctx.user.id);
  audit.log({ user: ctx.user, action: 'auth.cerrar_sesion_remota', entity: 'sessions', entityId: ctx.params.id, ip: ctx.ip });
  return { ok: true };
});
route('PATCH', '/api/auth/preferences', {}, (ctx) => {
  const theme = H.oneOf(ctx.body.theme, ['light', 'dark', 'system'], { name: 'Tema' });
  db.run('UPDATE users SET theme=? WHERE id=?', theme, ctx.user.id);
  return { ok: true };
});

// Hora oficial del servidor (el checador nunca confía en el reloj del dispositivo)
route('GET', '/api/time', { auth: 'public' }, () => {
  const tz = db.setting('timezone', 'America/Mexico_City');
  const now = new Date();
  return { iso: now.toISOString(), epoch: now.getTime(), timezone: tz, local: T.local(now, tz) };
});

// Eventos en tiempo real (SSE)
route('GET', '/api/events', {}, (ctx) => {
  ctx.res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  ctx.res.write('retry: 5000\n\n');
  rt.subscribe(ctx.user, ctx.res);
});

// Archivos subidos (fotografías): solo para usuarios autenticados
route('GET', '/api/files/:name', {}, (ctx) => {
  const name = ctx.params.name;
  if (!/^[a-z]+-[a-f0-9]{24}\.(png|jpg|webp)$/.test(name)) throw H.notFound();
  // Un empleado solo puede ver su propia foto; visitantes solo con permiso
  if (name.startsWith('vis-') && !perms.can(ctx.user, 'visitors.view')) throw H.forbidden();
  if (name.startsWith('emp-') && !perms.can(ctx.user, 'employees.view') && !perms.can(ctx.user, 'access.view')) {
    const own = ctx.user.employee_id && db.one('SELECT 1 FROM employees WHERE id=? AND photo=?', ctx.user.employee_id, name);
    if (!own) throw H.forbidden();
  }
  const p = path.join(config.uploadsDir, name);
  if (!fs.existsSync(p)) throw H.notFound();
  const ext = path.extname(name).slice(1);
  H.file(ctx.res, fs.readFileSync(p), ext === 'jpg' ? 'image/jpeg' : 'image/' + ext);
});

module.exports = { publicUser };
