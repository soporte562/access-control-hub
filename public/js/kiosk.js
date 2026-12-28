// Kiosco de reloj checador: dispositivo autorizado con llave propia. La hora siempre es la del servidor.
import { esc, icon, initials } from './ui.js';

const KEY = 'ach-device-key';
const root = document.getElementById('k');
const KINDS = [['entrada', 'login', 'Entrada'], ['salida', 'logout', 'Salida'], ['salida_comida', 'coffee', 'Salida a comer'], ['regreso_comida', 'coffee', 'Regreso de comida'], ['inicio_turno', 'zap', 'Inicio de turno'], ['fin_turno', 'zap', 'Fin de turno']];
const STATE = { fuera: 'Fuera de jornada', dentro: 'En jornada', comida: 'En comida' };
let device = null, offset = 0, tz = 'America/Mexico_City', resetTimer = null, pending = null;

async function call(path, body) {
  const res = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'X-Device-Key': localStorage.getItem(KEY) || '', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'Error de comunicación'), { status: res.status });
  return data;
}
const now = () => new Date(Date.now() + offset);

function setup(msg) {
  root.innerHTML = `<div class="k-wrap"><div></div><div style="display:grid;place-items:center"><div class="k-panel" style="max-width:520px;width:100%">
    <div class="brand" style="padding:0 0 18px"><div class="brand-mark">${icon('shield')}</div><div><div class="brand-name">ACCESS CONTROL HUB</div><div class="brand-sub">Configuración del kiosco</div></div></div>
    <h2>Vincular este equipo</h2><p style="color:#b9c6de">Pegue la llave del dispositivo generada en <b>Configuración › Dispositivos</b> (tipo "Kiosco checador", autorizado como reloj checador).</p>
    ${msg ? `<div class="alert bad" style="margin-bottom:12px">${icon('alert')}<span>${esc(msg)}</span></div>` : ''}
    <input class="k-scan" id="key" placeholder="achd_…" autocomplete="off" style="font-size:16px">
    <button class="k-btn primary" id="save" style="width:100%;margin-top:14px">Vincular kiosco</button>
    <p style="margin-top:16px"><a href="/" style="color:#7aa2ff">Volver al portal</a></p></div></div><div></div></div>`;
  document.getElementById('save').onclick = async () => { localStorage.setItem(KEY, document.getElementById('key').value.trim()); boot(); };
}

function home() {
  clearTimeout(resetTimer); pending = null;
  root.innerHTML = `<div class="k-wrap">
    <div class="k-top"><div class="brand">${device.logo ? `<img src="${esc(device.logo)}" alt="" style="height:40px;border-radius:8px;background:#fff;padding:3px">` : `<div class="brand-mark">${icon('shield')}</div>`}<div><div class="brand-name">${esc(device.company)}</div><div class="brand-sub">${esc(device.device.name)}</div></div></div>
      <button class="btn ghost sm" id="cfg" style="color:#8ea0c2">${icon('settings')}</button></div>
    <div class="k-main">
      <div><div class="k-clock" id="clock">--:--:--</div><div class="k-date" id="date"></div>
        <p style="color:#8ea0c2;margin-top:24px;max-width:460px">Hora oficial sincronizada con el servidor. Acerque su gafete QR o tarjeta al lector, o ingrese su número de empleado y NIP.</p></div>
      <div class="k-panel" id="panel">
        <h2>Registrar asistencia</h2><p style="color:#b9c6de;margin:0 0 16px">Escanee su credencial</p>
        <input class="k-scan" id="scan" placeholder="Esperando lectura…" autocomplete="off" inputmode="none">
        <div class="k-btns">
          ${device.methods.qr !== false && 'BarcodeDetector' in window ? `<button class="k-btn" id="cam">${icon('qr')}Usar cámara</button>` : ''}
          ${device.methods.nip !== false ? `<button class="k-btn" id="nip">${icon('key')}Número y NIP</button>` : ''}
        </div>
      </div>
    </div>
    <div class="k-foot"><span>ACCESS CONTROL HUB</span><span id="status">● En línea</span></div></div>`;
  const scan = document.getElementById('scan');
  const focus = () => { if (document.activeElement !== scan && !document.querySelector('.k-pad')) scan.focus(); };
  focus(); root.onclick = focus;
  scan.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const v = scan.value.trim(); scan.value = '';
    if (!v) return;
    identify(v.startsWith('ACH-') ? { method: 'qr', identifier: v } : { method: 'rfid', identifier: v.replace(/[:\- ]/g, '').toUpperCase() });
  });
  document.getElementById('nip')?.addEventListener('click', nipPad);
  document.getElementById('cam')?.addEventListener('click', camera);
  document.getElementById('cfg').onclick = () => { if (confirm('¿Desvincular este kiosco? Necesitará la llave del dispositivo para volver a configurarlo.')) { localStorage.removeItem(KEY); setup(); } };
}

