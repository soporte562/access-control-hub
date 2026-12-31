'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');

// ---- Clave maestra ----
let KEY;
function masterKey() {
  if (KEY) return KEY;
  let hex = config.encryptionKey;
  if (!hex) {
    // Desarrollo: generar y guardar una clave local. En producción defina APP_ENCRYPTION_KEY.
    const f = path.join(path.dirname(config.dbPath), '.encryption-key');
    if (fs.existsSync(f)) hex = fs.readFileSync(f, 'utf8').trim();
    else {
      hex = crypto.randomBytes(32).toString('hex');
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, hex, { mode: 0o600 });
      console.warn('[seguridad] APP_ENCRYPTION_KEY no definida: se generó una clave local en', f);
    }
  }
  if (/^[0-9a-fA-F]{64}$/.test(hex)) KEY = Buffer.from(hex, 'hex');
  else if (hex.length >= 32) KEY = crypto.createHash('sha256').update(hex).digest(); // p. ej. valor generado por el hosting
  else throw new Error('APP_ENCRYPTION_KEY debe tener al menos 32 caracteres');
  return KEY;
}
const subKey = (label) => crypto.createHmac('sha256', masterKey()).update(label).digest();

// ---- Contraseñas y NIP (scrypt) ----
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
function hashSecret(plain) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(plain), salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${dk.toString('base64')}`;
}
function verifySecret(plain, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [alg, N, r, p, saltB64, dkB64] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const dk = Buffer.from(dkB64, 'base64');
  const test = crypto.scryptSync(String(plain), Buffer.from(saltB64, 'base64'), dk.length, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return crypto.timingSafeEqual(dk, test);
}
// Hash ficticio para igualar tiempos cuando el usuario no existe
const DUMMY_HASH = hashSecret('dummy-password-for-timing');

// ---- Cifrado de datos sensibles (AES-256-GCM) ----
function encrypt(plain) {
  if (plain === null || plain === undefined || plain === '') return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', subKey('data-encryption'), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}
function decrypt(blob) {
  if (!blob) return null;
  try {
    const [v, iv, tag, ct] = blob.split(':');
    if (v !== 'v1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', subKey('data-encryption'), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8');
  } catch { return null; }
}
// HMAC determinista para búsquedas/unicidad sin guardar el valor en claro
function blindIndex(value, label = 'idx') {
  return crypto.createHmac('sha256', subKey('blind-' + label)).update(String(value).trim().toUpperCase()).digest('hex');
}

const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

function maskCurp(c) { return c ? c.slice(0, 4) + '••••••' + c.slice(-4) : null; }

function passwordProblems(pw, minLen = 10) {
  const p = [];
  if (typeof pw !== 'string' || pw.length < minLen) p.push(`al menos ${minLen} caracteres`);
  if (!/[A-Z]/.test(pw || '')) p.push('una mayúscula');
  if (!/[a-z]/.test(pw || '')) p.push('una minúscula');
  if (!/[0-9]/.test(pw || '')) p.push('un número');
  return p;
}

module.exports = { hashSecret, verifySecret, DUMMY_HASH, encrypt, decrypt, blindIndex, randomToken, sha256, maskCurp, passwordProblems, masterKey };
