// Utilidades de interfaz: escape, iconos, toasts, modales, tablas
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const P = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  door: '<path d="M13 4h3a2 2 0 0 1 2 2v14"/><path d="M2 20h3"/><path d="M13 20h9"/><path d="M10 12v.01"/><path d="M13 4.56v16.16a1 1 0 0 1-1.24.97L5 20V5.56a2 2 0 0 1 1.52-1.94l4-1A2 2 0 0 1 13 4.56z"/>',
  badge: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M15 8h2"/><path d="M15 12h2"/><path d="M7 16h10"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  chart: '<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V8M17 16v-9"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  log: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5M12 3v12"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5M15 12H3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  coffee: '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><path d="M6 2v2M10 2v2M14 2v2"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v.01M14 21h3M21 17v4h-1"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  unlock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  trash: '<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M8 16H3v5"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9L18 10l-2.7-3.6A2 2 0 0 0 13.7 6H7.3a2 2 0 0 0-1.6.8L3 10l-1.4.5C.7 10.8 0 11.6 0 12.5V16c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>',
  chip: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  arrowLeft: '<path d="m12 19-7-7 7-7M19 12H5"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/><path d="M3 12c0 1.66 4 3 9 3s9-1.34 9-3"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
};
export const icon = (name, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.info}</svg>`;

// ---------- Formato ----------
let TZ = 'America/Mexico_City';
export const setTZ = (tz) => { TZ = tz || TZ; };
export const getTZ = () => TZ;
export function fmtDate(d, opts = {}) {
  if (!d) return '—';
  const date = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T12:00:00Z') : new Date(d);
  return date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric', timeZone: /^\d{4}-\d{2}-\d{2}$/.test(d) ? 'UTC' : TZ, ...opts });
}
export function fmtDateTime(iso) { if (!iso) return '—'; return new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ }); }
export function fmtTime(iso) { if (!iso) return '—'; return new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: TZ }); }
export function hm(min) { if (min == null) return '—'; const s = min < 0 ? '-' : ''; min = Math.abs(min); return `${s}${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`; }
export function ago(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'hace un momento'; if (s < 3600) return `hace ${Math.floor(s / 60)} min`; if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return fmtDateTime(iso);
}
export const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
export function avatar(name, photo, cls = '') {
  return photo ? `<img class="avatar ${cls}" src="/api/files/${esc(photo)}" alt="">` : `<span class="avatar ${cls}">${esc(initials(name))}</span>`;
}
export const person = (name, sub, photo) => `<div class="person">${avatar(name, photo)}<div style="min-width:0"><b>${esc(name)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div></div>`;

const BADGES = {
  activo: 'good', activa: 'good', inactivo: '', suspendido: 'warn', bloqueada: 'bad', revocada: '',
  presente: 'good', retardo: 'warn', falta: 'bad', incompleto: 'warn', descanso: '', festivo: 'info', justificado: 'info', sin_horario: '', sin_registro: '',
  pendiente: 'warn', aprobada: 'good', rechazada: 'bad', justificada: 'info', cancelada: '',
  aprobado: 'good', rechazado: 'bad', dentro: 'info', salio: '', cancelado: '',
  permitido: 'good', valido: 'good', correccion: 'info', fuera_de_ubicacion: 'bad',
};
export const LABELS = {
  activo: 'Activo', activa: 'Activa', inactivo: 'Inactivo (baja)', suspendido: 'Suspendido', bloqueada: 'Bloqueada', revocada: 'Revocada',
  presente: 'Presente', retardo: 'Retardo', falta: 'Falta', incompleto: 'Incompleto', descanso: 'Descanso', festivo: 'Festivo', justificado: 'Justificado', sin_horario: 'Sin horario', sin_registro: 'Sin registro',
  pendiente: 'Pendiente', aprobada: 'Aprobada', rechazada: 'Rechazada', justificada: 'Justificada', cancelada: 'Cancelada',
  aprobado: 'Aprobado', rechazado: 'Rechazado', dentro: 'Dentro', salio: 'Salió', cancelado: 'Cancelado',
  permitido: 'Permitido', valido: 'Válido', correccion: 'Corrección', fuera_de_ubicacion: 'Fuera de ubicación',
  entrada: 'Entrada', salida: 'Salida', salida_comida: 'Salida a comer', regreso_comida: 'Regreso de comida', inicio_turno: 'Inicio de turno', fin_turno: 'Fin de turno',
  qr: 'Código QR', nip: 'Número y NIP', rfid: 'RFID/NFC', web: 'Portal web', biometrico: 'Biométrico', manual: 'Manual',
  salida_anticipada: 'Salida anticipada', omision: 'Omisión de checado', incapacidad: 'Incapacidad', vacaciones: 'Vacaciones', permiso: 'Permiso personal', fuera_oficina: 'Trabajo fuera de oficina',
  automatica: 'Automática', solicitud: 'Solicitud', visitante: 'Visitante', proveedor: 'Proveedor', contratista: 'Contratista', empleado: 'Empleado', desconocido: 'Desconocido',
  kiosco: 'Kiosco checador', lector_qr: 'Lector QR', lector_rfid: 'Lector RFID/NFC', torniquete: 'Torniquete', cerradura: 'Cerradura electrónica', controlador: 'Controlador de acceso', barrera: 'Barrera vehicular',
  indeterminado: 'Tiempo indeterminado', determinado: 'Tiempo determinado', obra: 'Obra determinada', temporada: 'Por temporada', prueba: 'Periodo de prueba', capacitacion: 'Capacitación inicial', honorarios: 'Honorarios',
};
export const label = (k) => LABELS[k] || k || '—';
export const badge = (status, text) => `<span class="badge ${BADGES[status] ?? ''}">${esc(text ?? label(status))}</span>`;
export const demoTag = (is) => (is ? ' <span class="badge demo" title="Dato de demostración">DEMO</span>' : '');

// ---------- Toasts ----------
export function toast(message, type = 'info', title) {
  let box = $('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.innerHTML = `<div>${title ? `<b>${esc(title)}</b>` : ''}${esc(message)}</div>`;
  box.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 300); }, type === 'bad' ? 6000 : 3800);
}
export const errToast = (e) => toast(e.message || String(e), 'bad', 'No se pudo completar');

// ---------- Modales ----------
export function modal({ title, body, foot = '', wide = false, onOpen }) {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Cerrar">${icon('x')}</button></div>
    <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  ov.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  document.addEventListener('keydown', onKey);
  document.body.appendChild(ov);
  const first = ov.querySelector('input:not([type=hidden]),select,textarea');
  if (first) setTimeout(() => first.focus(), 30);
  const m = { el: ov, close, $: (s) => ov.querySelector(s), $$: (s) => [...ov.querySelectorAll(s)] };
  onOpen?.(m);
  return m;
}
export function confirmDialog({ title = 'Confirmar', message, confirmText = 'Confirmar', danger = false, input = null }) {
  return new Promise((resolve) => {
    const m = modal({
      title,
      body: `<p style="margin:0 0 ${input ? 14 : 0}px">${message}</p>${input ? `<div class="field"><label>${esc(input.label)}</label><textarea class="input" id="cf-input" placeholder="${esc(input.placeholder || '')}"></textarea>${input.help ? `<span class="help">${esc(input.help)}</span>` : ''}</div>` : ''}`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cf-ok">${esc(confirmText)}</button>`,
    });
    let done = false;
    m.$('#cf-ok').addEventListener('click', () => {
      const v = input ? m.$('#cf-input').value.trim() : true;
      if (input?.required && !v) { m.$('#cf-input').classList.add('invalid'); m.$('#cf-input').focus(); return; }
      done = true; m.close(); resolve(v);
    });
    const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!done) resolve(null); } });
    obs.observe(document.body, { childList: true });
  });
}

