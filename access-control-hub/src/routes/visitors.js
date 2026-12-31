'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const sec = require('../lib/security');
const audit = require('../lib/audit');
const perms = require('../lib/permissions');
const access = require('../lib/access');
const att = require('../lib/attendance');
const rt = require('../lib/realtime');
const T = require('../lib/time');
const { route } = H;

const SELECT = `SELECT v.*, e.first_name || ' ' || e.last_name host, e.emp_no host_emp_no, d.name host_department,
  cu.name created_by_name, du.name decided_by_name
  FROM visitors v LEFT JOIN employees e ON e.id=v.host_employee_id LEFT JOIN departments d ON d.id=e.department_id
  LEFT JOIN users cu ON cu.id=v.created_by LEFT JOIN users du ON du.id=v.decided_by`;

function view(v, user) {
  const o = { ...v };
  delete o.pass_hash; delete o.pass_token; delete o.id_document_enc;
  o.id_document = v.id_document_enc && perms.can(user, 'visitors.manage') ? sec.decrypt(v.id_document_enc) : null;
  try { o.zone_ids = JSON.parse(v.zone_ids || '[]'); } catch { o.zone_ids = []; }
  o.expired = v.valid_until < new Date().toISOString();
  o.is_demo = !!v.is_demo;
  return o;
}
function getVisit(id) { const v = db.one(SELECT + ' WHERE v.id=?', Number(id)); if (!v) throw H.notFound('Visita no encontrada'); return v; }
const perimeter = () => db.one('SELECT * FROM zones WHERE is_perimeter=1 AND active=1 ORDER BY id LIMIT 1');

