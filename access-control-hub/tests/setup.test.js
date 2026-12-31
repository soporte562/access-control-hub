'use strict';
// Primer uso en una base vacía
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ach-setup-'));
process.env.DB_PATH = path.join(tmp, 'db.sqlite'); process.env.BACKUP_DIR = path.join(tmp, 'b'); process.env.UPLOADS_DIR = path.join(tmp, 'u');
process.env.APP_ENCRYPTION_KEY = 'ZXN0ZSBlcyB1biB2YWxvciBnZW5lcmFkbyBwb3IgZWwgaG9zdGluZw=='; // formato base64 como el de Render
const { start } = require('../src/server');
test('crea el superadministrador desde el navegador una sola vez', async () => {
  const s = await start({ port: 0, host: '127.0.0.1' }); const base = `http://127.0.0.1:${s.address().port}`;
  const h = { 'content-type': 'application/json', 'x-requested-with': 'ach' };
  assert.equal((await (await fetch(base + '/api/setup/status')).json()).needed, true);
  const bad = await fetch(base + '/api/setup', { method: 'POST', headers: h, body: JSON.stringify({ company: 'A', name: 'B', email: 'a@b.mx', password: 'corta' }) });
  assert.equal(bad.status, 400);
  const ok = await fetch(base + '/api/setup', { method: 'POST', headers: h, body: JSON.stringify({ company: 'Acme', name: 'Dueño', email: 'dueno@acme.mx', password: 'Segura12345', demo: true }) });
  assert.equal(ok.status, 200);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  const me = await (await fetch(base + '/api/auth/me', { headers: { cookie } })).json();
  assert.equal(me.user.role, 'superadmin'); assert.equal(me.company.name, 'Acme');
  const db = require('../src/lib/db');
  assert.equal(db.one("SELECT COUNT(*) c FROM users WHERE email LIKE '%@demo.local'").c, 0, 'sin cuentas demo con contraseña conocida');
  assert.ok(db.one('SELECT COUNT(*) c FROM employees WHERE is_demo=1').c > 0, 'datos demo cargados');
  const again = await fetch(base + '/api/setup', { method: 'POST', headers: h, body: JSON.stringify({ company: 'X', name: 'Y', email: 'x@y.mx', password: 'Segura12345' }) });
  assert.equal(again.status, 403);
  s.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true });
});
