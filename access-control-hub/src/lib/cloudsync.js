'use strict';
/**
 * Respaldo continuo en Supabase Storage (plan gratuito).
 * Permite usar hostings gratuitos cuyo disco se borra al reiniciar (p. ej. Render Free):
 *  - Al arrancar, descarga la última copia de la base de datos.
 *  - Mientras funciona, sube una copia consistente cada vez que hay cambios (cada 20 s como máximo).
 *  - Al apagarse, sube los últimos cambios.
 * Se activa solo si existen SUPABASE_URL y SUPABASE_SERVICE_KEY.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const URL_ = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = (process.env.SUPABASE_SERVICE_KEY || '').trim();
const BUCKET = process.env.SUPABASE_BUCKET || 'access-control-hub';
const OBJECT = 'ach.db';
const enabled = () => !!(URL_ && KEY);

function headers(extra = {}) {
  const h = { apikey: KEY, ...extra };
  if (KEY.startsWith('eyJ')) h.Authorization = `Bearer ${KEY}`; // clave service_role (JWT); las claves sb_secret_ van solo en apikey
  return h;
}
async function req(method, p, body, extra) {
  return fetch(`${URL_}/storage/v1/${p}`, { method, headers: headers(extra), body, signal: AbortSignal.timeout(60000) });
}
const isMissing = async (res) => res.status === 404 || (res.status === 400 && /not.?found/i.test(await res.clone().text()));

async function ensureBucket() {
  const r = await req('POST', 'bucket', JSON.stringify({ id: BUCKET, name: BUCKET, public: false }), { 'Content-Type': 'application/json' });
  if (r.ok) return;
  const t = await r.text();
  if (/already exists|duplicate|409/i.test(t) || r.status === 409) return;
  throw new Error(`No se pudo preparar el almacenamiento en Supabase (${r.status}): ${t.slice(0, 200)}`);
}

/** Descarga la base antes de abrirla. Si Supabase no responde, NO arranca (para no sobrescribir datos con una base vacía). */
async function restore(dbPath) {
  if (!enabled()) return { enabled: false };
  await ensureBucket();
  const res = await req('GET', `object/${BUCKET}/${OBJECT}`);
  if (await isMissing(res)) { console.log('[respaldo] No hay copia previa en Supabase: se inicia una base nueva.'); return { enabled: true, restored: false }; }
  if (!res.ok) throw new Error(`No se pudo descargar la base desde Supabase (${res.status}). Se detiene para proteger los datos.`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new Error('La copia en Supabase no es una base de datos válida. Se detiene para proteger los datos.');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  for (const ext of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbPath + ext); } catch {} }
  fs.writeFileSync(dbPath, buf);
  console.log(`[respaldo] Base restaurada desde Supabase (${(buf.length / 1024).toFixed(0)} KB).`);
  return { enabled: true, restored: true };
}

let keepTimer = null;
let lastChanges = -1, busy = false, timer = null, lastOk = null, lastError = null;
async function upload(force = false) {
  if (!enabled() || busy) return false;
  const db = require('./db');
  const changes = db.one('SELECT total_changes() c').c;
  if (!force && changes === lastChanges) return false;
  busy = true;
  const tmp = path.join(os.tmpdir(), `ach-sync-${process.pid}.db`);
  try {
    try { fs.unlinkSync(tmp); } catch {}
    db.get().exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const body = fs.readFileSync(tmp);
    const res = await req('POST', `object/${BUCKET}/${OBJECT}`, body, { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true', 'cache-control': 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    lastChanges = changes; lastOk = new Date().toISOString(); lastError = null;
    return true;
  } catch (e) {
    lastError = e.message; console.error('[respaldo] Error al subir la copia:', e.message);
    return false;
  } finally { busy = false; try { fs.unlinkSync(tmp); } catch {} }
}

function start() {
  if (!enabled() || timer) return;
  lastChanges = require('./db').one('SELECT total_changes() c').c; // la base recién restaurada ya está en la nube
  timer = setInterval(() => upload(), 20000);
  // Actividad periódica para que Supabase no pause el proyecto gratuito por inactividad
  const keep = () => req('POST', `object/list/${BUCKET}`, JSON.stringify({ prefix: '', limit: 1 }), { 'Content-Type': 'application/json' }).catch(() => {});
  keepTimer = setInterval(keep, 6 * 3600 * 1000); keepTimer.unref();
  const bye = async (sig) => { clearInterval(timer); console.log(`[respaldo] ${sig}: guardando últimos cambios…`); await upload(); process.exit(0); };
  process.once('SIGTERM', () => bye('SIGTERM'));
  process.once('SIGINT', () => bye('SIGINT'));
}
function stop() { clearInterval(timer); clearInterval(keepTimer); timer = null; }
const status = () => ({ enabled: enabled(), lastOk, lastError });

module.exports = { restore, upload, start, stop, status, enabled };
