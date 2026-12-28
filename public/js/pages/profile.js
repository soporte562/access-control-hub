import { api, post, del } from '../api.js';
import { esc, icon, toast, errToast, busy, avatar, ago, fmtDateTime } from '../ui.js';
import { applyTheme, logout } from '../app.js';

export default async function ({ el, user }) {
  const render = async () => {
    const { sessions } = await api('/api/auth/sessions');
    const theme = localStorage.getItem('ach-theme') || 'system';
    el.innerHTML = `<div class="page-head"><div class="row" style="gap:16px">${avatar(user.name, user.employee?.photo, 'lg')}<div><h1>${esc(user.name)}</h1><p>${esc(user.email)} · ${esc(user.roleLabel)}</p></div></div>
      <div class="actions"><button class="btn danger" id="out">${icon('logout')}Cerrar sesión</button></div></div>
      <div class="grid g-2">
        <div class="stack">
          <div class="card"><div class="card-head"><h2>Información</h2></div><div class="card-body"><dl class="kv">
            <dt>Correo</dt><dd>${esc(user.email)}</dd><dt>Rol</dt><dd>${esc(user.roleLabel)}</dd>
            ${user.employee ? `<dt>Empleado</dt><dd><span class="mono">${esc(user.employee.emp_no)}</span></dd><dt>Departamento</dt><dd>${esc(user.employee.department || '—')}</dd><dt>Puesto</dt><dd>${esc(user.employee.position || '—')}</dd>` : '<dt>Empleado</dt><dd>Cuenta no vinculada a un expediente</dd>'}
            <dt>Permisos</dt><dd>${user.permissions.length} permisos asignados a su rol</dd></dl></div></div>
          <div class="card"><div class="card-head"><h2>Apariencia</h2></div><div class="card-body row">
            ${[['light', 'sun', 'Claro'], ['dark', 'moon', 'Oscuro'], ['system', 'settings', 'Sistema']].map(([k, ic, l]) => `<button class="btn ${theme === k ? 'primary' : ''}" data-theme="${k}">${icon(ic)}${l}</button>`).join('')}</div></div>
        </div>
        <div class="stack">
          <div class="card"><div class="card-head"><h2>Cambiar contraseña</h2></div><div class="card-body"><form id="pw" class="form-grid">
            <div class="field full"><label>Contraseña actual</label><input class="input" type="password" name="current" autocomplete="current-password"></div>
            <div class="field"><label>Nueva contraseña</label><input class="input" type="password" name="password" autocomplete="new-password"></div>
            <div class="field"><label>Confirmar</label><input class="input" type="password" name="confirm" autocomplete="new-password"></div>
            <div class="field full"><span class="help">Mínimo 10 caracteres con mayúscula, minúscula y número. Se cerrarán sus otras sesiones.</span></div>
            <div class="full"><button class="btn primary" type="submit">Actualizar contraseña</button></div></form></div></div>
          <div class="card"><div class="card-head"><div><h2>Sesiones activas</h2><p>Cierre las sesiones que no reconozca</p></div></div><div class="card-body tight"><ul class="list">
            ${sessions.map((s) => `<li><span class="feed-ico ${s.current ? 'good' : ''}">${icon('shield')}</span><div style="flex:1;min-width:0"><b style="font-weight:580">${esc((s.user_agent || 'Navegador').replace(/\(.*?\)/g, '').slice(0, 60))}</b>${s.current ? ' <span class="badge good">Esta sesión</span>' : ''}<div class="subtle">IP ${esc(s.ip || '—')} · inicio ${fmtDateTime(s.created_at)} · actividad ${ago(s.last_seen_at)}</div></div>${s.current ? '' : `<button class="btn sm danger" data-s="${s.id}">Cerrar</button>`}</li>`).join('')}</ul></div></div>
        </div></div>`;
    el.querySelector('#out').onclick = logout;
    el.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', () => { applyTheme(b.dataset.theme); api('/api/auth/preferences', { method: 'PATCH', body: { theme: b.dataset.theme } }).catch(() => {}); render(); }));
    el.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', async () => { try { await del(`/api/auth/sessions/${b.dataset.s}`); toast('Sesión cerrada', 'good'); render(); } catch (e) { errToast(e); } }));
    el.querySelector('#pw').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target;
      if (f.password.value !== f.confirm.value) return toast('Las contraseñas no coinciden', 'warn');
      try { await busy(f.querySelector('[type=submit]'), () => post('/api/auth/password', { current: f.current.value, password: f.password.value })); f.reset(); toast('Contraseña actualizada', 'good'); render(); } catch (err) { errToast(err); }
    });
  };
  await render();
}