route('GET', '/api/visitors', { perm: 'visitors.view' }, (ctx) => {
  const q = ctx.query; const where = []; const p = [];
  if (q.status === 'dentro') where.push("v.status='dentro'");
  else {
    if (T.isDate(q.from)) { where.push('v.visit_date>=?'); p.push(q.from); }
    if (T.isDate(q.to)) { where.push('v.visit_date<=?'); p.push(q.to); }
    if (q.status) { where.push('v.status=?'); p.push(q.status); }
  }
  if (q.q) { where.push('(v.full_name LIKE ? OR v.company LIKE ? OR v.plates LIKE ?)'); p.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`); }
  const rows = db.all(SELECT + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY v.valid_from DESC LIMIT 1000', ...p);
  return { visitors: rows.map((v) => view(v, ctx.user)) };
});

function createVisit(ctx, { hostId, autoApprove }) {
  const b = ctx.body;
  const tz = att.tz();
  const date = T.isDate(b.visit_date) ? b.visit_date : att.today();
  if (date < att.today()) throw H.bad('La fecha de visita no puede ser anterior a hoy');
  const fromHM = b.from_time && T.isHM(b.from_time) ? b.from_time : '00:00';
  const toHM = b.to_time && T.isHM(b.to_time) ? b.to_time : '23:59';
  if (fromHM >= toHM) throw H.bad('El horario de la visita no es válido');
  let validFrom = T.zoned(date, fromHM, tz);
  if (date === att.today() && validFrom < new Date()) validFrom = new Date(Date.now() - 60000);
  const validUntil = T.zoned(date, toHM, tz);
  if (validUntil < new Date()) throw H.bad('El horario de la visita ya terminó');
  const data = {
    full_name: H.str(b.full_name, { name: 'Nombre completo', required: true, min: 3, max: 120 }),
    company: H.str(b.company, { name: 'Empresa', max: 120 }),
    reason: H.str(b.reason, { name: 'Motivo de la visita', required: true, max: 300 }),
    kind: H.oneOf(b.kind || 'visitante', ['visitante', 'proveedor', 'contratista'], { name: 'Tipo' }),
    plates: H.str(b.plates, { name: 'Placas', max: 15, pattern: /^[A-Z0-9\- ]+$/i })?.toUpperCase() || null,
    id_document: H.str(b.id_document, { name: 'Identificación', max: 60 }),
  };
  const host = db.one("SELECT * FROM employees WHERE id=? AND status='activo'", hostId);
  if (!host) throw H.bad('Seleccione un anfitrión activo');
  const zoneIds = Array.isArray(b.zone_ids) ? b.zone_ids.map(Number).filter((id) => db.one('SELECT 1 FROM zones WHERE id=? AND is_perimeter=0', id)) : [];
  const token = sec.randomToken(18);
  const photo = b.photo ? H.saveImage(b.photo, 'vis') : null;
  const status = autoApprove ? 'aprobado' : 'pendiente';
  const r = db.run(`INSERT INTO visitors(full_name,company,host_employee_id,reason,kind,id_document_enc,plates,photo,visit_date,valid_from,valid_until,zone_ids,status,pass_token,pass_hash,created_by,decided_by,decided_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, data.full_name, data.company, host.id, data.reason, data.kind, sec.encrypt(data.id_document), data.plates, photo,
  date, validFrom.toISOString(), validUntil.toISOString(), JSON.stringify(zoneIds), status, token, sec.sha256(token), ctx.user.id,
  autoApprove ? ctx.user.id : null, autoApprove ? new Date().toISOString() : null);
  const id = Number(r.lastInsertRowid);
  audit.log({ user: ctx.user, action: 'visitante.registrar', entity: 'visitors', entityId: id, changes: { ...data, anfitrion: host.emp_no, estado: status, fecha: date }, ip: ctx.ip });
  if (!autoApprove) {
    const hostUser = db.one('SELECT id FROM users WHERE employee_id=? AND active=1', host.id);
    rt.notify('visita_por_autorizar', { title: `Autorice la visita de ${data.full_name}`, body: `${data.company || 'Particular'} · ${data.reason}`, link: '#/visitantes' },
      hostUser ? { userIds: [hostUser.id] } : { permission: 'visitors.approve' });
  }
  rt.broadcast('visitors', {}, ['visitors.view', 'dashboard.view']);
  return { id, status, pass: 'ACH-V.' + token, pass_url: `/pase/${token}` };
}

route('POST', '/api/visitors', { perm: 'visitors.manage' }, (ctx) => {
  const autoApprove = !!ctx.body.preapproved && perms.can(ctx.user, 'visitors.approve');
  return { __status: 201, ...createVisit(ctx, { hostId: H.int(ctx.body.host_employee_id, { name: 'Anfitrión', required: true }), autoApprove }) };
});

// El anfitrión registra (invita) a su propio visitante: queda aprobado
route('POST', '/api/me/visits', {}, (ctx) => {
  if (!ctx.user.employee_id) throw H.bad('Su cuenta no está vinculada a un empleado');
  return { __status: 201, ...createVisit(ctx, { hostId: ctx.user.employee_id, autoApprove: true }) };
});
route('GET', '/api/me/visits', {}, (ctx) => {
  if (!ctx.user.employee_id) return { visitors: [] };
  return { visitors: db.all(SELECT + ' WHERE v.host_employee_id=? ORDER BY v.valid_from DESC LIMIT 100', ctx.user.employee_id).map((v) => view(v, ctx.user)) };
});

route('POST', '/api/visitors/:id/decision', {}, (ctx) => {
  const v = getVisit(ctx.params.id);
  const isHost = ctx.user.employee_id && ctx.user.employee_id === v.host_employee_id;
  if (!isHost && !perms.can(ctx.user, 'visitors.approve')) throw H.forbidden('Solo el anfitrión o un administrador puede autorizar esta visita');
  if (v.status !== 'pendiente') throw H.bad(`La visita ya está ${v.status}`);
  const decision = H.oneOf(ctx.body.decision, ['aprobar', 'rechazar'], { name: 'Decisión', required: true });
  const note = H.str(ctx.body.note, { name: 'Comentario', max: 300 });
  const status = decision === 'aprobar' ? 'aprobado' : 'rechazado';
  db.run('UPDATE visitors SET status=?, decided_by=?, decided_at=?, decision_note=? WHERE id=?', status, ctx.user.id, new Date().toISOString(), note, v.id);
  audit.log({ user: ctx.user, action: 'visitante.' + (status === 'aprobado' ? 'aprobar' : 'rechazar'), entity: 'visitors', entityId: v.id, changes: { nota: note }, ip: ctx.ip });
  rt.notify('solicitud_resuelta', { title: `Visita ${status}: ${v.full_name}`, body: note || '', link: '#/visitantes' }, { userIds: [v.created_by], excludeUserId: ctx.user.id });
  rt.broadcast('visitors', {}, ['visitors.view', 'dashboard.view']);
  return { ok: true, status };
});

route('POST', '/api/visitors/:id/cancel', { perm: 'visitors.manage' }, (ctx) => {
  const v = getVisit(ctx.params.id);
  if (!['pendiente', 'aprobado'].includes(v.status)) throw H.bad('Solo se pueden cancelar visitas pendientes o aprobadas');
  db.run("UPDATE visitors SET status='cancelado', decision_note=? WHERE id=?", H.str(ctx.body.note, { name: 'Motivo', max: 300 }), v.id);
  audit.log({ user: ctx.user, action: 'visitante.cancelar', entity: 'visitors', entityId: v.id, ip: ctx.ip });
  rt.broadcast('visitors', {}, ['visitors.view', 'dashboard.view']);
  return { ok: true };
});

function move(ctx, direction) {
  const v = getVisit(ctx.params.id);
  const z = perimeter();
  if (!z) throw H.bad('No hay una zona perimetral configurada');
  const r = access.attempt({ method: 'manual', visitorId: v.id, zoneId: z.id, direction, user: ctx.user, ip: ctx.ip });
  if (!r.granted) throw new H.HttpError(409, r.reason);
  audit.log({ user: ctx.user, action: direction === 'entrada' ? 'visitante.entrada' : 'visitante.salida', entity: 'visitors', entityId: v.id, ip: ctx.ip });
  return { ok: true, eventId: r.eventId };
}
route('POST', '/api/visitors/:id/checkin', { perm: 'visitors.manage' }, (ctx) => move(ctx, 'entrada'));
route('POST', '/api/visitors/:id/checkout', { perm: 'visitors.manage' }, (ctx) => move(ctx, 'salida'));

route('GET', '/api/visitors/:id/pass', {}, (ctx) => {
  const v = getVisit(ctx.params.id);
  const isHost = ctx.user.employee_id && ctx.user.employee_id === v.host_employee_id;
  if (!isHost && !perms.can(ctx.user, 'visitors.manage')) throw H.forbidden();
  if (!v.pass_token) throw H.bad('El pase ya no está disponible');
  return { payload: 'ACH-V.' + v.pass_token, url: `/pase/${v.pass_token}`, name: v.full_name, host: v.host, valid_from: v.valid_from, valid_until: v.valid_until, status: v.status, company: db.setting('company_name') };
});

// Página pública del pase (el visitante la abre en su teléfono). Solo datos mínimos.
route('GET', '/api/public/pass/:token', { auth: 'public' }, (ctx) => {
  H.rateLimit('pass-ip:' + ctx.ip, 60, 60000);
  const v = db.one(SELECT + ' WHERE v.pass_hash=?', sec.sha256(ctx.params.token));
  if (!v || !v.pass_token) throw H.notFound('Pase no encontrado');
  const expired = v.valid_until < new Date().toISOString();
  const usable = !expired && ['aprobado', 'dentro'].includes(v.status);
  return {
    name: v.full_name.split(' ')[0], company: db.setting('company_name'), host: v.host ? v.host.split(' ')[0] : null,
    valid_from: v.valid_from, valid_until: v.valid_until, status: v.status, expired, usable, timezone: att.tz(),
    payload: usable ? 'ACH-V.' + v.pass_token : null,
  };
});

module.exports = {};
