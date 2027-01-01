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
const { tempPass } = require('./employees');
const T = require('../lib/time');
const { route } = H;

const PUBLIC_KEYS = ['company_name', 'company_rfc', 'company_address', 'company_logo', 'timezone', 'default_tolerance_min', 'geofence_enabled', 'geofence_lat', 'geofence_lng',
  'geofence_radius_m', 'web_punch_enabled', 'methods_enabled', 'min_minutes_between_punches', 'retention_visitors_days', 'retention_attendance_years', 'retention_audit_years',
  'password_min_length', 'max_failed_logins', 'lockout_minutes', 'door_open_ms',
  'mail_reminder_enabled', 'mail_reminder_after_min', 'mail_summary_enabled', 'mail_summary_to', 'mail_summary_day', 'mail_summary_hour'];

// ---------- Catálogos ligeros para formularios ----------
route('GET', '/api/catalog', {}, (ctx) => {
  const out = {
    departments: db.all('SELECT id, name, code, default_shift_id, active FROM departments ORDER BY name'),
    positions: db.all('SELECT p.id, p.name, p.department_id, d.name department FROM positions p LEFT JOIN departments d ON d.id=p.department_id ORDER BY p.name'),
    shifts: db.all('SELECT id, name, start_time, end_time, days, color, active FROM shifts ORDER BY start_time'),
    zones: db.all('SELECT id, name, code, kind, restricted, is_perimeter FROM zones WHERE active=1 AND deleted_at IS NULL ORDER BY is_perimeter DESC, name'),
    roles: perms.ROLES,
  };
  if (['employees.view', 'access.view', 'visitors.manage', 'incidents.manage', 'schedules.manage', 'attendance.view_all', 'reports.view'].some((p) => perms.can(ctx.user, p))) {
    out.employees = db.all("SELECT id, emp_no, first_name || ' ' || last_name name, department_id, status FROM employees ORDER BY last_name");
  } else {
    // Para que cualquier empleado pueda elegir anfitrión... solo nombre y departamento de activos
    out.employees = db.all("SELECT id, first_name || ' ' || last_name name, department_id FROM employees WHERE status='activo' ORDER BY last_name");
  }
  return out;
});

