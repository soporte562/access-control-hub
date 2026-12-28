'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const audit = require('../lib/audit');
const att = require('../lib/attendance');
const access = require('../lib/access');
const rt = require('../lib/realtime');
const T = require('../lib/time');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../lib/config');
const { route } = H;

const KINDS = Object.keys(att.KIND_LABEL);

// ---------- Vista diaria (administración) ----------
route('GET', '/api/attendance/day', { perm: 'attendance.view_all' }, (ctx) => {
  const date = T.isDate(ctx.query.date) ? ctx.query.date : att.today();
  const where = ["(e.status='activo' OR EXISTS (SELECT 1 FROM attendance_records r WHERE r.employee_id=e.id AND r.local_date=?))"]; const p = [date];
  if (ctx.query.department_id) { where.push('e.department_id=?'); p.push(Number(ctx.query.department_id)); }
  if (ctx.query.q) { where.push("(e.first_name || ' ' || e.last_name LIKE ? OR e.emp_no LIKE ?)"); p.push(`%${ctx.query.q}%`, `%${ctx.query.q}%`); }
  const emps = db.all(`SELECT e.*, d.name department FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE ${where.join(' AND ')} ORDER BY e.last_name`, ...p);
  const rows = emps.map((e) => {
    const recs = att.validRecords(e.id, date, date);
    const d = att.computeDay(e, date, recs);
    return { employee_id: e.id, emp_no: e.emp_no, name: `${e.first_name} ${e.last_name}`, department: e.department, photo: e.photo, ...d, records: recs.map((r) => ({ id: r.id, kind: r.kind, time: r.local_time, method: r.method })) };
  });
  const filtered = ctx.query.status ? rows.filter((r) => r.status === ctx.query.status) : rows;
  return { date, rows: filtered };
});

route('GET', '/api/attendance/records', { perm: 'attendance.view_all' }, (ctx) => {
  const q = ctx.query; const where = ['1=1']; const p = [];
  const from = T.isDate(q.from) ? q.from : T.addDays(att.today(), -7);
  const to = T.isDate(q.to) ? q.to : att.today();
  where.push('r.local_date BETWEEN ? AND ?'); p.push(from, to);
  if (q.employee_id) { where.push('r.employee_id=?'); p.push(Number(q.employee_id)); }
  if (q.kind) { where.push('r.kind=?'); p.push(q.kind); }
  if (q.method) { where.push('r.method=?'); p.push(q.method); }
  return {
    records: db.all(`SELECT r.*, e.emp_no, e.first_name || ' ' || e.last_name employee, dv.name device,
      EXISTS(SELECT 1 FROM attendance_adjustments a WHERE a.action='anular' AND a.record_id=r.id) voided,
      (SELECT reason FROM attendance_adjustments a WHERE a.record_id=r.id ORDER BY id DESC LIMIT 1) adjustment_reason
      FROM attendance_records r JOIN employees e ON e.id=r.employee_id LEFT JOIN devices dv ON dv.id=r.device_id
      WHERE ${where.join(' AND ')} ORDER BY r.ts DESC LIMIT 2000`, ...p),
  };
});

