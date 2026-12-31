'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const audit = require('../lib/audit');
const perms = require('../lib/permissions');
const att = require('../lib/attendance');
const rt = require('../lib/realtime');
const T = require('../lib/time');
const { route } = H;

const KINDS = ['retardo', 'falta', 'salida_anticipada', 'omision', 'incapacidad', 'vacaciones', 'permiso', 'fuera_oficina'];
const REQUESTABLE = ['vacaciones', 'permiso', 'incapacidad', 'fuera_oficina', 'omision'];
const LABEL = { retardo: 'Retardo', falta: 'Falta', salida_anticipada: 'Salida anticipada', omision: 'Omisión de checado', incapacidad: 'Incapacidad', vacaciones: 'Vacaciones', permiso: 'Permiso personal', fuera_oficina: 'Trabajo fuera de oficina' };

const SELECT = `SELECT i.*, e.emp_no, e.first_name || ' ' || e.last_name employee, d.name department, d.id department_id,
  cu.name created_by_name, ru.name resolved_by_name
  FROM incidents i JOIN employees e ON e.id=i.employee_id LEFT JOIN departments d ON d.id=e.department_id
  LEFT JOIN users cu ON cu.id=i.created_by LEFT JOIN users ru ON ru.id=i.resolved_by`;

function history(id) {
  return db.all('SELECT h.*, u.name user FROM incident_history h LEFT JOIN users u ON u.id=h.user_id WHERE incident_id=? ORDER BY h.ts', id);
}

route('GET', '/api/incidents', { perm: 'incidents.view_all' }, (ctx) => {
  const q = ctx.query; const where = []; const p = [];
  if (q.status) { where.push('i.status=?'); p.push(q.status); }
  if (q.kind) { where.push('i.kind=?'); p.push(q.kind); }
  if (q.employee_id) { where.push('i.employee_id=?'); p.push(Number(q.employee_id)); }
  if (q.department_id) { where.push('e.department_id=?'); p.push(Number(q.department_id)); }
  if (T.isDate(q.from)) { where.push('i.date_to>=?'); p.push(q.from); }
  if (T.isDate(q.to)) { where.push('i.date_from<=?'); p.push(q.to); }
  if (q.source) { where.push('i.source=?'); p.push(q.source); }
  const rows = db.all(SELECT + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY i.status=\'pendiente\' DESC, i.date_from DESC, i.id DESC LIMIT 1000', ...p);
  const counts = db.all("SELECT kind, COUNT(*) n FROM incidents WHERE status='pendiente' GROUP BY kind");
  return { incidents: rows, pendingByKind: Object.fromEntries(counts.map((c) => [c.kind, c.n])) };
});

route('GET', '/api/incidents/:id', {}, (ctx) => {
  const i = db.one(SELECT + ' WHERE i.id=?', Number(ctx.params.id));
  if (!i) throw H.notFound();
  if (i.employee_id !== ctx.user.employee_id && !perms.can(ctx.user, 'incidents.view_all')) throw H.forbidden();
  return { incident: i, history: history(i.id) };
});

function validateRange(b) {
  if (!T.isDate(b.date_from) || !T.isDate(b.date_to || b.date_from)) throw H.bad('Fechas no válidas');
  const to = b.date_to || b.date_from;
  if (to < b.date_from) throw H.bad('La fecha final debe ser posterior a la inicial');
  if (T.daysBetween(b.date_from, to) > 120) throw H.bad('El periodo máximo es de 120 días');
  return [b.date_from, to];
}

