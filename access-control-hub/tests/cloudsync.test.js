'use strict';
// Respaldo continuo: simula Supabase Storage localmente
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ach-cloud-'));
const store = {}; let buckets = 0, auth = null;
const mock = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    auth = req.headers.apikey;
    if (req.method === 'POST' && req.url === '/storage/v1/bucket') { buckets++; res.writeHead(buckets > 1 ? 400 : 200); return res.end(buckets > 1 ? '{"error":"Duplicate","message":"The resource already exists"}' : '{}'); }
    const m = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/.exec(req.url);
    if (m && req.method === 'GET') { if (!store[m[2]]) { res.writeHead(400); return res.end('{"statusCode":"404","error":"not_found","message":"Object not found"}'); } res.writeHead(200); return res.end(store[m[2]]); }
    if (m && req.method === 'POST') { store[m[2]] = Buffer.concat(chunks); res.writeHead(200); return res.end('{}'); }
    res.writeHead(404); res.end();
  });
});
test('restaura y sube la base de datos', async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.SUPABASE_URL = `http://127.0.0.1:${mock.address().port}`; process.env.SUPABASE_SERVICE_KEY = 'sb_secret_prueba';
  process.env.DB_PATH = path.join(tmp, 'a.db'); process.env.APP_ENCRYPTION_KEY = 'x'.repeat(40); process.env.BACKUP_DIR = path.join(tmp, 'b');
  const cloud = require('../src/lib/cloudsync');
  const { start } = require('../src/server');
  const s = await start({ port: 0, host: '127.0.0.1' });
  const db = require('../src/lib/db');
  assert.equal(store['ach.db'], undefined, 'primer arranque sin copia previa');
  db.setSetting('company_name', 'Empresa en la nube');
  assert.equal(await cloud.upload(), true, 'sube al detectar cambios');
  assert.equal(await cloud.upload(), false, 'no sube si no hay cambios');
  assert.equal(auth, 'sb_secret_prueba');
  assert.equal(store['ach.db'].subarray(0, 15).toString(), 'SQLite format 3');
  s.close(); cloud.stop(); db.close();
  // Simula un reinicio del hosting: disco vacío, se restaura desde la nube
  const fresh = path.join(tmp, 'restaurada', 'b.db');
  const r = await cloud.restore(fresh);
  assert.equal(r.restored, true);
  db.open(fresh);
  assert.equal(db.setting('company_name'), 'Empresa en la nube');
  db.close();
  // Si Supabase falla, no arranca (protege los datos)
  const prev = process.env.SUPABASE_URL; mock.close();
  await assert.rejects(() => cloud.restore(path.join(tmp, 'c.db')));
  fs.rmSync(tmp, { recursive: true, force: true });
});
