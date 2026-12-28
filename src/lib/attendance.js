'use strict';
const db = require('./db');
const T = require('./time');
const audit = require('./audit');
const rt = require('./realtime');
const { HttpError, bad } = require('./http');

const IN_KINDS = new Set(['entrada', 'inicio_turno']);
const OUT_KINDS = new Set(['salida', 'fin_turno']);
const KIND_LABEL = { entrada: 'Entrada', salida: 'Salida', salida_comida: 'Salida a comer', regreso_comida: 'Regreso de comida', inicio_turno: 'Inicio de turno', fin_turno: 'Fin de turno' };
const LEAVE_KINDS = ['vacaciones', 'incapacidad', 'permiso', 'fuera_oficina'];

const tz = () => db.setting('timezone', 'America/Mexico_City');
const today = () => T.local(new Date(), tz()).date;

// ---------- Horarios ----------
function shiftById(id) { return id ? db.one('SELECT * FROM shifts WHERE id=?', id) : null; }

function assignmentShift(a, date) {
  if (a.rotation) {
    let arr; try { arr = JSON.parse(a.rotation); } catch { arr = []; }
    if (!arr.length) return null;
    const idx = Math.floor(T.daysBetween(a.start_date, date) / Math.max(1, a.rotation_days)) % arr.length;
    return shiftById(arr[idx]);
  }
  return shiftById(a.shift_id);
}

/** Resuelve el horario efectivo de un empleado para una fecha local */
function scheduleFor(emp, date) {
  const hol = db.one(`SELECT * FROM holidays WHERE date=? AND (department_id IS NULL OR department_id=?)
    ORDER BY department_id IS NULL LIMIT 1`, date, emp.department_id ?? -1);
  if (hol && hol.kind === 'festivo') return { rest: true, holiday: hol.name, shift: null, source: 'festivo' };
  if (hol && hol.kind === 'especial' && hol.shift_id) return { rest: false, holiday: hol.name, shift: shiftById(hol.shift_id), source: 'jornada_especial' };

  let shift = null, source = null;
  const ind = db.one(`SELECT * FROM schedule_assignments WHERE employee_id=? AND start_date<=? AND (end_date IS NULL OR end_date>=?)
    ORDER BY start_date DESC, id DESC LIMIT 1`, emp.id, date, date);
  if (ind) { shift = assignmentShift(ind, date); source = ind.rotation ? 'rotativo' : 'individual'; }
  if (!shift && emp.department_id) {
    const dep = db.one(`SELECT * FROM schedule_assignments WHERE department_id=? AND start_date<=? AND (end_date IS NULL OR end_date>=?)
      ORDER BY start_date DESC, id DESC LIMIT 1`, emp.department_id, date, date);
    if (dep) { shift = assignmentShift(dep, date); source = 'departamento'; }
    if (!shift) {
      const d = db.one('SELECT default_shift_id FROM departments WHERE id=?', emp.department_id);
      if (d?.default_shift_id) { shift = shiftById(d.default_shift_id); source = 'departamento'; }
    }
  }
  if (!shift) return { rest: false, shift: null, source: 'sin_horario' };
  const rest = shift.days[T.dowOf(date)] !== '1';
  return { rest, shift, source, holiday: null };
}

function shiftMinutes(shift) {
  let len = T.toMin(shift.end_time) - T.toMin(shift.start_time);
  if (len <= 0) len += 1440;
  return len - (shift.lunch_minutes || 0);
}

// ---------- Registros ----------
function validRecords(employeeId, from, to) {
  return db.all(`SELECT r.* FROM attendance_records r
    WHERE r.employee_id=? AND r.local_date BETWEEN ? AND ?
      AND NOT EXISTS (SELECT 1 FROM attendance_adjustments a WHERE a.action='anular' AND a.record_id=r.id)
    ORDER BY r.ts`, employeeId, from, to);
}