function createIncident(ctx, emp, { kind, from, to, description, status, source, withPay }) {
  let days = null, minutes = null;
  if (['vacaciones', 'permiso', 'incapacidad', 'fuera_oficina', 'falta'].includes(kind)) days = att.workingDaysBetween(emp, from, to);
  if (kind === 'vacaciones') {
    if (days === 0) throw H.bad('El periodo seleccionado no incluye días laborables');
    const bal = att.vacationBalance(emp);
    if (days > bal.available) throw H.bad(`Días solicitados (${days}) exceden los disponibles (${bal.available})`);
  }
  if (['retardo', 'salida_anticipada'].includes(kind)) minutes = H.int(ctx.body.minutes, { name: 'Minutos', min: 1, max: 720 });
  const overlap = db.one(`SELECT 1 FROM incidents WHERE employee_id=? AND kind IN ('vacaciones','permiso','incapacidad','fuera_oficina') AND kind=? AND status IN ('pendiente','aprobada') AND date_from<=? AND date_to>=?`, emp.id, kind, to, from);
  if (overlap && ['vacaciones', 'permiso', 'incapacidad', 'fuera_oficina'].includes(kind)) throw new H.HttpError(409, 'Ya existe una solicitud del mismo tipo que se traslapa con esas fechas');
  const r = db.run(`INSERT INTO incidents(employee_id,kind,date_from,date_to,minutes,days,description,with_pay,source,status,created_by,resolved_by,resolved_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, emp.id, kind, from, to, minutes, days, description, withPay == null ? null : (withPay ? 1 : 0), source, status, ctx.user.id,
  status !== 'pendiente' ? ctx.user.id : null, status !== 'pendiente' ? new Date().toISOString() : null);
  const id = Number(r.lastInsertRowid);
  db.run('INSERT INTO incident_history(incident_id,from_status,to_status,note,user_id) VALUES (?,?,?,?,?)', id, null, status, source === 'solicitud' ? 'Solicitud creada' : 'Registro manual', ctx.user.id);
  audit.log({ user: ctx.user, action: 'incidencia.crear', entity: 'incidents', entityId: id, changes: { empleado: emp.emp_no, tipo: kind, desde: from, hasta: to, dias: days, estado: status }, ip: ctx.ip });
  rt.broadcast('incidents', {}, ['incidents.view_all', 'dashboard.view']);
  return { id, days };
}

// Solicitud del propio empleado
route('POST', '/api/me/incidents', { perm: 'incidents.request_self' }, (ctx) => {
  if (!ctx.user.employee_id) throw H.bad('Su cuenta no está vinculada a un empleado');
  const emp = db.one('SELECT * FROM employees WHERE id=?', ctx.user.employee_id);
  const kind = H.oneOf(ctx.body.kind, REQUESTABLE, { name: 'Tipo de solicitud', required: true });
  const [from, to] = validateRange(ctx.body);
  const description = H.str(ctx.body.description, { name: 'Motivo', required: true, min: 5, max: 600 });
  const out = createIncident(ctx, emp, { kind, from, to, description, status: 'pendiente', source: 'solicitud', withPay: ctx.body.with_pay });
  rt.notify('solicitud_permiso', { title: `${LABEL[kind]}: ${emp.first_name} ${emp.last_name}`, body: `${from}${to !== from ? ' al ' + to : ''} · ${description.slice(0, 80)}`, link: '#/incidencias' },
    { permission: 'incidents.manage', departmentId: emp.department_id, excludeUserId: ctx.user.id });
  return { __status: 201, ...out };
});

route('GET', '/api/me/incidents', {}, (ctx) => {
  if (!ctx.user.employee_id) return { incidents: [], vacation: null };
  const emp = db.one('SELECT * FROM employees WHERE id=?', ctx.user.employee_id);
  return { incidents: db.all(SELECT + ' WHERE i.employee_id=? ORDER BY i.date_from DESC, i.id DESC LIMIT 200', emp.id), vacation: att.vacationBalance(emp) };
});

// El empleado justifica una incidencia automática (retardo, falta, omisión) o cancela su solicitud
route('POST', '/api/me/incidents/:id/justify', {}, (ctx) => {
  const i = db.one('SELECT * FROM incidents WHERE id=?', Number(ctx.params.id));
  if (!i || i.employee_id !== ctx.user.employee_id) throw H.notFound();
  if (i.status !== 'pendiente') throw H.bad('Solo se pueden justificar incidencias pendientes');
  const note = H.str(ctx.body.note, { name: 'Justificación', required: true, min: 5, max: 600 });
  db.run('UPDATE incidents SET description=? WHERE id=?', `${i.description || ''}\n— Justificación del empleado: ${note}`.trim(), i.id);
  db.run('INSERT INTO incident_history(incident_id,from_status,to_status,note,user_id) VALUES (?,?,?,?,?)', i.id, 'pendiente', 'pendiente', 'Justificación: ' + note, ctx.user.id);
  audit.log({ user: ctx.user, action: 'incidencia.justificar', entity: 'incidents', entityId: i.id, ip: ctx.ip });
  rt.notify('solicitud_permiso', { title: 'Justificación recibida', body: `${LABEL[i.kind]} del ${i.date_from}`, link: '#/incidencias' }, { permission: 'incidents.manage', excludeUserId: ctx.user.id });
  rt.broadcast('incidents', {}, ['incidents.view_all', 'dashboard.view']);
  return { ok: true };
});
route('POST', '/api/me/incidents/:id/cancel', {}, (ctx) => {
  const i = db.one('SELECT * FROM incidents WHERE id=?', Number(ctx.params.id));
  if (!i || i.employee_id !== ctx.user.employee_id || i.source !== 'solicitud') throw H.notFound();
  if (i.status !== 'pendiente') throw H.bad('Solo se pueden cancelar solicitudes pendientes');
  db.run("UPDATE incidents SET status='cancelada' WHERE id=?", i.id);
  db.run('INSERT INTO incident_history(incident_id,from_status,to_status,note,user_id) VALUES (?,?,?,?,?)', i.id, 'pendiente', 'cancelada', 'Cancelada por el empleado', ctx.user.id);
  audit.log({ user: ctx.user, action: 'incidencia.cancelar', entity: 'incidents', entityId: i.id, ip: ctx.ip });
  rt.broadcast('incidents', {}, ['incidents.view_all', 'dashboard.view']);
  return { ok: true };
});

// Registro manual por RH/administración (ej. incapacidad del IMSS)
route('POST', '/api/incidents', { perm: 'incidents.manage' }, (ctx) => {
  const emp = db.one('SELECT * FROM employees WHERE id=?', H.int(ctx.body.employee_id, { name: 'Empleado', required: true }));
  if (!emp) throw H.bad('Empleado no encontrado');
  const kind = H.oneOf(ctx.body.kind, KINDS, { name: 'Tipo', required: true });
  const [from, to] = validateRange(ctx.body);
  const description = H.str(ctx.body.description, { name: 'Descripción', required: true, max: 600 });
  const status = ctx.body.approved ? (['retardo', 'falta', 'salida_anticipada', 'omision'].includes(kind) ? 'pendiente' : 'aprobada') : 'pendiente';
  if (emp.id === ctx.user.employee_id && status === 'aprobada' && ctx.user.role !== 'superadmin') throw H.forbidden('No puede aprobar incidencias propias');
  return { __status: 201, ...createIncident(ctx, emp, { kind, from, to, description, status, source: 'manual', withPay: ctx.body.with_pay }) };
});

route('POST', '/api/incidents/:id/decision', { perm: 'incidents.manage' }, (ctx) => {
  const i = db.one(SELECT + ' WHERE i.id=?', Number(ctx.params.id));
  if (!i) throw H.notFound();
  if (i.status !== 'pendiente') throw H.bad(`La incidencia ya está ${i.status}`);
  if (i.employee_id === ctx.user.employee_id && ctx.user.role !== 'superadmin') throw H.forbidden('No puede resolver sus propias incidencias o solicitudes');
  const decision = H.oneOf(ctx.body.decision, ['aprobar', 'rechazar', 'justificar'], { name: 'Decisión', required: true });
  const note = H.str(ctx.body.note, { name: 'Comentario', max: 500, required: decision !== 'aprobar' });
  let status = decision === 'aprobar' ? 'aprobada' : decision === 'rechazar' ? 'rechazada' : 'justificada';
  // Para incidencias automáticas, "aprobar" significa confirmar (se mantiene como aprobada = procede el descuento)
  if (decision === 'aprobar' && i.kind === 'vacaciones') {
    const emp = db.one('SELECT * FROM employees WHERE id=?', i.employee_id);
    const bal = att.vacationBalance(emp);
    if (i.days > bal.available + i.days) throw H.bad('El empleado ya no tiene días disponibles suficientes');
  }
  db.tx(() => {
    db.run('UPDATE incidents SET status=?, resolved_by=?, resolved_at=?, resolution_note=? WHERE id=?', status, ctx.user.id, new Date().toISOString(), note, i.id);
    db.run('INSERT INTO incident_history(incident_id,from_status,to_status,note,user_id) VALUES (?,?,?,?,?)', i.id, i.status, status, note, ctx.user.id);
    audit.log({ user: ctx.user, action: 'incidencia.' + decision, entity: 'incidents', entityId: i.id, changes: { tipo: i.kind, empleado: i.emp_no, estado: { antes: i.status, despues: status }, nota: note }, ip: ctx.ip });
  });
  const u = db.one('SELECT id FROM users WHERE employee_id=?', i.employee_id);
  rt.notify('solicitud_resuelta', { title: `${LABEL[i.kind]} ${status}`, body: `${i.date_from}${i.date_to !== i.date_from ? ' al ' + i.date_to : ''}${note ? ' · ' + note : ''}`, link: '#/mis-solicitudes' }, { userIds: [u?.id] });
  rt.broadcast('incidents', {}, ['incidents.view_all', 'dashboard.view']);
  return { ok: true, status };
});

route('POST', '/api/incidents/bulk-decision', { perm: 'incidents.manage' }, (ctx) => {
  const ids = (Array.isArray(ctx.body.ids) ? ctx.body.ids : []).map(Number).slice(0, 500);
  const decision = H.oneOf(ctx.body.decision, ['aprobar', 'rechazar', 'justificar'], { name: 'Decisión', required: true });
  const note = H.str(ctx.body.note, { name: 'Comentario', max: 500, required: decision !== 'aprobar' });
  const status = decision === 'aprobar' ? 'aprobada' : decision === 'rechazar' ? 'rechazada' : 'justificada';
  let n = 0;
  db.tx(() => {
    for (const id of ids) {
      const i = db.one('SELECT * FROM incidents WHERE id=?', id);
      if (!i || i.status !== 'pendiente' || i.kind === 'vacaciones') continue;
      if (i.employee_id === ctx.user.employee_id && ctx.user.role !== 'superadmin') continue;
      db.run('UPDATE incidents SET status=?, resolved_by=?, resolved_at=?, resolution_note=? WHERE id=?', status, ctx.user.id, new Date().toISOString(), note, id);
      db.run('INSERT INTO incident_history(incident_id,from_status,to_status,note,user_id) VALUES (?,?,?,?,?)', id, 'pendiente', status, note ? note + ' (masivo)' : 'Resolución masiva', ctx.user.id);
      n++;
    }
    audit.log({ user: ctx.user, action: 'incidencia.resolucion_masiva', entity: 'incidents', changes: { decision, total: n, ids }, ip: ctx.ip });
  });
  rt.broadcast('incidents', {}, ['incidents.view_all', 'dashboard.view']);
  return { updated: n };
});

module.exports = { LABEL, KINDS };
