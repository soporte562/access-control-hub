'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const audit = require('../lib/audit');
const perms = require('../lib/permissions');
const att = require('../lib/attendance');
const access = require('../lib/access');
const T = require('../lib/time');
const X = require('../lib/export');
const { LABEL: INC_LABEL } = require('./incidents');
const { route } = H;

const hm = (min) => (min == null ? '' : `${Math.floor(min / 60)}:${String(Math.abs(min) % 60).padStart(2, '0')}`);
const hours = (min) => Math.round((min / 60) * 100) / 100;
const STATUS = { presente: 'Presente', retardo: 'Retardo', falta: 'Falta', incompleto: 'Incompleto', descanso: 'Descanso', festivo: 'Festivo', justificado: 'Justificado', sin_horario: 'Sin horario', sin_registro: 'Sin registro' };
const fmtTs = (iso) => { if (!iso) return ''; const l = T.local(new Date(iso), att.tz()); return `${l.date} ${l.time.slice(0, 5)}`; };

function employeesFor(f) {
  const where = ['1=1']; const p = [];
  if (f.employee_id) { where.push('e.id=?'); p.push(Number(f.employee_id)); }
  if (f.department_id) { where.push('e.department_id=?'); p.push(Number(f.department_id)); }
  if (f.position_id) { where.push('e.position_id=?'); p.push(Number(f.position_id)); }
  if (!f.include_inactive) { where.push("(e.status='activo' OR EXISTS (SELECT 1 FROM attendance_records r WHERE r.employee_id=e.id AND r.local_date BETWEEN ? AND ?))"); p.push(f.from, f.to); }
  return db.all(`SELECT e.*, d.name department, p.name position FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id
    WHERE ${where.join(' AND ')} ORDER BY d.name, e.last_name`, ...p);
}

// Itera día por empleado aplicando filtro de turno
function eachDay(f, fn) {
  for (const e of employeesFor(f)) {
    const recs = att.validRecords(e.id, f.from, f.to);
    for (const d of T.dateRange(f.from, f.to)) {
      if (e.hire_date && d < e.hire_date) continue;
      const day = att.computeDay(e, d, recs);
      if (f.shift_id && day.shift?.id !== Number(f.shift_id)) continue;
      fn(e, day);
    }
  }
}
const base = (e) => ({ emp_no: e.emp_no, employee: `${e.first_name} ${e.last_name}`, department: e.department || '', position: e.position || '' });
const EMP_COLS = [{ key: 'emp_no', label: 'No.' }, { key: 'employee', label: 'Empleado' }, { key: 'department', label: 'Departamento' }];

function summary(f) {
  const rows = new Map();
  eachDay(f, (e, d) => {
    if (!rows.has(e.id)) rows.set(e.id, { ...base(e), expected: 0, attended: 0, late: 0, absences: 0, justified: 0, incomplete: 0, worked: 0, scheduled: 0, overtime: 0 });
    const r = rows.get(e.id);
    if (!d.rest && d.shift && d.status !== 'justificado' && d.status !== 'sin_registro') r.expected++;
    if (d.punches) r.attended++;
    if (d.lateMin) r.late++;
    if (d.status === 'falta') r.absences++;
    if (d.status === 'justificado') r.justified++;
    if (d.incomplete) r.incomplete++;
    r.worked += d.workedMin; r.scheduled += d.rest ? 0 : d.scheduledMin; r.overtime += d.overtimeMin;
  });
  return [...rows.values()].map((r) => ({ ...r, pct: r.expected ? Math.round((Math.min(r.attended, r.expected) / r.expected) * 1000) / 10 : '', worked_h: hours(r.worked), scheduled_h: hours(r.scheduled), overtime_h: hours(r.overtime) }));
}
const SUMMARY_COLS = [...EMP_COLS, { key: 'expected', label: 'Días laborables' }, { key: 'attended', label: 'Asistencias' }, { key: 'late', label: 'Retardos' },
  { key: 'absences', label: 'Faltas' }, { key: 'justified', label: 'Justificados' }, { key: 'incomplete', label: 'Incompletos' }, { key: 'worked_h', label: 'Horas trabajadas' },
  { key: 'overtime_h', label: 'Horas extra' }, { key: 'pct', label: '% asistencia' }];