// ---------- Correcciones justificadas (no se modifica el original) ----------
route('POST', '/api/attendance/adjust', { perm: 'attendance.correct' }, (ctx) => {
  const b = ctx.body;
  const action = H.oneOf(b.action, ['anular', 'agregar'], { name: 'Acción', required: true });
  const reason = H.str(b.reason, { name: 'Justificación', required: true, min: 10, max: 500 });
  let result;
  db.tx(() => {
    if (action === 'anular') {
      const rec = db.one('SELECT * FROM attendance_records WHERE id=?', H.int(b.record_id, { name: 'Registro', required: true }));
      if (!rec) throw H.notFound();
      if (db.one("SELECT 1 FROM attendance_adjustments WHERE action='anular' AND record_id=?", rec.id)) throw H.bad('El registro ya fue anulado');
      const r = db.run("INSERT INTO attendance_adjustments(action,record_id,employee_id,reason,created_by) VALUES ('anular',?,?,?,?)", rec.id, rec.employee_id, reason, ctx.user.id);
      audit.log({ user: ctx.user, action: 'asistencia.anular', entity: 'attendance_records', entityId: rec.id, changes: { registro_original: { tipo: rec.kind, fecha: rec.local_date, hora: rec.local_time }, justificacion: reason }, ip: ctx.ip });
      result = { adjustmentId: Number(r.lastInsertRowid), employeeId: rec.employee_id, date: rec.local_date };
    } else {
      const emp = db.one('SELECT * FROM employees WHERE id=?', H.int(b.employee_id, { name: 'Empleado', required: true }));
      if (!emp) throw H.notFound('Empleado no encontrado');
      if (!T.isDate(b.date)) throw H.bad('Fecha no válida');
      if (!/^\d{2}:\d{2}$/.test(b.time || '') || !T.isHM(b.time)) throw H.bad('Hora no válida (HH:MM)');
      const kind = H.oneOf(b.kind, KINDS, { name: 'Tipo', required: true });
      const ts = T.zoned(b.date, b.time, att.tz());
      if (ts > new Date()) throw H.bad('No se pueden registrar movimientos en el futuro');
      const rec = db.run(`INSERT INTO attendance_records(employee_id,ts,local_date,local_time,kind,method,status,created_by,ip) VALUES (?,?,?,?,?, 'manual','correccion',?,?)`,
        emp.id, ts.toISOString(), b.date, b.time + ':00', kind, ctx.user.id, ctx.ip);
      const recId = Number(rec.lastInsertRowid);
      const r = db.run("INSERT INTO attendance_adjustments(action,record_id,employee_id,reason,created_by) VALUES ('agregar',?,?,?,?)", recId, emp.id, reason, ctx.user.id);
      audit.log({ user: ctx.user, action: 'asistencia.agregar', entity: 'attendance_records', entityId: recId, changes: { empleado: emp.emp_no, tipo: kind, fecha: b.date, hora: b.time, justificacion: reason }, ip: ctx.ip });
      result = { adjustmentId: Number(r.lastInsertRowid), recordId: recId, employeeId: emp.id, date: b.date };
    }
    // Si la corrección resuelve faltas u omisiones automáticas, se justifican con historial
    const emp = db.one('SELECT * FROM employees WHERE id=?', result.employeeId);
    const day = att.computeDay(emp, result.date, att.validRecords(emp.id, result.date, result.date), undefined, { isPast: result.date < att.today() });
    const fix = (kind) => {
      const inc = db.one("SELECT * FROM incidents WHERE employee_id=? AND kind=? AND date_from=? AND source='automatica' AND status='pendiente'", emp.id, kind, result.date);
      if (!inc) return;
      db.run("UPDATE incidents SET status='justificada', resolved_by=?, resolved_at=?, resolution_note=? WHERE id=?", ctx.user.id, new Date().toISOString(), 'Resuelta por corrección de asistencia: ' + reason, inc.id);
      db.run("INSERT INTO incident_history(incident_id,from_status,to_status,note,user_id) VALUES (?,?,?,?,?)", inc.id, 'pendiente', 'justificada', 'Corrección de asistencia', ctx.user.id);
    };
    if (day.status !== 'falta') fix('falta');
    if (!day.incomplete) fix('omision');
    result.day = day;
  });
  rt.broadcast('attendance', { employeeId: result.employeeId }, ['attendance.view_all', 'dashboard.view']);
  return result;
});

// ---------- Autoservicio del empleado ----------
function myEmployee(ctx) {
  if (!ctx.user.employee_id) throw H.bad('Su cuenta no está vinculada a un expediente de empleado');
  const e = db.one('SELECT e.*, d.name department FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.id=?', ctx.user.employee_id);
  if (!e) throw H.notFound('Expediente no encontrado');
  return e;
}