// Ejecuta una acción mostrando estado de carga en el botón
export async function busy(btn, fn) {
  if (btn) btn.classList.add('loading');
  try { return await fn(); } finally { if (btn) btn.classList.remove('loading'); }
}

export function formData(form) {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') { if (el.dataset.group) { (o[el.name] ||= []); if (el.checked) o[el.name].push(el.value); } else o[el.name] = el.checked; }
    else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
    else if (el.multiple) o[el.name] = [...el.selectedOptions].map((x) => x.value);
    else o[el.name] = el.value;
  }
  return o;
}

export const options = (list, selected, { empty, value = 'id', text = 'name' } = {}) =>
  (empty !== undefined ? `<option value="">${esc(empty)}</option>` : '') + list.map((x) => `<option value="${esc(x[value])}" ${String(x[value]) === String(selected ?? '') ? 'selected' : ''}>${esc(typeof text === 'function' ? text(x) : x[text])}</option>`).join('');

export function daysPicker(name, value = '1111100') {
  const L = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  return `<div class="days-picker" data-days="${name}">${L.map((l, i) => `<input type="checkbox" id="${name}-${i}" ${value[i] === '1' ? 'checked' : ''}><label for="${name}-${i}" title="${['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'][i]}">${l}</label>`).join('')}</div>`;
}
export const readDays = (root, name) => [...root.querySelectorAll(`[data-days="${name}"] input`)].map((i) => (i.checked ? '1' : '0')).join('');
export const daysText = (d) => ['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((l, i) => (d[i] === '1' ? l : '·')).join(' ');

export function fileToDataURL(file, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (file.size > maxBytes) return reject(new Error(`El archivo excede ${Math.round(maxBytes / 1024 / 1024 * 10) / 10} MB`));
    const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('No se pudo leer el archivo')); r.readAsDataURL(file);
  });
}
// Reduce fotografías antes de subirlas
export async function resizeImage(file, max = 480) {
  const url = await fileToDataURL(file, 12 * 1024 * 1024);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Imagen no válida')); i.src = url; });
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85);
}