const REPORTS = {
  diario: {
    title: 'Reporte diario de asistencia', perm: 'attendance.view_all', single: true,
    columns: [...EMP_COLS, { key: 'shift', label: 'Turno' }, { key: 'first_in', label: 'Entrada' }, { key: 'last_out', label: 'Salida' }, { key: 'worked', label: 'Horas' }, { key: 'late', label: 'Retardo (min)' }, { key: 'status', label: 'Estado' }, { key: 'notes', label: 'Observaciones' }],
    build(f) { const out = []; eachDay(f, (e, d) => out.push({ ...base(e), shift: d.shift ? `${d.shift.start}-${d.shift.end}` : d.rest ? 'Descanso' : '—', first_in: d.firstIn?.slice(0, 5) || '', last_out: d.lastOut?.slice(0, 5) || '', worked: hm(d.workedMin), late: d.lateMin || '', status: STATUS[d.status] || d.status, notes: [d.holiday, d.leave, ...d.problems].filter(Boolean).join('; ') })); return out; },
  },
  semanal: { title: 'Reporte semanal de asistencia', perm: 'attendance.view_all', defaultDays: 7, columns: SUMMARY_COLS, build: summary },
  mensual: { title: 'Reporte mensual de asistencia', perm: 'attendance.view_all', defaultDays: 30, columns: SUMMARY_COLS, build: summary },
  retardos: {
    title: 'Reporte de retardos', perm: 'attendance.view_all',
    columns: [{ key: 'date', label: 'Fecha' }, ...EMP_COLS, { key: 'shift_start', label: 'Hora de entrada programada' }, { key: 'first_in', label: 'Llegada' }, { key: 'late', label: 'Minutos de retardo' }, { key: 'incident', label: 'Estado de la incidencia' }],
    build(f) { const out = []; eachDay(f, (e, d) => { if (!d.lateMin) return; const inc = db.one("SELECT status FROM incidents WHERE employee_id=? AND kind='retardo' AND date_from=?", e.id, d.date); out.push({ date: d.date, ...base(e), shift_start: d.shift?.start, first_in: d.firstIn?.slice(0, 5), late: d.lateMin, incident: inc?.status || '' }); }); return out; },
  },
  faltas: {
    title: 'Reporte de faltas', perm: 'attendance.view_all',
    columns: [{ key: 'date', label: 'Fecha' }, ...EMP_COLS, { key: 'shift', label: 'Turno' }, { key: 'incident', label: 'Estado de la incidencia' }, { key: 'note', label: 'Resolución' }],
    build(f) { const out = []; eachDay(f, (e, d) => { if (d.status !== 'falta') return; const inc = db.one("SELECT status, resolution_note FROM incidents WHERE employee_id=? AND kind='falta' AND date_from=?", e.id, d.date); out.push({ date: d.date, ...base(e), shift: d.shift ? `${d.shift.start}-${d.shift.end}` : '', incident: inc?.status || 'sin procesar', note: inc?.resolution_note || '' }); }); return out; },
  },
  horas: {
    title: 'Reporte de horas trabajadas', perm: 'attendance.view_all',
    columns: [{ key: 'date', label: 'Fecha' }, ...EMP_COLS, { key: 'first_in', label: 'Entrada' }, { key: 'last_out', label: 'Salida' }, { key: 'lunch', label: 'Comida (min)' }, { key: 'scheduled', label: 'Horas programadas' }, { key: 'worked', label: 'Horas trabajadas' }, { key: 'diff', label: 'Diferencia' }],
    build(f) { const out = []; eachDay(f, (e, d) => { if (!d.punches) return; out.push({ date: d.date, ...base(e), first_in: d.firstIn?.slice(0, 5) || '', last_out: d.lastOut?.slice(0, 5) || '', lunch: d.lunchMin || '', scheduled: hours(d.rest ? 0 : d.scheduledMin), worked: hours(d.workedMin), diff: hours(d.workedMin - (d.rest ? 0 : d.scheduledMin)) }); }); return out; },
  },
  extra: {
    title: 'Reporte de horas extra', perm: 'attendance.view_all',
    columns: [{ key: 'date', label: 'Fecha' }, ...EMP_COLS, { key: 'kind', label: 'Tipo de día' }, { key: 'scheduled', label: 'Horas programadas' }, { key: 'worked', label: 'Horas trabajadas' }, { key: 'overtime', label: 'Horas extra' }],
    build(f) { const out = []; eachDay(f, (e, d) => { if (!d.overtimeMin) return; out.push({ date: d.date, ...base(e), kind: d.holiday ? 'Festivo' : d.rest ? 'Descanso' : 'Laborable', scheduled: hours(d.rest ? 0 : d.scheduledMin), worked: hours(d.workedMin), overtime: hours(d.overtimeMin) }); }); return out; },
  },
  visitantes: {
    title: 'Reporte de visitantes', perm: 'visitors.view',
    columns: [{ key: 'visit_date', label: 'Fecha' }, { key: 'full_name', label: 'Visitante' }, { key: 'company', label: 'Empresa' }, { key: 'kind', label: 'Tipo' }, { key: 'host', label: 'Anfitrión' }, { key: 'reason', label: 'Motivo' }, { key: 'plates', label: 'Placas' }, { key: 'check_in', label: 'Entrada' }, { key: 'check_out', label: 'Salida' }, { key: 'status', label: 'Estado' }],
    build(f) {
      return db.all(`SELECT v.*, e.first_name || ' ' || e.last_name host FROM visitors v LEFT JOIN employees e ON e.id=v.host_employee_id
        WHERE v.visit_date BETWEEN ? AND ? ${f.department_id ? 'AND e.department_id=?' : ''} ${f.employee_id ? 'AND v.host_employee_id=?' : ''} ORDER BY v.valid_from`,
      f.from, f.to, ...(f.department_id ? [Number(f.department_id)] : []), ...(f.employee_id ? [Number(f.employee_id)] : []))
        .map((v) => ({ ...v, check_in: fmtTs(v.check_in_at), check_out: fmtTs(v.check_out_at) }));
    },
  },
  accesos: {
    title: 'Reporte de accesos', perm: 'access.view',
    columns: [{ key: 'when', label: 'Fecha y hora' }, { key: 'zone', label: 'Zona' }, { key: 'subject', label: 'Persona' }, { key: 'subject_type', label: 'Tipo' }, { key: 'direction', label: 'Dirección' }, { key: 'method', label: 'Método' }, { key: 'device', label: 'Dispositivo' }, { key: 'result', label: 'Resultado' }, { key: 'reason', label: 'Motivo' }],
    build(f) {
      const tz = att.tz(); const where = ['a.ts>=? AND a.ts<?']; const p = [T.zoned(f.from, '00:00', tz).toISOString(), T.zoned(T.addDays(f.to, 1), '00:00', tz).toISOString()];
      if (f.employee_id) { where.push('a.employee_id=?'); p.push(Number(f.employee_id)); }
      if (f.department_id) { where.push('e.department_id=?'); p.push(Number(f.department_id)); }
      if (f.movement) { where.push('a.direction=?'); p.push(f.movement); }
      if (f.zone_id) { where.push('a.zone_id=?'); p.push(Number(f.zone_id)); }
      if (f.result) { where.push('a.result=?'); p.push(f.result); }
      return db.all(`SELECT a.*, z.name zone, dv.name device, COALESCE(e.first_name || ' ' || e.last_name, v.full_name, 'Desconocido') subject FROM access_events a
        LEFT JOIN zones z ON z.id=a.zone_id LEFT JOIN devices dv ON dv.id=a.device_id LEFT JOIN employees e ON e.id=a.employee_id LEFT JOIN visitors v ON v.id=a.visitor_id
        WHERE ${where.join(' AND ')} ORDER BY a.ts`, ...p).map((a) => ({ ...a, when: fmtTs(a.ts), reason: a.reason || '' }));
    },
  },
  incidencias: {
    title: 'Reporte de incidencias', perm: 'incidents.view_all',
    columns: [{ key: 'date_from', label: 'Desde' }, { key: 'date_to', label: 'Hasta' }, ...EMP_COLS, { key: 'kind_label', label: 'Tipo' }, { key: 'days', label: 'Días' }, { key: 'minutes', label: 'Minutos' }, { key: 'source', label: 'Origen' }, { key: 'status', label: 'Estado' }, { key: 'resolved_by_name', label: 'Resolvió' }, { key: 'resolution_note', label: 'Comentario' }],
    build(f) {
      const where = ['i.date_to>=? AND i.date_from<=?']; const p = [f.from, f.to];
      if (f.employee_id) { where.push('i.employee_id=?'); p.push(Number(f.employee_id)); }
      if (f.department_id) { where.push('e.department_id=?'); p.push(Number(f.department_id)); }
      if (f.position_id) { where.push('e.position_id=?'); p.push(Number(f.position_id)); }
      if (f.incident_kind) { where.push('i.kind=?'); p.push(f.incident_kind); }
      return db.all(`SELECT i.*, e.emp_no, e.first_name || ' ' || e.last_name employee, d.name department, u.name resolved_by_name FROM incidents i JOIN employees e ON e.id=i.employee_id
        LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN users u ON u.id=i.resolved_by WHERE ${where.join(' AND ')} ORDER BY i.date_from`, ...p)
        .map((i) => ({ ...i, kind_label: INC_LABEL[i.kind], department: i.department || '', resolution_note: i.resolution_note || '' }));
    },
  },
  dentro: {
    title: 'Personas dentro de las instalaciones', perm: 'access.view', noRange: true,
    columns: [{ key: 'type', label: 'Tipo' }, { key: 'name', label: 'Nombre' }, { key: 'detail', label: 'Departamento / Empresa' }, { key: 'host', label: 'Anfitrión' }, { key: 'since', label: 'Desde' }],
    build() {
      const p = access.presence();
      return [...p.employees.map((e) => ({ type: 'Empleado', name: e.name, detail: e.department || '', host: '', since: fmtTs(e.since) })),
        ...p.visitors.map((v) => ({ type: 'Visitante', name: v.name, detail: v.company || '', host: v.host || '', since: fmtTs(v.since) }))];
    },
  },
};

