'use strict';
const db = require('./db');
const T = require('./time');
const sec = require('./security');
const audit = require('./audit');
const rt = require('./realtime');
const { tz } = require('./attendance');

/** Identifica al titular a partir de lo leído por un dispositivo o capturado en recepción */
function identify({ method, identifier, empNo, pin, employeeId, visitorId }) {
  if (method === 'qr') {
    const v = String(identifier || '').trim();
    if (v.startsWith('ACH-V.')) {
      const vis = db.one('SELECT * FROM visitors WHERE pass_hash=?', sec.sha256(v.slice(6)));
      return vis ? { type: 'visitante', visitor: vis } : { type: 'desconocido', reason: 'Pase de visitante no reconocido' };
    }
    if (v.startsWith('ACH-E.')) {
      const c = db.one("SELECT * FROM credentials WHERE kind='qr' AND identifier_hash=?", sec.blindIndex(v.slice(6), 'qr'));
      if (!c) return { type: 'desconocido', reason: 'Código QR no reconocido' };
      return { type: 'empleado', credential: c, employee: db.one('SELECT * FROM employees WHERE id=?', c.employee_id) };
    }
    return { type: 'desconocido', reason: 'Formato de código QR no válido' };
  }
  if (method === 'rfid') {
    const c = db.one("SELECT * FROM credentials WHERE kind='rfid' AND identifier_hash=?", sec.blindIndex(identifier, 'rfid'));
    if (!c) return { type: 'desconocido', reason: 'Tarjeta no registrada' };
    return { type: 'empleado', credential: c, employee: db.one('SELECT * FROM employees WHERE id=?', c.employee_id) };
  }
  if (method === 'nip') {
    const e = db.one('SELECT * FROM employees WHERE emp_no=?', String(empNo || '').trim());
    if (!e || !e.pin_hash || !sec.verifySecret(String(pin || ''), e.pin_hash)) {
      if (!e) sec.verifySecret('x', sec.DUMMY_HASH);
      return { type: 'desconocido', reason: 'Número de empleado o NIP incorrecto', empHint: e?.id };
    }
    return { type: 'empleado', employee: e };
  }
  if (method === 'biometrico') {
    // El dispositivo/servicio biométrico hace la comparación y envía su ID de usuario. Aquí nunca se reciben plantillas.
    const e = db.one('SELECT * FROM employees WHERE biometric_ref_hash=?', sec.blindIndex(identifier, 'bio'));
    if (!e) return { type: 'desconocido', reason: 'Referencia biométrica no vinculada' };
    if (!e.biometric_consent_at) return { type: 'empleado', employee: e, consentMissing: true };
    return { type: 'empleado', employee: e };
  }
  if (method === 'manual') {
    if (visitorId) { const v = db.one('SELECT * FROM visitors WHERE id=?', visitorId); return v ? { type: 'visitante', visitor: v } : { type: 'desconocido', reason: 'Visitante no encontrado' }; }
    const e = db.one('SELECT * FROM employees WHERE id=?', employeeId);
    return e ? { type: 'empleado', employee: e } : { type: 'desconocido', reason: 'Empleado no encontrado' };
  }
  return { type: 'desconocido', reason: 'Método no soportado' };
}

function zonePermission(emp, zone, now = new Date()) {
  const l = T.local(now, tz());
  const rows = db.all(`SELECT * FROM zone_permissions WHERE zone_id=? AND (employee_id=? OR department_id=?)
    AND (valid_until IS NULL OR valid_until>=?)`, zone.id, emp.id, emp.department_id ?? -1, l.date);
  return rows.some((p) => p.days[l.dow] === '1' && l.hm >= p.start_time && l.hm <= p.end_time);
}

/** Decide si se permite el acceso y registra el evento (inmutable) */
function decide({ ident, zone, direction }) {
  const now = new Date();
  if (ident.type === 'desconocido') return { ok: false, reason: ident.reason };
  if (ident.type === 'empleado') {
    const e = ident.employee;
    if (!e) return { ok: false, reason: 'Empleado inexistente' };
    if (e.status !== 'activo') return { ok: false, reason: `Empleado ${e.status}` };
    if (ident.consentMissing) return { ok: false, reason: 'Sin consentimiento registrado para uso de datos biométricos' };
    const c = ident.credential;
    if (c) {
      if (c.status !== 'activa') return { ok: false, reason: `Credencial ${c.status}` };
      if (c.expires_at && c.expires_at < now.toISOString()) return { ok: false, reason: 'Credencial vencida' };
    }
    if (direction === 'salida') return { ok: true };
    if (zone.restricted && !zonePermission(e, zone, now)) return { ok: false, reason: `Sin permiso para ${zone.name} en este horario` };
    return { ok: true };
  }
  const v = ident.visitor;
  if (direction === 'salida') return v.status === 'dentro' || v.status === 'aprobado' ? { ok: true } : { ok: false, reason: 'El visitante no tiene una entrada activa' };
  if (v.status === 'pendiente') return { ok: false, reason: 'Visita pendiente de autorización del anfitrión' };
  if (v.status === 'rechazado' || v.status === 'cancelado') return { ok: false, reason: `Visita ${v.status}` };
  if (v.status === 'salio') return { ok: false, reason: 'El pase ya fue utilizado (el visitante registró su salida)' };
  if (now.toISOString() < v.valid_from) return { ok: false, reason: 'El pase aún no es válido' };
  if (now.toISOString() > v.valid_until) return { ok: false, reason: 'El pase está vencido' };
  if (!zone.is_perimeter) {
    let z = []; try { z = JSON.parse(v.zone_ids || '[]'); } catch {}
    if (!z.includes(zone.id)) return { ok: false, reason: `Visitante sin autorización para ${zone.name}` };
    if (v.status !== 'dentro') return { ok: false, reason: 'El visitante debe ingresar primero por la entrada principal' };
  }
  return { ok: true };
}