route('GET', '/api/me/attendance', {}, (ctx) => {
  const e = myEmployee(ctx);
  const to = T.isDate(ctx.query.to) ? ctx.query.to : att.today();
  const from = T.isDate(ctx.query.from) ? ctx.query.from : T.addDays(to, -13);
  if (T.daysBetween(from, to) > 92) throw H.bad('El rango máximo es de 92 días');
  const recs = att.validRecords(e.id, from, to);
  const days = T.dateRange(from, to).reverse().map((d) => att.computeDay(e, d, recs));
  const totals = days.reduce((a, d) => ({ worked: a.worked + d.workedMin, late: a.late + (d.lateMin ? 1 : 0), absences: a.absences + (d.status === 'falta' ? 1 : 0), overtime: a.overtime + d.overtimeMin }), { worked: 0, late: 0, absences: 0, overtime: 0 });
  const { state } = att.stateOf(e.id, att.today());
  const week = T.dateRange(att.today(), T.addDays(att.today(), 6)).map((d) => { const s = att.scheduleFor(e, d); return { date: d, rest: s.rest, holiday: s.holiday, shift: s.shift && { name: s.shift.name, start: s.shift.start_time, end: s.shift.end_time, lunch_start: s.shift.lunch_start, lunch_minutes: s.shift.lunch_minutes, tolerance: s.shift.tolerance_min } }; });
  return {
    employee: { id: e.id, name: `${e.first_name} ${e.last_name}`, emp_no: e.emp_no, department: e.department, status: e.status },
    from, to, days, totals, state, suggested: att.suggestedKind(e), week,
    records: recs.slice(-50).reverse().map((r) => ({ id: r.id, date: r.local_date, time: r.local_time, kind: r.kind, method: r.method, status: r.status })),
    vacation: att.vacationBalance(e),
    webPunch: db.setting('web_punch_enabled', true) && db.setting('methods_enabled', {}).web !== false,
    geofence: !!db.setting('geofence_enabled', false),
    qr: db.one("SELECT id FROM credentials WHERE employee_id=? AND kind='qr' AND status='activa' ORDER BY issued_at DESC LIMIT 1", e.id)?.id ?? null,
  };
});

route('POST', '/api/attendance/punch', { perm: 'attendance.punch_self' }, (ctx) => {
  H.rateLimit('punch:' + ctx.user.id, 10, 60000);
  if (!db.setting('web_punch_enabled', true)) throw H.forbidden('El registro desde el portal web está deshabilitado. Use un checador autorizado.');
  const e = myEmployee(ctx);
  const kind = H.oneOf(ctx.body.kind, KINDS, { name: 'Tipo de movimiento', required: true });
  const web = db.one("SELECT id FROM devices WHERE kind='web' LIMIT 1");
  return att.punch({ emp: e, kind, method: 'web', deviceId: web?.id ?? null, lat: ctx.body.lat ?? null, lng: ctx.body.lng ?? null, user: ctx.user, ip: ctx.ip });
});

// ---------- API para dispositivos (kioscos, lectores, controladores) ----------
function photoData(name) {
  if (!name) return null;
  const p = path.join(config.uploadsDir, name);
  if (!fs.existsSync(p)) return null;
  const ext = path.extname(name).slice(1);
  return `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${fs.readFileSync(p).toString('base64')}`;
}
function deviceIdentify(ctx) {
  const b = ctx.body;
  const method = H.oneOf(b.method, ['qr', 'nip', 'rfid', 'biometrico'], { name: 'Método', required: true });
  const methods = db.setting('methods_enabled', {});
  if (methods[method] === false) throw H.forbidden('Método de identificación deshabilitado');
  if (method === 'nip') { H.rateLimit('nip-dev:' + ctx.device.id, 20, 60000); H.rateLimit('nip-emp:' + b.empNo, 6, 5 * 60000); }
  const ident = access.identify({ method, identifier: b.identifier, empNo: b.empNo, pin: b.pin });
  if (ident.type !== 'empleado') {
    audit.log({ user: { device: ctx.device.id }, action: 'checador.identificacion_fallida', changes: { metodo: method, motivo: ident.reason }, ip: ctx.ip });
    throw new H.HttpError(404, ident.reason || 'No identificado');
  }
  const c = ident.credential;
  if (c && c.status !== 'activa') throw H.forbidden(`Credencial ${c.status}`);
  if (c && c.expires_at && c.expires_at < new Date().toISOString()) throw H.forbidden('Credencial vencida');
  if (ident.consentMissing) throw H.forbidden('Sin consentimiento registrado para datos biométricos');
  return { emp: ident.employee, method };
}

