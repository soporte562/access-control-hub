import { api, post, put, del, qs } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, label, fmtDate, fmtDateTime, fmtTime, dataTable, modal, options, confirmDialog, daysPicker, readDays, daysText, todayLocal, ago, debounce } from '../ui.js';

export default async function ({ el, can, canAny, catalog, onRealtime }) {
  const cat = await catalog();
  const tabs = [
    ['monitor', 'Monitor en vivo', can('access.view')], ['historial', 'Historial de accesos', can('access.view')],
    ['credenciales', 'Credenciales', canAny('credentials.view', 'credentials.manage')], ['zonas', 'Zonas y permisos', canAny('access.manage', 'access.view')],
  ].filter((t) => t[2]);
  let tab = tabs[0][0];
  el.innerHTML = `<div class="page-head"><div><h1>Control de accesos</h1><p>Entradas y salidas, validación de credenciales y zonas restringidas</p></div></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div><div id="body"></div>`;
  const body = el.querySelector('#body');

  const views = {
    async monitor() {
      body.innerHTML = `<div class="grid g-main">
        <div class="stack">
          ${canAny('access.register', 'access.view') ? `<div class="card"><div class="card-head"><div><h2>Validación en recepción</h2><p>Escanee el QR o tarjeta con un lector USB, o seleccione a la persona</p></div></div><div class="card-body">
            <form id="vf" class="form-grid">
              <div class="field"><label>Zona</label><select class="input" name="zone_id">${options(cat.zones, cat.zones.find((z) => z.is_perimeter)?.id)}</select></div>
              <div class="field"><label>Dirección</label><select class="input" name="direction"><option value="entrada">Entrada</option><option value="salida">Salida</option></select></div>
              <div class="field full"><label>Código QR / UID de tarjeta</label><input class="input mono" name="identifier" placeholder="El lector escribe aquí automáticamente" autocomplete="off"></div>
              <div class="field full"><label>o seleccionar empleado</label><select class="input" name="employee_id">${options((cat.employees || []).filter((e) => e.status !== 'inactivo'), '', { empty: '—', text: (e) => `${e.name} (${e.emp_no || ''})` })}</select></div>
            </form>
            <div class="row" style="margin-top:14px">${can('access.register') ? `<button class="btn primary" id="reg">${icon('door')}Registrar acceso</button>` : ''}<button class="btn" id="chk">${icon('eye')}Solo consultar permiso</button></div>
            <div id="result" style="margin-top:14px"></div></div></div>` : ''}
          <div class="card"><div class="card-head"><div><h2>Movimientos de hoy</h2><p>Se actualiza en tiempo real</p></div></div><div class="card-body tight"><ul class="list" id="live" style="max-height:520px;overflow:auto"></ul></div></div>
        </div>
        <div class="card"><div class="card-head"><div><h2>Dentro de las instalaciones</h2><p id="in-count"></p></div><a class="btn sm" href="#/reportes">${icon('download')}Reporte</a></div><div class="card-body tight"><ul class="list" id="inside" style="max-height:760px;overflow:auto"></ul></div></div>
      </div>`;
      const vf = body.querySelector('#vf');
      const showResult = (ok, title, sub) => {
        body.querySelector('#result').innerHTML = `<div class="alert ${ok ? 'good' : 'bad'}" style="font-size:15px;padding:16px">${icon(ok ? 'unlock' : 'lock')}<div><b style="font-size:16px">${esc(title)}</b><div>${sub}</div></div></div>`;
      };
      const payload = () => ({ zone_id: vf.zone_id.value, direction: vf.direction.value, identifier: vf.identifier.value.trim() || undefined, employee_id: vf.identifier.value.trim() ? undefined : vf.employee_id.value || undefined });
      body.querySelector('#reg')?.addEventListener('click', async (ev) => {
        const p = payload(); if (!p.identifier && !p.employee_id) return toast('Escanee una credencial o seleccione a una persona', 'warn');
        try { const r = await busy(ev.currentTarget, () => post('/api/access/manual', p)); showResult(r.granted, r.granted ? `Acceso permitido · ${r.subject.name}` : 'Acceso rechazado', r.granted ? `${label(r.direction)} registrada en ${esc(r.zone.name)}` : esc(r.reason)); vf.identifier.value = ''; vf.employee_id.value = ''; vf.identifier.focus(); loadLive(); } catch (e) { errToast(e); }
      });
      body.querySelector('#chk')?.addEventListener('click', async (ev) => {
        const p = payload(); if (!p.identifier && !p.employee_id) return toast('Escanee una credencial o seleccione a una persona', 'warn');
        try { const r = await busy(ev.currentTarget, () => post('/api/access/check', p)); showResult(r.allowed, `${r.allowed ? 'Tiene permiso' : 'Sin permiso'} para ${r.zone}`, `${esc(r.subject.name || 'Credencial no reconocida')}${r.subject.status ? ` · ${label(r.subject.status)}` : ''}${r.credential ? ` · credencial ${label(r.credential.status)}` : ''}${r.reason ? `<br>${esc(r.reason)}` : ''} <span class="subtle">(no se registró movimiento)</span>`); } catch (e) { errToast(e); }
      });
      vf?.identifier.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); (body.querySelector('#reg') || body.querySelector('#chk')).click(); } });
      const loadLive = async () => {
        const [ev, pr] = await Promise.all([api('/api/access/events' + qs({ from: todayLocal(), to: todayLocal() })), api('/api/access/presence')]);
        body.querySelector('#live').innerHTML = ev.events.slice(0, 60).map((a) => `<li><span class="feed-ico ${a.result === 'permitido' ? 'good' : 'bad'}">${icon(a.result === 'permitido' ? (a.direction === 'entrada' ? 'login' : 'logout') : 'lock')}</span><div style="flex:1;min-width:0"><b style="font-weight:580">${esc(a.subject)}</b> <span class="subtle">${esc(label(a.subject_type))}</span><div class="subtle">${label(a.direction)} · ${esc(a.zone)} · ${label(a.method)}${a.reason ? ` · <span style="color:var(--bad)">${esc(a.reason)}</span>` : ''}</div></div><span class="subtle mono">${fmtTime(a.ts)}</span></li>`).join('') || '<li class="subtle">Sin movimientos hoy</li>';
        body.querySelector('#in-count').textContent = `${pr.total} personas · ${pr.employees.length} empleados · ${pr.visitors.length} visitantes`;
        body.querySelector('#inside').innerHTML = [...pr.visitors.map((v) => `<li><span class="feed-ico warn">${icon('badge')}</span><div style="flex:1;min-width:0"><b style="font-weight:580">${esc(v.name)}</b><div class="subtle">Visitante · ${esc(v.company || '')} · visita a ${esc(v.host || '—')}</div></div><span class="subtle">${ago(v.since)}</span></li>`),
          ...pr.employees.map((e) => `<li><span class="feed-ico info">${icon('user')}</span><div style="flex:1;min-width:0"><b style="font-weight:580">${esc(e.name)}</b><div class="subtle">${esc(e.department || '')} · ${esc(e.emp_no)}</div></div><span class="subtle">${ago(e.since)}</span></li>`)].join('') || '<li class="subtle">Nadie registrado dentro</li>';
      };
      await loadLive();
      return loadLive;
    },
    async historial() {
      body.innerHTML = `<div class="card"><div class="toolbar">
        <input class="input" type="date" id="from" value="${todayLocal()}"><input class="input" type="date" id="to" value="${todayLocal()}">
        <div class="search">${icon('search')}<input class="input" id="q" placeholder="Persona o número"></div>
        <select class="input" id="zone">${options(cat.zones, '', { empty: 'Todas las zonas' })}</select>
        <select class="input" id="res"><option value="">Todos los resultados</option><option value="permitido">Permitidos</option><option value="rechazado">Rechazados</option></select>
        <select class="input" id="type"><option value="">Empleados y visitantes</option><option value="empleado">Empleados</option><option value="visitante">Visitantes</option><option value="desconocido">Desconocidos</option></select>
      </div><div id="tbl"></div></div>`;
      let t;
      const load = async () => {
        const r = await api('/api/access/events' + qs({ from: body.querySelector('#from').value, to: body.querySelector('#to').value, q: body.querySelector('#q').value, zone_id: body.querySelector('#zone').value, result: body.querySelector('#res').value, subject_type: body.querySelector('#type').value }));
        const cols = [{ key: 'ts', label: 'Fecha y hora', render: (a) => fmtDateTime(a.ts) }, { key: 'subject', label: 'Persona', render: (a) => `${esc(a.subject)} <span class="subtle">${esc(a.emp_no || a.company || '')}</span>` },
          { key: 'subject_type', label: 'Tipo', render: (a) => label(a.subject_type) }, { key: 'zone', label: 'Zona' }, { key: 'direction', label: 'Dirección', render: (a) => label(a.direction) },
          { key: 'method', label: 'Método', cls: 'hide-sm', render: (a) => label(a.method) }, { key: 'device', label: 'Dispositivo', cls: 'hide-sm', render: (a) => esc(a.device || (a.created_by ? 'Recepción' : '—')) },
          { key: 'result', label: 'Resultado', render: (a) => badge(a.result) + (a.reason ? `<div class="subtle">${esc(a.reason)}</div>` : '') }];
        if (!t) t = dataTable(body.querySelector('#tbl'), { columns: cols, rows: r.events, pageSize: 50 }); else t.update(r.events);
      };
      ['#from', '#to', '#zone', '#res', '#type'].forEach((s) => body.querySelector(s).addEventListener('change', load));
      body.querySelector('#q').addEventListener('input', debounce(load));
      await load(); return load;
    },
    async credenciales() {
      body.innerHTML = `<div class="card"><div class="toolbar"><select class="input" id="st"><option value="">Todos los estados</option><option value="activa">Activas</option><option value="bloqueada">Bloqueadas</option><option value="revocada">Revocadas</option></select><span class="subtle">Para emitir o bloquear, abra el expediente del empleado.</span></div><div id="tbl"></div></div>`;
      let t;
      const load = async () => {
        const r = await api('/api/credentials' + qs({ status: body.querySelector('#st').value }));
        const cols = [{ key: 'employee', label: 'Empleado', render: (c) => `<b style="font-weight:580">${esc(c.employee)}</b> <span class="subtle mono">${esc(c.emp_no)}</span>` }, { key: 'department', label: 'Departamento' },
          { key: 'kind', label: 'Tipo', render: (c) => (c.kind === 'qr' ? 'Código QR' : 'RFID/NFC') }, { key: 'label', label: 'Identificador' },
          { key: 'issued_at', label: 'Emitida', render: (c) => fmtDate(c.issued_at) }, { key: 'expires_at', label: 'Vence', render: (c) => (c.expires_at ? fmtDate(c.expires_at) : '—') },
          { key: 'status', label: 'Estado', render: (c) => badge(c.status) + (c.blocked_reason ? `<div class="subtle">${esc(c.blocked_reason)}</div>` : '') },
          { key: 'employee_status', label: 'Empleado', render: (c) => badge(c.employee_status) }];
        const opts = { columns: cols, rows: r.credentials, pageSize: 50, onRow: can('employees.view') ? (c) => { location.hash = `#/empleados/${c.employee_id}`; } : null };
        if (!t) t = dataTable(body.querySelector('#tbl'), opts); else t.update(r.credentials);
      };
      body.querySelector('#st').addEventListener('change', load);
      await load(); return load;
    },
    async zonas() {
      const manage = can('access.manage');
      const [z, p] = await Promise.all([api('/api/zones'), api('/api/zone-permissions')]);
      body.innerHTML = `<div class="grid g-2">
        <div class="card"><div class="card-head"><div><h2>Zonas</h2><p>Las zonas restringidas requieren permiso explícito</p></div>${manage ? `<button class="btn sm primary" id="nz">${icon('plus')}Zona</button>` : ''}</div><div id="zt"></div></div>
        <div class="card"><div class="card-head"><div><h2>Permisos por zona y horario</h2><p>Por empleado o por departamento</p></div>${manage ? `<button class="btn sm primary" id="np">${icon('plus')}Permiso</button>` : ''}</div><div id="pt"></div></div></div>
        <div class="alert info" style="margin-top:16px">${icon('chip')}<div>Para conectar torniquetes, cerraduras, lectores o barreras, registre el equipo en <a href="#/configuracion">Configuración › Dispositivos</a>. Cada dispositivo recibe una llave para usar la API documentada en <span class="mono">docs/INTEGRACIONES.md</span>.</div></div>`;
      dataTable(body.querySelector('#zt'), { rows: z.zones, onRow: manage ? (x) => zoneForm(x) : null, columns: [
        { key: 'name', label: 'Zona', render: (x) => `<b style="font-weight:580">${esc(x.name)}</b> <span class="subtle mono">${esc(x.code)}</span>${x.description ? `<div class="subtle">${esc(x.description)}</div>` : ''}` },
        { key: 'restricted', label: 'Tipo', render: (x) => (x.is_perimeter ? badge('info', 'Perímetro') : x.restricted ? badge('bloqueada', 'Restringida') : badge('activa', 'General')) },
        { key: 'permissions', label: 'Permisos', cls: 'num' }, { key: 'devices', label: 'Dispositivos', cls: 'num' }] });
      dataTable(body.querySelector('#pt'), { rows: p.permissions, empty: 'Sin permisos especiales', columns: [
        { key: 'zone', label: 'Zona' }, { key: 'who', label: 'Asignado a', render: (x) => (x.employee ? `${esc(x.employee)} <span class="subtle mono">${esc(x.emp_no)}</span>` : `Depto. ${esc(x.department)}`) },
        { key: 'days', label: 'Horario', render: (x) => `<span class="mono">${daysText(x.days)}</span><div class="subtle">${esc(x.start_time)}–${esc(x.end_time)}${x.valid_until ? ` · hasta ${fmtDate(x.valid_until)}` : ''}</div>` },
        { key: 'x', label: '', sortable: false, render: (x) => (manage ? `<button class="btn sm danger" data-del="${x.id}">${icon('trash')}</button>` : '') }] });
      body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Revocar permiso de zona', message: 'Las personas afectadas dejarán de tener acceso inmediatamente.', danger: true, confirmText: 'Revocar' }))) return;
        try { await del(`/api/zone-permissions/${b.dataset.del}`); show('zonas'); } catch (e) { errToast(e); }
      }));
      body.querySelector('#nz')?.addEventListener('click', () => zoneForm(null));
      body.querySelector('#np')?.addEventListener('click', () => {
        const m = modal({ title: 'Otorgar permiso de zona', wide: true, body: `<form id="f" class="form-grid">
          <div class="field full"><label>Zona</label><select class="input" name="zone_id">${options(z.zones.filter((x) => !x.is_perimeter))}</select></div>
          <div class="field"><label>Empleado</label><select class="input" name="employee_id">${options((cat.employees || []).filter((e) => e.status !== 'inactivo'), '', { empty: '—', text: (e) => `${e.name} (${e.emp_no})` })}</select></div>
          <div class="field"><label>o departamento completo</label><select class="input" name="department_id">${options(cat.departments, '', { empty: '—' })}</select></div>
          <div class="field full"><label>Días permitidos</label>${daysPicker('d', '1111100')}</div>
          <div class="field"><label>Desde (hora)</label><input class="input" type="time" name="start_time" value="07:00"></div><div class="field"><label>Hasta (hora)</label><input class="input" type="time" name="end_time" value="20:00"></div>
          <div class="field"><label>Vigente hasta (opcional)</label><input class="input" type="date" name="valid_until"></div></form>`,
        foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Otorgar</button>' });
        m.$('#ok').onclick = async () => {
          const f = m.$('#f');
          try { await post('/api/zone-permissions', { zone_id: f.zone_id.value, employee_id: f.employee_id.value || null, department_id: f.employee_id.value ? null : f.department_id.value || null, days: readDays(f, 'd'), start_time: f.start_time.value, end_time: f.end_time.value, valid_until: f.valid_until.value || null }); m.close(); toast('Permiso otorgado', 'good'); show('zonas'); } catch (e) { errToast(e); }
        };
      });
    },
  };
  const zoneForm = (x) => {
    const isNew = !x; x = x || { kind: 'general' };
    const m = modal({ title: isNew ? 'Nueva zona' : `Editar zona · ${x.name}`, body: `<form id="f" class="form-grid">
      <div class="field"><label>Nombre</label><input class="input" name="name" value="${esc(x.name || '')}"></div><div class="field"><label>Código</label><input class="input mono" name="code" value="${esc(x.code || '')}" maxlength="10"></div>
      <div class="field"><label>Tipo</label><select class="input" name="kind">${['general', 'perimetro', 'oficinas', 'almacen', 'administrativa', 'restringida', 'estacionamiento'].map((k) => `<option ${x.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      <div class="field"><label>&nbsp;</label><label class="check"><input type="checkbox" name="restricted" ${x.restricted ? 'checked' : ''}> Restringida (requiere permiso)</label><label class="check"><input type="checkbox" name="is_perimeter" ${x.is_perimeter ? 'checked' : ''}> Perímetro (define quién está dentro)</label></div>
      <div class="field full"><label>Descripción</label><input class="input" name="description" value="${esc(x.description || '')}"></div>
      <div class="field"><label class="check"><input type="checkbox" name="active" ${x.active !== 0 ? 'checked' : ''}> Activa</label></div></form>`,
    foot: `${isNew ? '' : `<button class="btn danger" id="delz">${icon('trash')}Eliminar</button><span style="flex:1"></span>`}<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar</button>` });
    m.$('#delz')?.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Eliminar zona', message: `Se eliminará la zona <b>${esc(x.name)}</b> con sus permisos de acceso. Los dispositivos de esta zona quedarán sin zona. Los accesos ya registrados se conservan en el historial.`, danger: true, confirmText: 'Eliminar' }))) return;
      try { await del(`/api/zones/${x.id}`); m.close(); toast('Zona eliminada', 'good'); catalog(true); show('zonas'); } catch (e) { errToast(e); }
    });
    m.$('#ok').onclick = async () => {
      const f = m.$('#f'); const d = { name: f.name.value, code: f.code.value, kind: f.kind.value, restricted: f.restricted.checked, is_perimeter: f.is_perimeter.checked, description: f.description.value, active: f.active.checked };
      try { await (isNew ? post('/api/zones', d) : put(`/api/zones/${x.id}`, d)); m.close(); toast('Zona guardada', 'good'); catalog(true); show('zonas'); } catch (e) { errToast(e); }
    };
  };
  let reload;
  const show = async (t) => { tab = t; el.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('active', b.dataset.t === t)); body.innerHTML = '<div class="loader"></div>'; reload = await views[t](); };
  el.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => show(b.dataset.t)));
  await show(tab);
  onRealtime(['access', 'visitors', 'credentials'], () => { if (['monitor', 'historial', 'credenciales'].includes(tab)) reload?.(); });
}