function attempt({ method, identifier, empNo, pin, employeeId, visitorId, zoneId, direction = 'entrada', deviceId = null, user = null, ip = null }) {
  const zone = db.one('SELECT * FROM zones WHERE id=? AND active=1', zoneId);
  if (!zone) throw Object.assign(new Error('Zona no válida'), { status: 400 });
  const ident = identify({ method, identifier, empNo, pin, employeeId, visitorId });
  const d = decide({ ident, zone, direction });
  const ts = new Date().toISOString();
  const emp = ident.employee || null, vis = ident.visitor || null;
  const r = db.run(`INSERT INTO access_events(ts,zone_id,device_id,subject_type,employee_id,visitor_id,direction,method,result,reason,created_by)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, ts, zone.id, deviceId, ident.type, emp?.id ?? null, vis?.id ?? null, direction, method, d.ok ? 'permitido' : 'rechazado', d.ok ? null : d.reason, user?.id ?? null);
  const eventId = Number(r.lastInsertRowid);
  const who = emp ? `${emp.first_name} ${emp.last_name}` : vis ? vis.full_name : 'Desconocido';

  if (vis && d.ok && zone.is_perimeter) {
    if (direction === 'entrada' && vis.status !== 'dentro') {
      db.run("UPDATE visitors SET status='dentro', check_in_at=? WHERE id=?", ts, vis.id);
      const host = vis.host_employee_id ? db.one('SELECT id FROM users WHERE employee_id=?', vis.host_employee_id) : null;
      rt.notify('visitante_llego', { title: `Llegó su visita: ${vis.full_name}`, body: `${vis.company || ''} · ${vis.reason}`, link: '#/visitantes' }, { userIds: [host?.id], permission: 'visitors.manage' });
    } else if (direction === 'salida') {
      db.run("UPDATE visitors SET status='salio', check_out_at=? WHERE id=?", ts, vis.id);
    }
    rt.broadcast('visitors', {}, ['visitors.view', 'dashboard.view']);
  }
  if (!d.ok) {
    rt.notify('acceso_rechazado', { title: `Acceso rechazado · ${zone.name}`, body: `${who}: ${d.reason}`, link: '#/accesos' }, { permission: 'access.view', departmentId: emp?.department_id ?? null });
    audit.log({ user: user || { device: deviceId }, action: 'acceso.rechazado', entity: 'access_events', entityId: eventId, changes: { zona: zone.code, motivo: d.reason, metodo: method }, ip });
  }
  rt.broadcast('access', { eventId }, ['access.view', 'dashboard.view']);
  return {
    granted: d.ok, reason: d.ok ? null : d.reason, eventId, zone: { id: zone.id, name: zone.name }, direction,
    subject: emp ? { type: 'empleado', id: emp.id, name: who, emp_no: emp.emp_no, photo: emp.photo } : vis ? { type: 'visitante', id: vis.id, name: who, company: vis.company } : { type: 'desconocido' },
    identified: ident,
  };
}

/** Personas actualmente dentro de las instalaciones */
function presence() {
  const since = new Date(Date.now() - 20 * 3600 * 1000).toISOString();
  const rows = db.all(`
    WITH ev AS (
      SELECT a.employee_id, a.ts, CASE a.direction WHEN 'entrada' THEN 1 ELSE 0 END AS inside, 'acceso' AS src
        FROM access_events a JOIN zones z ON z.id=a.zone_id
        WHERE z.is_perimeter=1 AND a.result='permitido' AND a.employee_id IS NOT NULL AND a.ts>=?
      UNION ALL
      SELECT r.employee_id, r.ts, CASE WHEN r.kind IN ('entrada','inicio_turno','regreso_comida') THEN 1 ELSE 0 END, 'checador'
        FROM attendance_records r
        WHERE r.ts>=? AND NOT EXISTS (SELECT 1 FROM attendance_adjustments x WHERE x.action='anular' AND x.record_id=r.id)
    ), last AS (
      SELECT employee_id, ts, inside, src, ROW_NUMBER() OVER (PARTITION BY employee_id ORDER BY ts DESC) rn FROM ev
    )
    SELECT e.id, e.emp_no, e.first_name || ' ' || e.last_name AS name, e.photo, d.name AS department, l.ts AS since, l.src
      FROM last l JOIN employees e ON e.id=l.employee_id LEFT JOIN departments d ON d.id=e.department_id
      WHERE l.rn=1 AND l.inside=1 ORDER BY l.ts DESC`, since, since);
  const visitors = db.all(`SELECT v.id, v.full_name AS name, v.company, v.check_in_at AS since, v.valid_until,
      e.first_name || ' ' || e.last_name AS host FROM visitors v LEFT JOIN employees e ON e.id=v.host_employee_id
      WHERE v.status='dentro' ORDER BY v.check_in_at DESC`);
  return { employees: rows, visitors, total: rows.length + visitors.length };
}

module.exports = { identify, decide, attempt, presence, zonePermission };