route('GET', '/api/device/me', { auth: 'device' }, (ctx) => ({
  device: { id: ctx.device.id, name: ctx.device.name, kind: ctx.device.kind, allow_attendance: !!ctx.device.allow_attendance, zone_id: ctx.device.zone_id, direction: ctx.device.direction },
  company: db.setting('company_name'), logo: db.setting('company_logo'), methods: db.setting('methods_enabled', {}), time: new Date().toISOString(), timezone: att.tz(),
}));

route('POST', '/api/device/identify', { auth: 'device' }, (ctx) => {
  if (!ctx.device.allow_attendance) throw H.forbidden('Este dispositivo no está autorizado para el reloj checador');
  const { emp } = deviceIdentify(ctx);
  if (emp.status !== 'activo') throw H.forbidden(`Empleado ${emp.status}`);
  const { state, recs } = att.stateOf(emp.id, att.today());
  const sched = att.scheduleFor(emp, att.today());
  return {
    employee: { id: emp.id, name: `${emp.first_name} ${emp.last_name}`, emp_no: emp.emp_no, photo: photoData(emp.photo) },
    state, suggested: att.suggestedKind(emp), today: recs.map((r) => ({ kind: r.kind, time: r.local_time.slice(0, 5) })),
    shift: sched.shift ? { name: sched.shift.name, start: sched.shift.start_time, end: sched.shift.end_time } : null, rest: sched.rest, holiday: sched.holiday,
  };
});

route('POST', '/api/device/punch', { auth: 'device' }, (ctx) => {
  if (!ctx.device.allow_attendance) throw H.forbidden('Este dispositivo no está autorizado para el reloj checador');
  const { emp, method } = deviceIdentify(ctx);
  const kind = H.oneOf(ctx.body.kind, KINDS, { name: 'Tipo de movimiento', required: true });
  const out = att.punch({ emp, kind, method, deviceId: ctx.device.id, ip: ctx.ip });
  // Si el kiosco está en la zona perimetral, el checado también cuenta como evento de acceso
  if (ctx.device.zone_id && (att.IN_KINDS.has(kind) || att.OUT_KINDS.has(kind))) {
    const z = db.one('SELECT * FROM zones WHERE id=?', ctx.device.zone_id);
    if (z?.is_perimeter) db.run(`INSERT INTO access_events(ts,zone_id,device_id,subject_type,employee_id,direction,method,result) VALUES (?,?,?,'empleado',?,?,?,'permitido')`,
      out.record.ts, z.id, ctx.device.id, emp.id, att.IN_KINDS.has(kind) ? 'entrada' : 'salida', method);
    rt.broadcast('access', {}, ['access.view', 'dashboard.view']);
  }
  return { ...out, employee: { ...out.employee, photo: undefined }, time: out.record.local_time };
});

route('POST', '/api/device/access', { auth: 'device' }, (ctx) => {
  const b = ctx.body;
  const method = H.oneOf(b.method, ['qr', 'nip', 'rfid', 'biometrico'], { name: 'Método', required: true });
  if (method === 'nip') H.rateLimit('nip-dev:' + ctx.device.id, 20, 60000);
  const zoneId = ctx.device.zone_id || H.int(b.zone_id, { name: 'Zona', required: true });
  let direction = ctx.device.direction === 'ambos' ? (H.oneOf(b.direction, ['entrada', 'salida'], { name: 'Dirección' }) || 'entrada') : ctx.device.direction;
  const r = access.attempt({ method, identifier: b.identifier, empNo: b.empNo, pin: b.pin, zoneId, direction, deviceId: ctx.device.id, ip: ctx.ip });
  // Respuesta mínima para el controlador: no revelar datos personales al hardware
  return { granted: r.granted, reason: r.reason, event_id: r.eventId, open_ms: r.granted ? Number(db.setting('door_open_ms', 3000)) : 0, display_name: r.granted ? r.subject.name : null };
});

route('POST', '/api/device/heartbeat', { auth: 'device' }, () => ({ ok: true, time: new Date().toISOString() }));

module.exports = { myEmployee };