function approvedLeave(employeeId, date) {
  return db.one(`SELECT * FROM incidents WHERE employee_id=? AND kind IN (${LEAVE_KINDS.map(() => '?').join(',')})
    AND status='aprobada' AND date_from<=? AND date_to>=? LIMIT 1`, employeeId, ...LEAVE_KINDS, date, date);
}

/** Calcula el resumen de un día: horas trabajadas, retardo, extra, incompleto, estado */
function computeDay(emp, date, records, sched = scheduleFor(emp, date), { isPast = date < today() } = {}) {
  const recs = records.filter((r) => r.local_date === date);
  const ms = (r) => Date.parse(r.ts);
  let start = null, worked = 0, onLunch = false, lunchOut = null, lunchMin = 0;
  const problems = [];
  let firstIn = null, lastOut = null;
  for (const r of recs) {
    if (IN_KINDS.has(r.kind)) { if (!firstIn) firstIn = r; if (start === null) start = ms(r); }
    else if (r.kind === 'salida_comida') { if (start !== null) { worked += ms(r) - start; start = null; } onLunch = true; lunchOut = ms(r); }
    else if (r.kind === 'regreso_comida') { if (!onLunch) problems.push('Regreso de comida sin salida'); else lunchMin += (ms(r) - lunchOut) / 60000; onLunch = false; start = ms(r); }
    else if (OUT_KINDS.has(r.kind)) { lastOut = r; if (start !== null) { worked += ms(r) - start; start = null; } else problems.push('Salida sin entrada'); }
  }
  const openAtEnd = start !== null || onLunch;
  if (openAtEnd && isPast) problems.push(onLunch ? 'Salida a comer sin regreso' : 'Entrada sin salida');
  if (openAtEnd && !isPast && start !== null) worked += Date.now() - start; // jornada en curso
  const workedMin = Math.max(0, Math.round(worked / 60000));

  const s = sched.shift;
  let lateMin = 0, earlyMin = 0, overtimeMin = 0, scheduledMin = 0;
  if (s && !sched.rest) {
    scheduledMin = shiftMinutes(s);
    if (firstIn) {
      const diff = T.toMin(firstIn.local_time.slice(0, 5)) - T.toMin(s.start_time);
      if (diff > (s.tolerance_min ?? 0) && diff < 720) lateMin = diff;
    }
    if (lastOut && !openAtEnd) {
      const end = T.zoned(date, s.end_time, tz());
      if (T.toMin(s.end_time) <= T.toMin(s.start_time)) end.setUTCDate(end.getUTCDate() + 1);
      const d = Math.round((end.getTime() - ms(lastOut)) / 60000);
      if (d > 0) earlyMin = d;
    }
    const extra = workedMin - scheduledMin;
    if (extra >= (s.overtime_after_min ?? 15) && !openAtEnd) overtimeMin = extra;
  } else if (sched.rest && workedMin > 0 && !openAtEnd) overtimeMin = workedMin; // trabajo en día de descanso

  const leave = approvedLeave(emp.id, date);
  let status;
  if (sched.holiday && sched.rest) status = recs.length ? 'presente' : 'festivo';
  else if (sched.rest) status = recs.length ? 'presente' : 'descanso';
  else if (!recs.length) status = leave ? 'justificado' : (!s ? 'sin_horario' : (isPast ? 'falta' : 'sin_registro'));
  else if (problems.length) status = 'incompleto';
  else if (lateMin) status = 'retardo';
  else status = 'presente';

  return {
    date, status, shift: s ? { id: s.id, name: s.name, start: s.start_time, end: s.end_time } : null,
    rest: sched.rest, holiday: sched.holiday || null, leave: leave ? leave.kind : null,
    firstIn: firstIn?.local_time || null, lastOut: lastOut?.local_time || null,
    workedMin, scheduledMin, lateMin, earlyMin, overtimeMin, lunchMin: Math.round(lunchMin),
    incomplete: problems.length > 0, problems, punches: recs.length, open: openAtEnd && !isPast,
  };
}

