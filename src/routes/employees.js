'use strict';
const db = require('../lib/db');
const H = require('../lib/http');
const sec = require('../lib/security');
const audit = require('../lib/audit');
const perms = require('../lib/permissions');
const att = require('../lib/attendance');
const rt = require('../lib/realtime');
const T = require('../lib/time');
const X = require('../lib/export');
const { route } = H;

const CONTRACTS = ['indeterminado', 'determinado', 'obra', 'temporada', 'prueba', 'capacitacion', 'honorarios'];
const BASE_SELECT = `SELECT e.*, d.name department, p.name position, s.first_name || ' ' || s.last_name supervisor_name
  FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN positions p ON p.id=e.position_id
  LEFT JOIN employees s ON s.id=e.supervisor_id`;

function view(e, user, { full = false } = {}) {
  const sensitive = perms.can(user, 'employees.sensitive');
  const curp = e.curp_enc ? sec.decrypt(e.curp_enc) : null;
  const out = {
    id: e.id, emp_no: e.emp_no, first_name: e.first_name, last_name: e.last_name, name: `${e.first_name} ${e.last_name}`,
    email: e.email, phone: e.phone, department_id: e.department_id, department: e.department, position_id: e.position_id, position: e.position,
    hire_date: e.hire_date, birth_date: e.birth_date, contract_type: e.contract_type, supervisor_id: e.supervisor_id, supervisor_name: e.supervisor_name,
    status: e.status, photo: e.photo, is_demo: !!e.is_demo, has_pin: !!e.pin_hash,
    curp: curp ? (sensitive && full ? curp : sec.maskCurp(curp)) : null,
    vacation_days_year: e.vacation_days_year, termination_date: e.termination_date, termination_reason: e.termination_reason,
    biometric_linked: !!e.biometric_ref_hash, biometric_consent_at: e.biometric_consent_at,
  };
  return out;
}

function getEmp(id) { const e = db.one(BASE_SELECT + ' WHERE e.id=?', Number(id)); if (!e) throw H.notFound('Empleado no encontrado'); return e; }

function validate(b, existing = {}) {
  const v = {
    emp_no: H.str(b.emp_no ?? existing.emp_no, { name: 'Número de empleado', required: true, max: 20, pattern: /^[A-Za-z0-9\-_.]+$/ }),
    first_name: H.str(b.first_name ?? existing.first_name, { name: 'Nombre(s)', required: true, max: 80 }),
    last_name: H.str(b.last_name ?? existing.last_name, { name: 'Apellidos', required: true, max: 100 }),
    email: H.str(b.email, { name: 'Correo electrónico', max: 160, pattern: H.EMAIL }),
    phone: H.str(b.phone, { name: 'Teléfono', max: 20, pattern: /^[0-9+()\-\s]{7,20}$/ }),
    department_id: H.int(b.department_id, { name: 'Departamento', min: 1 }),
    position_id: H.int(b.position_id, { name: 'Puesto', min: 1 }),
    hire_date: H.str(b.hire_date, { name: 'Fecha de contratación', max: 10 }),
    birth_date: H.str(b.birth_date, { name: 'Fecha de nacimiento', max: 10 }),
    contract_type: H.oneOf(b.contract_type || null, CONTRACTS, { name: 'Tipo de contrato' }),
    supervisor_id: H.int(b.supervisor_id, { name: 'Supervisor', min: 1 }),
    vacation_days_year: H.int(b.vacation_days_year, { name: 'Días de vacaciones', min: 0, max: 60 }),
  };
  if (v.hire_date && !T.isDate(v.hire_date)) throw H.bad('Fecha de contratación no válida');
  if (v.birth_date && (!T.isDate(v.birth_date) || v.birth_date < '1900-01-01' || v.birth_date > new Date().toISOString().slice(0, 10))) throw H.bad('Fecha de nacimiento no válida');
  if (v.department_id && !db.one('SELECT 1 FROM departments WHERE id=?', v.department_id)) throw H.bad('Departamento inexistente');
  if (v.position_id && !db.one('SELECT 1 FROM positions WHERE id=?', v.position_id)) throw H.bad('Puesto inexistente');
  if (v.supervisor_id && (v.supervisor_id === existing.id || !db.one('SELECT 1 FROM employees WHERE id=?', v.supervisor_id))) throw H.bad('Supervisor no válido');
  let curp;
  if (b.curp !== undefined && b.curp !== null && String(b.curp).trim() !== '' && !String(b.curp).includes('•')) {
    curp = String(b.curp).trim().toUpperCase();
    if (!H.CURP.test(curp)) throw H.bad('La CURP no tiene un formato válido (18 caracteres)');
  }
  return { v, curp };
}

