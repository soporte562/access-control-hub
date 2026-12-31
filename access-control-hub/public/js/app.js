// ACCESS CONTROL HUB — Aplicación principal (router, layout, sesión)
import { api, post, patch, setUnauthorizedHandler, connectRealtime, disconnectRealtime, onRealtime } from './api.js';
import { esc, icon, toast, errToast, busy, avatar, setTZ, getTZ, ago, $ } from './ui.js';

const state = { user: null, company: null, demo: false, catalog: null, unread: 0, cleanup: [] };
const can = (p) => !!state.user?.permissions.includes(p);
const canAny = (...ps) => ps.some(can);

const NAV = [
  { section: 'Principal' },
  { path: 'dashboard', label: 'Dashboard', icon: 'dashboard', show: () => can('dashboard.view') },
  { path: 'checador', label: 'Reloj checador', icon: 'clock', show: () => !!state.user.employee || can('attendance.punch_self') },
  { section: 'Personal' },
  { path: 'empleados', label: 'Empleados', icon: 'users', show: () => can('employees.view') },
  { path: 'asistencia', label: 'Asistencia', icon: 'activity', show: () => can('attendance.view_all') },
  { path: 'horarios', label: 'Horarios y turnos', icon: 'calendar', show: () => canAny('schedules.view', 'schedules.manage') },
  { path: 'incidencias', label: 'Incidencias', icon: 'alert', show: () => can('incidents.view_all'), badge: 'incidents' },
  { path: 'solicitudes', label: 'Permisos y vacaciones', icon: 'plane', show: () => !!state.user.employee && can('incidents.request_self') },
  { section: 'Seguridad' },
  { path: 'accesos', label: 'Control de accesos', icon: 'door', show: () => canAny('access.view', 'access.manage', 'credentials.view') },
  { path: 'visitantes', label: 'Visitantes', icon: 'badge', show: () => canAny('visitors.view') || !!state.user.employee },
  { section: 'Análisis' },
  { path: 'reportes', label: 'Reportes', icon: 'chart', show: () => can('reports.view') },
  { path: 'auditoria', label: 'Auditoría', icon: 'log', show: () => can('audit.view') },
  { section: 'Sistema' },
  { path: 'notificaciones', label: 'Notificaciones', icon: 'bell', show: () => true, badge: 'notif' },
  { path: 'configuracion', label: 'Configuración', icon: 'settings', show: () => canAny('settings.view', 'users.manage', 'devices.manage') },
  { path: 'perfil', label: 'Mi perfil', icon: 'user', show: () => true },
];
const PAGES = {
  dashboard: () => import('./pages/dashboard.js'), checador: () => import('./pages/clock.js'), empleados: () => import('./pages/employees.js'),
  asistencia: () => import('./pages/attendance.js'), horarios: () => import('./pages/schedules.js'), incidencias: () => import('./pages/incidents.js'),
  solicitudes: () => import('./pages/requests.js'), accesos: () => import('./pages/access.js'), visitantes: () => import('./pages/visitors.js'),
  reportes: () => import('./pages/reports.js'), auditoria: () => import('./pages/audit.js'), notificaciones: () => import('./pages/notifications.js'),
  configuracion: () => import('./pages/settings.js'), perfil: () => import('./pages/profile.js'),
};

// ---------- Tema ----------
export function applyTheme(t) {
  try { localStorage.setItem('ach-theme', t); } catch {}
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
}
const currentTheme = () => document.documentElement.getAttribute('data-theme');

// ---------- Catálogo compartido ----------
export async function catalog(force = false) {
  if (!state.catalog || force) state.catalog = await api('/api/catalog');
  return state.catalog;
}

