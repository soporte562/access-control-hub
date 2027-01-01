'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const audit = require('../lib/audit');
const att = require('../lib/attendance');
const rt = require('../lib/realtime');
const T = require('../lib/time');
const { route } = H;

// ---------- Turnos ----------
route('GET', '/api/shifts', { perm: ['schedules.view', 'schedules.manage', 'employees.view'] }, () => ({
  shifts: db.all(`SELECT s.*, (SELECT COUNT(*) FROM schedule_assignments a WHERE a.shift_id=s.id AND (a.end_date IS NULL OR a.end_date>=date('now'))) assignments
    FROM shifts s ORDER BY s.active DESC, s.start_time`),
}));
function shiftBody(b) {
  const s = {
    name: H.str(b.name, { name: 'Nombre', required: true, max: 60 }),
    start_time: b.start_time, end_time: b.end_time,
    tolerance_min: H.int(b.tolerance_min ?? db.setting('default_tolerance_min', 10), { name: 'Tolerancia', min: 0, max: 120 }),
    lunch_start: b.lunch_start || null, lunch_minutes: H.int(b.lunch_minutes ?? 0, { name: 'Minutos de comida', min: 0, max: 180 }),
    days: H.str(b.days || '1111100', { name: 'Días laborables', pattern: /^[01]{7}$/ }),
    overtime_after_min: H.int(b.overtime_after_min ?? 15, { name: 'Horas extra a partir de', min: 0, max: 240 }),
    color: H.str(b.color, { name: 'Color', max: 9, pattern: /^#[0-9a-f]{6}$/i }), active: b.active === false ? 0 : 1,
  };
  if (!T.isHM(s.start_time) || !T.isHM(s.end_time) || s.start_time === s.end_time) throw H.bad('Horario de entrada/salida no válido');
  if (s.lunch_start && !T.isHM(s.lunch_start)) throw H.bad('Hora de comida no válida');
  if (!s.days.includes('1')) throw H.bad('Seleccione al menos un día laborable');
  return s;
}
route('POST', '/api/shifts', { perm: 'schedules.manage' }, (ctx) => {
  const s = shiftBody(ctx.body);
  const r = db.run('INSERT INTO shifts(name,start_time,end_time,tolerance_min,lunch_start,lunch_minutes,days,overtime_after_min,color,active) VALUES (?,?,?,?,?,?,?,?,?,?)',
    s.name, s.start_time, s.end_time, s.tolerance_min, s.lunch_start, s.lunch_minutes, s.days, s.overtime_after_min, s.color, s.active);
  audit.log({ user: ctx.user, action: 'turno.crear', entity: 'shifts', entityId: Number(r.lastInsertRowid), changes: s, ip: ctx.ip });
  return { id: Number(r.lastInsertRowid) };
});
route('PUT', '/api/shifts/:id', { perm: 'schedules.manage' }, (ctx) => {
  const before = db.one('SELECT * FROM shifts WHERE id=?', Number(ctx.params.id));
  if (!before) throw H.notFound();
  const s = shiftBody(ctx.body);
  db.run('UPDATE shifts SET name=?, start_time=?, end_time=?, tolerance_min=?, lunch_start=?, lunch_minutes=?, days=?, overtime_after_min=?, color=?, active=? WHERE id=?',
    s.name, s.start_time, s.end_time, s.tolerance_min, s.lunch_start, s.lunch_minutes, s.days, s.overtime_after_min, s.color, s.active, before.id);
  audit.log({ user: ctx.user, action: 'turno.editar', entity: 'shifts', entityId: before.id, changes: audit.diff(before, s), ip: ctx.ip });
  rt.broadcast('schedules');
  return { ok: true };
});

route('DELETE', '/api/shifts/:id', { perm: 'schedules.manage' }, (ctx) => {
  const s = db.one('SELECT * FROM shifts WHERE id=?', Number(ctx.params.id)); if (!s) throw H.notFound();
  const rot = db.all("SELECT id, rotation FROM schedule_assignments WHERE rotation IS NOT NULL").filter((a) => { try { return JSON.parse(a.rotation).map(Number).includes(s.id); } catch { return false; } });
  if (rot.length) throw H.bad(`Este turno forma parte de ${rot.length} rotación(es). Elimine o cambie esas asignaciones primero (Horarios y turnos › Asignaciones).`);
  const n = db.one('SELECT COUNT(*) c FROM schedule_assignments WHERE shift_id=?', s.id).c;
  db.run('DELETE FROM shifts WHERE id=?', s.id); // asignaciones directas se eliminan; departamentos y jornadas especiales quedan sin turno
  audit.log({ user: ctx.user, action: 'turno.eliminar', entity: 'shifts', entityId: s.id, changes: { name: s.name, asignaciones_eliminadas: n }, ip: ctx.ip });
  rt.broadcast('schedules');
  return { ok: true, assignments: n };
});

// ---------- Asignaciones (individual, por departamento, rotativas) ----------
route('GET', '/api/schedule-assignments', { perm: ['schedules.view', 'schedules.manage'] }, () => ({
  assignments: db.all(`SELECT a.*, s.name shift, e.first_name || ' ' || e.last_name employee, e.emp_no, d.name department
    FROM schedule_assignments a LEFT JOIN shifts s ON s.id=a.shift_id LEFT JOIN employees e ON e.id=a.employee_id LEFT JOIN departments d ON d.id=a.department_id
    ORDER BY (a.end_date IS NULL OR a.end_date >= date('now')) DESC, a.start_date DESC`).map((a) => {
    if (a.rotation) { try { a.rotation_names = JSON.parse(a.rotation).map((id) => db.one('SELECT name FROM shifts WHERE id=?', id)?.name || '?'); } catch {} }
    return a;
  }),
}));
route('POST', '/api/schedule-assignments', { perm: 'schedules.manage' }, (ctx) => {
  const b = ctx.body;
  const employee_id = H.int(b.employee_id, { name: 'Empleado' });
  const department_id = H.int(b.department_id, { name: 'Departamento' });
  if (!employee_id === !department_id) throw H.bad('Asigne el horario a un empleado o a un departamento');
  const start = b.start_date, end = b.end_date || null;
  if (!T.isDate(start) || (end && (!T.isDate(end) || end < start))) throw H.bad('Vigencia no válida');
  let shift_id = null, rotation = null;
  if (Array.isArray(b.rotation) && b.rotation.length) {
    const ids = b.rotation.map(Number);
    if (ids.length < 2) throw H.bad('Una rotación requiere al menos dos turnos');
    for (const id of ids) if (!db.one('SELECT 1 FROM shifts WHERE id=?', id)) throw H.bad('Turno inexistente en la rotación');
    rotation = JSON.stringify(ids);
  } else {
    shift_id = H.int(b.shift_id, { name: 'Turno', required: true });
    if (!db.one('SELECT 1 FROM shifts WHERE id=?', shift_id)) throw H.bad('Turno inexistente');
  }
  const rotation_days = H.int(b.rotation_days ?? 7, { name: 'Días por rotación', min: 1, max: 60 });
  const r = db.tx(() => {
    // Cerrar la asignación vigente previa del mismo destinatario
    db.run(`UPDATE schedule_assignments SET end_date=? WHERE ${employee_id ? 'employee_id' : 'department_id'}=? AND start_date<? AND (end_date IS NULL OR end_date>=?)`,
      T.addDays(start, -1), employee_id || department_id, start, start);
    return db.run('INSERT INTO schedule_assignments(employee_id,department_id,shift_id,rotation,rotation_days,start_date,end_date) VALUES (?,?,?,?,?,?,?)', employee_id, department_id, shift_id, rotation, rotation_days, start, end);
  });
  audit.log({ user: ctx.user, action: 'horario.asignar', entity: 'schedule_assignments', entityId: Number(r.lastInsertRowid), changes: { employee_id, department_id, shift_id, rotation, rotation_days, start, end }, ip: ctx.ip });
  rt.broadcast('schedules');
  return { id: Number(r.lastInsertRowid) };
});
route('DELETE', '/api/schedule-assignments/:id', { perm: 'schedules.manage' }, (ctx) => {
  const a = db.one('SELECT * FROM schedule_assignments WHERE id=?', Number(ctx.params.id));
  if (!a) throw H.notFound();
  db.run('DELETE FROM schedule_assignments WHERE id=?', a.id);
  audit.log({ user: ctx.user, action: 'horario.eliminar_asignacion', entity: 'schedule_assignments', entityId: a.id, changes: a, ip: ctx.ip });
  rt.broadcast('schedules');
  return { ok: true };
});

// Calendario: turno efectivo por empleado y día
route('GET', '/api/schedules/calendar', { perm: ['schedules.view', 'schedules.manage'] }, (ctx) => {
  const from = T.isDate(ctx.query.from) ? ctx.query.from : att.today();
  const to = T.isDate(ctx.query.to) ? ctx.query.to : T.addDays(from, 6);
  if (T.daysBetween(from, to) > 31) throw H.bad('Máximo 31 días');
  const dates = T.dateRange(from, to);
  const emps = db.all(`SELECT e.*, d.name department FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.status='activo'
    ${ctx.query.department_id ? 'AND e.department_id=?' : ''} ORDER BY d.name, e.last_name`, ...(ctx.query.department_id ? [Number(ctx.query.department_id)] : []));
  return {
    dates,
    rows: emps.map((e) => ({
      id: e.id, name: `${e.first_name} ${e.last_name}`, emp_no: e.emp_no, department: e.department,
      days: dates.map((d) => { const s = att.scheduleFor(e, d); return { rest: s.rest, holiday: s.holiday, source: s.source, shift: s.shift ? { id: s.shift.id, name: s.shift.name, start: s.shift.start_time, end: s.shift.end_time, color: s.shift.color } : null }; }),
    })),
  };
});

// ---------- Días festivos y jornadas especiales ----------
route('GET', '/api/holidays', { perm: ['schedules.view', 'schedules.manage', 'settings.view'] }, (ctx) => {
  const year = /^\d{4}$/.test(ctx.query.year || '') ? ctx.query.year : att.today().slice(0, 4);
  return { holidays: db.all(`SELECT h.*, s.name shift, d.name department FROM holidays h LEFT JOIN shifts s ON s.id=h.shift_id LEFT JOIN departments d ON d.id=h.department_id
    WHERE h.date LIKE ? ORDER BY h.date`, year + '%') };
});
route('POST', '/api/holidays', { perm: 'schedules.manage' }, (ctx) => {
  const b = ctx.body;
  if (!T.isDate(b.date)) throw H.bad('Fecha no válida');
  const name = H.str(b.name, { name: 'Nombre', required: true, max: 100 });
  const kind = H.oneOf(b.kind || 'festivo', ['festivo', 'especial'], { name: 'Tipo' });
  const shift_id = kind === 'especial' ? H.int(b.shift_id, { name: 'Turno de la jornada especial', required: true }) : null;
  const department_id = H.int(b.department_id, { name: 'Departamento' });
  const r = db.run('INSERT INTO holidays(date,name,kind,shift_id,department_id) VALUES (?,?,?,?,?)', b.date, name, kind, shift_id, department_id);
  audit.log({ user: ctx.user, action: 'festivo.crear', entity: 'holidays', entityId: Number(r.lastInsertRowid), changes: { fecha: b.date, name, kind, shift_id, department_id }, ip: ctx.ip });
  return { id: Number(r.lastInsertRowid) };
});
route('DELETE', '/api/holidays/:id', { perm: 'schedules.manage' }, (ctx) => {
  const h = db.one('SELECT * FROM holidays WHERE id=?', Number(ctx.params.id));
  if (!h) throw H.notFound();
  db.run('DELETE FROM holidays WHERE id=?', h.id);
  audit.log({ user: ctx.user, action: 'festivo.eliminar', entity: 'holidays', entityId: h.id, changes: h, ip: ctx.ip });
  return { ok: true };
});
