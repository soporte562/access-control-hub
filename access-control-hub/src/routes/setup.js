'use strict';
// Primer uso desde el navegador: crea el superadministrador solo si todavía no existe ningún usuario.
const db = require('../lib/db');
const H = require('../lib/http');
const sec = require('../lib/security');
const audit = require('../lib/audit');
const config = require('../lib/config');
const { route } = H;

const needed = () => !db.one('SELECT 1 FROM users LIMIT 1');

route('GET', '/api/setup/status', { auth: 'public' }, () => ({ needed: needed() }));

route('POST', '/api/setup', { auth: 'public' }, (ctx) => {
  H.rateLimit('setup:' + ctx.ip, 10, 10 * 60000);
  if (!needed()) throw H.forbidden('El sistema ya fue configurado');
  const b = ctx.body;
  const company = H.str(b.company, { name: 'Nombre de la empresa', required: true, max: 150 });
  const name = H.str(b.name, { name: 'Su nombre', required: true, max: 120 });
  const email = H.str(b.email, { name: 'Correo', required: true, max: 160, pattern: H.EMAIL }).toLowerCase();
  const probs = sec.passwordProblems(String(b.password || ''), 10);
  if (probs.length) throw H.bad('La contraseña debe tener ' + probs.join(', '));
  const id = db.tx(() => {
    if (!needed()) throw H.forbidden('El sistema ya fue configurado');
    db.setSetting('company_name', company);
    return Number(db.run("INSERT INTO users(email,name,password_hash,role) VALUES (?,?,?,'superadmin')", email, name, sec.hashSecret(b.password)).lastInsertRowid);
  });
  audit.log({ user: { id, email }, action: 'setup.crear_superadmin', entity: 'users', entityId: id, ip: ctx.ip });
  if (b.demo) { try { require('../../scripts/seed-demo').seedDemo({ users: false }); /* sin cuentas demo con contraseña conocida */ } catch (e) { console.error('[demo]', e.message); } }
  // Iniciar sesión directamente
  const token = sec.randomToken(32), now = new Date();
  db.run('INSERT INTO sessions(token_hash,user_id,created_at,last_seen_at,expires_at,ip,user_agent) VALUES (?,?,?,?,?,?,?)', sec.sha256(token), id, now.toISOString(), now.toISOString(), new Date(now.getTime() + config.sessionMaxHours * 3600000).toISOString(), ctx.ip, String(ctx.req.headers['user-agent'] || '').slice(0, 250));
  ctx.res.setHeader('Set-Cookie', `ach_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${config.sessionMaxHours * 3600}${config.cookieSecure ? '; Secure' : ''}`);
  return { ok: true };
});