// ---------- Inicio de sesión ----------
function renderLogin(message) {
  disconnectRealtime();
  document.title = 'Iniciar sesión · ACCESS CONTROL HUB';
  $('#root').innerHTML = `
  <div class="login">
    <section class="login-art">
      <div class="brand" style="padding:0"><div class="brand-mark">${icon('shield')}</div><div><div class="brand-name">ACCESS CONTROL HUB</div><div class="brand-sub">Control de accesos y asistencia</div></div></div>
      <div>
        <h1>Asistencia, accesos y visitantes en un solo lugar.</h1>
        <p style="margin:14px 0 26px">Reloj checador con hora del servidor, control de zonas, pases temporales para visitantes y reportes listos para nómina.</p>
        <div class="feat">
          <div>${icon('clock')}Checado por QR, NIP o RFID</div><div>${icon('door')}Zonas y horarios de acceso</div>
          <div>${icon('badge')}Pases QR con vigencia</div><div>${icon('log')}Bitácora inalterable</div>
        </div>
      </div>
      <div class="subtle" style="color:#6d80a3">Datos protegidos conforme a la LFPDPPP</div>
    </section>
    <section class="login-form">
      <form id="login" novalidate>
        <div><h1>Iniciar sesión</h1><p class="muted" style="margin:6px 0 0">Ingrese con su cuenta corporativa.</p></div>
        ${message ? `<div class="alert info">${icon('info')}<span>${esc(message)}</span></div>` : ''}
        <div id="login-err"></div>
        <div class="field"><label for="email">Correo electrónico</label><input class="input" id="email" name="email" type="email" autocomplete="username" required></div>
        <div class="field"><label for="password">Contraseña</label><input class="input" id="password" name="password" type="password" autocomplete="current-password" required></div>
        <button class="btn primary" type="submit">${icon('login')}Entrar</button>
        <div class="row between subtle"><a href="/kiosco">Abrir kiosco checador</a><button type="button" class="btn ghost sm" id="theme">${icon(currentTheme() === 'dark' ? 'sun' : 'moon')}Tema</button></div>
      </form>
    </section>
  </div>`;
  $('#theme').onclick = () => { applyTheme(currentTheme() === 'dark' ? 'light' : 'dark'); renderLogin(message); };
  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type=submit]');
    $('#login-err').innerHTML = '';
    try {
      await busy(btn, () => post('/api/auth/login', { email: $('#email').value.trim(), password: $('#password').value }));
      await boot();
    } catch (err) {
      $('#login-err').innerHTML = `<div class="alert bad">${icon('alert')}<span>${esc(err.message)}</span></div>`;
      $('#password').value = ''; $('#password').focus();
    }
  });
  setTimeout(() => $('#email')?.focus(), 50);
}

// Primer uso: crear el superadministrador desde el navegador (solo mientras no exista ningún usuario)
function renderSetup() {
  $('#root').innerHTML = `<div class="login"><section class="login-art"><div class="brand" style="padding:0"><div class="brand-mark">${icon('shield')}</div><div><div class="brand-name">ACCESS CONTROL HUB</div></div></div><h1>Bienvenido. Configuremos su sistema.</h1><div></div></section>
  <section class="login-form"><form id="su" novalidate>
    <div><h1>Primer uso</h1><p class="muted" style="margin:6px 0 0">Cree la cuenta del superadministrador. Esta pantalla solo aparece una vez.</p></div>
    <div id="su-err"></div>
    <div class="field"><label>Nombre de la empresa</label><input class="input" name="company" required></div>
    <div class="field"><label>Su nombre</label><input class="input" name="name" required></div>
    <div class="field"><label>Correo (será su usuario)</label><input class="input" name="email" type="email" autocomplete="username" required></div>
    <div class="field"><label>Contraseña</label><input class="input" name="password" type="password" autocomplete="new-password"><span class="help">Mínimo 10 caracteres, con mayúscula, minúscula y número.</span></div>
    <div class="field"><label>Confirmar contraseña</label><input class="input" name="confirm" type="password" autocomplete="new-password"></div>
    <label class="check"><input type="checkbox" name="demo"> Cargar datos de demostración (ficticios, se pueden borrar después)</label>
    <button class="btn primary" type="submit">Crear y entrar</button>
  </form></section></div>`;
  $('#su').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    if (f.password.value !== f.confirm.value) { $('#su-err').innerHTML = `<div class="alert bad">${icon('alert')}Las contraseñas no coinciden</div>`; return; }
    try { await busy(f.querySelector('[type=submit]'), () => post('/api/setup', { company: f.company.value, name: f.name.value, email: f.email.value, password: f.password.value, demo: f.demo.checked })); await boot(); }
    catch (err) { $('#su-err').innerHTML = `<div class="alert bad">${icon('alert')}${esc(err.message)}</div>`; }
  });
}