// ---------- Checado ----------
function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000, toR = (x) => (x * Math.PI) / 180;
  const a = Math.sin(toR(lat2 - lat1) / 2) ** 2 + Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(toR(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function stateOf(employeeId, date) {
  const recs = validRecords(employeeId, date, date);
  let state = 'fuera';
  for (const r of recs) {
    if (IN_KINDS.has(r.kind) || r.kind === 'regreso_comida') state = 'dentro';
    else if (r.kind === 'salida_comida') state = 'comida';
    else if (OUT_KINDS.has(r.kind)) state = 'fuera';
  }
  return { state, recs, last: recs[recs.length - 1] || null };
}

/** Día laboral al que pertenece un registro (turnos nocturnos que cruzan medianoche) */
function workDateFor(emp, now) {
  const l = T.local(now, tz());
  const prev = T.addDays(l.date, -1);
  const ps = scheduleFor(emp, prev);
  if (ps.shift && T.toMin(ps.shift.end_time) <= T.toMin(ps.shift.start_time)) {
    const st = stateOf(emp.id, prev);
    if (st.state !== 'fuera' && T.toMin(l.hm) < T.toMin(ps.shift.end_time) + 360) return { date: prev, time: l.time };
  }
  return { date: l.date, time: l.time };
}

function suggestedKind(emp) {
  const wd = workDateFor(emp, new Date());
  const { state, recs } = stateOf(emp.id, wd.date);
  const sched = scheduleFor(emp, wd.date);
  if (state === 'comida') return 'regreso_comida';
  if (state === 'dentro') {
    const hadLunch = recs.some((r) => r.kind === 'salida_comida');
    if (sched.shift?.lunch_start && !hadLunch) {
      const nowMin = T.toMin(T.local(new Date(), tz()).hm);
      const ls = T.toMin(sched.shift.lunch_start);
      if (nowMin >= ls - 30 && nowMin <= ls + 90) return 'salida_comida';
    }
    return 'salida';
  }
  return 'entrada';
}

/**
 * Registra un movimiento del reloj checador. La hora SIEMPRE es la del servidor.
 */
function punch({ emp, kind, method, deviceId = null, lat = null, lng = null, user = null, ip = null }) {
  if (!emp) throw new HttpError(404, 'Empleado no identificado');
  if (emp.status !== 'activo') throw new HttpError(403, `El empleado ${emp.emp_no} está ${emp.status}; no puede registrar asistencia`);
  if (!KIND_LABEL[kind]) throw bad('Tipo de movimiento no válido');
  const methods = db.setting('methods_enabled', {});
  if (methods[method] === false) throw new HttpError(403, 'Este método de identificación está deshabilitado');

  const now = new Date();
  const wd = workDateFor(emp, now);
  const { state, last } = stateOf(emp.id, wd.date);

  const minGap = Number(db.setting('min_minutes_between_punches', 1));
  if (last && last.kind === kind && now - Date.parse(last.ts) < minGap * 60000) throw new HttpError(409, `Movimiento duplicado: ya registró "${KIND_LABEL[kind]}" hace menos de ${minGap} min`);
  if (IN_KINDS.has(kind) && state !== 'fuera') throw new HttpError(409, 'Ya tiene una entrada abierta. Registre su salida primero.');
  if (kind === 'salida_comida' && state !== 'dentro') throw new HttpError(409, 'Para salir a comer primero debe registrar su entrada');
  if (kind === 'regreso_comida' && state !== 'comida') throw new HttpError(409, 'No hay una salida a comer abierta');
  if (OUT_KINDS.has(kind) && state === 'comida') throw new HttpError(409, 'Registre primero su regreso de comida');

  let locationOk = null, status = 'valido';
  if (method === 'web' && db.setting('geofence_enabled', false)) {
    const glat = db.setting('geofence_lat'), glng = db.setting('geofence_lng');
    if (lat == null || lng == null) throw new HttpError(403, 'Se requiere su ubicación para registrar asistencia desde el portal');
    const dist = haversine(Number(lat), Number(lng), Number(glat), Number(glng));
    locationOk = dist <= Number(db.setting('geofence_radius_m', 150)) ? 1 : 0;
    if (!locationOk) throw new HttpError(403, `Está fuera de la ubicación autorizada (a ${Math.round(dist)} m)`);
  }

  // Retardo: solo en la primera entrada del día laboral
  let lateMin = 0;
  const sched = scheduleFor(emp, wd.date);
  const firstOfDay = IN_KINDS.has(kind) && !validRecords(emp.id, wd.date, wd.date).some((r) => IN_KINDS.has(r.kind));
  if (firstOfDay && sched.shift && !sched.rest) {
    const diff = T.toMin(wd.time.slice(0, 5)) - T.toMin(sched.shift.start_time);
    if (diff > (sched.shift.tolerance_min ?? 0) && diff < 720) lateMin = diff;
  }

  const rec = db.tx(() => {
    const r = db.run(`INSERT INTO attendance_records(employee_id,ts,local_date,local_time,kind,device_id,method,latitude,longitude,location_ok,status,late_minutes,created_by,ip)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, emp.id, now.toISOString(), wd.date, wd.time, kind, deviceId, method,
      lat == null ? null : Number(lat), lng == null ? null : Number(lng), locationOk, status, lateMin, user?.id ?? null, ip);
    const id = Number(r.lastInsertRowid);
    if (lateMin) {
      db.run(`INSERT OR IGNORE INTO incidents(employee_id,kind,date_from,date_to,minutes,description,source,status)
        VALUES (?, 'retardo', ?, ?, ?, ?, 'automatica', 'pendiente')`, emp.id, wd.date, wd.date, lateMin,
        `Entrada a las ${wd.time.slice(0, 5)} (horario ${sched.shift.start_time}, tolerancia ${sched.shift.tolerance_min} min)`);
    }
    audit.log({ user: user || { device: deviceId }, action: 'asistencia.registrar', entity: 'attendance_records', entityId: id, changes: { empleado: emp.emp_no, tipo: kind, metodo: method, dispositivo: deviceId }, ip });
    return db.one('SELECT * FROM attendance_records WHERE id=?', id);
  });

  const name = `${emp.first_name} ${emp.last_name}`;
  if (IN_KINDS.has(kind) || OUT_KINDS.has(kind)) {
    rt.notify(IN_KINDS.has(kind) ? 'entrada' : 'salida', { title: `${KIND_LABEL[kind]}: ${name}`, body: `${wd.time.slice(0, 5)} · ${emp.emp_no}`, link: `#/empleados/${emp.id}` }, { permission: 'attendance.view_all', departmentId: emp.department_id });
  }
  if (lateMin) rt.notify('retardo', { title: `Retardo: ${name}`, body: `${lateMin} min tarde (${wd.time.slice(0, 5)})`, link: '#/incidencias' }, { permission: 'incidents.manage', departmentId: emp.department_id });
  rt.broadcast('attendance', { employeeId: emp.id }, ['attendance.view_all', 'dashboard.view']);
  return { record: rec, lateMin, label: KIND_LABEL[kind], employee: { id: emp.id, name, emp_no: emp.emp_no, photo: emp.photo } };
}

// ---------- Cierre de día: faltas, omisiones, salidas anticipadas ----------
function closeDay(date) {
  if (db.one('SELECT 1 FROM day_closures WHERE local_date=?', date)) return { date, skipped: true };
  const emps = db.all("SELECT * FROM employees WHERE status='activo' AND (hire_date IS NULL OR hire_date<=?)", date);
  let created = 0;
  const ins = db.get().prepare(`INSERT OR IGNORE INTO incidents(employee_id,kind,date_from,date_to,minutes,description,source,status)
    VALUES (?,?,?,?,?,?,'automatica','pendiente')`);
  db.tx(() => {
    for (const e of emps) {
      const recs = validRecords(e.id, date, date);
      const d = computeDay(e, date, recs, scheduleFor(e, date), { isPast: true });
      if (d.status === 'falta') created += ins.run(e.id, 'falta', date, date, null, 'Sin registros de asistencia en día laboral').changes;
      if (d.incomplete) created += ins.run(e.id, 'omision', date, date, null, d.problems.join('; ')).changes;
      if (d.earlyMin > 0 && d.shift) created += ins.run(e.id, 'salida_anticipada', date, date, d.earlyMin, `Salida a las ${d.lastOut?.slice(0, 5)} (horario hasta ${d.shift.end})`).changes;
    }
    db.run('INSERT INTO day_closures(local_date, closed_at) VALUES (?,?)', date, new Date().toISOString());
  });
  if (created) {
    const pend = db.one("SELECT COUNT(*) c FROM incidents WHERE status='pendiente'").c;
    rt.notify('incidencias_pendientes', { title: `${created} incidencias detectadas el ${date}`, body: `Hay ${pend} incidencias pendientes de revisión`, link: '#/incidencias' }, { permission: 'incidents.manage' });
    rt.broadcast('incidents', {}, ['incidents.view_all', 'dashboard.view']);
  }
  return { date, created };
}

/** Cierra los días pendientes (hasta ayer, a partir de las 06:00 locales) */
function closePendingDays() {
  const l = T.local(new Date(), tz());
  const lastOpen = T.toMin(l.hm) >= 360 ? T.addDays(l.date, -1) : T.addDays(l.date, -2);
  const last = db.one('SELECT MAX(local_date) d FROM day_closures')?.d;
  const first = db.one('SELECT MIN(local_date) d FROM attendance_records')?.d;
  let from = last ? T.addDays(last, 1) : (first || lastOpen);
  if (T.daysBetween(from, lastOpen) > 31) from = T.addDays(lastOpen, -31);
  const out = [];
  for (const d of T.dateRange(from, lastOpen)) out.push(closeDay(d));
  return out;
}

// ---------- Vacaciones (LFT art. 76, reforma 2023) ----------
function lftVacationDays(years) {
  if (years < 1) return 0;
  if (years <= 5) return 12 + (years - 1) * 2;
  return 20 + Math.ceil((years - 5) / 5) * 2;
}
function vacationBalance(emp) {
  const t = today();
  if (!emp.hire_date) return { entitled: emp.vacation_days_year ?? 0, used: 0, pending: 0, available: emp.vacation_days_year ?? 0, periodStart: null, periodEnd: null, years: null };
  const [hy, hm, hd] = emp.hire_date.split('-').map(Number);
  const [ty] = t.split('-').map(Number);
  let years = ty - hy; let anniv = `${ty}-${String(hm).padStart(2, '0')}-${String(hd).padStart(2, '0')}`;
  if (anniv > t) { years--; anniv = `${ty - 1}-${String(hm).padStart(2, '0')}-${String(hd).padStart(2, '0')}`; }
  const periodEnd = T.addDays(`${Number(anniv.slice(0, 4)) + 1}${anniv.slice(4)}`, -1);
  const entitled = emp.vacation_days_year ?? lftVacationDays(years);
  const sum = (st) => db.one(`SELECT COALESCE(SUM(days),0) s FROM incidents WHERE employee_id=? AND kind='vacaciones' AND status=? AND date_from>=? AND date_from<=?`, emp.id, st, anniv, periodEnd).s;
  const used = sum('aprobada'), pending = sum('pendiente');
  return { entitled, used, pending, available: Math.max(0, entitled - used - pending), periodStart: anniv, periodEnd, years };
}
function workingDaysBetween(emp, from, to) {
  let n = 0;
  for (const d of T.dateRange(from, to, 120)) { const s = scheduleFor(emp, d); if (!s.rest && !s.holiday) n++; }
  return n;
}

module.exports = { scheduleFor, shiftMinutes, validRecords, computeDay, punch, suggestedKind, stateOf, closeDay, closePendingDays, vacationBalance, workingDaysBetween, lftVacationDays, KIND_LABEL, IN_KINDS, OUT_KINDS, LEAVE_KINDS, tz, today, haversine };