// ---------- Configuración general ----------
route('GET', '/api/settings', { perm: 'settings.view' }, () => {
  const s = {}; for (const k of PUBLIC_KEYS) s[k] = db.setting(k);
  return { settings: s, timezones: Intl.supportedValuesOf('timeZone').filter((z) => /^America\//.test(z) || z === 'UTC') };
});
route('PUT', '/api/settings', { perm: 'settings.manage' }, (ctx) => {
  const b = ctx.body; const changes = {};
  const set = (k, v) => { const before = db.setting(k); if (JSON.stringify(before) !== JSON.stringify(v)) { changes[k] = { antes: before, despues: v }; db.setSetting(k, v); } };
  if ('company_name' in b) set('company_name', H.str(b.company_name, { name: 'Nombre de la empresa', required: true, max: 150 }));
  if ('company_rfc' in b) set('company_rfc', H.str(b.company_rfc, { name: 'RFC', max: 13, pattern: /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/i })?.toUpperCase() || '');
  if ('company_address' in b) set('company_address', H.str(b.company_address, { name: 'Dirección', max: 300 }) || '');
  if ('timezone' in b) { if (!Intl.supportedValuesOf('timeZone').includes(b.timezone)) throw H.bad('Zona horaria no válida'); set('timezone', b.timezone); }
  if ('default_tolerance_min' in b) set('default_tolerance_min', H.int(b.default_tolerance_min, { name: 'Tolerancia', min: 0, max: 120, required: true }));
  if ('geofence_enabled' in b) set('geofence_enabled', !!b.geofence_enabled);
  if ('geofence_lat' in b) { const v = b.geofence_lat === '' || b.geofence_lat == null ? null : Number(b.geofence_lat); if (v != null && (isNaN(v) || v < -90 || v > 90)) throw H.bad('Latitud no válida'); set('geofence_lat', v); }
  if ('geofence_lng' in b) { const v = b.geofence_lng === '' || b.geofence_lng == null ? null : Number(b.geofence_lng); if (v != null && (isNaN(v) || v < -180 || v > 180)) throw H.bad('Longitud no válida'); set('geofence_lng', v); }
  if ('geofence_radius_m' in b) set('geofence_radius_m', H.int(b.geofence_radius_m, { name: 'Radio', min: 20, max: 10000, required: true }));
  if (b.geofence_enabled && (db.setting('geofence_lat') == null || db.setting('geofence_lng') == null)) throw H.bad('Defina latitud y longitud para activar la geocerca');
  if ('web_punch_enabled' in b) set('web_punch_enabled', !!b.web_punch_enabled);
  // Avisos por correo
  if ('mail_reminder_enabled' in b) set('mail_reminder_enabled', !!b.mail_reminder_enabled);
  if ('mail_reminder_after_min' in b) set('mail_reminder_after_min', H.int(b.mail_reminder_after_min, { name: 'Minutos para el recordatorio', min: 0, max: 600, required: true }));
  if ('mail_summary_enabled' in b) set('mail_summary_enabled', !!b.mail_summary_enabled);
  if ('mail_summary_to' in b) {
    const list = String(b.mail_summary_to || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    for (const m of list) if (!H.EMAIL.test(m)) throw H.bad(`Correo no válido: ${m}`);
    if (list.length > 20) throw H.bad('Máximo 20 destinatarios');
    set('mail_summary_to', list.join(', '));
  }
  if ('mail_summary_day' in b) set('mail_summary_day', H.int(b.mail_summary_day, { name: 'Día del resumen', min: 1, max: 7, required: true }));
  if ('mail_summary_hour' in b) { if (!T.isHM(b.mail_summary_hour)) throw H.bad('Hora del resumen no válida'); set('mail_summary_hour', b.mail_summary_hour); }
  if (b.mail_summary_enabled && !String(db.setting('mail_summary_to', '')).trim()) throw H.bad('Escriba al menos un correo para el resumen semanal');
  if ('methods_enabled' in b) {
    const m = {}; for (const k of ['qr', 'nip', 'rfid', 'web', 'biometrico']) m[k] = !!b.methods_enabled?.[k];
    set('methods_enabled', m);
  }
  for (const [k, min, max] of [['min_minutes_between_punches', 0, 60], ['retention_visitors_days', 30, 3650], ['retention_attendance_years', 1, 20], ['retention_audit_years', 1, 20], ['password_min_length', 8, 64], ['max_failed_logins', 3, 20], ['lockout_minutes', 1, 1440], ['door_open_ms', 500, 30000]]) {
    if (k in b) set(k, H.int(b[k], { name: k, min, max, required: true }));
  }
  if (b.company_logo !== undefined) {
    if (b.company_logo === null || b.company_logo === '') set('company_logo', '');
    else {
      const m = /^data:image\/(png|jpeg|webp|svg\+xml);base64,/.exec(b.company_logo || '');
      if (!m || b.company_logo.length > 400000) throw H.bad('Logotipo no válido (PNG/JPG/WEBP, máx. 300 KB)');
      if (m[1] === 'svg+xml') throw H.bad('Por seguridad, use PNG, JPG o WEBP');
      set('company_logo', b.company_logo);
    }
  }
  audit.log({ user: ctx.user, action: 'configuracion.actualizar', entity: 'settings', changes, ip: ctx.ip });
  rt.broadcast('settings');
  return { ok: true, changed: Object.keys(changes) };
});

// ---------- Departamentos y puestos ----------
route('GET', '/api/departments', { perm: ['settings.view', 'employees.view'] }, () => ({
  departments: db.all(`SELECT d.*, s.name default_shift, (SELECT COUNT(*) FROM employees e WHERE e.department_id=d.id AND e.status='activo') employees FROM departments d LEFT JOIN shifts s ON s.id=d.default_shift_id ORDER BY d.name`),
}));
route('POST', '/api/departments', { perm: ['settings.manage', 'employees.manage'] }, (ctx) => {
  const name = H.str(ctx.body.name, { name: 'Nombre', required: true, max: 80 });
  const code = H.str(ctx.body.code, { name: 'Clave', max: 10 });
  const shift = H.int(ctx.body.default_shift_id, { name: 'Turno' });
  const r = db.run('INSERT INTO departments(name,code,default_shift_id) VALUES (?,?,?)', name, code, shift);
  audit.log({ user: ctx.user, action: 'departamento.crear', entity: 'departments', entityId: Number(r.lastInsertRowid), changes: { name, code, shift }, ip: ctx.ip });
  return { id: Number(r.lastInsertRowid) };
});
route('PUT', '/api/departments/:id', { perm: ['settings.manage', 'employees.manage'] }, (ctx) => {
  const d = db.one('SELECT * FROM departments WHERE id=?', Number(ctx.params.id)); if (!d) throw H.notFound();
  const v = { name: H.str(ctx.body.name, { name: 'Nombre', required: true, max: 80 }), code: H.str(ctx.body.code, { name: 'Clave', max: 10 }), default_shift_id: H.int(ctx.body.default_shift_id, { name: 'Turno' }), active: ctx.body.active === false ? 0 : 1 };
  db.run('UPDATE departments SET name=?, code=?, default_shift_id=?, active=? WHERE id=?', v.name, v.code, v.default_shift_id, v.active, d.id);
  audit.log({ user: ctx.user, action: 'departamento.editar', entity: 'departments', entityId: d.id, changes: audit.diff(d, v), ip: ctx.ip });
  return { ok: true };
});
route('DELETE', '/api/departments/:id', { perm: ['settings.manage', 'employees.manage'] }, (ctx) => {
  const d = db.one('SELECT * FROM departments WHERE id=?', Number(ctx.params.id)); if (!d) throw H.notFound();
  const n = db.one('SELECT COUNT(*) c FROM employees WHERE department_id=?', d.id).c;
  // Los empleados quedan "sin departamento"; sus puestos, asignaciones de horario y permisos de zona del departamento se eliminan o se desvinculan
  db.tx(() => {
    db.run('UPDATE positions SET department_id=NULL WHERE department_id=?', d.id);
    db.run('DELETE FROM departments WHERE id=?', d.id);
  });
  audit.log({ user: ctx.user, action: 'departamento.eliminar', entity: 'departments', entityId: d.id, changes: { name: d.name, empleados_sin_departamento: n }, ip: ctx.ip });
  rt.broadcast('employees');
  return { ok: true, employees: n };
});
route('POST', '/api/positions', { perm: ['settings.manage', 'employees.manage'] }, (ctx) => {
  const name = H.str(ctx.body.name, { name: 'Nombre', required: true, max: 80 });
  const dep = H.int(ctx.body.department_id, { name: 'Departamento' });
  const r = db.run('INSERT INTO positions(name,department_id) VALUES (?,?)', name, dep);
  audit.log({ user: ctx.user, action: 'puesto.crear', entity: 'positions', entityId: Number(r.lastInsertRowid), changes: { name, dep }, ip: ctx.ip });
  return { id: Number(r.lastInsertRowid) };
});
route('DELETE', '/api/positions/:id', { perm: ['settings.manage', 'employees.manage'] }, (ctx) => {
  const p = db.one('SELECT * FROM positions WHERE id=?', Number(ctx.params.id)); if (!p) throw H.notFound();
  if (db.one('SELECT 1 FROM employees WHERE position_id=?', p.id)) throw H.bad('Hay empleados con este puesto; reasígnelos primero');
  db.run('DELETE FROM positions WHERE id=?', p.id);
  audit.log({ user: ctx.user, action: 'puesto.eliminar', entity: 'positions', entityId: p.id, changes: p, ip: ctx.ip });
  return { ok: true };
});

// ---------- Usuarios ----------
route('GET', '/api/users', { perm: 'users.manage' }, () => ({
  users: db.all(`SELECT u.id, u.email, u.name, u.role, u.active, u.employee_id, u.last_login_at, u.locked_until, u.must_change_password, u.created_at, u.is_demo, e.emp_no
    FROM users u LEFT JOIN employees e ON e.id=u.employee_id ORDER BY u.role, u.name`),
}));
function guardRole(ctx, role) {
  if (['superadmin', 'admin'].includes(role) && !perms.can(ctx.user, 'users.manage_admins')) throw H.forbidden('Solo el superadministrador puede gestionar administradores');
}
route('POST', '/api/users', { perm: 'users.manage' }, (ctx) => {
  const email = H.str(ctx.body.email, { name: 'Correo', required: true, max: 160, pattern: H.EMAIL }).toLowerCase();
  const name = H.str(ctx.body.name, { name: 'Nombre', required: true, max: 120 });
  const role = H.oneOf(ctx.body.role, Object.keys(perms.ROLES), { name: 'Rol', required: true });
  guardRole(ctx, role);
  const employee_id = H.int(ctx.body.employee_id, { name: 'Empleado' });
  if (employee_id && db.one('SELECT 1 FROM users WHERE employee_id=?', employee_id)) throw new H.HttpError(409, 'Ese empleado ya tiene una cuenta');
  if (db.one('SELECT 1 FROM users WHERE email=?', email)) throw new H.HttpError(409, 'Ya existe una cuenta con ese correo');
  const pw = tempPass();
  const r = db.run('INSERT INTO users(email,name,password_hash,role,employee_id,must_change_password) VALUES (?,?,?,?,?,1)', email, name, sec.hashSecret(pw), role, employee_id);
  audit.log({ user: ctx.user, action: 'usuario.crear', entity: 'users', entityId: Number(r.lastInsertRowid), changes: { email, role, employee_id }, ip: ctx.ip });
  return { id: Number(r.lastInsertRowid), tempPassword: pw };
});
route('PUT', '/api/users/:id', { perm: 'users.manage' }, (ctx) => {
  const u = db.one('SELECT * FROM users WHERE id=?', Number(ctx.params.id)); if (!u) throw H.notFound();
  guardRole(ctx, u.role);
  const role = H.oneOf(ctx.body.role ?? u.role, Object.keys(perms.ROLES), { name: 'Rol', required: true });
  guardRole(ctx, role);
  const active = ctx.body.active === undefined ? u.active : ctx.body.active ? 1 : 0;
  if (u.id === ctx.user.id && (role !== u.role || !active)) throw H.bad('No puede cambiar su propio rol ni desactivar su propia cuenta');
  if (u.role === 'superadmin' && (role !== 'superadmin' || !active) && db.one("SELECT COUNT(*) c FROM users WHERE role='superadmin' AND active=1").c <= 1) throw H.bad('Debe existir al menos un superadministrador activo');
  const name = H.str(ctx.body.name ?? u.name, { name: 'Nombre', required: true, max: 120 });
  const employee_id = ctx.body.employee_id === undefined ? u.employee_id : H.int(ctx.body.employee_id, { name: 'Empleado' });
  db.run('UPDATE users SET role=?, active=?, name=?, employee_id=? WHERE id=?', role, active, name, employee_id, u.id);
  if (!active || role !== u.role) db.run('UPDATE sessions SET revoked=1 WHERE user_id=?', u.id);
  audit.log({ user: ctx.user, action: 'usuario.editar', entity: 'users', entityId: u.id, changes: audit.diff(u, { role, active, name, employee_id }), ip: ctx.ip });
  return { ok: true };
});
route('POST', '/api/users/:id/reset-password', { perm: 'users.manage' }, (ctx) => {
  const u = db.one('SELECT * FROM users WHERE id=?', Number(ctx.params.id)); if (!u) throw H.notFound();
  guardRole(ctx, u.role);
  const pw = tempPass();
  db.run('UPDATE users SET password_hash=?, must_change_password=1, failed_attempts=0, locked_until=NULL WHERE id=?', sec.hashSecret(pw), u.id);
  db.run('UPDATE sessions SET revoked=1 WHERE user_id=?', u.id);
  audit.log({ user: ctx.user, action: 'usuario.restablecer_contrasena', entity: 'users', entityId: u.id, ip: ctx.ip });
  return { tempPassword: pw };
});
route('DELETE', '/api/users/:id', { perm: 'users.manage' }, (ctx) => {
  const u = db.one('SELECT * FROM users WHERE id=?', Number(ctx.params.id)); if (!u) throw H.notFound();
  guardRole(ctx, u.role);
  if (u.id === ctx.user.id) throw H.bad('No puede eliminar su propia cuenta');
  if (u.role === 'superadmin' && db.one("SELECT COUNT(*) c FROM users WHERE role='superadmin'").c <= 1) throw H.bad('Debe existir al menos un superadministrador');
  // Se conserva la integridad histórica: se desactiva y anonimiza el acceso, la bitácora mantiene el correo
  db.run('DELETE FROM sessions WHERE user_id=?', u.id);
  db.run('DELETE FROM notification_prefs WHERE user_id=?', u.id);
  db.run('DELETE FROM notifications WHERE user_id=?', u.id);
  try { db.run('DELETE FROM users WHERE id=?', u.id); }
  catch { db.run("UPDATE users SET active=0, email=?, password_hash='!' WHERE id=?", `eliminado-${u.id}@local`, u.id); }
  audit.log({ user: ctx.user, action: 'usuario.eliminar', entity: 'users', entityId: u.id, changes: { email: u.email, role: u.role }, ip: ctx.ip });
  return { ok: true };
});

// ---------- Roles y permisos ----------
route('GET', '/api/roles', { perm: ['settings.view', 'roles.manage'] }, () => ({
  roles: perms.ROLES, permissions: perms.PERMISSIONS, superOnly: [...perms.SUPER_ONLY],
  matrix: Object.fromEntries(Object.keys(perms.ROLES).map((r) => [r, [...perms.permsFor(r)]])),
}));
route('PUT', '/api/roles/:role', { perm: 'roles.manage' }, (ctx) => {
  const role = ctx.params.role;
  if (!perms.ROLES[role] || role === 'superadmin') throw H.bad('Rol no editable');
  const list = (Array.isArray(ctx.body.permissions) ? ctx.body.permissions : []).filter((p) => perms.PERMISSIONS[p] && !perms.SUPER_ONLY.has(p));
  const before = [...perms.permsFor(role)];
  db.tx(() => {
    db.run('DELETE FROM role_permissions WHERE role=?', role);
    for (const p of list) db.run('INSERT INTO role_permissions(role,permission) VALUES (?,?)', role, p);
  });
  perms.invalidate();
  audit.log({ user: ctx.user, action: 'roles.actualizar', entity: 'role_permissions', entityId: role, changes: { agregados: list.filter((p) => !before.includes(p)), retirados: before.filter((p) => !list.includes(p)) }, ip: ctx.ip });
  return { ok: true };
});

// ---------- Dispositivos ----------
route('GET', '/api/devices', { perm: ['devices.manage', 'settings.view'] }, () => ({
  devices: db.all('SELECT d.id, d.name, d.kind, d.zone_id, z.name zone, d.direction, d.allow_attendance, d.key_prefix, d.vendor, d.model, d.ip_address, d.status, d.last_seen_at, d.created_at FROM devices d LEFT JOIN zones z ON z.id=d.zone_id WHERE d.deleted_at IS NULL ORDER BY d.kind, d.name'),
}));
function deviceBody(b) {
  return {
    name: H.str(b.name, { name: 'Nombre', required: true, max: 80 }),
    kind: H.oneOf(b.kind, ['kiosco', 'lector_qr', 'lector_rfid', 'torniquete', 'cerradura', 'controlador', 'barrera', 'biometrico'], { name: 'Tipo', required: true }),
    zone_id: H.int(b.zone_id, { name: 'Zona' }), direction: H.oneOf(b.direction || 'ambos', ['entrada', 'salida', 'ambos'], { name: 'Dirección' }),
    allow_attendance: b.allow_attendance ? 1 : 0, vendor: H.str(b.vendor, { name: 'Fabricante', max: 60 }), model: H.str(b.model, { name: 'Modelo', max: 60 }),
    ip_address: H.str(b.ip_address, { name: 'IP', max: 45 }), status: H.oneOf(b.status || 'activo', ['activo', 'inactivo'], { name: 'Estado' }),
  };
}
route('POST', '/api/devices', { perm: 'devices.manage' }, (ctx) => {
  const d = deviceBody(ctx.body);
  const key = 'achd_' + sec.randomToken(24);
  const r = db.run('INSERT INTO devices(name,kind,zone_id,direction,allow_attendance,vendor,model,ip_address,status,key_hash,key_prefix) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    d.name, d.kind, d.zone_id, d.direction, d.allow_attendance, d.vendor, d.model, d.ip_address, d.status, sec.sha256(key), key.slice(0, 9));
  audit.log({ user: ctx.user, action: 'dispositivo.registrar', entity: 'devices', entityId: Number(r.lastInsertRowid), changes: d, ip: ctx.ip });
  return { id: Number(r.lastInsertRowid), key };
});
route('PUT', '/api/devices/:id', { perm: 'devices.manage' }, (ctx) => {
  const before = db.one('SELECT * FROM devices WHERE id=?', Number(ctx.params.id)); if (!before) throw H.notFound();
  if (before.kind === 'web') throw H.bad('El dispositivo "Portal web" es del sistema');
  const d = deviceBody(ctx.body);
  db.run('UPDATE devices SET name=?, kind=?, zone_id=?, direction=?, allow_attendance=?, vendor=?, model=?, ip_address=?, status=? WHERE id=?', d.name, d.kind, d.zone_id, d.direction, d.allow_attendance, d.vendor, d.model, d.ip_address, d.status, before.id);
  audit.log({ user: ctx.user, action: 'dispositivo.editar', entity: 'devices', entityId: before.id, changes: audit.diff(before, d), ip: ctx.ip });
  return { ok: true };
});
route('POST', '/api/devices/:id/rotate-key', { perm: 'devices.manage' }, (ctx) => {
  const d = db.one('SELECT * FROM devices WHERE id=?', Number(ctx.params.id)); if (!d || d.kind === 'web') throw H.notFound();
  const key = 'achd_' + sec.randomToken(24);
  db.run('UPDATE devices SET key_hash=?, key_prefix=? WHERE id=?', sec.sha256(key), key.slice(0, 9), d.id);
  audit.log({ user: ctx.user, action: 'dispositivo.rotar_llave', entity: 'devices', entityId: d.id, ip: ctx.ip });
  return { key };
});

route('DELETE', '/api/devices/:id', { perm: 'devices.manage' }, (ctx) => {
  const d = db.one('SELECT * FROM devices WHERE id=? AND deleted_at IS NULL', Number(ctx.params.id)); if (!d) throw H.notFound();
  if (d.kind === 'web') throw H.bad('El dispositivo "Portal web" es del sistema y no se puede eliminar');
  const used = db.one('SELECT (SELECT COUNT(*) FROM attendance_records WHERE device_id=?) + (SELECT COUNT(*) FROM access_events WHERE device_id=?) n', d.id, d.id).n;
  if (used) {
    // Tiene registros históricos (inmutables): se desactiva, se revoca su llave y se oculta de la lista
    db.run("UPDATE devices SET deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), status='inactivo', allow_attendance=0, key_hash=NULL, key_prefix=NULL WHERE id=?", d.id);
  } else db.run('DELETE FROM devices WHERE id=?', d.id);
  audit.log({ user: ctx.user, action: 'dispositivo.eliminar', entity: 'devices', entityId: d.id, changes: { name: d.name, kind: d.kind, historial: used }, ip: ctx.ip });
  return { ok: true };
});

// ---------- Avisos por correo ----------
route('GET', '/api/mail/status', { perm: 'settings.view' }, () => require('../lib/mailer').status());
route('POST', '/api/mail/test', { perm: 'settings.manage' }, async (ctx) => {
  const mailer = require('../lib/mailer');
  const to = H.str(ctx.body.to || ctx.user.email, { name: 'Correo', required: true, max: 160, pattern: H.EMAIL });
  try {
    await mailer.send({ to, subject: 'Prueba de correo · Reloj checador', html: mailer.layout('Correo de prueba', '<p>Si recibe este mensaje, los avisos por correo del reloj checador están funcionando.</p>') });
  } catch (e) { throw H.bad(e.message); }
  audit.log({ user: ctx.user, action: 'correo.prueba', changes: { to }, ip: ctx.ip });
  return { ok: true };
});
route('POST', '/api/mail/summary-now', { perm: 'settings.manage' }, async (ctx) => {
  const mailer = require('../lib/mailer');
  const to = String(db.setting('mail_summary_to', '') || '').split(/[,;\s]+/).filter((m) => H.EMAIL.test(m));
  if (!to.length) throw H.bad('Primero guarde al menos un correo para el resumen');
  const end = require('../lib/attendance').today();
  try { await mailer.send({ to, subject: `Resumen de asistencia (últimos 7 días) · ${db.setting('company_name', '')}`, html: mailer.summaryHtml(mailer.weekSummary(end)) }); }
  catch (e) { throw H.bad(e.message); }
  audit.log({ user: ctx.user, action: 'correo.resumen_manual', changes: { to }, ip: ctx.ip });
  return { ok: true, to: to.length };
});

// ---------- Respaldos ----------
route('GET', '/api/backups', { perm: 'backups.manage' }, () => {
  fs.mkdirSync(config.backupDir, { recursive: true });
  return { cloud: require('../lib/cloudsync').status(), backups: fs.readdirSync(config.backupDir).filter((f) => f.endsWith('.db')).sort().reverse().map((f) => ({ name: f, size: fs.statSync(path.join(config.backupDir, f)).size })) };
});
route('POST', '/api/backups', { perm: 'backups.manage' }, (ctx) => {
  const name = require('../../scripts/backup').createBackup();
  audit.log({ user: ctx.user, action: 'respaldo.crear', changes: { archivo: name }, ip: ctx.ip });
  return { name };
});
route('GET', '/api/backups/:name', { perm: 'backups.manage' }, (ctx) => {
  const n = ctx.params.name;
  if (!/^ach-[\d\-T]+\.db$/.test(n)) throw H.notFound();
  const p = path.join(config.backupDir, n);
  if (!fs.existsSync(p)) throw H.notFound();
  audit.log({ user: ctx.user, action: 'respaldo.descargar', changes: { archivo: n }, ip: ctx.ip });
  H.file(ctx.res, fs.readFileSync(p), 'application/octet-stream', n);
});

// ---------- Datos de demostración ----------
route('POST', '/api/demo/purge', { perm: 'settings.manage' }, (ctx) => {
  const n = require('../../scripts/seed-demo').purgeDemo();
  audit.log({ user: ctx.user, action: 'demo.eliminar_datos', changes: n, ip: ctx.ip });
  rt.broadcast('employees', {}, ['employees.view', 'dashboard.view']);
  return n;
});