function nipPad() {
  const panel = document.getElementById('panel');
  let step = 'emp', emp = '', pin = '';
  const draw = () => {
    panel.innerHTML = `<h2>${step === 'emp' ? 'Número de empleado' : 'NIP'}</h2><p style="color:#b9c6de;margin:0 0 12px">${step === 'emp' ? 'Escriba su número' : 'Ingrese su NIP de 4 a 6 dígitos'}</p>
      ${step === 'emp' ? `<input class="k-scan" id="empin" value="${esc(emp)}" autocomplete="off" autocapitalize="characters" style="height:56px;font-size:24px">` : `<div class="k-display">${'•'.repeat(pin.length) || '&nbsp;'}</div>`}
      <div class="k-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button data-n="${n}">${n}</button>`).join('')}<button data-n="back">⌫</button><button data-n="0">0</button><button data-n="ok" style="background:#2f6bff">✓</button></div>
      <button class="k-btn" id="cancel" style="width:100%;margin-top:12px">Cancelar</button>`;
    const inp = panel.querySelector('#empin');
    if (inp) { inp.focus(); inp.setSelectionRange(emp.length, emp.length); inp.oninput = () => { emp = inp.value.toUpperCase(); }; inp.onkeydown = (e) => { if (e.key === 'Enter' && emp) { step = 'pin'; draw(); } }; inp.onclick = (e) => e.stopPropagation(); }
    panel.querySelectorAll('[data-n]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const n = b.dataset.n;
      if (n === 'back') { if (step === 'emp') emp = emp.slice(0, -1); else pin = pin.slice(0, -1); }
      else if (n === 'ok') { if (step === 'emp' && emp) step = 'pin'; else if (step === 'pin' && pin.length >= 4) return identify({ method: 'nip', empNo: emp, pin }); }
      else if (step === 'emp' && emp.length < 20) emp += n; else if (step === 'pin' && pin.length < 6) pin += n;
      draw();
    }));
    panel.querySelector('#cancel').onclick = (e) => { e.stopPropagation(); home(); };
  };
  draw();
  resetIn(45000);
}

async function camera() {
  const panel = document.getElementById('panel');
  panel.innerHTML = `<h2>Muestre su código QR</h2><video class="k-video" id="v" autoplay playsinline muted></video><button class="k-btn" id="cancel" style="width:100%;margin-top:12px">Cancelar</button>`;
  let stream, stop = false;
  const end = () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  panel.querySelector('#cancel').onclick = (e) => { e.stopPropagation(); end(); home(); };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
    const v = panel.querySelector('#v'); v.srcObject = stream;
    const det = new window.BarcodeDetector({ formats: ['qr_code'] });
    const loop = async () => {
      if (stop) return;
      try { const codes = await det.detect(v); if (codes[0]?.rawValue?.startsWith('ACH-')) { end(); return identify({ method: 'qr', identifier: codes[0].rawValue }); } } catch {}
      requestAnimationFrame(loop);
    };
    loop();
    resetIn(30000, end);
  } catch { end(); result(false, 'No se pudo acceder a la cámara', 'Use el lector o su número y NIP.'); }
}

async function identify(cred) {
  const panel = document.getElementById('panel');
  panel.innerHTML = '<div class="loader" style="color:#b9c6de">Identificando…</div>';
  try {
    const r = await call('/api/device/identify', cred);
    pending = cred;
    const e = r.employee;
    panel.innerHTML = `<div class="k-person">${e.photo ? `<img class="avatar" src="${esc(e.photo)}" alt="">` : `<span class="avatar">${esc(initials(e.name))}</span>`}
      <div><h2>${esc(e.name)}</h2><div style="color:#b9c6de" class="mono">${esc(e.emp_no)}</div><div style="margin-top:6px"><span class="badge" style="background:rgba(255,255,255,.1);color:#fff">${STATE[r.state]}</span></div></div></div>
      <div style="color:#b9c6de;font-size:14px;margin-bottom:6px">${r.shift ? `Turno ${esc(r.shift.start)}–${esc(r.shift.end)}` : r.rest ? esc(r.holiday || 'Día de descanso') : 'Sin horario asignado'}${r.today.length ? ` · Hoy: ${r.today.map((t) => esc(t.time)).join(', ')}` : ''}</div>
      <div class="k-btns">${KINDS.map(([k, ic, l]) => `<button class="k-btn ${k === r.suggested ? 'suggested' : ''}" data-k="${k}">${icon(ic)}${l}</button>`).join('')}</div>
      <button class="k-btn" id="cancel" style="width:100%;margin-top:12px;height:54px">Cancelar</button>
      <div class="k-progress"><span style="animation-duration:20s"></span></div>`;
    panel.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); punch(b.dataset.k, e.name); }));
    panel.querySelector('#cancel').onclick = (ev) => { ev.stopPropagation(); home(); };
    resetIn(20000);
  } catch (err) { result(false, err.status === 404 ? 'No identificado' : 'No autorizado', err.message); }
}

async function punch(kind, name) {
  if (!pending) return home();
  const panel = document.getElementById('panel');
  panel.innerHTML = '<div class="loader" style="color:#b9c6de">Registrando…</div>';
  try {
    const r = await call('/api/device/punch', { ...pending, kind });
    pending = null;
    result(true, `${r.label} registrada`, `${esc(name)} · ${esc(r.time.slice(0, 5))}${r.lateMin ? `<br><span style="color:#f2b84b">Retardo de ${r.lateMin} minutos</span>` : ''}`);
  } catch (err) { result(false, 'No se registró', esc(err.message)); }
}

function result(ok, title, sub) {
  const panel = document.getElementById('panel');
  if (!panel) return;
  panel.innerHTML = `<div class="k-result ${ok ? 'ok' : 'err'}"><div class="big">${icon(ok ? 'check' : 'x')}</div><h2>${esc(title)}</h2><p style="color:#b9c6de;font-size:18px">${sub}</p><div class="k-progress"><span style="animation-duration:${ok ? 4 : 6}s"></span></div></div>`;
  try { navigator.vibrate?.(ok ? 80 : [60, 60, 60]); } catch {}
  resetIn(ok ? 4000 : 6000);
}
function resetIn(ms, before) { clearTimeout(resetTimer); resetTimer = setTimeout(() => { before?.(); home(); }, ms); }

function tick() {
  const c = document.getElementById('clock'); if (!c) return;
  const n = now();
  c.textContent = n.toLocaleTimeString('es-MX', { timeZone: tz, hour12: false });
  document.getElementById('date').textContent = n.toLocaleDateString('es-MX', { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
async function sync() {
  try { const t0 = Date.now(); const r = await call('/api/device/heartbeat', {}); offset = Date.parse(r.time) + (Date.now() - t0) / 2 - Date.now(); const s = document.getElementById('status'); if (s) { s.textContent = '● En línea'; s.style.color = '#3ccf86'; } }
  catch (e) { const s = document.getElementById('status'); if (s) { s.textContent = '● Sin conexión con el servidor'; s.style.color = '#ff6b6b'; } if (e.status === 401) setup('La llave del dispositivo ya no es válida.'); }
}

async function boot() {
  if (!localStorage.getItem(KEY)) return setup();
  try {
    device = await call('/api/device/me');
    if (!device.device.allow_attendance) return setup('Este dispositivo no está autorizado como reloj checador. Actívelo en Configuración › Dispositivos.');
    tz = device.timezone; offset = Date.parse(device.time) - Date.now();
    home(); tick(); setInterval(tick, 1000); setInterval(sync, 60000);
  } catch (e) { setup(e.status === 401 ? 'Llave de dispositivo no válida o dispositivo inactivo.' : e.message); }
}
boot();