route('GET', '/api/reports', { perm: 'reports.view' }, (ctx) => ({
  reports: Object.entries(REPORTS).map(([id, r]) => ({ id, title: r.title, available: perms.can(ctx.user, r.perm), single: !!r.single, noRange: !!r.noRange, defaultDays: r.defaultDays || 7 })),
}));

route('GET', '/api/reports/:type', { perm: 'reports.view' }, (ctx) => {
  const rep = REPORTS[ctx.params.type];
  if (!rep) throw H.notFound('Reporte no encontrado');
  if (!perms.can(ctx.user, rep.perm)) throw H.forbidden();
  const q = ctx.query;
  const today = att.today();
  const f = { ...q };
  f.to = T.isDate(q.to) ? q.to : today;
  f.from = rep.single ? (T.isDate(q.from) ? q.from : f.to) : (T.isDate(q.from) ? q.from : T.addDays(f.to, -((rep.defaultDays || 7) - 1)));
  if (rep.single) f.to = f.from;
  if (f.from > f.to) throw H.bad('La fecha inicial debe ser anterior a la final');
  if (T.daysBetween(f.from, f.to) > 366) throw H.bad('El rango máximo es de un año');
  if (f.to > today && !['visitantes', 'incidencias'].includes(ctx.params.type)) f.to = today;
  let rows = rep.build(f);
  if (f.movement && ['diario', 'horas'].includes(ctx.params.type)) {
    // Filtrar por tipo de movimiento: solo empleados que tengan ese movimiento en el periodo
    const ids = new Set(db.all('SELECT DISTINCT e.emp_no FROM attendance_records r JOIN employees e ON e.id=r.employee_id WHERE r.kind=? AND r.local_date BETWEEN ? AND ?', f.movement, f.from, f.to).map((x) => x.emp_no));
    rows = rows.filter((r) => ids.has(r.emp_no));
  }
  const format = q.format || 'json';
  const subtitle = rep.noRange ? `Al ${fmtTs(new Date().toISOString())}` : f.from === f.to ? `Fecha: ${f.from}` : `Periodo: ${f.from} al ${f.to}`;
  if (format === 'json') return { title: rep.title, subtitle, from: f.from, to: f.to, columns: rep.columns, rows: rows.slice(0, 5000), total: rows.length };
  if (!perms.can(ctx.user, 'reports.export')) throw H.forbidden('No tiene permiso para exportar reportes');
  audit.log({ user: ctx.user, action: 'reporte.exportar', entity: 'reports', entityId: ctx.params.type, changes: { formato: format, desde: f.from, hasta: f.to, registros: rows.length }, ip: ctx.ip });
  const fname = `${ctx.params.type}_${f.from}${f.to !== f.from ? '_' + f.to : ''}`;
  if (format === 'csv') return H.file(ctx.res, X.toCSV(rep.columns, rows), 'text/csv; charset=utf-8', fname + '.csv');
  if (format === 'xlsx') return H.file(ctx.res, X.toXLSX(rep.columns, rows, { sheetName: rep.title.slice(0, 31), title: `${rep.title} — ${subtitle}` }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fname + '.xlsx');
  if (format === 'pdf') return H.file(ctx.res, X.toPDF(rep.columns, rows, { title: rep.title, subtitle, company: db.setting('company_name') }), 'application/pdf', fname + '.pdf');
  throw H.bad('Formato no soportado');
});

module.exports = { REPORTS };
