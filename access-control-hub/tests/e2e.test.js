'use strict';
// Pruebas de extremo a extremo: levantan el servidor real con una base de datos temporal
// y recorren los flujos completos por HTTP. Ejecutar: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ach-test-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.UPLOADS_DIR = path.join(tmp, 'uploads');
process.env.BACKUP_DIR = path.join(tmp, 'backups');
process.env.APP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

const { start } = require('../src/server');
const db = require('../src/lib/db');
const sec = require('../src/lib/security');
const T = require('../src/lib/time');
const X = require('../src/lib/export');

let server, base;
const PASS = 'Prueba-Segura-2026';

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body, { csrf = true, headers = {}, raw = false } = {}) {
    const h = { ...headers };
    if (this.cookie) h.cookie = this.cookie;
    if (csrf) h['x-requested-with'] = 'ach';
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    if (raw) return res;
    const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  }
  get(u, o) { return this.req('GET', u, undefined, o); }
  post(u, b = {}, o) { return this.req('POST', u, b, o); }
  put(u, b = {}) { return this.req('PUT', u, b); }
  patch(u, b = {}) { return this.req('PATCH', u, b); }
  del(u) { return this.req('DELETE', u); }
  async login(email, password = PASS) { const r = await this.post('/api/auth/login', { email, password }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data.user; }
}
const device = (key) => ({
  post: async (url, body) => { const r = await fetch(base + url, { method: 'POST', headers: { 'x-device-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() }; },
});

const admin = new Client(), rh = new Client(), guard = new Client(), emp = new Client(), emp2 = new Client();
const ctx = {};
const tz = () => db.setting('timezone');
const nowLocal = () => T.local(new Date(), tz());
const hmShift = (min) => { const t = T.toMin(nowLocal().hm) + min; const m = ((t % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

before(async () => {
  server = await start({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${server.address().port}`;
  db.run("INSERT INTO users(email,name,password_hash,role) VALUES ('super@test.mx','Super',?,'superadmin')", sec.hashSecret(PASS));
});
after(() => { server.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// ------------------------------------------------------------------
test('1. Autenticación, sesiones y protección', async (t) => {
  const c = new Client();
  await t.test('rechaza credenciales incorrectas con mensaje genérico', async () => {
    const r = await c.post('/api/auth/login', { email: 'super@test.mx', password: 'mala' });
    assert.equal(r.status, 401); assert.match(r.data.error, /incorrectos/);
    const r2 = await c.post('/api/auth/login', { email: 'noexiste@test.mx', password: 'mala' });
    assert.equal(r2.data.error, r.data.error);
  });
  await t.test('protege rutas sin sesión', async () => { assert.equal((await c.get('/api/employees')).status, 401); });
  await t.test('inicia sesión con cookie HttpOnly', async () => {
    const res = await c.req('POST', '/api/auth/login', { email: 'super@test.mx', password: PASS }, { raw: true });
    assert.equal(res.status, 200);
    const sc = res.headers.get('set-cookie');
    assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
    c.cookie = sc.split(';')[0];
    const me = await c.get('/api/auth/me');
    assert.equal(me.data.user.role, 'superadmin');
  });
  await t.test('bloquea mutaciones sin encabezado anti-CSRF', async () => {
    const r = await c.req('POST', '/api/departments', { name: 'X' }, { csrf: false });
    assert.equal(r.status, 403);
  });
  await t.test('bloquea la cuenta tras intentos fallidos', async () => {
    db.run("INSERT INTO users(email,name,password_hash,role) VALUES ('lock@test.mx','Lock',?,'empleado')", sec.hashSecret(PASS));
    const x = new Client();
    for (let i = 0; i < 5; i++) await x.post('/api/auth/login', { email: 'lock@test.mx', password: 'nope' });
    const r = await x.post('/api/auth/login', { email: 'lock@test.mx', password: PASS });
    assert.equal(r.status, 423);
  });
  await t.test('cierra sesión e invalida la cookie', async () => {
    const x = new Client(); await x.login('super@test.mx');
    const old = x.cookie;
    assert.equal((await x.post('/api/auth/logout')).status, 200);
    x.cookie = old;
    assert.equal((await x.get('/api/auth/me')).status, 401, 'el token anterior ya no sirve');
  });
  await admin.login('super@test.mx');
});

// ------------------------------------------------------------------
test('2. Estructura, usuarios y roles', async (t) => {
  await t.test('crea departamentos, puestos y turno', async () => {
    ctx.dep = (await admin.post('/api/departments', { name: 'Operaciones Prueba', code: 'OPP' })).data.id;
    ctx.dep2 = (await admin.post('/api/departments', { name: 'Finanzas Prueba', code: 'FIP' })).data.id;
    ctx.pos = (await admin.post('/api/positions', { name: 'Operador', department_id: ctx.dep })).data.id;
    // Turno que empezó hace 40 minutos con 10 de tolerancia => cualquier entrada ahora es retardo
    const r = await admin.post('/api/shifts', { name: 'Turno prueba', start_time: hmShift(-40), end_time: hmShift(-40 + 480), tolerance_min: 10, lunch_start: null, lunch_minutes: 0, days: '1111111' });
    assert.equal(r.status, 200, JSON.stringify(r.data)); ctx.shift = r.data.id;
    const r2 = await admin.post('/api/schedule-assignments', { department_id: ctx.dep, shift_id: ctx.shift, start_date: T.addDays(nowLocal().date, -30) });
    assert.equal(r2.status, 200, JSON.stringify(r2.data));
  });
  await t.test('valida CURP y registra empleado con cuenta y gafete QR', async () => {
    const bad = await admin.post('/api/employees', { emp_no: 'E-1', first_name: 'Ana', last_name: 'López', curp: 'XXXX' });
    assert.equal(bad.status, 400); assert.match(bad.data.error, /CURP/);
    const r = await admin.post('/api/employees', { emp_no: 'E-1', first_name: 'Ana', last_name: 'López Pérez', curp: 'LOPA900101MDFPRN09', email: 'ana@test.mx', department_id: ctx.dep, position_id: ctx.pos, hire_date: T.addDays(nowLocal().date, -800), contract_type: 'indeterminado', create_user: true });
    assert.equal(r.status, 201, JSON.stringify(r.data)); assert.ok(r.data.tempPassword);
    ctx.emp1 = r.data.id; ctx.emp1Temp = r.data.tempPassword;
    const dup = await admin.post('/api/employees', { emp_no: 'E-2', first_name: 'B', last_name: 'C', curp: 'LOPA900101MDFPRN09' });
    assert.equal(dup.status, 409);
    const raw = db.one('SELECT curp_enc FROM employees WHERE id=?', ctx.emp1);
    assert.ok(!raw.curp_enc.includes('LOPA'), 'la CURP debe almacenarse cifrada');
    ctx.emp2 = (await admin.post('/api/employees', { emp_no: 'E-2', first_name: 'Beto', last_name: 'Ruiz', email: 'beto@test.mx', department_id: ctx.dep2, create_user: true })).data.id;
    ctx.emp3 = (await admin.post('/api/employees', { emp_no: 'E-3', first_name: 'Ciro', last_name: 'Vega', department_id: ctx.dep })).data.id;
  });
  await t.test('obliga a cambiar la contraseña temporal', async () => {
    await emp.login('ana@test.mx', ctx.emp1Temp);
    assert.equal((await emp.get('/api/me/attendance')).status, 403);
    const weak = await emp.post('/api/auth/password', { current: ctx.emp1Temp, password: 'corta' });
    assert.equal(weak.status, 400);
    assert.equal((await emp.post('/api/auth/password', { current: ctx.emp1Temp, password: PASS })).status, 200);
    assert.equal((await emp.get('/api/me/attendance')).status, 200);
  });
  await t.test('crea usuarios por rol; solo superadmin gestiona administradores', async () => {
    const r = await admin.post('/api/users', { email: 'rh@test.mx', name: 'RH', role: 'rh' });
    db.run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', sec.hashSecret(PASS), r.data.id);
    const g = await admin.post('/api/users', { email: 'guard@test.mx', name: 'Guardia', role: 'seguridad' });
    db.run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', sec.hashSecret(PASS), g.data.id);
    const a = await admin.post('/api/users', { email: 'admin@test.mx', name: 'Admin', role: 'admin' });
    db.run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', sec.hashSecret(PASS), a.data.id);
    const beto = db.one('SELECT id FROM users WHERE email=?', 'beto@test.mx').id;
    db.run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', sec.hashSecret(PASS), beto);
    await rh.login('rh@test.mx'); await guard.login('guard@test.mx'); await emp2.login('beto@test.mx');
    const ad = new Client(); await ad.login('admin@test.mx');
    assert.equal((await ad.post('/api/users', { email: 'otro@test.mx', name: 'X', role: 'admin' })).status, 403);
    assert.equal((await ad.post('/api/users', { email: 'otro@test.mx', name: 'X', role: 'seguridad' })).status, 200);
  });
  await t.test('cada rol solo accede a sus funciones', async () => {
    assert.equal((await emp.get('/api/employees')).status, 403);
    assert.equal((await emp.get('/api/dashboard')).status, 403);
    assert.equal((await emp.get('/api/audit')).status, 403);
    assert.equal((await guard.post('/api/employees', { emp_no: 'Z', first_name: 'a', last_name: 'b' })).status, 403);
    assert.equal((await guard.get('/api/access/events')).status, 200);
    assert.equal((await rh.get('/api/incidents')).status, 200);
    assert.equal((await rh.get('/api/access/events')).status, 403);
    assert.equal((await rh.put('/api/settings', { company_name: 'X' })).status, 403);
  });
  await t.test('el superadmin modifica la matriz de permisos', async () => {
    const before = (await admin.get('/api/roles')).data.matrix.seguridad;
    await admin.put('/api/roles/seguridad', { permissions: [...before, 'audit.view', 'settings.manage'] });
    const m = (await admin.get('/api/roles')).data.matrix.seguridad;
    assert.ok(m.includes('audit.view')); assert.ok(!m.includes('settings.manage'), 'permisos exclusivos no se otorgan');
    assert.equal((await guard.get('/api/audit')).status, 200);
    await admin.put('/api/roles/seguridad', { permissions: before });
    assert.equal((await guard.get('/api/audit')).status, 403);
  });
});

// ------------------------------------------------------------------
test('3. Reloj checador: kiosco, hora del servidor y cálculos', async (t) => {
  await t.test('registra dispositivo kiosco y obtiene llave', async () => {
    const z = db.one('SELECT id FROM zones WHERE is_perimeter=1').id;
    const r = await admin.post('/api/devices', { name: 'Kiosco prueba', kind: 'kiosco', zone_id: z, allow_attendance: true });
    assert.ok(r.data.key.startsWith('achd_')); ctx.kioskKey = r.data.key;
    const nope = await device('falsa').post('/api/device/identify', { method: 'qr', identifier: 'x' });
    assert.equal(nope.status, 401);
  });
  await t.test('identifica por QR y registra entrada con retardo', async () => {
    const tok = db.one("SELECT qr_token FROM credentials WHERE employee_id=? AND kind='qr'", ctx.emp1).qr_token;
    ctx.emp1Qr = 'ACH-E.' + tok;
    const k = device(ctx.kioskKey);
    const id = await k.post('/api/device/identify', { method: 'qr', identifier: ctx.emp1Qr });
    assert.equal(id.status, 200, JSON.stringify(id.data)); assert.equal(id.data.suggested, 'entrada');
    const before = Date.now();
    const p = await k.post('/api/device/punch', { method: 'qr', identifier: ctx.emp1Qr, kind: 'entrada', ts: '2000-01-01T00:00:00Z' });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    const ts = Date.parse(p.data.record.ts);
    assert.ok(ts >= before - 1000 && ts <= Date.now() + 1000, 'la hora debe ser la del servidor, no la enviada por el dispositivo');
    assert.ok(p.data.lateMin >= 39, 'debe calcular el retardo');
    const inc = db.one("SELECT * FROM incidents WHERE employee_id=? AND kind='retardo'", ctx.emp1);
    assert.ok(inc, 'se crea la incidencia de retardo automáticamente');
    const acc = db.one("SELECT * FROM access_events WHERE employee_id=? AND direction='entrada'", ctx.emp1);
    assert.ok(acc, 'el checado en zona perimetral genera evento de acceso');
  });
  await t.test('rechaza secuencias inválidas', async () => {
    const k = device(ctx.kioskKey);
    assert.equal((await k.post('/api/device/punch', { method: 'qr', identifier: ctx.emp1Qr, kind: 'entrada' })).status, 409);
    assert.equal((await k.post('/api/device/punch', { method: 'qr', identifier: ctx.emp1Qr, kind: 'regreso_comida' })).status, 409);
  });
  await t.test('comida, NIP y salida; calcula horas', async () => {
    const k = device(ctx.kioskKey);
    assert.equal((await k.post('/api/device/punch', { method: 'qr', identifier: ctx.emp1Qr, kind: 'salida_comida' })).status, 200);
    assert.equal((await admin.post(`/api/employees/${ctx.emp1}/pin`, { pin: '1234' })).status, 400, 'NIP predecible');
    assert.equal((await admin.post(`/api/employees/${ctx.emp1}/pin`, { pin: '4826' })).status, 200);
    assert.equal((await k.post('/api/device/identify', { method: 'nip', empNo: 'E-1', pin: '0000' })).status, 404);
    assert.equal((await k.post('/api/device/punch', { method: 'nip', empNo: 'E-1', pin: '4826', kind: 'regreso_comida' })).status, 200);
    assert.equal((await k.post('/api/device/punch', { method: 'nip', empNo: 'E-1', pin: '4826', kind: 'salida' })).status, 200);
    const d = (await admin.get('/api/attendance/day')).data.rows.find((r) => r.employee_id === ctx.emp1);
    assert.equal(d.status, 'retardo'); assert.equal(d.records.length, 4); assert.ok(!d.incomplete);
  });
  await t.test('registro web del empleado con geocerca', async () => {
    await admin.put('/api/settings', { geofence_lat: 19.4326, geofence_lng: -99.1332, geofence_radius_m: 200, geofence_enabled: true });
    const far = await emp2.post('/api/attendance/punch', { kind: 'entrada', lat: 20.67, lng: -103.35 });
    assert.equal(far.status, 403); assert.match(far.data.error, /fuera de la ubicación/);
    const ok = await emp2.post('/api/attendance/punch', { kind: 'entrada', lat: 19.4327, lng: -99.1333 });
    assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.equal(ok.data.record.location_ok, 1);
    await admin.put('/api/settings', { geofence_enabled: false });
    const me = (await emp2.get('/api/me/attendance')).data;
    assert.equal(me.state, 'dentro');
  });
  await t.test('los registros son inmutables y las correcciones conservan el original', async () => {
    const rec = db.one('SELECT id FROM attendance_records WHERE employee_id=? ORDER BY id LIMIT 1', ctx.emp1);
    assert.throws(() => db.run('UPDATE attendance_records SET local_time=? WHERE id=?', '00:00:00', rec.id), /inmutables/);
    assert.throws(() => db.run('DELETE FROM attendance_records WHERE id=?', rec.id), /no se pueden eliminar/);
    const short = await rh.post('/api/attendance/adjust', { action: 'anular', record_id: rec.id, reason: 'corto' });
    assert.equal(short.status, 400);
    const v = await rh.post('/api/attendance/adjust', { action: 'anular', record_id: rec.id, reason: 'Registro duplicado por error del lector' });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    assert.ok(db.one('SELECT 1 FROM attendance_records WHERE id=?', rec.id), 'el original se conserva');
    const add = await rh.post('/api/attendance/adjust', { action: 'agregar', employee_id: ctx.emp1, date: nowLocal().date, time: T.toMin(nowLocal().hm) >= 36 ? hmShift(-35) : '00:00', kind: 'entrada', reason: 'Entrada validada con bitácora de recepción' });
    assert.equal(add.status, 200, JSON.stringify(add.data));
    assert.equal(db.one('SELECT method, status FROM attendance_records WHERE id=?', add.data.recordId).status, 'correccion');
    const future = await rh.post('/api/attendance/adjust', { action: 'agregar', employee_id: ctx.emp1, date: T.addDays(nowLocal().date, 1), time: '09:00', kind: 'entrada', reason: 'Intento de registro futuro' });
    assert.equal(future.status, 400);
  });
});

// ------------------------------------------------------------------
test('4. Control de accesos físicos y zonas', async (t) => {
  const zone = (code) => db.one('SELECT * FROM zones WHERE code=?', code);
  await t.test('API de dispositivo para torniquete: zona restringida sin permiso => rechazado', async () => {
    const r = await admin.post('/api/devices', { name: 'Torniquete almacén', kind: 'torniquete', zone_id: zone('ALM').id, direction: 'entrada' });
    ctx.turnKey = r.data.key;
    const a = await device(ctx.turnKey).post('/api/device/access', { method: 'qr', identifier: ctx.emp1Qr });
    assert.equal(a.status, 200); assert.equal(a.data.granted, false); assert.match(a.data.reason, /Sin permiso/);
    assert.equal(a.data.display_name, null, 'no se revelan datos al hardware en rechazos');
    assert.ok(db.one("SELECT 1 FROM access_events WHERE result='rechazado' AND employee_id=?", ctx.emp1));
    const n = db.one("SELECT COUNT(*) c FROM notifications WHERE event='acceso_rechazado'").c;
    assert.ok(n > 0, 'se notifica el acceso rechazado');
  });
  await t.test('permiso por departamento y horario => permitido', async () => {
    const r = await admin.post('/api/zone-permissions', { zone_id: zone('ALM').id, department_id: ctx.dep, days: '1111111', start_time: '00:00', end_time: '23:59' });
    assert.equal(r.status, 200); ctx.zp = r.data.id;
    const a = await device(ctx.turnKey).post('/api/device/access', { method: 'qr', identifier: ctx.emp1Qr });
    assert.equal(a.data.granted, true); assert.ok(a.data.open_ms > 0);
    const b = await device(ctx.turnKey).post('/api/device/access', { method: 'qr', identifier: 'ACH-E.' + db.one("SELECT qr_token FROM credentials WHERE employee_id=? AND kind='qr'", ctx.emp2).qr_token });
    assert.equal(b.data.granted, false, 'otro departamento sigue sin permiso');
  });
  await t.test('tarjeta RFID: registro, bloqueo y desbloqueo', async () => {
    const r = await admin.post(`/api/employees/${ctx.emp1}/credentials`, { kind: 'rfid', uid: '04:A1:B2:C3' });
    assert.equal(r.status, 200);
    assert.equal((await admin.post(`/api/employees/${ctx.emp2}/credentials`, { kind: 'rfid', uid: '04A1B2C3' })).status, 409, 'tarjeta duplicada');
    let a = await device(ctx.turnKey).post('/api/device/access', { method: 'rfid', identifier: '04A1B2C3' });
    assert.equal(a.data.granted, true);
    await admin.patch(`/api/credentials/${r.data.id}`, { status: 'bloqueada', reason: 'Extravío' });
    a = await device(ctx.turnKey).post('/api/device/access', { method: 'rfid', identifier: '04A1B2C3' });
    assert.equal(a.data.granted, false); assert.match(a.data.reason, /bloqueada/);
    const unknown = await device(ctx.turnKey).post('/api/device/access', { method: 'rfid', identifier: 'FFFF0000' });
    assert.equal(unknown.data.granted, false);
  });
  await t.test('empleado suspendido: credenciales bloqueadas y acceso denegado', async () => {
    const qr3 = 'ACH-E.' + db.one("SELECT qr_token FROM credentials WHERE employee_id=? AND kind='qr'", ctx.emp3).qr_token;
    assert.equal((await admin.post(`/api/employees/${ctx.emp3}/status`, { status: 'suspendido' })).status, 400, 'requiere motivo');
    await admin.post(`/api/employees/${ctx.emp3}/status`, { status: 'suspendido', reason: 'Investigación administrativa' });
    const a = await device(ctx.turnKey).post('/api/device/access', { method: 'qr', identifier: qr3 });
    assert.equal(a.data.granted, false);
    assert.equal((await device(ctx.kioskKey).post('/api/device/punch', { method: 'qr', identifier: qr3, kind: 'entrada' })).status, 403);
    await admin.post(`/api/employees/${ctx.emp3}/status`, { status: 'activo' });
    const b = await device(ctx.turnKey).post('/api/device/access', { method: 'qr', identifier: qr3 });
    assert.equal(b.data.granted, true, 'al reactivar se desbloquean las credenciales');
  });
  await t.test('recepción valida y consulta permisos; presencia', async () => {
    const chk = await guard.post('/api/access/check', { zone_id: zone('RES').id, employee_id: ctx.emp1 });
    assert.equal(chk.data.allowed, false);
    const pres = (await guard.get('/api/access/presence')).data;
    assert.ok(pres.employees.some((e) => e.id === ctx.emp2), 'el empleado que checó entrada aparece dentro');
    assert.ok(!pres.employees.some((e) => e.id === ctx.emp1), 'el empleado que registró salida no aparece dentro');
  });
});

// ------------------------------------------------------------------
test('5. Visitantes: autorización del anfitrión y pases con vigencia', async (t) => {
  const perim = db.one('SELECT id FROM zones WHERE is_perimeter=1').id;
  await t.test('recepción registra visita => pendiente y notifica al anfitrión', async () => {
    const r = await guard.post('/api/visitors', { full_name: 'Visitante Prueba', company: 'ACME', host_employee_id: ctx.emp1, reason: 'Junta', id_document: 'INE 123456', plates: 'abc-123' });
    assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.status, 'pendiente');
    ctx.vis = r.data.id; ctx.pass = r.data.pass;
    const hostUser = db.one('SELECT id FROM users WHERE employee_id=?', ctx.emp1).id;
    assert.ok(db.one("SELECT 1 FROM notifications WHERE user_id=? AND event='visita_por_autorizar'", hostUser));
    assert.ok(!db.one('SELECT id_document_enc FROM visitors WHERE id=?', ctx.vis).id_document_enc.includes('123456'), 'identificación cifrada');
  });
  await t.test('pase pendiente no permite acceso', async () => {
    const a = await guard.post('/api/access/manual', { zone_id: perim, direction: 'entrada', identifier: ctx.pass });
    assert.equal(a.data.granted, false); assert.match(a.data.reason, /pendiente/);
  });
  await t.test('solo el anfitrión (o autorizado) aprueba', async () => {
    assert.equal((await emp2.post(`/api/visitors/${ctx.vis}/decision`, { decision: 'aprobar' })).status, 403);
    assert.equal((await emp.post(`/api/visitors/${ctx.vis}/decision`, { decision: 'aprobar' })).status, 200);
  });
  await t.test('entrada con pase, salida y no reingreso', async () => {
    const pub = await fetch(`${base}/api/public/pass/${ctx.pass.slice(6)}`).then((r) => r.json());
    assert.equal(pub.usable, true); assert.equal(pub.payload, ctx.pass);
    const a = await guard.post('/api/access/manual', { zone_id: perim, direction: 'entrada', identifier: ctx.pass });
    assert.equal(a.data.granted, true, JSON.stringify(a.data));
    const v = db.one('SELECT status FROM visitors WHERE id=?', ctx.vis);
    assert.equal(v.status, 'dentro');
    assert.ok((await guard.get('/api/access/presence')).data.visitors.some((x) => x.id === ctx.vis));
    assert.equal((await guard.post(`/api/visitors/${ctx.vis}/checkout`)).status, 200);
    const again = await guard.post('/api/access/manual', { zone_id: perim, direction: 'entrada', identifier: ctx.pass });
    assert.equal(again.data.granted, false); assert.match(again.data.reason, /utilizado/);
  });
  await t.test('pase vencido no permite acceso', async () => {
    const r = await emp.post('/api/me/visits', { full_name: 'Proveedor Vencido', reason: 'Entrega' });
    assert.equal(r.data.status, 'aprobado');
    db.run('UPDATE visitors SET valid_until=? WHERE id=?', new Date(Date.now() - 60000).toISOString(), r.data.id);
    const a = await guard.post('/api/access/manual', { zone_id: perim, direction: 'entrada', identifier: r.data.pass });
    assert.equal(a.data.granted, false); assert.match(a.data.reason, /vencido/);
    const pub = await fetch(`${base}/api/public/pass/${r.data.pass.slice(6)}`).then((x) => x.json());
    assert.equal(pub.usable, false); assert.equal(pub.payload, null);
  });
});

// ------------------------------------------------------------------
test('6. Incidencias, permisos y vacaciones', async (t) => {
  await t.test('empleado solicita vacaciones con validación de saldo', async () => {
    const bal = (await emp.get('/api/me/incidents')).data.vacation;
    assert.equal(bal.entitled, 14, '2 años de antigüedad => 14 días (LFT art. 76)');
    const big = await emp.post('/api/me/incidents', { kind: 'vacaciones', date_from: T.addDays(nowLocal().date, 40), date_to: T.addDays(nowLocal().date, 90), description: 'Viaje largo' });
    assert.equal(big.status, 400); assert.match(big.data.error, /exceden/);
    const r = await emp.post('/api/me/incidents', { kind: 'vacaciones', date_from: T.addDays(nowLocal().date, 40), date_to: T.addDays(nowLocal().date, 42), description: 'Descanso familiar' });
    assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.days, 3);
    ctx.vac = r.data.id;
    assert.ok(db.one("SELECT 1 FROM notifications WHERE event='solicitud_permiso'"));
    const overlap = await emp.post('/api/me/incidents', { kind: 'vacaciones', date_from: T.addDays(nowLocal().date, 41), date_to: T.addDays(nowLocal().date, 41), description: 'Traslape' });
    assert.equal(overlap.status, 409);
  });
  await t.test('RH aprueba; queda en el historial de autorizaciones', async () => {
    const r = await rh.post(`/api/incidents/${ctx.vac}/decision`, { decision: 'aprobar' });
    assert.equal(r.status, 200);
    const h = (await rh.get(`/api/incidents/${ctx.vac}`)).data.history;
    assert.deepEqual(h.map((x) => x.to_status), ['pendiente', 'aprobada']);
    assert.equal((await rh.post(`/api/incidents/${ctx.vac}/decision`, { decision: 'rechazar', note: 'x' })).status, 400, 'no se resuelve dos veces');
    const bal = (await emp.get('/api/me/incidents')).data.vacation;
    assert.equal(bal.used, 3); assert.equal(bal.available, 11);
    const u = db.one('SELECT id FROM users WHERE employee_id=?', ctx.emp1).id;
    assert.ok(db.one("SELECT 1 FROM notifications WHERE user_id=? AND event='solicitud_resuelta'", u));
  });
  await t.test('un gestor no puede aprobar sus propias solicitudes', async () => {
    const rhUser = db.one("SELECT id FROM users WHERE email='rh@test.mx'").id;
    db.run('UPDATE users SET employee_id=? WHERE id=?', ctx.emp3, rhUser);
    const own = await rh.post('/api/me/incidents', { kind: 'permiso', date_from: T.addDays(nowLocal().date, 3), description: 'Trámite personal' });
    assert.equal(own.status, 201);
    assert.equal((await rh.post(`/api/incidents/${own.data.id}/decision`, { decision: 'aprobar' })).status, 403);
  });
  await t.test('el empleado justifica un retardo y RH lo marca como justificado', async () => {
    const inc = db.one("SELECT id FROM incidents WHERE employee_id=? AND kind='retardo'", ctx.emp1);
    assert.equal((await emp.post(`/api/me/incidents/${inc.id}/justify`, { note: 'Tráfico por accidente en la vía' })).status, 200);
    assert.equal((await rh.post(`/api/incidents/${inc.id}/decision`, { decision: 'justificar', note: 'Comprobado' })).status, 200);
    assert.equal(db.one('SELECT status FROM incidents WHERE id=?', inc.id).status, 'justificada');
  });
  await t.test('el cierre de día genera faltas automáticas', async () => {
    const day = T.addDays(nowLocal().date, -2);
    db.run('DELETE FROM day_closures WHERE local_date=?', day);
    const att = require('../src/lib/attendance');
    const r = att.closeDay(day);
    assert.ok(r.created >= 1);
    assert.ok(db.one("SELECT 1 FROM incidents WHERE employee_id=? AND kind='falta' AND date_from=?", ctx.emp3, day), 'falta para quien no registró');
    // Una corrección que agrega la asistencia justifica la falta automáticamente
    const fix = await admin.post('/api/attendance/adjust', { action: 'agregar', employee_id: ctx.emp3, date: day, time: '12:00', kind: 'entrada', reason: 'Asistió; el lector estaba fuera de servicio' });
    assert.equal(fix.status, 200);
    assert.equal(db.one("SELECT status FROM incidents WHERE employee_id=? AND kind='falta' AND date_from=?", ctx.emp3, day).status, 'justificada');
  });
});

// ------------------------------------------------------------------
test('7. Reportes y exportaciones', async (t) => {
  const types = (await admin.get('/api/reports')).data.reports.map((r) => r.id);
  assert.equal(types.length, 11);
  for (const type of types) {
    await t.test(`reporte ${type}`, async () => {
      const r = await admin.get(`/api/reports/${type}?from=${T.addDays(nowLocal().date, -7)}&to=${nowLocal().date}`);
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.ok(Array.isArray(r.data.rows)); assert.ok(r.data.columns.length > 2);
    });
  }
  await t.test('filtros por empleado y departamento', async () => {
    const r = await admin.get(`/api/reports/diario?from=${nowLocal().date}&department_id=${ctx.dep2}`);
    assert.ok(r.data.rows.every((x) => x.department === 'Finanzas Prueba'));
    const inc = await admin.get(`/api/reports/incidencias?from=${T.addDays(nowLocal().date, -30)}&to=${T.addDays(nowLocal().date, 60)}&incident_kind=vacaciones`);
    assert.ok(inc.data.rows.length >= 1 && inc.data.rows.every((x) => x.kind === 'vacaciones'));
  });
  await t.test('exporta Excel, CSV y PDF válidos', async () => {
    const x = await admin.req('GET', `/api/reports/mensual?format=xlsx`, undefined, { raw: true });
    const xb = Buffer.from(await x.arrayBuffer());
    assert.equal(xb.subarray(0, 2).toString(), 'PK');
    const rows = X.readXLSX(xb);
    assert.ok(rows.some((r) => r.includes('Ana López Pérez')), 'el Excel contiene los datos');
    const c = await admin.req('GET', `/api/reports/accesos?format=csv`, undefined, { raw: true });
    assert.match(await c.text(), /Zona/);
    const p = await admin.req('GET', `/api/reports/diario?format=pdf`, undefined, { raw: true });
    const pb = Buffer.from(await p.arrayBuffer());
    assert.equal(pb.subarray(0, 5).toString(), '%PDF-'); assert.match(pb.subarray(-6).toString(), /%%EOF/);
    assert.equal((await guard.get('/api/reports/mensual')).status, 403, 'seguridad no ve reportes de asistencia');
    assert.equal((await guard.get('/api/reports/visitantes')).status, 200);
  });
  await t.test('importa empleados desde CSV con validación', async () => {
    const csv = 'numero,nombre,apellidos,curp,correo,departamento,puesto,fecha_contratacion\nI-1,Iris,Mora,,iris@test.mx,Logística Nueva,Chofer,15/03/2024\nI-2,,SinNombre,,,,,\nE-1,Ana,López Actualizada,,,,,';
    const data = 'data:text/csv;base64,' + Buffer.from(csv).toString('base64');
    const dry = await admin.post('/api/employees/import', { filename: 'e.csv', data, dryRun: true });
    assert.equal(dry.data.created, 1); assert.equal(dry.data.errors, 1);
    assert.ok(!db.one("SELECT 1 FROM employees WHERE emp_no='I-1'"), 'la validación no guarda');
    const r = await admin.post('/api/employees/import', { filename: 'e.csv', data });
    assert.equal(r.data.created, 1); assert.equal(r.data.updated, 1);
    assert.equal(db.one("SELECT hire_date FROM employees WHERE emp_no='I-1'").hire_date, '2024-03-15');
    assert.ok(db.one("SELECT 1 FROM departments WHERE name='Logística Nueva'"));
    const ex = await admin.req('GET', '/api/employees/export?format=xlsx', undefined, { raw: true });
    const back = X.readXLSX(Buffer.from(await ex.arrayBuffer()));
    assert.ok(back.some((row) => row.includes('LOPA900101MDFPRN09')), 'exportación incluye CURP descifrada para personal autorizado');
  });
  await t.test('dashboard calcula estadísticas reales', async () => {
    const d = (await admin.get('/api/dashboard')).data;
    assert.ok(d.cards.total >= 4); assert.ok(d.cards.present >= 2); assert.equal(d.weekly.length, 7); assert.ok(d.activity.length > 0);
  });
});

// ------------------------------------------------------------------
test('8. Auditoría, notificaciones y respaldo', async (t) => {
  await t.test('la bitácora registra acciones y es inalterable', async () => {
    const r = (await admin.get('/api/audit?q=empleado.crear')).data;
    assert.ok(r.total >= 3);
    assert.throws(() => db.run("UPDATE audit_log SET action='x' WHERE id=1"), /inmutable/);
    assert.throws(() => db.run('DELETE FROM audit_log WHERE id=1'), /inmutable/);
    const v = (await admin.get('/api/audit/verify')).data;
    assert.equal(v.ok, true);
  });
  await t.test('detecta alteraciones fuera de la aplicación', async () => {
    db.get().exec('DROP TRIGGER audit_no_update');
    db.run("UPDATE audit_log SET user_email='intruso@x' WHERE id=2");
    const v = (await admin.get('/api/audit/verify')).data;
    assert.equal(v.ok, false); assert.equal(v.brokenAt, 2);
  });
  await t.test('preferencias de notificación por departamento', async () => {
    await rh.put('/api/notifications/preferences', { preferences: [{ event: 'entrada', enabled: true, department_id: ctx.dep2 }] });
    const before = db.one("SELECT COUNT(*) c FROM notifications WHERE event='entrada' AND user_id=(SELECT id FROM users WHERE email='rh@test.mx')").c;
    await emp2.post('/api/attendance/punch', { kind: 'salida' });
    await emp2.post('/api/attendance/punch', { kind: 'entrada' }).catch(() => {});
    const k = device(ctx.kioskKey);
    await k.post('/api/device/punch', { method: 'qr', identifier: ctx.emp1Qr, kind: 'entrada' });
    const afterN = db.one("SELECT COUNT(*) c FROM notifications WHERE event='entrada' AND user_id=(SELECT id FROM users WHERE email='rh@test.mx')").c;
    assert.equal(afterN - before, 1, 'solo recibe entradas del departamento configurado');
    const n = (await rh.get('/api/notifications')).data;
    assert.ok(n.unread > 0);
    await rh.post('/api/notifications/read');
    assert.equal((await rh.get('/api/notifications')).data.unread, 0);
  });
  await t.test('crea respaldo consistente', async () => {
    const r = await admin.post('/api/backups');
    assert.equal(r.status, 200); assert.ok(fs.existsSync(path.join(process.env.BACKUP_DIR, r.data.name)));
  });
  await t.test('política de conservación: depura asistencia antigua y anonimiza visitantes', async () => {
    db.run("INSERT INTO attendance_records(employee_id,ts,local_date,local_time,kind,method) VALUES (?, '2015-01-05T15:00:00Z', '2015-01-05', '09:00:00', 'entrada', 'qr')", ctx.emp1);
    db.run("UPDATE visitors SET created_at='2015-01-01T00:00:00Z' WHERE id=?", ctx.vis);
    const r = require('../src/lib/jobs').retention();
    assert.ok(r.purged >= 1);
    assert.ok(!db.one("SELECT 1 FROM attendance_records WHERE local_date='2015-01-05'"));
    assert.ok(db.one('SELECT COUNT(*) c FROM attendance_records').c > 5, 'los registros vigentes se conservan');
    const v = db.one('SELECT full_name, id_document_enc, anonymized FROM visitors WHERE id=?', ctx.vis);
    assert.equal(v.anonymized, 1); assert.equal(v.id_document_enc, null);
    assert.throws(() => db.run("DELETE FROM attendance_records WHERE id=(SELECT MAX(id) FROM attendance_records)"), /no se pueden eliminar/, 'fuera del proceso de retención sigue protegido');
  });
  await t.test('los datos persisten tras cerrar sesión', async () => {
    await emp.post('/api/auth/logout');
    await emp.login('ana@test.mx');
    const me = (await emp.get('/api/me/attendance')).data;
    assert.ok(me.records.length >= 4);
  });
});

// ------------------------------------------------------------------
test('9. Primer uso desde el navegador (solo si no hay usuarios)', async () => {
  const c = new Client();
  const st = await c.get('/api/setup/status');
  assert.equal(st.data.needed, false, 'con usuarios existentes no se ofrece');
  const r = await c.post('/api/setup', { company: 'X', name: 'Y', email: 'z@x.mx', password: 'Segura12345' });
  assert.equal(r.status, 403, 'no se puede crear otro superadmin');
});

// ------------------------------------------------------------------
test('10. Eliminar dispositivos', async () => {
  // Sin registros: se borra por completo
  const nuevo = await admin.post('/api/devices', { name: 'Lector de prueba', kind: 'lector_qr' });
  assert.equal(nuevo.status, 200);
  assert.equal((await admin.del(`/api/devices/${nuevo.data.id}`)).status, 200);
  assert.ok(!db.one('SELECT 1 FROM devices WHERE id=?', nuevo.data.id), 'sin historial se elimina la fila');
  // Con registros de asistencia: se oculta, se desactiva y su llave deja de funcionar; el historial se conserva
  const kiosco = db.one("SELECT id FROM devices WHERE name='Kiosco prueba'");
  const antes = db.one('SELECT COUNT(*) c FROM attendance_records WHERE device_id=?', kiosco.id).c;
  assert.ok(antes > 0);
  assert.equal((await admin.del(`/api/devices/${kiosco.id}`)).status, 200);
  const lista = (await admin.get('/api/devices')).data.devices;
  assert.ok(!lista.some((d) => d.id === kiosco.id), 'ya no aparece en la lista');
  assert.equal((await device(ctx.kioskKey).post('/api/device/punch', { method: 'qr', identifier: ctx.emp1Qr, kind: 'entrada' })).status, 401);
  assert.equal(db.one('SELECT COUNT(*) c FROM attendance_records WHERE device_id=?', kiosco.id).c, antes, 'los registros se conservan');
  assert.equal((await admin.del(`/api/devices/${kiosco.id}`)).status, 404);
  // El portal web es del sistema
  const web = db.one("SELECT id FROM devices WHERE kind='web'");
  assert.equal((await admin.del(`/api/devices/${web.id}`)).status, 400);
  // Un usuario sin permiso no puede borrar
  const otro = await admin.post('/api/devices', { name: 'Otro', kind: 'kiosco' });
  assert.equal((await emp.del(`/api/devices/${otro.data.id}`)).status, 403);
});

test('11. Migración: base anterior sin columna deleted_at', () => {
  const { DatabaseSync } = require('node:sqlite');
  const f = path.join(tmp, 'vieja.db');
  const d = new DatabaseSync(f);
  d.exec("CREATE TABLE devices (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, zone_id INTEGER, direction TEXT NOT NULL DEFAULT 'ambos', allow_attendance INTEGER NOT NULL DEFAULT 0, key_hash TEXT UNIQUE, key_prefix TEXT, vendor TEXT, model TEXT, ip_address TEXT, status TEXT NOT NULL DEFAULT 'activo', last_seen_at TEXT, created_at TEXT)");
  d.close();
  const d2 = new DatabaseSync(f);
  d2.exec("INSERT INTO devices(name,kind) VALUES ('viejo','kiosco')");
  db.migrate(d2);
  const cols = d2.prepare('PRAGMA table_info(devices)').all().map((c) => c.name);
  assert.ok(cols.includes('deleted_at'), 'se agrega la columna');
  assert.equal(d2.prepare('SELECT name FROM devices').get().name, 'viejo', 'los datos existentes se conservan');
  db.migrate(d2); // ejecutarla dos veces no falla
  d2.close();
});