function renderChangePassword() {
  $('#root').innerHTML = `<div class="login"><section class="login-art"><div class="brand" style="padding:0"><div class="brand-mark">${icon('shield')}</div><div><div class="brand-name">ACCESS CONTROL HUB</div></div></div><h1>Proteja su cuenta</h1><div></div></section>
  <section class="login-form"><form id="cp" novalidate>
    <div><h1>Cambie su contraseña</h1><p class="muted" style="margin:6px 0 0">Por seguridad, debe establecer una contraseña personal antes de continuar.</p></div>
    <div id="cp-err"></div>
    <div class="field"><label>Contraseña actual o temporal</label><input class="input" name="current" type="password" autocomplete="current-password"></div>
    <div class="field"><label>Nueva contraseña</label><input class="input" name="password" type="password" autocomplete="new-password"><span class="help">Mínimo 10 caracteres, con mayúscula, minúscula y número.</span></div>
    <div class="field"><label>Confirmar nueva contraseña</label><input class="input" name="confirm" type="password" autocomplete="new-password"></div>
    <button class="btn primary" type="submit">Guardar y continuar</button>
    <button class="btn ghost" type="button" id="cp-out">Cerrar sesión</button>
  </form></section></div>`;
  $('#cp-out').onclick = logout;
  $('#cp').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.password.value !== f.confirm.value) { $('#cp-err').innerHTML = `<div class="alert bad">${icon('alert')}Las contraseñas no coinciden</div>`; return; }
    try { await busy(f.querySelector('[type=submit]'), () => post('/api/auth/password', { current: f.current.value, password: f.password.value })); toast('Contraseña actualizada', 'good'); await boot(); }
    catch (err) { $('#cp-err').innerHTML = `<div class="alert bad">${icon('alert')}${esc(err.message)}</div>`; }
  });
}

export async function logout() {
  try { await post('/api/auth/logout'); } catch {}
  state.user = null; state.catalog = null;
  location.hash = '';
  renderLogin('Sesión cerrada correctamente.');
}

// ---------- Layout ----------
function renderShell() {
  const u = state.user;
  const nav = [];
  let pendingSection = null;
  for (const item of NAV) {
    if (item.section) { pendingSection = item.section; continue; }
    if (!item.show()) continue;
    if (pendingSection) { nav.push(`<div class="nav-section">${pendingSection}</div>`); pendingSection = null; }
    nav.push(`<a href="#/${item.path}" data-path="${item.path}">${icon(item.icon)}<span>${item.label}</span>${item.badge ? `<span class="count" data-badge="${item.badge}" hidden></span>` : ''}</a>`);
  }
  $('#root').innerHTML = `
  <div class="app">
    <aside class="sidebar" aria-label="Menú principal">
      <div class="brand">${state.company.logo ? `<img src="${esc(state.company.logo)}" alt="" style="width:34px;height:34px;border-radius:9px;object-fit:contain;background:#fff">` : `<div class="brand-mark">${icon('shield')}</div>`}
        <div><div class="brand-name">ACCESS CONTROL HUB</div><div class="brand-sub" title="${esc(state.company.name)}">${esc(state.company.name)}</div></div></div>
      <nav class="nav">${nav.join('')}</nav>
      <div class="sidebar-foot">${esc(u.roleLabel)} · v1.0</div>
    </aside>
    <div class="main">
      ${state.demo ? `<div class="demo-banner">${icon('alert')}<span>Esta instancia contiene DATOS DE DEMOSTRACIÓN ficticios (marcados como DEMO). ${can('settings.manage') ? 'Puede eliminarlos en Configuración › Datos de demostración.' : ''}</span></div>` : ''}
      <header class="topbar">
        <button class="icon-btn menu-toggle" id="menu" aria-label="Abrir menú">${icon('menu')}</button>
        <div class="title" id="page-title"></div>
        <div class="spacer"></div>
        <span class="clock" id="srv-clock" title="Hora oficial del servidor (${esc(getTZ())})">--:--:--</span>
        <button class="icon-btn" id="theme" aria-label="Cambiar tema">${icon(currentTheme() === 'dark' ? 'sun' : 'moon')}</button>
        <div style="position:relative"><button class="icon-btn" id="bell" aria-label="Notificaciones">${icon('bell')}<span class="dot" id="bell-dot" hidden></span></button><div id="notif-drop"></div></div>
        <div style="position:relative"><div class="user-chip" id="user-chip" tabindex="0">${avatar(u.name, u.employee?.photo)}<div class="who"><b>${esc(u.name)}</b><span>${esc(u.roleLabel)}</span></div></div><div id="user-drop"></div></div>
      </header>
      <main class="content" id="content"></main>
    </div>
  </div>`;
  $('#menu').onclick = () => $('.app').classList.toggle('nav-open');
  $('.app').addEventListener('click', (e) => { if (e.target.classList.contains('app')) $('.app').classList.remove('nav-open'); });
  $('#theme').onclick = () => {
    const t = currentTheme() === 'dark' ? 'light' : 'dark'; applyTheme(t);
    $('#theme').innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
    patch('/api/auth/preferences', { theme: t }).catch(() => {});
    route();
  };
  $('#bell').onclick = toggleNotifications;
  $('#user-chip').onclick = toggleUserMenu;
  $('#user-chip').onkeydown = (e) => { if (e.key === 'Enter') toggleUserMenu(); };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#bell,#notif-drop')) $('#notif-drop') && ($('#notif-drop').innerHTML = '');
    if (!e.target.closest('#user-chip,#user-drop')) $('#user-drop') && ($('#user-drop').innerHTML = '');
  });
  startClock();
  refreshBadges();
}

