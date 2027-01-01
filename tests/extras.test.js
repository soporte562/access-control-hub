'use strict';
// Avisos por correo (Brevo simulado), eliminar departamentos/zonas/turnos, cumpleaños y aniversarios
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ach-extras-'));
const mails = []; let fail = false;
const mock = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    if (fail) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"code":"unauthorized","message":"Key not found"}'); }
    mails.push({ key: req.headers['api-key'], body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.writeHead(201, { 'content-type': 'application/json' }); res.end('{"messageId":"<x@brevo>"}');
  });
});

let server, base, db, mailer, T, att, cookie = '';
const req = async (method, url, body) => {
  const h = { 'x-requested-with': 'ach' }; if (cookie) h.cookie = cookie; if (body) h['content-type'] = 'application/json';
  const r = await fetch(base + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  return { status: r.status, data: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() };
};

before(async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  Object.assign(process.env, {
    DB_PATH: path.join(tmp, 'x.db'), UPLOADS_DIR: path.join(tmp, 'u'), BACKUP_DIR: path.join(tmp, 'b'), APP_ENCRYPTION_KEY: 'k'.repeat(40),
    BREVO_API_URL: `http://127.0.0.1:${mock.address().port}/v3/smtp/email`, BREVO_API_KEY: 'xkeysib-prueba', MAIL_FROM: 'avisos@flap.test', PUBLIC_URL: 'https://checador.flap.test',
  });
  ({ start: server } = { start: require('../src/server').start });
  server = await server({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${server.address().port}`;
  db = require('../src/lib/db'); mailer = require('../src/lib/mailer'); T = require('../src/lib/time'); att = require('../src/lib/attendance');
  mailer.stop();
  const r = await req('POST', '/api/setup', { company: 'FLAP Consultores', name: 'Soporte', email: 'soporte@flap.test', password: 'Segura-12345' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
});
after(() => { server.close(); mock.close(); });

test('recordatorio por correo a quien no checó y resumen semanal', async () => {
  const today = att.today();
  const sh = db.run("INSERT INTO shifts(name,start_time,end_time,tolerance_min,days) VALUES ('Oficina','09:00','18:00',10,'1111111')").lastInsertRowid;
  const dep = db.run('INSERT INTO departments(name,default_shift_id) VALUES (?,?)', 'Ventas', sh).lastInsertRowid;
  const ana = db.run("INSERT INTO employees(emp_no,first_name,last_name,email,department_id,hire_date) VALUES ('A1','Ana','López','ana@flap.test',?,'2020-01-01')", dep).lastInsertRowid;
  db.run("INSERT INTO employees(emp_no,first_name,last_name,email,department_id,hire_date) VALUES ('B1','Beto','Ruiz','beto@flap.test',?,'2020-01-01')", dep);
  db.run("INSERT INTO employees(emp_no,first_name,last_name,email,department_id,hire_date,is_demo) VALUES ('D1','Demo','Demo','demo@demo.local',?,'2020-01-01',1)", dep);
  db.run("INSERT INTO attendance_records(employee_id,ts,local_date,local_time,kind,method) VALUES (?,?,?,'09:02:00','entrada','qr')", ana, new Date().toISOString(), today);
  const at = (hm) => T.zoned(today, hm, att.tz());

  // Desactivado: no envía
  assert.equal(await mailer.reminders(at('12:00')), 0);
  // Configuración desde la API
  let r = await req('PUT', '/api/settings', { mail_reminder_enabled: true, mail_reminder_after_min: 30 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await mailer.reminders(at('09:30')), 0, 'antes de 9:00 + 10 + 30 no se envía');
  assert.equal(await mailer.reminders(at('09:45')), 1, 'solo a Beto: Ana ya checó y el demo se omite');
  assert.equal(mails.at(-1).body.to[0].email, 'beto@flap.test');
  assert.equal(mails.at(-1).key, 'xkeysib-prueba');
  assert.equal(mails.at(-1).body.sender.email, 'avisos@flap.test');
  assert.match(mails.at(-1).body.htmlContent, /09:00/);
  assert.match(mails.at(-1).body.htmlContent, /checador\.flap\.test/);
  assert.equal(await mailer.reminders(at('10:30')), 0, 'una sola vez al día');
  assert.equal(await mailer.reminders(at('18:30')), 0);

  // Resumen semanal
  r = await req('PUT', '/api/settings', { mail_summary_enabled: true, mail_summary_to: 'nota-valida' });
  assert.equal(r.status, 400, 'valida los correos');
  const dow = T.dowOf(today) + 1;
  r = await req('PUT', '/api/settings', { mail_summary_to: 'direccion@flap.test, rh@flap.test', mail_summary_day: dow, mail_summary_hour: '23:59', mail_summary_enabled: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await mailer.weekly(at('12:00')), false, 'antes de la hora no se envía');
  db.setSetting('mail_summary_hour', '00:00');
  assert.equal(await mailer.weekly(at('12:00')), true);
  const sum = mails.at(-1).body;
  assert.deepEqual(sum.to.map((t) => t.email), ['direccion@flap.test', 'rh@flap.test']);
  assert.match(sum.htmlContent, /Beto Ruiz/);
  assert.doesNotMatch(sum.htmlContent, /Demo Demo/);
  assert.equal(await mailer.weekly(at('13:00')), false, 'un resumen por semana');

  // Botones de prueba
  r = await req('POST', '/api/mail/test', {});
  assert.equal(r.status, 200); assert.equal(mails.at(-1).body.to[0].email, 'soporte@flap.test');
  r = await req('POST', '/api/mail/summary-now', {});
  assert.equal(r.status, 200); assert.equal(r.data.to, 2);
  // Error de Brevo: se informa
  fail = true;
  r = await req('POST', '/api/mail/test', {});
  assert.equal(r.status, 400); assert.match(r.data.error, /401/);
  assert.match((await req('GET', '/api/mail/status')).data.lastError, /401/);
  fail = false;
});

test('eliminar departamentos, zonas y turnos', async () => {
  // Departamento con empleados: quedan sin departamento
  const dep = (await req('POST', '/api/departments', { name: 'Temporal' })).data.id;
  const pos = (await req('POST', '/api/positions', { name: 'Auxiliar', department_id: dep })).data.id;
  const emp = (await req('POST', '/api/employees', { emp_no: 'T1', first_name: 'Tere', last_name: 'Paz', department_id: dep, position_id: pos })).data.id;
  let r = await req('DELETE', `/api/departments/${dep}`);
  assert.equal(r.status, 200); assert.equal(r.data.employees, 1);
  assert.equal(db.one('SELECT department_id FROM employees WHERE id=?', emp).department_id, null);
  assert.equal(db.one('SELECT department_id FROM positions WHERE id=?', pos).department_id, null, 'el puesto pasa a General');

  // Zona sin historial: se borra; con historial: se oculta y libera nombre y código
  const z1 = (await req('POST', '/api/zones', { name: 'Bodega', code: 'BOD' })).data.id;
  assert.equal((await req('DELETE', `/api/zones/${z1}`)).status, 200);
  assert.ok(!db.one('SELECT 1 FROM zones WHERE id=?', z1));
  const z2 = (await req('POST', '/api/zones', { name: 'Sala', code: 'SALA' })).data.id;
  db.run("INSERT INTO access_events(ts,zone_id,subject_type,direction,method,result) VALUES (?,?,'desconocido','entrada','manual','rechazado')", new Date().toISOString(), z2);
  assert.equal((await req('DELETE', `/api/zones/${z2}`)).status, 200);
  assert.ok(!(await req('GET', '/api/zones')).data.zones.some((z) => z.id === z2), 'ya no aparece');
  assert.equal(db.one('SELECT COUNT(*) c FROM access_events WHERE zone_id=?', z2).c, 1, 'el historial se conserva');
  assert.equal((await req('POST', '/api/zones', { name: 'Sala', code: 'SALA' })).status, 200, 'el nombre se puede reutilizar');
  const per = db.all('SELECT id FROM zones WHERE is_perimeter=1 AND deleted_at IS NULL');
  if (per.length === 1) assert.equal((await req('DELETE', `/api/zones/${per[0].id}`)).status, 400, 'no se elimina el único perímetro');

  // Turno: con rotación no; sin rotación sí
  const s1 = (await req('POST', '/api/shifts', { name: 'Mañana', start_time: '07:00', end_time: '15:00' })).data.id;
  const s2 = (await req('POST', '/api/shifts', { name: 'Tarde', start_time: '15:00', end_time: '23:00' })).data.id;
  const today = att.today();
  const rot = (await req('POST', '/api/schedule-assignments', { employee_id: emp, start_date: today, rotation: [s1, s2] })).data.id;
  r = await req('DELETE', `/api/shifts/${s1}`);
  assert.equal(r.status, 400); assert.match(r.data.error, /rotación/);
  await req('DELETE', `/api/schedule-assignments/${rot}`);
  assert.equal((await req('POST', '/api/schedule-assignments', { employee_id: emp, start_date: today, shift_id: s1 })).status, 200);
  r = await req('DELETE', `/api/shifts/${s1}`);
  assert.equal(r.status, 200); assert.equal(r.data.assignments, 1);
  assert.ok(!db.one('SELECT 1 FROM shifts WHERE id=?', s1));
});

test('cumpleaños y aniversarios en el panel', async () => {
  const today = att.today();
  const md = (n) => T.addDays(today, n).slice(5);
  const y = Number(today.slice(0, 4));
  // Cumpleaños hoy, aniversario de 3 años en 5 días, ingreso de este año (sin aniversario), cumpleaños en 40 días (fuera de rango)
  const a = (await req('POST', '/api/employees', { emp_no: 'C1', first_name: 'Carla', last_name: 'Ríos', birth_date: `1990-${md(0)}` })).data.id;
  await req('POST', '/api/employees', { emp_no: 'C2', first_name: 'Hugo', last_name: 'Mora', hire_date: `${Number(T.addDays(today, 5).slice(0, 4)) - 3}-${md(5)}` });
  await req('POST', '/api/employees', { emp_no: 'C3', first_name: 'Iván', last_name: 'Gil', hire_date: today, birth_date: `1985-${md(40)}` });
  assert.equal((await req('POST', '/api/employees', { emp_no: 'C4', first_name: 'X', last_name: 'Y', birth_date: '2999-01-01' })).status, 400, 'fecha futura no válida');
  const d = (await req('GET', '/api/dashboard')).data;
  const c = d.celebrations;
  assert.ok(c.find((x) => x.name === 'Carla Ríos' && x.kind === 'cumpleanos' && x.inDays === 0));
  const h = c.find((x) => x.name === 'Hugo Mora');
  assert.ok(h && h.kind === 'aniversario' && h.years === 3 && h.inDays === 5, JSON.stringify(h));
  assert.ok(!c.some((x) => x.name === 'Iván Gil'));
  // La fecha de nacimiento se conserva si otra pantalla no la envía
  await req('PUT', `/api/employees/${a}`, { emp_no: 'C1', first_name: 'Carla', last_name: 'Ríos Paz' });
  assert.equal(db.one('SELECT birth_date FROM employees WHERE id=?', a).birth_date, `1990-${md(0)}`);
});
