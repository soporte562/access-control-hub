'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('./config');

class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
const bad = (msg, details) => new HttpError(400, msg, details);
const forbidden = (msg = 'No tiene permiso para realizar esta acción') => new HttpError(403, msg);
const notFound = (msg = 'Registro no encontrado') => new HttpError(404, msg);

// ---- Router ----
const routes = [];
function route(method, pattern, opts, handler) {
  if (typeof opts === 'function') { handler = opts; opts = {}; }
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-zA-Z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, opts, handler });
}
function match(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (m) return { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

// ---- Cuerpo de la petición ----
function readBody(req, limit = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'La solicitud es demasiado grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseCookies(h = '') {
  const out = {};
  for (const part of h.split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}
function clientIp(req) {
  if (config.trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
  return req.socket.remoteAddress;
}

// ---- Respuestas ----
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};
function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function file(res, buf, type, filename) {
  const h = { ...SEC_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Length': buf.length };
  if (filename) h['Content-Disposition'] = `attachment; filename="${filename.replace(/[^\w.\-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
  res.writeHead(200, h); res.end(buf);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2' };
function serveStatic(req, res, pathname) {
  const pub = path.join(config.root, 'public');
  let p = path.normalize(path.join(pub, pathname));
  if (!p.startsWith(pub)) return false;
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) return false;
  const buf = fs.readFileSync(p);
  const etag = '"' + crypto.createHash('sha1').update(buf).digest('base64').slice(0, 16) + '"';
  if (req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return true; }
  res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream', ETag: etag, 'Cache-Control': 'no-cache' });
  res.end(buf);
  return true;
}

// ---- Límite de frecuencia en memoria ----
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) { b = { n: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.n++;
  if (b.n > max) throw new HttpError(429, 'Demasiados intentos. Espere un momento e intente de nuevo.');
}
setInterval(() => { const n = Date.now(); for (const [k, b] of buckets) if (b.reset < n) buckets.delete(k); }, 60000).unref();

// ---- Validación ----
function str(v, { name, max = 200, min = 0, required = false, pattern } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(`El campo "${name}" es obligatorio`); return null; }
  const s = String(v).trim();
  if (required && !s) throw bad(`El campo "${name}" es obligatorio`);
  if (s.length > max) throw bad(`El campo "${name}" excede ${max} caracteres`);
  if (s.length < min) throw bad(`El campo "${name}" requiere al menos ${min} caracteres`);
  if (pattern && s && !pattern.test(s)) throw bad(`El campo "${name}" no tiene un formato válido`);
  return s || null;
}
function int(v, { name, min = -Infinity, max = Infinity, required = false } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(`El campo "${name}" es obligatorio`); return null; }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`El campo "${name}" debe ser un número entero válido`);
  return n;
}
function oneOf(v, list, { name, required = false } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(`El campo "${name}" es obligatorio`); return null; }
  if (!list.includes(v)) throw bad(`Valor no válido para "${name}"`);
  return v;
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CURP = /^[A-Z][AEIOUX][A-Z]{2}\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[HMX](AS|BC|BS|CC|CL|CM|CS|CH|DF|DG|GT|GR|HG|JC|MC|MN|MS|NT|NL|OC|PL|QT|QR|SP|SL|SR|TC|TS|TL|VZ|YN|ZS|NE)[B-DF-HJ-NP-TV-Z]{3}[A-Z\d]\d$/;

// Imagen en data URL -> archivo en uploads (valida firma real del archivo)
function saveImage(dataUrl, prefix) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw bad('La imagen debe ser PNG, JPG o WEBP');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 2 * 1024 * 1024) throw bad('La imagen excede 2 MB');
  const sig = buf.subarray(0, 12);
  const ok = (sig[0] === 0x89 && sig[1] === 0x50) || (sig[0] === 0xff && sig[1] === 0xd8) || (sig.toString('ascii', 0, 4) === 'RIFF' && sig.toString('ascii', 8, 12) === 'WEBP');
  if (!ok) throw bad('El archivo no es una imagen válida');
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const name = `${prefix}-${crypto.randomBytes(12).toString('hex')}.${ext}`;
  require('./db').run('INSERT INTO files(name,mime,data) VALUES (?,?,?)', name, 'image/' + m[1], buf);
  return name;
}
// Lee una fotografía (base de datos; archivos antiguos en disco como respaldo)
function readImage(name) {
  const r = require('./db').one('SELECT mime, data FROM files WHERE name=?', name);
  if (r) return { mime: r.mime, data: Buffer.from(r.data) };
  const p = path.join(config.uploadsDir, path.basename(name));
  if (!fs.existsSync(p)) return null;
  const ext = path.extname(name).slice(1);
  return { mime: ext === 'jpg' ? 'image/jpeg' : 'image/' + ext, data: fs.readFileSync(p) };
}

module.exports = { HttpError, bad, forbidden, notFound, route, match, routes, readBody, parseCookies, clientIp, json, file, serveStatic, rateLimit, str, int, oneOf, EMAIL, CURP, saveImage, readImage, SEC_HEADERS };