function toggleUserMenu() {
  const d = $('#user-drop');
  if (d.innerHTML) { d.innerHTML = ''; return; }
  d.innerHTML = `<div class="drop" style="width:240px"><ul class="list">
    <li><a href="#/perfil" style="display:flex;gap:10px;align-items:center;color:inherit">${icon('user')}Mi perfil</a></li>
    ${state.user.employee ? `<li><a href="#/checador" style="display:flex;gap:10px;align-items:center;color:inherit">${icon('clock')}Mi reloj checador</a></li>` : ''}
    <li><a href="#" id="do-logout" style="display:flex;gap:10px;align-items:center;color:var(--bad)">${icon('logout')}Cerrar sesión</a></li></ul></div>`;
  d.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => { d.innerHTML = ''; }));
  $('#do-logout').onclick = (e) => { e.preventDefault(); logout(); };
}

async function toggleNotifications() {
  const d = $('#notif-drop');
  if (d.innerHTML) { d.innerHTML = ''; return; }
  d.innerHTML = '<div class="drop"><div class="loader"></div></div>';
  try {
    const r = await api('/api/notifications');
    const items = r.notifications.slice(0, 8);
    d.innerHTML = `<div class="drop"><div class="card-head"><h3>Notificaciones</h3><button class="btn ghost sm" id="mark-all">Marcar todo como leído</button></div>
      <ul class="list" style="max-height:380px;overflow:auto">${items.length ? items.map((n) => `<li class="${n.read_at ? '' : 'unread'}" data-link="${esc(n.link || '')}" data-id="${n.id}" style="cursor:pointer">
        <span class="feed-ico ${n.event === 'acceso_rechazado' ? 'bad' : n.event === 'retardo' ? 'warn' : 'info'}">${icon(n.event === 'acceso_rechazado' ? 'lock' : n.event.startsWith('visit') ? 'badge' : 'bell')}</span>
        <div style="min-width:0"><b style="font-weight:600">${esc(n.title)}</b><div class="subtle">${esc(n.body || '')}</div><div class="subtle">${ago(n.created_at)}</div></div></li>`).join('') : '<li class="subtle">No tiene notificaciones</li>'}</ul>
      <div style="padding:10px 14px;border-top:1px solid var(--border)"><a href="#/notificaciones">Ver todas</a></div></div>`;
    $('#mark-all').onclick = async () => { await post('/api/notifications/read'); d.innerHTML = ''; refreshBadges(); };
    d.querySelectorAll('li[data-id]').forEach((li) => li.addEventListener('click', async () => {
      await post('/api/notifications/read', { ids: [Number(li.dataset.id)] }).catch(() => {});
      d.innerHTML = ''; refreshBadges();
      if (li.dataset.link) location.hash = li.dataset.link;
    }));
    d.querySelector('a[href="#/notificaciones"]').onclick = () => { d.innerHTML = ''; };
  } catch (e) { d.innerHTML = ''; errToast(e); }
}

export async function refreshBadges() {
  try {
    const r = await api('/api/notifications?unread=1', { background: true });
    state.unread = r.unread;
    const dot = $('#bell-dot'); if (dot) { dot.hidden = !r.unread; dot.textContent = r.unread > 99 ? '99+' : r.unread; }
    const nb = document.querySelector('[data-badge="notif"]'); if (nb) { nb.hidden = !r.unread; nb.textContent = r.unread; }
    if (can('incidents.view_all')) {
      const inc = await api('/api/incidents?status=pendiente', { background: true });
      const b = document.querySelector('[data-badge="incidents"]'); if (b) { b.hidden = !inc.incidents.length; b.textContent = inc.incidents.length; }
    }
  } catch {}
}