// ---------- Listado y búsqueda ----------
route('GET', '/api/employees', { perm: ['employees.view', 'access.view'] }, (ctx) => {
  const q = ctx.query; const where = []; const p = [];
  if (q.q) { where.push("(e.first_name || ' ' || e.last_name LIKE ? OR e.emp_no LIKE ? OR e.email LIKE ?)"); const like = `%${q.q}%`; p.push(like, like, like); }
  if (q.department_id) { where.push('e.department_id=?'); p.push(Number(q.department_id)); }
  if (q.position_id) { where.push('e.position_id=?'); p.push(Number(q.position_id)); }
  if (q.status) { where.push('e.status=?'); p.push(q.status); }
  const sql = BASE_SELECT + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY e.last_name, e.first_name';
  const rows = db.all(sql, ...p);
  const today = att.today();
  return {
    employees: rows.map((e) => {
      const o = view(e, ctx.user);
      const s = att.scheduleFor(e, today);
      o.shift = s.shift ? `${s.shift.name} (${s.shift.start_time}-${s.shift.end_time})` : null;
      o.credentials = db.one("SELECT COUNT(*) total, SUM(status='activa') activas FROM credentials WHERE employee_id=?", e.id);
      return o;
    }),
  };
});

route('GET', '/api/employees/export', { perm: 'employees.import' }, (ctx) => {
  const rows = db.all(BASE_SELECT + ' ORDER BY e.emp_no').map((e) => ({ ...view(e, ctx.user, { full: true }) }));
  const cols = [
    { key: 'emp_no', label: 'Número' }, { key: 'first_name', label: 'Nombre(s)' }, { key: 'last_name', label: 'Apellidos' },
    { key: 'curp', label: 'CURP' }, { key: 'email', label: 'Correo' }, { key: 'phone', label: 'Teléfono' },
    { key: 'department', label: 'Departamento' }, { key: 'position', label: 'Puesto' }, { key: 'hire_date', label: 'Fecha de contratación' },
    { key: 'contract_type', label: 'Tipo de contrato' }, { key: 'supervisor_name', label: 'Supervisor' }, { key: 'status', label: 'Estado' },
  ];
  audit.log({ user: ctx.user, action: 'empleados.exportar', changes: { formato: ctx.query.format, registros: rows.length }, ip: ctx.ip });
  const f = ctx.query.format || 'xlsx';
  if (f === 'csv') return H.file(ctx.res, X.toCSV(cols, rows), 'text/csv; charset=utf-8', 'directorio_empleados.csv');
  if (f === 'pdf') return H.file(ctx.res, X.toPDF(cols.filter((c) => c.key !== 'curp'), rows, { title: 'Directorio de empleados', company: db.setting('company_name') }), 'application/pdf', 'directorio_empleados.pdf');
  return H.file(ctx.res, X.toXLSX(cols, rows, { sheetName: 'Empleados' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'directorio_empleados.xlsx');
});

route('GET', '/api/employees/import-template', { perm: 'employees.import' }, (ctx) => {
  const cols = ['numero', 'nombre', 'apellidos', 'curp', 'correo', 'telefono', 'departamento', 'puesto', 'fecha_contratacion', 'tipo_contrato'].map((k) => ({ key: k, label: k }));
  return H.file(ctx.res, X.toXLSX(cols, [], { sheetName: 'Empleados' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'plantilla_empleados.xlsx');
});

// ---------- Expediente ----------
route('GET', '/api/employees/:id', { perm: ['employees.view', 'access.view'] }, (ctx) => {
  const e = getEmp(ctx.params.id);
  const out = view(e, ctx.user, { full: true });
  const today = att.today();
  const from = T.addDays(today, -29);
  const recs = att.validRecords(e.id, from, today);
  const canAtt = perms.can(ctx.user, 'attendance.view_all');
  out.schedule_today = att.scheduleFor(e, today);
  if (canAtt) {
    out.history = T.dateRange(from, today).reverse().map((d) => att.computeDay(e, d, recs));
    out.vacation = att.vacationBalance(e);
    out.incidents = db.all('SELECT * FROM incidents WHERE employee_id=? ORDER BY date_from DESC LIMIT 30', e.id);
    out.records = db.all(`SELECT r.*, dv.name device, EXISTS(SELECT 1 FROM attendance_adjustments a WHERE a.action='anular' AND a.record_id=r.id) voided
      FROM attendance_records r LEFT JOIN devices dv ON dv.id=r.device_id WHERE r.employee_id=? ORDER BY r.ts DESC LIMIT 100`, e.id);
  }
  out.credentials = (perms.can(ctx.user, 'credentials.view') || perms.can(ctx.user, 'credentials.manage'))
    ? db.all('SELECT id, kind, label, status, issued_at, expires_at, blocked_reason FROM credentials WHERE employee_id=? ORDER BY issued_at DESC', e.id) : [];
  out.zone_permissions = db.all(`SELECT zp.*, z.name zone FROM zone_permissions zp JOIN zones z ON z.id=zp.zone_id
    WHERE zp.employee_id=? OR zp.department_id=?`, e.id, e.department_id ?? -1);
  out.assignments = db.all(`SELECT a.*, s.name shift FROM schedule_assignments a LEFT JOIN shifts s ON s.id=a.shift_id WHERE a.employee_id=? ORDER BY start_date DESC`, e.id);
  out.user = perms.can(ctx.user, 'users.manage') ? db.one('SELECT id, email, role, active, last_login_at FROM users WHERE employee_id=?', e.id) : null;
  out.access = perms.can(ctx.user, 'access.view') ? db.all(`SELECT a.ts, a.direction, a.result, a.reason, a.method, z.name zone FROM access_events a
    LEFT JOIN zones z ON z.id=a.zone_id WHERE a.employee_id=? ORDER BY a.ts DESC LIMIT 30`, e.id) : [];
  return out;
});

route('POST', '/api/employees', { perm: 'employees.manage' }, (ctx) => {
  const { v, curp } = validate(ctx.body);
  const result = db.tx(() => {
    if (curp && db.one('SELECT 1 FROM employees WHERE curp_hash=?', sec.blindIndex(curp, 'curp'))) throw new H.HttpError(409, 'Ya existe un empleado con esa CURP');
    if (db.one('SELECT 1 FROM employees WHERE emp_no=?', v.emp_no)) throw new H.HttpError(409, 'El número de empleado ya existe');
    const r = db.run(`INSERT INTO employees(emp_no,first_name,last_name,curp_enc,curp_hash,email,phone,department_id,position_id,hire_date,contract_type,supervisor_id,vacation_days_year,birth_date)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, v.emp_no, v.first_name, v.last_name, curp ? sec.encrypt(curp) : null, curp ? sec.blindIndex(curp, 'curp') : null,
      v.email, v.phone, v.department_id, v.position_id, v.hire_date, v.contract_type, v.supervisor_id, v.vacation_days_year, v.birth_date);
    const id = Number(r.lastInsertRowid);
    let tempPassword = null;
    if (ctx.body.create_user) {
      if (!v.email) throw H.bad('Para crear la cuenta de acceso se requiere el correo');
      if (db.one('SELECT 1 FROM users WHERE email=?', v.email)) throw new H.HttpError(409, 'Ya existe una cuenta con ese correo');
      tempPassword = tempPass();
      db.run('INSERT INTO users(email,name,password_hash,role,employee_id,must_change_password) VALUES (?,?,?,?,?,1)', v.email, `${v.first_name} ${v.last_name}`, sec.hashSecret(tempPassword), 'empleado', id);
    }
    // Credencial QR inicial
    const token = sec.randomToken(18);
    db.run("INSERT INTO credentials(employee_id,kind,identifier_hash,qr_token,label) VALUES (?,'qr',?,?,?)", id, sec.blindIndex(token, 'qr'), token, 'Gafete QR');
    audit.log({ user: ctx.user, action: 'empleado.crear', entity: 'employees', entityId: id, changes: { ...v, curp: curp ? 'capturada' : null, cuenta: !!ctx.body.create_user }, ip: ctx.ip });
    return { id, tempPassword };
  });
  rt.broadcast('employees', {}, ['employees.view', 'dashboard.view']);
  return { __status: 201, ...result };
});

route('PUT', '/api/employees/:id', { perm: 'employees.manage' }, (ctx) => {
  const e = getEmp(ctx.params.id);
  const { v, curp } = validate(ctx.body, e);
  if (!('birth_date' in ctx.body)) v.birth_date = e.birth_date ?? null;
  if (v.emp_no !== e.emp_no && db.one('SELECT 1 FROM employees WHERE emp_no=? AND id<>?', v.emp_no, e.id)) throw new H.HttpError(409, 'El número de empleado ya existe');
  const before = { ...e };
  db.tx(() => {
    if (curp) {
      if (!perms.can(ctx.user, 'employees.sensitive')) throw H.forbidden('No tiene permiso para modificar la CURP');
      const h = sec.blindIndex(curp, 'curp');
      if (db.one('SELECT 1 FROM employees WHERE curp_hash=? AND id<>?', h, e.id)) throw new H.HttpError(409, 'Ya existe un empleado con esa CURP');
      db.run('UPDATE employees SET curp_enc=?, curp_hash=? WHERE id=?', sec.encrypt(curp), h, e.id);
    }
    db.run(`UPDATE employees SET emp_no=?, first_name=?, last_name=?, email=?, phone=?, department_id=?, position_id=?, hire_date=?, contract_type=?, supervisor_id=?, vacation_days_year=?, birth_date=?, updated_at=? WHERE id=?`,
      v.emp_no, v.first_name, v.last_name, v.email, v.phone, v.department_id, v.position_id, v.hire_date, v.contract_type, v.supervisor_id, v.vacation_days_year, v.birth_date, new Date().toISOString(), e.id);
    db.run('UPDATE users SET name=? WHERE employee_id=?', `${v.first_name} ${v.last_name}`, e.id);
    const changes = audit.diff(before, v);
    if (curp) changes.curp = 'modificada';
    audit.log({ user: ctx.user, action: 'empleado.editar', entity: 'employees', entityId: e.id, changes, ip: ctx.ip });
  });
  rt.broadcast('employees', {}, ['employees.view', 'dashboard.view']);
  return { ok: true };
});

route('POST', '/api/employees/:id/status', { perm: 'employees.manage' }, (ctx) => {
  const e = getEmp(ctx.params.id);
  const status = H.oneOf(ctx.body.status, ['activo', 'inactivo', 'suspendido'], { name: 'Estado', required: true });
  const reason = H.str(ctx.body.reason, { name: 'Motivo', max: 300, required: status !== 'activo' });
  db.tx(() => {
    if (status === 'activo') {
      db.run("UPDATE employees SET status='activo', termination_date=NULL, termination_reason=NULL, updated_at=? WHERE id=?", new Date().toISOString(), e.id);
      db.run("UPDATE credentials SET status='activa', blocked_reason=NULL WHERE employee_id=? AND status='bloqueada' AND blocked_reason LIKE 'Automático:%'", e.id);
      db.run('UPDATE users SET active=1 WHERE employee_id=?', e.id);
    } else {
      db.run('UPDATE employees SET status=?, termination_date=?, termination_reason=?, updated_at=? WHERE id=?', status, status === 'inactivo' ? att.today() : null, reason, new Date().toISOString(), e.id);
      db.run("UPDATE credentials SET status='bloqueada', blocked_reason=? WHERE employee_id=? AND status='activa'", `Automático: empleado ${status}`, e.id);
      db.run('UPDATE users SET active=0 WHERE employee_id=?', e.id);
      db.run('UPDATE sessions SET revoked=1 WHERE user_id IN (SELECT id FROM users WHERE employee_id=?)', e.id);
    }
    audit.log({ user: ctx.user, action: status === 'activo' ? 'empleado.reactivar' : status === 'inactivo' ? 'empleado.baja' : 'empleado.suspender', entity: 'employees', entityId: e.id, changes: { estado: { antes: e.status, despues: status }, motivo: reason }, ip: ctx.ip });
  });
  rt.broadcast('employees', {}, ['employees.view', 'dashboard.view']);
  return { ok: true };
});

route('POST', '/api/employees/:id/photo', { perm: 'employees.manage' }, (ctx) => {
  const e = getEmp(ctx.params.id);
  const name = H.saveImage(ctx.body.data, 'emp');
  db.run('UPDATE employees SET photo=? WHERE id=?', name, e.id);
  audit.log({ user: ctx.user, action: 'empleado.fotografia', entity: 'employees', entityId: e.id, ip: ctx.ip });
  return { photo: name };
});

route('POST', '/api/employees/:id/pin', { perm: 'employees.sensitive' }, (ctx) => {
  const e = getEmp(ctx.params.id);
  const pin = String(ctx.body.pin || '');
  if (!/^\d{4,6}$/.test(pin)) throw H.bad('El NIP debe tener de 4 a 6 dígitos');
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) throw H.bad('El NIP es demasiado predecible');
  db.run('UPDATE employees SET pin_hash=? WHERE id=?', sec.hashSecret(pin), e.id);
  audit.log({ user: ctx.user, action: 'empleado.asignar_nip', entity: 'employees', entityId: e.id, ip: ctx.ip });
  return { ok: true };
});

// Vinculación con sistemas biométricos externos: solo se guarda el ID del usuario en el dispositivo, cifrado.
route('POST', '/api/employees/:id/biometric', { perm: 'employees.sensitive' }, (ctx) => {
  const e = getEmp(ctx.params.id);
  if (ctx.body.unlink) {
    db.run('UPDATE employees SET biometric_ref_enc=NULL, biometric_ref_hash=NULL, biometric_consent_at=NULL WHERE id=?', e.id);
    audit.log({ user: ctx.user, action: 'empleado.desvincular_biometrico', entity: 'employees', entityId: e.id, ip: ctx.ip });
    return { ok: true };
  }
  const ref = H.str(ctx.body.ref, { name: 'ID en el dispositivo biométrico', required: true, max: 64 });
  if (ctx.body.consent !== true) throw H.bad('Se requiere el consentimiento expreso y por escrito del titular (datos personales sensibles)');
  const h = sec.blindIndex(ref, 'bio');
  if (db.one('SELECT 1 FROM employees WHERE biometric_ref_hash=? AND id<>?', h, e.id)) throw new H.HttpError(409, 'Ese ID biométrico ya está vinculado a otro empleado');
  db.run('UPDATE employees SET biometric_ref_enc=?, biometric_ref_hash=?, biometric_consent_at=? WHERE id=?', sec.encrypt(ref), h, new Date().toISOString(), e.id);
  audit.log({ user: ctx.user, action: 'empleado.vincular_biometrico', entity: 'employees', entityId: e.id, changes: { consentimiento: true }, ip: ctx.ip });
  return { ok: true };
});

// ---------- Credenciales ----------
route('GET', '/api/credentials', { perm: ['credentials.view', 'credentials.manage'] }, (ctx) => ({
  credentials: db.all(`SELECT c.id, c.kind, c.label, c.status, c.issued_at, c.expires_at, c.blocked_reason, e.id employee_id, e.emp_no,
    e.first_name || ' ' || e.last_name employee, e.status employee_status, d.name department
    FROM credentials c JOIN employees e ON e.id=c.employee_id LEFT JOIN departments d ON d.id=e.department_id
    ${ctx.query.status ? 'WHERE c.status=?' : ''} ORDER BY e.last_name`, ...(ctx.query.status ? [ctx.query.status] : [])),
}));

route('POST', '/api/employees/:id/credentials', { perm: 'credentials.manage' }, (ctx) => {
  const e = getEmp(ctx.params.id);
  const kind = H.oneOf(ctx.body.kind, ['qr', 'rfid'], { name: 'Tipo', required: true });
  const expires = H.str(ctx.body.expires_at, { name: 'Vigencia', max: 10 });
  if (expires && !T.isDate(expires)) throw H.bad('Fecha de vigencia no válida');
  let token = null, label;
  let idHash;
  if (kind === 'qr') {
    token = sec.randomToken(18); idHash = sec.blindIndex(token, 'qr'); label = 'Gafete QR';
    if (ctx.body.replace) db.run("UPDATE credentials SET status='revocada', blocked_reason='Reemplazada' WHERE employee_id=? AND kind='qr' AND status<>'revocada'", e.id);
  } else {
    const uid = H.str(ctx.body.uid, { name: 'UID de la tarjeta', required: true, max: 64, pattern: /^[0-9A-Fa-f:\- ]{4,64}$/ }).replace(/[:\- ]/g, '').toUpperCase();
    idHash = sec.blindIndex(uid, 'rfid'); label = `Tarjeta …${uid.slice(-4)}`;
    if (db.one('SELECT 1 FROM credentials WHERE identifier_hash=?', idHash)) throw new H.HttpError(409, 'Esa tarjeta ya está registrada');
  }
  const r = db.run('INSERT INTO credentials(employee_id,kind,identifier_hash,qr_token,label,expires_at) VALUES (?,?,?,?,?,?)', e.id, kind, idHash, token, label, expires ? expires + 'T23:59:59Z' : null);
  audit.log({ user: ctx.user, action: 'credencial.emitir', entity: 'credentials', entityId: Number(r.lastInsertRowid), changes: { empleado: e.emp_no, tipo: kind }, ip: ctx.ip });
  return { id: Number(r.lastInsertRowid) };
});

route('PATCH', '/api/credentials/:id', { perm: 'credentials.manage' }, (ctx) => {
  const c = db.one('SELECT * FROM credentials WHERE id=?', Number(ctx.params.id));
  if (!c) throw H.notFound();
  const status = H.oneOf(ctx.body.status, ['activa', 'bloqueada', 'revocada'], { name: 'Estado', required: true });
  if (c.status === 'revocada') throw H.bad('Una credencial revocada no puede reactivarse; emita una nueva');
  const reason = H.str(ctx.body.reason, { name: 'Motivo', max: 200, required: status !== 'activa' });
  db.run('UPDATE credentials SET status=?, blocked_reason=? WHERE id=?', status, status === 'activa' ? null : reason, c.id);
  audit.log({ user: ctx.user, action: 'credencial.' + status, entity: 'credentials', entityId: c.id, changes: { estado: { antes: c.status, despues: status }, motivo: reason }, ip: ctx.ip });
  rt.broadcast('credentials');
  return { ok: true };
});

route('GET', '/api/credentials/:id/qr', {}, (ctx) => {
  const c = db.one("SELECT c.*, e.emp_no, e.first_name, e.last_name FROM credentials c JOIN employees e ON e.id=c.employee_id WHERE c.id=? AND c.kind='qr'", Number(ctx.params.id));
  if (!c) throw H.notFound();
  const own = ctx.user.employee_id === c.employee_id;
  if (!own && !perms.can(ctx.user, 'credentials.manage')) throw H.forbidden();
  if (c.status !== 'activa') throw H.bad('La credencial no está activa');
  return { payload: 'ACH-E.' + c.qr_token, name: `${c.first_name} ${c.last_name}`, emp_no: c.emp_no, company: db.setting('company_name') };
});

// ---------- Importación ----------
const HEADER_MAP = {
  numero: 'emp_no', 'numero de empleado': 'emp_no', 'número': 'emp_no', 'número de empleado': 'emp_no', no_empleado: 'emp_no',
  nombre: 'first_name', 'nombre(s)': 'first_name', nombres: 'first_name', apellidos: 'last_name', apellido: 'last_name',
  curp: 'curp', correo: 'email', 'correo electrónico': 'email', email: 'email', telefono: 'phone', 'teléfono': 'phone',
  departamento: 'department', puesto: 'position', fecha_contratacion: 'hire_date', 'fecha de contratación': 'hire_date', 'fecha contratacion': 'hire_date',
  tipo_contrato: 'contract_type', 'tipo de contrato': 'contract_type',
};
function normDate(v) {
  if (v === '' || v == null) return null;
  const s = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(s) && Number(s) > 20000 && Number(s) < 80000) return new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000).toISOString().slice(0, 10);
  let m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (T.isDate(s)) return s;
  return 'invalida';
}

route('POST', '/api/employees/import', { perm: ['employees.import'], maxBody: 12 * 1024 * 1024 }, (ctx) => {
  if (!perms.can(ctx.user, 'employees.manage')) throw H.forbidden();
  const filename = String(ctx.body.filename || '');
  const buf = Buffer.from(String(ctx.body.data || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length) throw H.bad('Archivo vacío');
  let table;
  try { table = /\.xlsx$/i.test(filename) ? X.readXLSX(buf) : X.parseCSV(buf.toString('utf8')); }
  catch (e) { throw H.bad('No se pudo leer el archivo: ' + e.message); }
  if (table.length < 2) throw H.bad('El archivo no contiene registros');
  const headers = table[0].map((h) => HEADER_MAP[String(h).trim().toLowerCase()] || null);
  if (!headers.includes('emp_no') || !headers.includes('first_name') || !headers.includes('last_name')) throw H.bad('Encabezados requeridos: numero, nombre, apellidos');
  const dryRun = !!ctx.body.dryRun;
  const results = []; let created = 0, updated = 0;
  const run = () => {
    table.slice(1).forEach((cells, i) => {
      const row = {}; headers.forEach((h, j) => { if (h) row[h] = String(cells[j] ?? '').trim(); });
      const line = i + 2;
      try {
        let department_id = null, position_id = null;
        if (row.department) {
          department_id = db.one('SELECT id FROM departments WHERE name=? COLLATE NOCASE', row.department)?.id;
          if (!department_id) department_id = Number(db.run('INSERT INTO departments(name) VALUES (?)', row.department).lastInsertRowid);
        }
        if (row.position) {
          position_id = db.one('SELECT id FROM positions WHERE name=? COLLATE NOCASE AND (department_id IS ? OR department_id IS NULL)', row.position, department_id)?.id;
          if (!position_id) position_id = Number(db.run('INSERT INTO positions(name, department_id) VALUES (?,?)', row.position, department_id).lastInsertRowid);
        }
        const hd = normDate(row.hire_date);
        if (hd === 'invalida') throw H.bad('Fecha de contratación no válida');
        const ct = row.contract_type ? row.contract_type.toLowerCase() : null;
        const { v, curp } = validate({ ...row, hire_date: hd, contract_type: ct && CONTRACTS.includes(ct) ? ct : null, department_id, position_id });
        const existing = db.one('SELECT * FROM employees WHERE emp_no=?', v.emp_no);
        const curpHash = curp ? sec.blindIndex(curp, 'curp') : null;
        if (curpHash && db.one('SELECT 1 FROM employees WHERE curp_hash=? AND emp_no<>?', curpHash, v.emp_no)) throw H.bad('CURP duplicada con otro empleado');
        if (existing) {
          db.run(`UPDATE employees SET first_name=?, last_name=?, email=COALESCE(?,email), phone=COALESCE(?,phone), department_id=COALESCE(?,department_id), position_id=COALESCE(?,position_id),
            hire_date=COALESCE(?,hire_date), contract_type=COALESCE(?,contract_type), curp_enc=COALESCE(?,curp_enc), curp_hash=COALESCE(?,curp_hash), updated_at=? WHERE id=?`,
          v.first_name, v.last_name, v.email, v.phone, v.department_id, v.position_id, v.hire_date, v.contract_type, curp ? sec.encrypt(curp) : null, curpHash, new Date().toISOString(), existing.id);
          updated++; results.push({ line, emp_no: v.emp_no, result: 'actualizado' });
        } else {
          const r = db.run(`INSERT INTO employees(emp_no,first_name,last_name,curp_enc,curp_hash,email,phone,department_id,position_id,hire_date,contract_type) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            v.emp_no, v.first_name, v.last_name, curp ? sec.encrypt(curp) : null, curpHash, v.email, v.phone, v.department_id, v.position_id, v.hire_date, v.contract_type);
          const token = sec.randomToken(18);
          db.run("INSERT INTO credentials(employee_id,kind,identifier_hash,qr_token,label) VALUES (?,'qr',?,?,'Gafete QR')", Number(r.lastInsertRowid), sec.blindIndex(token, 'qr'), token);
          created++; results.push({ line, emp_no: v.emp_no, result: 'creado' });
        }
      } catch (e) {
        results.push({ line, emp_no: row.emp_no || '', result: 'error', error: e.message });
      }
    });
    if (dryRun) throw Object.assign(new Error('__dryrun__'), { dry: true });
  };
  try { db.tx(run); } catch (e) { if (!e.dry) throw e; }
  const errors = results.filter((r) => r.result === 'error').length;
  if (!dryRun) {
    audit.log({ user: ctx.user, action: 'empleados.importar', changes: { archivo: filename, creados: created, actualizados: updated, errores: errors }, ip: ctx.ip });
    rt.broadcast('employees', {}, ['employees.view', 'dashboard.view']);
  }
  return { dryRun, created, updated, errors, results };
});

function tempPass() { return 'Ach-' + sec.randomToken(9).replace(/[-_]/g, 'x') + '7'; }

module.exports = { view, tempPass, getEmp };
