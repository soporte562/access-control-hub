import { api, post, put, download } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, label, fmtDate, fmtDateTime, dataTable, modal, options, confirmDialog, fileToDataURL, ago } from '../ui.js';
import { showSecret } from './employees.js';

export default async function ({ el, can, canAny, catalog, user }) {
  const tabs = [
    ['empresa', 'Empresa', can('settings.view')], ['asistencia', 'Reglas de asistencia', can('settings.view')], ['estructura', 'Departamentos y puestos', can('settings.view')],
    ['usuarios', 'Usuarios', can('users.manage')], ['roles', 'Roles y permisos', can('settings.view') || can('roles.manage')], ['dispositivos', 'Dispositivos', canAny('devices.manage', 'settings.view')],
    ['correos', 'Avisos por correo', can('settings.view')], ['seguridad', 'Seguridad y datos', can('settings.view')], ['respaldos', 'Respaldos', can('backups.manage')],
  ].filter((t) => t[2]);
  let tab = tabs[0][0];
  const ro = !can('settings.manage');
  el.innerHTML = `<div class="page-head"><div><h1>Configuración</h1><p>${ro ? 'Solo lectura: los cambios generales requieren al superadministrador.' : 'Parámetros generales del sistema'}</p></div></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div><div id="body"></div>`;
  const body = el.querySelector('#body');
  const dis = ro ? 'disabled' : '';

  const saveSettings = async (btn, data) => { try { await busy(btn, () => put('/api/settings', data)); toast('Configuración guardada', 'good'); } catch (e) { errToast(e); } };

  const views = {
    async empresa() {
      const { settings: s, timezones } = await api('/api/settings');
      body.innerHTML = `<div class="card" style="max-width:820px"><div class="card-body"><form id="f" class="form-grid">
        <div class="field full"><label>Nombre de la empresa</label><input class="input" name="company_name" value="${esc(s.company_name)}" ${dis}></div>
        <div class="field"><label>RFC</label><input class="input mono" name="company_rfc" value="${esc(s.company_rfc || '')}" maxlength="13" ${dis}></div>
        <div class="field"><label>Zona horaria</label><select class="input" name="timezone" ${dis}>${timezones.map((z) => `<option ${z === s.timezone ? 'selected' : ''}>${z}</option>`).join('')}</select><span class="help">Todas las horas del checador se calculan en esta zona.</span></div>
        <div class="field full"><label>Dirección</label><textarea class="input" name="company_address" ${dis}>${esc(s.company_address || '')}</textarea></div>
        <div class="field full"><label>Logotipo</label><div class="row">${s.company_logo ? `<img src="${esc(s.company_logo)}" alt="" style="height:48px;border-radius:8px;background:#fff;padding:4px;border:1px solid var(--border)">` : '<span class="subtle">Sin logotipo</span>'}
          ${ro ? '' : `<input type="file" id="logo" accept="image/png,image/jpeg,image/webp" class="input" style="padding:6px;height:auto;max-width:300px">${s.company_logo ? '<button type="button" class="btn sm" id="rmlogo">Quitar</button>' : ''}`}</div></div>
      </form></div>${ro ? '' : `<div class="modal-foot"><button class="btn primary" id="save">Guardar</button></div>`}</div>`;
      const f = body.querySelector('#f');
      body.querySelector('#save')?.addEventListener('click', async (ev) => {
        const data = { company_name: f.company_name.value, company_rfc: f.company_rfc.value, timezone: f.timezone.value, company_address: f.company_address.value };
        const file = body.querySelector('#logo')?.files[0];
        if (file) { try { data.company_logo = await fileToDataURL(file, 300 * 1024); } catch (e) { return errToast(e); } }
        await saveSettings(ev.currentTarget, data);
        if (file || data.timezone !== s.timezone) setTimeout(() => location.reload(), 600);
      });
      body.querySelector('#rmlogo')?.addEventListener('click', async (ev) => { await saveSettings(ev.currentTarget, { company_logo: '' }); setTimeout(() => location.reload(), 500); });
    },
    async asistencia() {
      const { settings: s } = await api('/api/settings');
      const m = s.methods_enabled || {};
      body.innerHTML = `<div class="grid g-2"><div class="card"><div class="card-head"><h2>Reglas de asistencia</h2></div><div class="card-body"><form id="f" class="form-grid">
          <div class="field"><label>Tolerancia predeterminada (min)</label><input class="input" type="number" name="default_tolerance_min" value="${s.default_tolerance_min}" ${dis}><span class="help">Se usa al crear turnos nuevos; cada turno tiene su propia tolerancia.</span></div>
          <div class="field"><label>Minutos mínimos entre registros iguales</label><input class="input" type="number" name="min_minutes_between_punches" value="${s.min_minutes_between_punches}" ${dis}><span class="help">Evita registros duplicados.</span></div>
          <div class="field full"><label class="check"><input type="checkbox" name="web_punch_enabled" ${s.web_punch_enabled ? 'checked' : ''} ${dis}> Permitir registrar asistencia desde el portal web</label></div>
          <div class="field full"><label>Métodos de identificación habilitados</label><div class="row">${['qr', 'nip', 'rfid', 'web', 'biometrico'].map((k) => `<label class="check"><input type="checkbox" name="m_${k}" ${m[k] ? 'checked' : ''} ${dis}> ${label(k)}</label>`).join('')}</div>
            <span class="help">Biométrico solo funciona con dispositivos de terceros integrados (ver documentación) y con consentimiento del titular.</span></div>
        </form></div></div>
        <div class="card"><div class="card-head"><div><h2>Ubicación autorizada (geocerca)</h2><p>Para registros desde el portal web</p></div></div><div class="card-body"><form id="g" class="form-grid">
          <div class="field full"><label class="check"><input type="checkbox" name="geofence_enabled" ${s.geofence_enabled ? 'checked' : ''} ${dis}> Exigir que el empleado esté dentro del radio autorizado</label></div>
          <div class="field"><label>Latitud</label><input class="input" name="geofence_lat" value="${s.geofence_lat ?? ''}" ${dis}></div><div class="field"><label>Longitud</label><input class="input" name="geofence_lng" value="${s.geofence_lng ?? ''}" ${dis}></div>
          <div class="field"><label>Radio (metros)</label><input class="input" type="number" name="geofence_radius_m" value="${s.geofence_radius_m}" ${dis}></div>
          ${ro ? '' : '<div class="field"><label>&nbsp;</label><button type="button" class="btn" id="here">' + icon('pin') + 'Usar mi ubicación actual</button></div>'}
          <div class="alert info full">${icon('info')}<span>La ubicación la reporta el navegador del empleado. Para mayor certeza, use kioscos o lectores fijos.</span></div></form></div></div></div>
        ${ro ? '' : '<div class="row" style="margin-top:16px;justify-content:flex-end"><button class="btn primary" id="save">Guardar reglas</button></div>'}`;
      body.querySelector('#here')?.addEventListener('click', () => navigator.geolocation?.getCurrentPosition((p) => { const g = body.querySelector('#g'); g.geofence_lat.value = p.coords.latitude.toFixed(6); g.geofence_lng.value = p.coords.longitude.toFixed(6); }, () => toast('No se pudo obtener la ubicación', 'warn')));
      body.querySelector('#save')?.addEventListener('click', (ev) => {
        const f = body.querySelector('#f'), g = body.querySelector('#g');
        saveSettings(ev.currentTarget, { default_tolerance_min: f.default_tolerance_min.value, min_minutes_between_punches: f.min_minutes_between_punches.value, web_punch_enabled: f.web_punch_enabled.checked,
          methods_enabled: Object.fromEntries(['qr', 'nip', 'rfid', 'web', 'biometrico'].map((k) => [k, f['m_' + k].checked])),
          geofence_lat: g.geofence_lat.value, geofence_lng: g.geofence_lng.value, geofence_radius_m: g.geofence_radius_m.value, geofence_enabled: g.geofence_enabled.checked });
      });
    },
    async estructura() {
      const cat = await catalog(true);
      const { departments } = await api('/api/departments');
      const editable = can('settings.manage') || can('employees.manage');
      body.innerHTML = `<div class="grid g-2"><div class="card"><div class="card-head"><h2>Departamentos</h2>${editable ? `<button class="btn sm primary" id="nd">${icon('plus')}Departamento</button>` : ''}</div><div id="dt"></div></div>
        <div class="card"><div class="card-head"><h2>Puestos</h2>${editable ? `<button class="btn sm primary" id="np">${icon('plus')}Puesto</button>` : ''}</div><div id="pt"></div></div></div>`;
      dataTable(body.querySelector('#dt'), { rows: departments, onRow: editable ? (d) => depForm(d) : null, columns: [{ key: 'name', label: 'Departamento', render: (d) => `<b style="font-weight:580">${esc(d.name)}</b> <span class="subtle mono">${esc(d.code || '')}</span>` }, { key: 'default_shift', label: 'Turno predeterminado', render: (d) => esc(d.default_shift || '—') }, { key: 'employees', label: 'Empleados', cls: 'num' }] });
      dataTable(body.querySelector('#pt'), { rows: cat.positions, columns: [{ key: 'name', label: 'Puesto' }, { key: 'department', label: 'Departamento', render: (p) => esc(p.department || 'General') }, { key: 'x', label: '', sortable: false, render: (p) => (editable ? `<button class="btn sm danger" data-delpos="${p.id}">${icon('trash')}</button>` : '') }] });
      const depForm = (d) => {
        const isNew = !d; d = d || {};
        const m = modal({ title: isNew ? 'Nuevo departamento' : `Editar · ${d.name}`, body: `<form id="f" class="form-grid"><div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(d.name || '')}"></div><div class="field"><label>Clave</label><input class="input" name="code" value="${esc(d.code || '')}"></div>
          <div class="field full"><label>Turno predeterminado</label><select class="input" name="default_shift_id">${options(cat.shifts, d.default_shift_id, { empty: '— Ninguno —' })}</select><span class="help">Aplica a los empleados del departamento sin asignación individual.</span></div></form>`, foot: (isNew ? '' : `<button class="btn danger" id="deldep">${icon('trash')}Eliminar</button><span style="flex:1"></span>`) + '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar</button>' });
        m.$('#ok').onclick = async () => { const f = Object.fromEntries(new FormData(m.$('#f'))); try { await (isNew ? post('/api/departments', f) : put(`/api/departments/${d.id}`, f)); m.close(); toast('Departamento guardado', 'good'); views.estructura(); } catch (e) { errToast(e); } };
        m.$('#deldep')?.addEventListener('click', async () => {
          if (!(await confirmDialog({ title: 'Eliminar departamento', message: `Se eliminará <b>${esc(d.name)}</b>.${d.employees ? ` Sus <b>${d.employees}</b> empleado(s) quedarán sin departamento (no se borran).` : ''} Los puestos de este departamento pasan a "General" y sus asignaciones de horario por departamento se eliminan.`, danger: true, confirmText: 'Eliminar' }))) return;
          try { await api(`/api/departments/${d.id}`, { method: 'DELETE' }); m.close(); toast('Departamento eliminado', 'good'); catalog(true); views.estructura(); } catch (e) { errToast(e); }
        });
      };
      body.querySelector('#nd')?.addEventListener('click', () => depForm(null));
      body.querySelector('#np')?.addEventListener('click', () => {
        const m = modal({ title: 'Nuevo puesto', body: `<form id="f" class="form-grid"><div class="field"><label>Nombre</label><input class="input" name="name"></div><div class="field"><label>Departamento</label><select class="input" name="department_id">${options(cat.departments, '', { empty: 'General' })}</select></div></form>`, foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar</button>' });
        m.$('#ok').onclick = async () => { try { await post('/api/positions', Object.fromEntries(new FormData(m.$('#f')))); m.close(); toast('Puesto creado', 'good'); views.estructura(); } catch (e) { errToast(e); } };
      });
      body.querySelectorAll('[data-delpos]').forEach((b) => b.addEventListener('click', async (ev) => { ev.stopPropagation(); try { await api(`/api/positions/${b.dataset.delpos}`, { method: 'DELETE' }); views.estructura(); } catch (e) { errToast(e); } }));
    },
    async usuarios() {
      const cat = await catalog(true);
      const { users } = await api('/api/users');
      const admins = can('users.manage_admins');
      const roles = Object.entries(cat.roles).filter(([k]) => admins || !['superadmin', 'admin'].includes(k));
      body.innerHTML = `<div class="card"><div class="card-head"><div><h2>Cuentas de usuario</h2><p>${admins ? 'Como superadministrador puede crear y eliminar administradores.' : 'Los administradores solo pueden ser gestionados por el superadministrador.'}</p></div><button class="btn primary" id="nu">${icon('plus')}Nuevo usuario</button></div><div id="ut"></div></div>`;
      dataTable(body.querySelector('#ut'), { rows: users, onRow: (u) => userForm(u), columns: [
        { key: 'name', label: 'Usuario', render: (u) => `<b style="font-weight:580">${esc(u.name)}</b>${u.is_demo ? ' <span class="badge demo">DEMO</span>' : ''}<div class="subtle">${esc(u.email)}</div>` },
        { key: 'role', label: 'Rol', render: (u) => esc(cat.roles[u.role]) }, { key: 'emp_no', label: 'Empleado', render: (u) => esc(u.emp_no || '—') },
        { key: 'last_login_at', label: 'Último acceso', render: (u) => (u.last_login_at ? ago(u.last_login_at) : 'Nunca') },
        { key: 'active', label: 'Estado', render: (u) => (u.locked_until && u.locked_until > new Date().toISOString() ? badge('bloqueada', 'Bloqueado temporalmente') : badge(u.active ? 'activo' : 'inactivo', u.active ? 'Activo' : 'Desactivado')) + (u.must_change_password ? ' ' + badge('pendiente', 'Debe cambiar contraseña') : '') }] });
      const userForm = (u) => {
        const isNew = !u; u = u || { role: 'empleado', active: 1 };
        const locked = !isNew && ['superadmin', 'admin'].includes(u.role) && !admins;
        const m = modal({ title: isNew ? 'Nuevo usuario' : `Usuario · ${u.name}`, body: locked ? '<div class="alert warn">Solo el superadministrador puede modificar administradores.</div>' : `<form id="f" class="form-grid">
          <div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(u.name || '')}"></div>
          <div class="field"><label>Correo</label><input class="input" name="email" type="email" value="${esc(u.email || '')}" ${isNew ? '' : 'disabled'}></div>
          <div class="field"><label>Rol</label><select class="input" name="role">${roles.map(([k, l]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field"><label>Vincular con empleado</label><select class="input" name="employee_id">${options((cat.employees || []).filter((e) => e.status !== 'inactivo'), u.employee_id, { empty: '— Ninguno —', text: (e) => `${e.name} (${e.emp_no})` })}</select></div>
          ${isNew ? '' : `<div class="field"><label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''} ${u.id === user.id ? 'disabled' : ''}> Cuenta activa</label></div>`}</form>`,
        foot: locked ? '<button class="btn" data-close>Cerrar</button>' : `${isNew ? '' : `<button class="btn danger" id="del" ${u.id === user.id ? 'disabled' : ''}>${icon('trash')}Eliminar</button><button class="btn" id="reset">${icon('key')}Restablecer contraseña</button>`}<span style="flex:1"></span><button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar</button>` });
        if (locked) return;
        m.$('#ok').onclick = async () => {
          const f = m.$('#f'); const d = { name: f.name.value, role: f.role.value, employee_id: f.employee_id.value || null };
          try {
            if (isNew) { const r = await post('/api/users', { ...d, email: f.email.value }); m.close(); showSecret('Usuario creado', 'Contraseña temporal (deberá cambiarla al ingresar). No se volverá a mostrar:', r.tempPassword); }
            else { await put(`/api/users/${u.id}`, { ...d, active: f.active.checked }); m.close(); toast('Usuario actualizado', 'good'); }
            views.usuarios();
          } catch (e) { errToast(e); }
        };
        m.$('#reset')?.addEventListener('click', async () => {
          if (!(await confirmDialog({ title: 'Restablecer contraseña', message: 'Se generará una contraseña temporal y se cerrarán sus sesiones activas.', confirmText: 'Restablecer' }))) return;
          try { const r = await post(`/api/users/${u.id}/reset-password`); m.close(); showSecret('Contraseña restablecida', 'Contraseña temporal:', r.tempPassword); } catch (e) { errToast(e); }
        });
        m.$('#del')?.addEventListener('click', async () => {
          if (!(await confirmDialog({ title: 'Eliminar usuario', message: `Se eliminará la cuenta <b>${esc(u.email)}</b>. El historial y la bitácora se conservan.`, danger: true, confirmText: 'Eliminar' }))) return;
          try { await api(`/api/users/${u.id}`, { method: 'DELETE' }); m.close(); toast('Usuario eliminado', 'good'); views.usuarios(); } catch (e) { errToast(e); }
        });
      };
      body.querySelector('#nu').onclick = () => userForm(null);
    },
    async roles() {
      const r = await api('/api/roles');
      const editable = can('roles.manage');
      const roles = Object.keys(r.roles);
      const groups = {};
      for (const [k, v] of Object.entries(r.permissions)) (groups[k.split('.')[0]] ||= []).push([k, v]);
      const GL = { dashboard: 'Dashboard', employees: 'Empleados', attendance: 'Asistencia', access: 'Accesos', credentials: 'Credenciales', visitors: 'Visitantes', schedules: 'Horarios', incidents: 'Incidencias', reports: 'Reportes', audit: 'Auditoría', users: 'Usuarios', settings: 'Configuración', roles: 'Roles', devices: 'Dispositivos', backups: 'Respaldos' };
      body.innerHTML = `<div class="card"><div class="card-head"><div><h2>Matriz de permisos</h2><p>${editable ? 'Marque los permisos de cada rol. El superadministrador siempre tiene acceso total.' : 'Solo el superadministrador puede modificar los permisos.'}</p></div>${editable ? '<button class="btn primary" id="save">Guardar matriz</button>' : ''}</div>
        <div class="table-wrap"><table class="table"><thead><tr><th>Permiso</th>${roles.map((x) => `<th style="text-align:center">${esc(r.roles[x])}</th>`).join('')}</tr></thead><tbody>
        ${Object.entries(groups).map(([g, list]) => `<tr><td colspan="${roles.length + 1}" style="background:var(--surface-2);font-weight:650;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-3)">${GL[g] || g}</td></tr>` + list.map(([k, v]) => `<tr><td>${esc(v)}<div class="subtle mono">${k}</div></td>${roles.map((role) => {
    const superOnly = r.superOnly.includes(k); const fixed = role === 'superadmin' || superOnly || !editable;
    return `<td style="text-align:center"><input type="checkbox" data-role="${role}" data-perm="${k}" ${r.matrix[role].includes(k) ? 'checked' : ''} ${fixed ? 'disabled' : ''} aria-label="${esc(r.roles[role])}: ${esc(v)}"></td>`;
  }).join('')}</tr>`).join('')).join('')}</tbody></table></div></div>`;
      body.querySelector('#save')?.addEventListener('click', async (ev) => {
        try {
          await busy(ev.currentTarget, async () => {
            for (const role of roles.filter((x) => x !== 'superadmin')) await put(`/api/roles/${role}`, { permissions: [...body.querySelectorAll(`[data-role="${role}"]:checked`)].map((c) => c.dataset.perm) });
          });
          toast('Permisos actualizados. Los usuarios verán los cambios al recargar.', 'good');
        } catch (e) { errToast(e); }
      });
    },
    async dispositivos() {
      const cat = await catalog();
      const { devices } = await api('/api/devices');
      const manage = can('devices.manage');
      body.innerHTML = `<div class="card"><div class="card-head"><div><h2>Dispositivos conectados</h2><p>Kioscos, lectores QR/RFID, torniquetes, cerraduras, controladores, barreras y biométricos</p></div>${manage ? `<button class="btn primary" id="nd">${icon('plus')}Registrar dispositivo</button>` : ''}</div><div id="dt"></div></div>
        <div class="alert info" style="margin-top:16px">${icon('chip')}<div><b>Integración con hardware:</b> cada dispositivo usa su llave en el encabezado <span class="mono">X-Device-Key</span> contra <span class="mono">/api/device/access</span> o <span class="mono">/api/device/punch</span>. Para equipos que no hablan HTTP (Wiegand, OSDP, SDK propietarios) se usa un puente local. Consulte <span class="mono">docs/INTEGRACIONES.md</span>.</div></div>`;
      dataTable(body.querySelector('#dt'), { rows: devices, onRow: manage ? (d) => (d.kind === 'web' ? null : devForm(d)) : null, columns: [
        { key: 'name', label: 'Dispositivo', render: (d) => `<b style="font-weight:580">${esc(d.name)}</b><div class="subtle">${esc([d.vendor, d.model, d.ip_address].filter(Boolean).join(' · '))}</div>` },
        { key: 'kind', label: 'Tipo', render: (d) => label(d.kind) }, { key: 'zone', label: 'Zona', render: (d) => esc(d.zone || '—') },
        { key: 'direction', label: 'Dirección', render: (d) => esc(d.direction) }, { key: 'allow_attendance', label: 'Checador', render: (d) => (d.allow_attendance ? badge('activa', 'Sí') : '—') },
        { key: 'key_prefix', label: 'Llave', render: (d) => (d.key_prefix ? `<span class="mono">${esc(d.key_prefix)}…</span>` : '—') },
        { key: 'last_seen_at', label: 'Última conexión', render: (d) => (d.last_seen_at ? ago(d.last_seen_at) : 'Nunca') },
        { key: 'status', label: 'Estado', render: (d) => badge(d.status) }] });
      const devForm = (d) => {
        const isNew = !d; d = d || { kind: 'kiosco', direction: 'ambos', status: 'activo' };
        const m = modal({ title: isNew ? 'Registrar dispositivo' : `Dispositivo · ${d.name}`, wide: true, body: `<form id="f" class="form-grid">
          <div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(d.name || '')}"></div>
          <div class="field"><label>Tipo</label><select class="input" name="kind">${['kiosco', 'lector_qr', 'lector_rfid', 'torniquete', 'cerradura', 'controlador', 'barrera', 'biometrico'].map((k) => `<option value="${k}" ${d.kind === k ? 'selected' : ''}>${label(k)}</option>`).join('')}</select></div>
          <div class="field"><label>Zona</label><select class="input" name="zone_id">${options(cat.zones, d.zone_id, { empty: '— Sin zona —' })}</select></div>
          <div class="field"><label>Dirección</label><select class="input" name="direction">${['ambos', 'entrada', 'salida'].map((k) => `<option ${d.direction === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
          <div class="field"><label>Fabricante</label><input class="input" name="vendor" value="${esc(d.vendor || '')}"></div><div class="field"><label>Modelo</label><input class="input" name="model" value="${esc(d.model || '')}"></div>
          <div class="field"><label>Dirección IP</label><input class="input mono" name="ip_address" value="${esc(d.ip_address || '')}"></div>
          <div class="field"><label>Estado</label><select class="input" name="status"><option value="activo" ${d.status === 'activo' ? 'selected' : ''}>Activo</option><option value="inactivo" ${d.status === 'inactivo' ? 'selected' : ''}>Inactivo</option></select></div>
          <div class="field full"><label class="check"><input type="checkbox" name="allow_attendance" ${d.allow_attendance ? 'checked' : ''}> Autorizado como reloj checador (registra asistencia)</label></div></form>`,
        foot: `${isNew ? '' : `<button class="btn danger" id="deldev">${icon('trash')}Eliminar</button><button class="btn" id="rot">${icon('key')}Rotar llave</button>`}<span style="flex:1"></span><button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar</button>` });
        m.$('#ok').onclick = async () => {
          const f = m.$('#f'); const data = { ...Object.fromEntries(new FormData(f)), allow_attendance: f.allow_attendance.checked };
          try { const r = await (isNew ? post('/api/devices', data) : put(`/api/devices/${d.id}`, data)); m.close(); if (r.key) showSecret('Llave del dispositivo', 'Configure esta llave en el dispositivo (o péguela en la pantalla de configuración del kiosco). Por seguridad no se volverá a mostrar:', r.key); else toast('Dispositivo actualizado', 'good'); views.dispositivos(); } catch (e) { errToast(e); }
        };
        m.$('#deldev')?.addEventListener('click', async () => {
          if (!(await confirmDialog({ title: 'Eliminar dispositivo', message: `Se eliminará <b>${esc(d.name)}</b> y su llave dejará de funcionar de inmediato. Los registros de asistencia que ya hizo se conservan.`, danger: true, confirmText: 'Eliminar' }))) return;
          try { await api(`/api/devices/${d.id}`, { method: 'DELETE' }); m.close(); toast('Dispositivo eliminado', 'good'); views.dispositivos(); } catch (e) { errToast(e); }
        });
        m.$('#rot')?.addEventListener('click', async () => {
          if (!(await confirmDialog({ title: 'Rotar llave', message: 'La llave actual dejará de funcionar de inmediato.', danger: true, confirmText: 'Rotar' }))) return;
          try { const r = await post(`/api/devices/${d.id}/rotate-key`); m.close(); showSecret('Nueva llave', 'Actualice el dispositivo con esta llave:', r.key); views.dispositivos(); } catch (e) { errToast(e); }
        });
      };
      body.querySelector('#nd')?.addEventListener('click', () => devForm(null));
    },
    async correos() {
      const [{ settings: s }, st] = await Promise.all([api('/api/settings'), api('/api/mail/status')]);
      const days = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
      body.innerHTML = `
        ${st.enabled
          ? `<div class="alert good" style="margin-bottom:16px">${icon('check')}<span>Envío de correos activo. Remitente: <b>${esc(st.from)}</b>${st.lastOk ? ` · Último envío: ${fmtDateTime(st.lastOk)}` : ''}${st.lastError ? `<br>Último error: ${esc(st.lastError)}` : ''}</span></div>`
          : `<div class="alert warn" style="margin-bottom:16px">${icon('alert')}<div><b>Falta conectar el servicio de correo.</b> Cree una cuenta gratuita en <b>brevo.com</b> (300 correos al día), verifique su correo remitente y agregue en Render › Environment las variables <span class="mono">BREVO_API_KEY</span> y <span class="mono">MAIL_FROM</span>. Puede dejar listas las opciones de abajo desde ahora.</div></div>`}
        <div class="grid g-2"><div class="card"><div class="card-head"><div><h2>Recordatorio al empleado</h2><p>Si no ha registrado su entrada</p></div></div><div class="card-body"><form id="r" class="form-grid">
          <div class="field full"><label class="check"><input type="checkbox" name="mail_reminder_enabled" ${s.mail_reminder_enabled ? 'checked' : ''} ${dis}> Enviar un correo al empleado que no haya checado su entrada</label></div>
          <div class="field"><label>Minutos después de su tolerancia</label><input class="input" type="number" min="0" max="600" name="mail_reminder_after_min" value="${s.mail_reminder_after_min ?? 30}" ${dis}><span class="help">Ejemplo: turno 9:00, tolerancia 10 y 30 aquí → el correo sale a las 9:40.</span></div>
          <div class="alert info full">${icon('info')}<span>Se envía una sola vez al día y solo a quien tiene correo en su expediente. No se envía en días de descanso, festivos, vacaciones o permisos.</span></div>
        </form></div></div>
        <div class="card"><div class="card-head"><div><h2>Resumen semanal</h2><p>Asistencia de la semana para Dirección</p></div></div><div class="card-body"><form id="w" class="form-grid">
          <div class="field full"><label class="check"><input type="checkbox" name="mail_summary_enabled" ${s.mail_summary_enabled ? 'checked' : ''} ${dis}> Enviar el resumen de la semana anterior</label></div>
          <div class="field full"><label>Enviar a (correos separados por coma)</label><input class="input" name="mail_summary_to" value="${esc(s.mail_summary_to || '')}" placeholder="direccion@flapconsultores.com" ${dis}></div>
          <div class="field"><label>Día</label><select class="input" name="mail_summary_day" ${dis}>${days.map((d, i) => `<option value="${i + 1}" ${Number(s.mail_summary_day || 1) === i + 1 ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
          <div class="field"><label>Hora</label><input class="input" type="time" name="mail_summary_hour" value="${esc(s.mail_summary_hour || '08:00')}" ${dis}></div>
          <div class="alert info full">${icon('info')}<span>Incluye por empleado: días trabajados, retardos, faltas y horas.</span></div>
        </form></div></div></div>
        <div class="alert info" style="margin-top:16px">${icon('clock')}<span>Los correos salen mientras el sistema está encendido. Con el plan gratuito de Render se duerme tras 15 minutos sin uso; si el kiosco permanece abierto en la entrada, se mantiene despierto en horario laboral. Si se pasa la hora del resumen, se envía en cuanto el sistema despierte.</span></div>
        ${ro ? '' : `<div class="row" style="margin-top:16px;justify-content:flex-end;gap:8px;flex-wrap:wrap">
          <button class="btn" id="test" ${st.enabled ? '' : 'disabled'}>${icon('send')}Enviarme un correo de prueba</button>
          <button class="btn" id="now" ${st.enabled ? '' : 'disabled'}>${icon('mail')}Enviar resumen ahora</button>
          <button class="btn primary" id="save">Guardar</button></div>`}`;
      body.querySelector('#save')?.addEventListener('click', (ev) => {
        const r = body.querySelector('#r'), w = body.querySelector('#w');
        saveSettings(ev.currentTarget, { mail_reminder_enabled: r.mail_reminder_enabled.checked, mail_reminder_after_min: r.mail_reminder_after_min.value,
          mail_summary_to: w.mail_summary_to.value, mail_summary_day: w.mail_summary_day.value, mail_summary_hour: w.mail_summary_hour.value, mail_summary_enabled: w.mail_summary_enabled.checked });
      });
      body.querySelector('#test')?.addEventListener('click', async (ev) => { try { await busy(ev.currentTarget, () => post('/api/mail/test', {})); toast(`Correo de prueba enviado a ${user.email}`, 'good'); } catch (e) { errToast(e); } });
      body.querySelector('#now')?.addEventListener('click', async (ev) => { try { const r = await busy(ev.currentTarget, () => post('/api/mail/summary-now', {})); toast(`Resumen enviado a ${r.to} destinatario(s)`, 'good'); } catch (e) { errToast(e); } });
    },
    async seguridad() {
      const { settings: s } = await api('/api/settings');
      body.innerHTML = `<div class="grid g-2"><div class="card"><div class="card-head"><h2>Contraseñas y sesiones</h2></div><div class="card-body"><form id="f" class="form-grid">
          <div class="field"><label>Longitud mínima de contraseña</label><input class="input" type="number" name="password_min_length" value="${s.password_min_length}" ${dis}></div>
          <div class="field"><label>Intentos fallidos antes de bloquear</label><input class="input" type="number" name="max_failed_logins" value="${s.max_failed_logins}" ${dis}></div>
          <div class="field"><label>Minutos de bloqueo</label><input class="input" type="number" name="lockout_minutes" value="${s.lockout_minutes}" ${dis}></div>
          <div class="field"><label>Apertura de puerta (ms)</label><input class="input" type="number" name="door_open_ms" value="${s.door_open_ms ?? 3000}" ${dis}></div>
          <div class="alert info full">${icon('shield')}<span>Contraseñas y NIP con hash scrypt. CURP, identificaciones e IDs biométricos cifrados con AES-256-GCM. Cookies HttpOnly + SameSite=Strict, expiración por inactividad.</span></div></form></div></div>
        <div class="card"><div class="card-head"><div><h2>Conservación de datos</h2><p>Política de retención (LFPDPPP)</p></div></div><div class="card-body"><form id="r" class="form-grid">
          <div class="field"><label>Anonimizar visitantes después de (días)</label><input class="input" type="number" name="retention_visitors_days" value="${s.retention_visitors_days}" ${dis}></div>
          <div class="field"><label>Conservar asistencia (años)</label><input class="input" type="number" name="retention_attendance_years" value="${s.retention_attendance_years}" ${dis}><span class="help">Los registros de asistencia y accesos más antiguos se eliminan automáticamente. Referencia: art. 804 LFT y obligaciones fiscales.</span></div>
          <div class="field full"><span class="help">La bitácora de auditoría se conserva íntegra (no se depura) para preservar la cadena de integridad.</span></div>
        </form></div></div></div>
        ${can('settings.manage') ? `<div class="card" style="margin-top:16px"><div class="card-head"><div><h2>Datos de demostración</h2><p>Elimina empleados, registros, visitantes y cuentas marcados como DEMO</p></div><button class="btn danger" id="purge">${icon('trash')}Eliminar datos demo</button></div></div>` : ''}
        ${ro ? '' : '<div class="row" style="margin-top:16px;justify-content:flex-end"><button class="btn primary" id="save">Guardar</button></div>'}`;
      body.querySelector('#save')?.addEventListener('click', (ev) => saveSettings(ev.currentTarget, { ...Object.fromEntries(new FormData(body.querySelector('#f'))), ...Object.fromEntries(new FormData(body.querySelector('#r'))) }));
      body.querySelector('#purge')?.addEventListener('click', async (ev) => {
        if (!(await confirmDialog({ title: 'Eliminar datos de demostración', message: 'Se eliminarán de forma permanente todos los datos marcados como DEMO (empleados, asistencias, accesos, visitantes, incidencias y cuentas demo). Los datos reales no se tocan. Esta acción no se puede deshacer.', danger: true, confirmText: 'Eliminar permanentemente' }))) return;
        try { const r = await busy(ev.currentTarget, () => post('/api/demo/purge')); toast(`Eliminados: ${r.empleados} empleados, ${r.registros} registros, ${r.visitantes} visitantes`, 'good'); setTimeout(() => location.reload(), 1200); } catch (e) { errToast(e); }
      });
    },
    async respaldos() {
      const { backups, cloud } = await api('/api/backups');
      body.innerHTML = `<div class="card"><div class="card-head"><div><h2>Respaldos de la base de datos</h2><p>Copias consistentes en caliente. Se conservan los últimos 30.</p></div><button class="btn primary" id="nb">${icon('database')}Crear respaldo ahora</button></div><div id="bt"></div></div>
        ${cloud?.enabled ? `<div class="alert ${cloud.lastError ? 'bad' : 'good'}" style="margin-top:16px">${icon('database')}<span>Respaldo continuo en Supabase activo. ${cloud.lastError ? 'Último error: ' + esc(cloud.lastError) : cloud.lastOk ? 'Última copia: ' + fmtDateTime(cloud.lastOk) : 'Sin cambios pendientes.'}</span></div>` : ''}
        <div class="alert warn" style="margin-top:16px">${icon('key')}<span>Guarde la variable <span class="mono">APP_ENCRYPTION_KEY</span> por separado y en un lugar seguro: sin ella, los datos cifrados de un respaldo no se pueden recuperar.</span></div>`;
      dataTable(body.querySelector('#bt'), { rows: backups, empty: 'Aún no hay respaldos', columns: [{ key: 'name', label: 'Archivo', render: (b) => `<span class="mono">${esc(b.name)}</span>` }, { key: 'size', label: 'Tamaño', render: (b) => `${(b.size / 1024 / 1024).toFixed(2)} MB` }, { key: 'x', label: '', sortable: false, render: (b) => `<button class="btn sm" data-dl="${esc(b.name)}">${icon('download')}Descargar</button>` }] });
      body.querySelector('#nb').onclick = async (ev) => { try { await busy(ev.currentTarget, () => post('/api/backups')); toast('Respaldo creado', 'good'); views.respaldos(); } catch (e) { errToast(e); } };
      body.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => busy(b, () => download(`/api/backups/${b.dataset.dl}`)).catch(errToast)));
    },
  };
  const show = async (t) => { tab = t; el.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('active', b.dataset.t === t)); body.innerHTML = '<div class="loader"></div>'; try { await views[t](); } catch (e) { body.innerHTML = ''; errToast(e); } };
  el.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => show(b.dataset.t)));
  await show(tab);
}