// Reloj sincronizado con el servidor (no depende del reloj del equipo)
let clockTimer, offset = 0;
export const serverNow = () => new Date(Date.now() + offset);
async function syncClock() {
  try { const t0 = Date.now(); const r = await api('/api/time', { background: true }); const t1 = Date.now(); offset = r.epoch + (t1 - t0) / 2 - t1; } catch {}
}
function startClock() {
  clearInterval(clockTimer);
  syncClock();
  const tick = () => { const el = $('#srv-clock'); if (el) el.textContent = serverNow().toLocaleTimeString('es-MX', { timeZone: getTZ(), hour12: false }); };
  tick(); clockTimer = setInterval(tick, 1000);
  setInterval(syncClock, 5 * 60 * 1000);
}

// ---------- Router ----------
let routeSeq = 0;
async function route() {
  if (!state.user) return;
  const seq = ++routeSeq;
  const hash = location.hash.replace(/^#\/?/, '');
  const [path, ...rest] = hash.split('/');
  const def = NAV.find((n) => n.path && n.show());
  const item = NAV.find((n) => n.path === path);
  if (!path || !item) { location.replace('#/' + (can('dashboard.view') ? 'dashboard' : def?.path || 'perfil')); return; }
  state.cleanup.forEach((fn) => { try { fn(); } catch {} }); state.cleanup = [];
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.path === path));
  $('.app')?.classList.remove('nav-open');
  const content = $('#content');
  if (!item.show()) { content.innerHTML = `<div class="card"><div class="empty">${icon('lock')}<h2 style="margin:8px 0 4px">Acceso restringido</h2><div>Su rol no tiene permiso para consultar esta sección.</div></div></div>`; return; }
  $('#page-title').textContent = item.label;
  document.title = `${item.label} · ACCESS CONTROL HUB`;
  content.innerHTML = '<div class="loader">Cargando…</div>';
  try {
    const mod = await PAGES[path]();
    if (seq !== routeSeq) return;
    content.innerHTML = '';
    content.style.animation = 'none'; void content.offsetWidth; content.style.animation = '';
    await mod.default({
      el: content, params: rest, user: state.user, can, canAny, catalog, company: state.company,
      setTitle: (t) => { $('#page-title').textContent = t; document.title = `${t} · ACCESS CONTROL HUB`; },
      onRealtime: (topics, fn) => {
        let alive = true;
        const debounced = debounce((d) => { if (alive && seq === routeSeq) Promise.resolve(fn(d)).catch(() => {}); }, 600);
        const off = onRealtime((type, d) => { if (type === 'change' && (topics === '*' || topics.includes(d.topic))) debounced(d); });
        state.cleanup.push(() => { alive = false; off(); });
      },
      onCleanup: (fn) => state.cleanup.push(fn),
      refreshBadges,
    });
  } catch (e) {
    if (seq !== routeSeq) return;
    console.error(e);
    content.innerHTML = `<div class="card"><div class="empty">${icon('alert')}<h2 style="margin:8px 0 4px">No se pudo cargar la sección</h2><div>${esc(e.message)}</div><button class="btn" style="margin-top:14px" onclick="location.reload()">Reintentar</button></div></div>`;
  }
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ---------- Arranque ----------
async function boot() {
  try {
    const me = await api('/api/auth/me');
    state.user = me.user; state.company = me.company; state.demo = me.demo;
    setTZ(me.company.timezone);
    if (me.user.theme && me.user.theme !== 'system') applyTheme(me.user.theme);
    if (me.user.mustChangePassword) return renderChangePassword();
    renderShell();
    connectRealtime();
    onRealtime((type, d) => {
      if (type === 'notification') { toast(d.body || '', d.event === 'acceso_rechazado' ? 'bad' : d.event === 'retardo' ? 'warn' : 'info', d.title); refreshBadges(); }
      if (type === 'change' && d.topic === 'incidents') refreshBadges();
    });
    route();
  } catch (e) {
    if (e.status === 401) { const st = await api('/api/setup/status').catch(() => ({ needed: false })); return st.needed ? renderSetup() : renderLogin(); }
    else if (e.status === 403 && /contraseña/.test(e.message)) renderChangePassword();
    else $('#root').innerHTML = `<div class="loader" style="color:var(--bad)">${esc(e.message)}</div>`;
  }
}

setUnauthorizedHandler(() => { if (state.user) { state.user = null; renderLogin('Su sesión expiró por inactividad. Inicie sesión nuevamente.'); } });
window.addEventListener('hashchange', route);
boot();

export { state, can };
