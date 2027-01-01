'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const audit = require('../lib/audit');
const access = require('../lib/access');
const rt = require('../lib/realtime');
const T = require('../lib/time');
const att = require('../lib/attendance');
const { route } = H;

route('GET', '/api/access/events', { perm: 'access.view' }, (ctx) => {
  const q = ctx.query; const where = []; const p = [];
  const tz = att.tz();
  const from = T.isDate(q.from) ? q.from : att.today();
  const to = T.isDate(q.to) ? q.to : att.today();
  where.push('a.ts >= ? AND a.ts < ?'); p.push(T.zoned(from, '00:00', tz).toISOString(), T.zoned(T.addDays(to, 1), '00:00', tz).toISOString());
  if (q.zone_id) { where.push('a.zone_id=?'); p.push(Number(q.zone_id)); }
  if (q.result) { where.push('a.result=?'); p.push(q.result); }
  if (q.subject_type) { where.push('a.subject_type=?'); p.push(q.subject_type); }
  if (q.q) { where.push("(e.first_name || ' ' || e.last_name LIKE ? OR v.full_name LIKE ? OR e.emp_no LIKE ?)"); p.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`); }
  return {
    events: db.all(`SELECT a.*, z.name zone, dv.name device, COALESCE(e.first_name || ' ' || e.last_name, v.full_name, 'Desconocido') subject, e.emp_no, v.company
      FROM access_events a LEFT JOIN zones z ON z.id=a.zone_id LEFT JOIN devices dv ON dv.id=a.device_id
      LEFT JOIN employees e ON e.id=a.employee_id LEFT JOIN visitors v ON v.id=a.visitor_id
      WHERE ${where.join(' AND ')} ORDER BY a.ts DESC LIMIT 1000`, ...p),
  };
});

route('GET', '/api/access/presence', { perm: ['access.view', 'dashboard.view'] }, () => access.presence());

// Validación en recepción: registra el intento (permitido o rechazado)
route('POST', '/api/access/manual', { perm: 'access.register' }, (ctx) => {
  const b = ctx.body;
  const zoneId = H.int(b.zone_id, { name: 'Zona', required: true });
  const direction = H.oneOf(b.direction, ['entrada', 'salida'], { name: 'Dirección', required: true });
  let method = 'manual';
  if (b.identifier) method = String(b.identifier).startsWith('ACH-') ? 'qr' : 'rfid';
  const r = access.attempt({ method, identifier: b.identifier, employeeId: H.int(b.employee_id, { name: 'Empleado' }), visitorId: H.int(b.visitor_id, { name: 'Visitante' }), zoneId, direction, user: ctx.user, ip: ctx.ip });
  if (r.granted) audit.log({ user: ctx.user, action: 'acceso.manual', entity: 'access_events', entityId: r.eventId, changes: { zona: r.zone.name, direccion: direction, sujeto: r.subject.name }, ip: ctx.ip });
  delete r.identified;
  return r;
});

// Consulta de permisos sin registrar movimiento
route('POST', '/api/access/check', { perm: ['access.view', 'credentials.view'] }, (ctx) => {
  const b = ctx.body;
  const zone = db.one('SELECT * FROM zones WHERE id=?', H.int(b.zone_id, { name: 'Zona', required: true }));
  if (!zone) throw H.bad('Zona no válida');
  let method = b.employee_id ? 'manual' : String(b.identifier || '').startsWith('ACH-') ? 'qr' : 'rfid';
  const ident = access.identify({ method, identifier: b.identifier, employeeId: H.int(b.employee_id, { name: 'Empleado' }) });
  const d = access.decide({ ident, zone, direction: 'entrada' });
  const subj = ident.employee ? { type: 'empleado', name: `${ident.employee.first_name} ${ident.employee.last_name}`, emp_no: ident.employee.emp_no, status: ident.employee.status }
    : ident.visitor ? { type: 'visitante', name: ident.visitor.full_name, status: ident.visitor.status, valid_until: ident.visitor.valid_until } : { type: 'desconocido' };
  return { allowed: d.ok, reason: d.reason || null, zone: zone.name, subject: subj, credential: ident.credential ? { status: ident.credential.status, label: ident.credential.label, expires_at: ident.credential.expires_at } : null };
});

// ---------- Zonas ----------
route('GET', '/api/zones', { perm: ['access.view', 'access.manage', 'visitors.view', 'employees.view'] }, () => ({
  zones: db.all(`SELECT z.*, (SELECT COUNT(*) FROM zone_permissions p WHERE p.zone_id=z.id) permissions,
    (SELECT COUNT(*) FROM devices d WHERE d.zone_id=z.id AND d.deleted_at IS NULL) devices FROM zones z WHERE z.deleted_at IS NULL ORDER BY z.is_perimeter DESC, z.name`),
}));
function zoneBody(b) {
  return {
    name: H.str(b.name, { name: 'Nombre', required: true, max: 80 }),
    code: H.str(b.code, { name: 'Código', required: true, max: 10, pattern: /^[A-Z0-9_-]+$/i }).toUpperCase(),
    kind: H.oneOf(b.kind || 'general', ['general', 'perimetro', 'oficinas', 'almacen', 'administrativa', 'restringida', 'estacionamiento'], { name: 'Tipo' }),
    restricted: b.restricted ? 1 : 0, is_perimeter: b.is_perimeter ? 1 : 0,
    description: H.str(b.description, { name: 'Descripción', max: 300 }), active: b.active === false ? 0 : 1,
  };
}
route('POST', '/api/zones', { perm: 'access.manage' }, (ctx) => {
  const z = zoneBody(ctx.body);
  const r = db.run('INSERT INTO zones(name,code,kind,restricted,is_perimeter,description,active) VALUES (?,?,?,?,?,?,?)', z.name, z.code, z.kind, z.restricted, z.is_perimeter, z.description, z.active);
  audit.log({ user: ctx.user, action: 'zona.crear', entity: 'zones', entityId: Number(r.lastInsertRowid), changes: z, ip: ctx.ip });
  return { id: Number(r.lastInsertRowid) };
});
route('PUT', '/api/zones/:id', { perm: 'access.manage' }, (ctx) => {
  const before = db.one('SELECT * FROM zones WHERE id=?', Number(ctx.params.id));
  if (!before) throw H.notFound();
  const z = zoneBody(ctx.body);
  db.run('UPDATE zones SET name=?, code=?, kind=?, restricted=?, is_perimeter=?, description=?, active=? WHERE id=?', z.name, z.code, z.kind, z.restricted, z.is_perimeter, z.description, z.active, before.id);
  audit.log({ user: ctx.user, action: 'zona.editar', entity: 'zones', entityId: before.id, changes: audit.diff(before, z), ip: ctx.ip });
  return { ok: true };
});

route('DELETE', '/api/zones/:id', { perm: 'access.manage' }, (ctx) => {
  const z = db.one('SELECT * FROM zones WHERE id=? AND deleted_at IS NULL', Number(ctx.params.id)); if (!z) throw H.notFound();
  if (z.is_perimeter && !db.one('SELECT 1 FROM zones WHERE is_perimeter=1 AND active=1 AND deleted_at IS NULL AND id<>?', z.id)) {
    throw H.bad('Es la única zona de acceso principal (perímetro). Marque otra zona como perímetro antes de eliminarla.');
  }
  const used = db.one('SELECT COUNT(*) c FROM access_events WHERE zone_id=?', z.id).c;
  db.tx(() => {
    db.run('UPDATE devices SET zone_id=NULL WHERE zone_id=?', z.id);
    db.run('DELETE FROM zone_permissions WHERE zone_id=?', z.id);
    if (used) {
      // Tiene accesos registrados (inmutables): se oculta y libera su nombre y código para poder reutilizarlos
      db.run("UPDATE zones SET active=0, is_perimeter=0, deleted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), name=name || ' (eliminada ' || id || ')', code=code || '-X' || id WHERE id=?", z.id);
    } else db.run('DELETE FROM zones WHERE id=?', z.id);
  });
  audit.log({ user: ctx.user, action: 'zona.eliminar', entity: 'zones', entityId: z.id, changes: { name: z.name, code: z.code, historial: used }, ip: ctx.ip });
  return { ok: true };
});

// ---------- Permisos por zona ----------
route('GET', '/api/zone-permissions', { perm: ['access.view', 'access.manage'] }, (ctx) => ({
  permissions: db.all(`SELECT p.*, z.name zone, e.first_name || ' ' || e.last_name employee, e.emp_no, d.name department
    FROM zone_permissions p JOIN zones z ON z.id=p.zone_id LEFT JOIN employees e ON e.id=p.employee_id LEFT JOIN departments d ON d.id=p.department_id
    ${ctx.query.zone_id ? 'WHERE p.zone_id=?' : ''} ORDER BY z.name`, ...(ctx.query.zone_id ? [Number(ctx.query.zone_id)] : [])),
}));
route('POST', '/api/zone-permissions', { perm: 'access.manage' }, (ctx) => {
  const b = ctx.body;
  const zone_id = H.int(b.zone_id, { name: 'Zona', required: true });
  const employee_id = H.int(b.employee_id, { name: 'Empleado' });
  const department_id = H.int(b.department_id, { name: 'Departamento' });
  if (!employee_id === !department_id) throw H.bad('Indique un empleado o un departamento');
  const days = H.str(b.days || '1111111', { name: 'Días', pattern: /^[01]{7}$/ });
  const start = b.start_time || '00:00', end = b.end_time || '23:59';
  if (!T.isHM(start) || !T.isHM(end) || start >= end) throw H.bad('Franja horaria no válida');
  const until = H.str(b.valid_until, { name: 'Vigencia', max: 10 });
  if (until && !T.isDate(until)) throw H.bad('Vigencia no válida');
  const r = db.run('INSERT INTO zone_permissions(zone_id,employee_id,department_id,days,start_time,end_time,valid_until) VALUES (?,?,?,?,?,?,?)', zone_id, employee_id, department_id, days, start, end, until);
  audit.log({ user: ctx.user, action: 'zona.permiso_otorgar', entity: 'zone_permissions', entityId: Number(r.lastInsertRowid), changes: { zone_id, employee_id, department_id, days, start, end, until }, ip: ctx.ip });
  rt.broadcast('access', {}, ['access.view', 'dashboard.view']);
  return { id: Number(r.lastInsertRowid) };
});
route('DELETE', '/api/zone-permissions/:id', { perm: 'access.manage' }, (ctx) => {
  const p = db.one('SELECT * FROM zone_permissions WHERE id=?', Number(ctx.params.id));
  if (!p) throw H.notFound();
  db.run('DELETE FROM zone_permissions WHERE id=?', p.id);
  audit.log({ user: ctx.user, action: 'zona.permiso_revocar', entity: 'zone_permissions', entityId: p.id, changes: p, ip: ctx.ip });
  return { ok: true };
});