// ---------- Tabla con búsqueda, orden y paginación ----------
export function dataTable(container, { columns, rows, pageSize = 25, onRow, empty = 'Sin registros', rowClass }) {
  let sortKey = null, sortDir = 1, page = 0;
  const render = () => {
    let data = rows.slice();
    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      const val = col.sortValue || ((r) => r[sortKey]);
      data.sort((a, b) => { const x = val(a), y = val(b); return (x == null) - (y == null) || (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
    }
    const pages = Math.max(1, Math.ceil(data.length / pageSize));
    page = Math.min(page, pages - 1);
    const slice = data.slice(page * pageSize, page * pageSize + pageSize);
    container.innerHTML = `<div class="table-wrap"><table class="table"><thead><tr>${columns.map((c) => `<th class="${c.sortable === false ? '' : 'sortable'} ${c.cls || ''}" data-k="${c.key}">${esc(c.label)}${sortKey === c.key ? (sortDir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead>
      <tbody>${slice.length ? slice.map((r, i) => `<tr data-i="${page * pageSize + i}" class="${onRow ? 'clickable' : ''} ${rowClass ? rowClass(r) : ''}">${columns.map((c) => `<td class="${c.cls || ''}">${c.render ? c.render(r) : esc(r[c.key] ?? '—')}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${columns.length}"><div class="empty">${icon('search')}<div>${esc(empty)}</div></div></td></tr>`}</tbody></table></div>
      ${data.length > pageSize ? `<div class="pager"><span>${page * pageSize + 1}–${Math.min(data.length, (page + 1) * pageSize)} de ${data.length}</span><div class="row"><button class="btn sm" data-p="-1" ${page === 0 ? 'disabled' : ''}>Anterior</button><button class="btn sm" data-p="1" ${page >= pages - 1 ? 'disabled' : ''}>Siguiente</button></div></div>`
    : `<div class="pager"><span>${data.length} registro(s)</span></div>`}`;
    container.querySelectorAll('th.sortable').forEach((th) => th.addEventListener('click', () => { const k = th.dataset.k; if (sortKey === k) sortDir = -sortDir; else { sortKey = k; sortDir = 1; } render(); }));
    container.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => { page += Number(b.dataset.p); render(); }));
    if (onRow) container.querySelectorAll('tbody tr[data-i]').forEach((tr) => tr.addEventListener('click', (e) => { if (e.target.closest('button,a,input,select')) return; onRow(data[Number(tr.dataset.i)], e); }));
  };
  render();
  return { update(newRows) { rows = newRows; page = 0; render(); }, get rows() { return rows; } };
}

export const loader = (text = 'Cargando…') => `<div class="loader">${esc(text)}</div>`;
export const emptyState = (text, ico = 'info') => `<div class="empty">${icon(ico)}<div>${esc(text)}</div></div>`;
export function debounce(fn, ms = 250) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export const todayLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
