'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const att = require('../lib/attendance');
const access = require('../lib/access');
const T = require('../lib/time');
const { route } = H;

let cache = { at: 0, key: '', data: null };

function dayStats(emps, date, recsByEmp) {
  const s = { expected: 0, present: 0, late: 0, absent: 0, leave: 0, incomplete: 0, byDept: {} };
  for (const e of emps) {
    if (e.hire_date && e.hire_date > date) continue;
    const d = att.computeDay(e, date, recsByEmp.get(e.id) || []);
    const dep = e.department || 'Sin departamento';
    const bd = s.byDept[dep] || (s.byDept[dep] = { expected: 0, present: 0, late: 0, absent: 0 });
    if (d.rest || !d.shift) { if (d.punches) s.present++; continue; }
    if (d.status === 'justificado') { s.leave++; continue; }
    s.expected++; bd.expected++;
    if (d.punches) { s.present++; bd.present++; }
    if (d.lateMin) { s.late++; bd.late++; }
    if (d.incomplete) s.incomplete++;
    if (d.status === 'falta') { s.absent++; bd.absent++; }
  }
  return s;
}

function build() {
  const today = att.today();
  const tz = att.tz();
  const emps = db.all("SELECT e.*, d.name department FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.status='activo'");
  const from30 = T.addDays(today, -29);
  const recs = db.all(`SELECT r.* FROM attendance_records r WHERE r.local_date BETWEEN ? AND ?
    AND NOT EXISTS (SELECT 1 FROM attendance_adjustments a WHERE a.action='anular' AND a.record_id=r.id) ORDER BY r.ts`, from30, today);
  const byEmp = new Map();
  for (const r of recs) { if (!byEmp.has(r.employee_id)) byEmp.set(r.employee_id, []); byEmp.get(r.employee_id).push(r); }

  // Hoy: "ausentes" son quienes debían haber llegado (inicio + tolerancia ya pasó) y no han registrado
  const nowMin = T.toMin(T.local(new Date(), tz).hm);
  let present = 0, late = 0, absent = 0, expected = 0, pendingArrival = 0, onLeave = 0;
  for (const e of emps) {
    const d = att.computeDay(e, today, byEmp.get(e.id) || []);
    if (d.rest || !d.shift) { if (d.punches) present++; continue; }
    if (d.status === 'justificado') { onLeave++; continue; }
    expected++;
    if (d.punches) present++;
    if (d.lateMin) late++;
    if (!d.punches) { const due = T.toMin(d.shift.start) + 15; if (nowMin >= due) absent++; else pendingArrival++; }
  }
  const pres = access.presence();
  const visitorsToday = db.one('SELECT COUNT(*) c FROM visitors WHERE visit_date=? AND status NOT IN (\'cancelado\',\'rechazado\')', today).c;
  const pendingInc = db.one("SELECT COUNT(*) c FROM incidents WHERE status='pendiente'").c;

  // Series de 30 días
  // Solo desde que el sistema tiene registros (evita contar como ausencias los días previos a la puesta en marcha)
  const firstRec = db.one('SELECT MIN(local_date) d FROM attendance_records')?.d || today;
  const days = T.dateRange(from30 > firstRec ? from30 : firstRec, today);
  const series = days.map((d) => ({ date: d, ...dayStats(emps, d, byEmp) }));
  const weekly = T.dateRange(T.addDays(today, -6), today).map((d) => series.find((s) => s.date === d) || { date: d, present: 0, late: 0, absent: 0 }).map((s) => ({ date: s.date, presentes: s.present, retardos: s.late, faltas: s.date === today ? absent : s.absent }));
  const monthly = series.filter((s) => s.expected > 0).map((s) => ({ date: s.date, pct: Math.round((Math.min(s.present, s.expected) / s.expected) * 1000) / 10 }));

  const deptAgg = {};
  for (const s of series) for (const [dep, v] of Object.entries(s.byDept)) {
    const a = deptAgg[dep] || (deptAgg[dep] = { expected: 0, present: 0, late: 0, absent: 0 });
    a.expected += v.expected; a.present += v.present; a.late += v.late; a.absent += v.absent;
  }
  const departments = Object.entries(deptAgg).filter(([, v]) => v.expected).map(([name, v]) => ({
    name, retardos: v.late, faltas: v.absent,
    asistencia: Math.round((Math.min(v.present, v.expected) / v.expected) * 1000) / 10,
    ausentismo: Math.round((v.absent / v.expected) * 1000) / 10,
  })).sort((a, b) => b.asistencia - a.asistencia);

  // Entradas y salidas por hora (hoy)
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, entradas: 0, salidas: 0 }));
  for (const r of byEmp.size ? recs.filter((r) => r.local_date === today) : []) {
    const h = Number(r.local_time.slice(0, 2));
    if (att.IN_KINDS.has(r.kind) || r.kind === 'regreso_comida') hours[h].entradas++; else hours[h].salidas++;
  }
  const dayStart = T.zoned(today, '00:00', tz).toISOString();
  for (const a of db.all("SELECT a.ts, a.direction FROM access_events a JOIN zones z ON z.id=a.zone_id WHERE z.is_perimeter=1 AND a.result='permitido' AND a.visitor_id IS NOT NULL AND a.ts>=?", dayStart)) {
    const h = Number(T.local(new Date(a.ts), tz).hm.slice(0, 2));
    if (a.direction === 'entrada') hours[h].entradas++; else hours[h].salidas++;
  }

  // Ausentismo mensual (últimos 6 meses) a partir de faltas registradas
  const absenteeism = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - i);
    const ym = d.toISOString().slice(0, 7);
    const f = db.one("SELECT COUNT(*) c FROM incidents WHERE kind='falta' AND status NOT IN ('justificada','rechazada','cancelada') AND date_from LIKE ?", ym + '%').c;
    const att_days = db.one('SELECT COUNT(DISTINCT employee_id || local_date) c FROM attendance_records WHERE local_date LIKE ?', ym + '%').c;
    absenteeism.push({ month: ym, faltas: f, tasa: att_days + f ? Math.round((f / (att_days + f)) * 1000) / 10 : 0 });
  }

  const activity = db.all(`SELECT * FROM (
      SELECT r.ts, 'asistencia' type, e.first_name || ' ' || e.last_name who, r.kind what, r.method detail, NULL result FROM attendance_records r JOIN employees e ON e.id=r.employee_id
      UNION ALL
      SELECT a.ts, 'acceso', COALESCE(e.first_name || ' ' || e.last_name, v.full_name, 'Desconocido'), a.direction || ' · ' || z.name, a.reason, a.result
        FROM access_events a LEFT JOIN employees e ON e.id=a.employee_id LEFT JOIN visitors v ON v.id=a.visitor_id LEFT JOIN zones z ON z.id=a.zone_id
      UNION ALL
      SELECT i.created_at, 'incidencia', e.first_name || ' ' || e.last_name, i.kind, i.status, NULL FROM incidents i JOIN employees e ON e.id=i.employee_id
      UNION ALL
      SELECT v.created_at, 'visitante', v.full_name, 'registro de visita', v.status, NULL FROM visitors v
    ) ORDER BY ts DESC LIMIT 15`);

  // Cumpleaños y aniversarios laborales de los próximos 30 días
  const celebrations = [];
  for (const e of emps) {
    for (const [kind, src] of [['cumpleanos', e.birth_date], ['aniversario', e.hire_date]]) {
      if (!src || !T.isDate(src)) continue;
      const md = src.slice(5);
      let next = `${today.slice(0, 4)}-${md}`;
      if (md === '02-29' && !T.isDate(next)) next = `${today.slice(0, 4)}-02-28`;
      if (next < today) { const y = Number(today.slice(0, 4)) + 1; next = `${y}-${md}`; if (!T.isDate(next)) next = `${y}-02-28`; }
      const inDays = T.daysBetween(today, next);
      const years = Number(next.slice(0, 4)) - Number(src.slice(0, 4));
      if (inDays > 30 || (kind === 'aniversario' && years < 1)) continue;
      celebrations.push({ kind, date: next, inDays, years, employee_id: e.id, name: `${e.first_name} ${e.last_name}`, department: e.department, photo: e.photo });
    }
  }
  celebrations.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name, 'es'));

  return {
    date: today, celebrations,
    cards: {
      total: emps.length, present, absent, late, inside: pres.total, insideEmployees: pres.employees.length, insideVisitors: pres.visitors.length,
      visitorsToday, pendingIncidents: pendingInc, expected, pendingArrival, onLeave,
      attendancePct: expected ? Math.round((Math.min(present, expected) / expected) * 1000) / 10 : null,
    },
    weekly, monthly, departments, hours, absenteeism, activity,
  };
}

route('GET', '/api/dashboard', { perm: 'dashboard.view' }, () => {
  const key = att.today();
  if (cache.data && cache.key === key && Date.now() - cache.at < 3000) return cache.data;
  const data = build();
  cache = { at: Date.now(), key, data };
  return data;
});

module.exports = { invalidate: () => { cache.at = 0; } };
