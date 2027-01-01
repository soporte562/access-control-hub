import { api, post, put, patch, download, qs } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, label, hm, fmtDate, fmtDateTime, dataTable, modal, confirmDialog, formData, options, person, avatar, demoTag, debounce, resizeImage, fileToDataURL, daysText } from '../ui.js';
import { qrSVG } from '../qr.js';

const CONTRACTS = ['indeterminado', 'determinado', 'obra', 'temporada', 'prueba', 'capacitacion', 'honorarios'];

export default async function (ctx) {
  if (ctx.params[0]) return detail(ctx, Number(ctx.params[0]));
  return list(ctx);
}

// ---------- Directorio ----------
async function list({ el, can, catalog, onRealtime }) {
  const cat = await catalog(true);
  el.innerHTML = `
    <div class="page-head"><div><h1>Empleados</h1><p>Directorio y expedientes del personal</p></div>
      <div class="actions">
        ${can('employees.import') ? `<button class="btn" id="exp">${icon('download')}Exportar</button>` : ''}
        ${can('employees.import') && can('employees.manage') ? `<button class="btn" id="imp">${icon('upload')}Importar Excel/CSV</button>` : ''}
        ${can('employees.manage') ? `<button class="btn primary" id="new">${icon('plus')}Nuevo empleado</button>` : ''}
      </div></div>
    <div class="card">
      <div class="toolbar">
        <div class="search">${icon('search')}<input class="input" id="q" placeholder="Buscar por nombre, número o correo" aria-label="Buscar"></div>
        <select class="input" id="dep" aria-label="Departamento">${options(cat.departments, '', { empty: 'Todos los departamentos' })}</select>
        <select class="input" id="pos" aria-label="Puesto">${options(cat.positions, '', { empty: 'Todos los puestos' })}</select>
        <select class="input" id="st" aria-label="Estado"><option value="">Todos los estados</option><option value="activo" selected>Activos</option><option value="suspendido">Suspendidos</option><option value="inactivo">Bajas</option></select>
      </div>
      <div id="tbl">${'<div class="loader"></div>'}</div>
    </div>`;
  let table;
  const load = async () => {
    const r = await api('/api/employees' + qs({ q: el.querySelector('#q').value, department_id: el.querySelector('#dep').value, position_id: el.querySelector('#pos').value, status: el.querySelector('#st').value }));
    const cols = [
      { key: 'name', label: 'Empleado', render: (e) => `<div class="person">${avatar(e.name, e.photo)}<div style="min-width:0"><b>${esc(e.name)}${demoTag(e.is_demo)}</b><span>${esc(e.email || '')}</span></div></div>`, sortValue: (e) => e.last_name },
      { key: 'emp_no', label: 'Número', render: (e) => `<span class="mono">${esc(e.emp_no)}</span>` },
      { key: 'department', label: 'Departamento' }, { key: 'position', label: 'Puesto', cls: 'hide-sm' },
      { key: 'shift', label: 'Horario', cls: 'hide-sm', render: (e) => esc(e.shift || '—') },
      { key: 'credentials', label: 'Credenciales', cls: 'hide-sm', sortable: false, render: (e) => e.credentials.total ? `${e.credentials.activas || 0}/${e.credentials.total} activas` : '—' },
      { key: 'status', label: 'Estado', render: (e) => badge(e.status, label(e.status)) },
    ];
    if (!table) table = dataTable(el.querySelector('#tbl'), { columns: cols, rows: r.employees, onRow: (e) => { location.hash = `#/empleados/${e.id}`; }, empty: 'No se encontraron empleados con esos filtros' });
    else table.update(r.employees);
  };
  el.querySelector('#q').addEventListener('input', debounce(load));
  ['#dep', '#pos', '#st'].forEach((s) => el.querySelector(s).addEventListener('change', load));
  el.querySelector('#new')?.addEventListener('click', () => employeeForm(cat, null, (id) => { location.hash = `#/empleados/${id}`; }));
  el.querySelector('#imp')?.addEventListener('click', () => importDialog(load));
  el.querySelector('#exp')?.addEventListener('click', () => {
    const m = modal({ title: 'Exportar directorio', body: '<p class="muted" style="margin-top:0">Seleccione el formato. La exportación queda registrada en la bitácora.</p><div class="row"><button class="btn" data-f="xlsx">Excel (.xlsx)</button><button class="btn" data-f="csv">CSV</button><button class="btn" data-f="pdf">PDF</button></div>' });
    m.$$('[data-f]').forEach((b) => b.addEventListener('click', () => busy(b, () => download(`/api/employees/export?format=${b.dataset.f}`)).then(m.close).catch(errToast)));
  });
  await load();
  onRealtime(['employees'], load);
}

function employeeForm(cat, e, onSaved) {
  const isNew = !e; e = e || {};
  const m = modal({
    title: isNew ? 'Registrar empleado' : `Editar · ${e.name}`, wide: true,
    body: `<form id="ef" class="form-grid" novalidate>
      <div class="field"><label>Número de empleado *</label><input class="input" name="emp_no" value="${esc(e.emp_no || '')}" required maxlength="20"></div>
      <div class="field"><label>CURP</label><input class="input mono" name="curp" value="${esc(e.curp || '')}" maxlength="18" style="text-transform:uppercase" placeholder="18 caracteres"><span class="help">Se almacena cifrada.</span></div>
      <div class="field"><label>Nombre(s) *</label><input class="input" name="first_name" value="${esc(e.first_name || '')}" required></div>
      <div class="field"><label>Apellidos *</label><input class="input" name="last_name" value="${esc(e.last_name || '')}" required></div>
      <div class="field"><label>Correo electrónico</label><input class="input" type="email" name="email" value="${esc(e.email || '')}"></div>
      <div class="field"><label>Teléfono</label><input class="input" name="phone" value="${esc(e.phone || '')}" inputmode="tel"></div>
      <div class="field"><label>Departamento</label><select class="input" name="department_id">${options(cat.departments, e.department_id, { empty: '— Seleccione —' })}</select></div>
      <div class="field"><label>Puesto</label><select class="input" name="position_id">${options(cat.positions, e.position_id, { empty: '— Seleccione —', text: (p) => p.department ? `${p.name} (${p.department})` : p.name })}</select></div>
      <div class="field"><label>Fecha de contratación</label><input class="input" type="date" name="hire_date" value="${esc(e.hire_date || '')}"></div>
      <div class="field"><label>Fecha de nacimiento</label><input class="input" type="date" name="birth_date" value="${esc(e.birth_date || '')}"><span class="help">Opcional. Solo para felicitarle en su cumpleaños.</span></div>
      <div class="field"><label>Tipo de contrato</label><select class="input" name="contract_type"><option value="">— Seleccione —</option>${CONTRACTS.map((c) => `<option value="${c}" ${e.contract_type === c ? 'selected' : ''}>${label(c)}</option>`).join('')}</select></div>
      <div class="field"><label>Supervisor</label><select class="input" name="supervisor_id">${options((cat.employees || []).filter((x) => x.id !== e.id && x.status !== 'inactivo'), e.supervisor_id, { empty: '— Ninguno —' })}</select></div>
      <div class="field"><label>Días de vacaciones por año</label><input class="input" type="number" min="0" max="60" name="vacation_days_year" value="${e.vacation_days_year ?? ''}" placeholder="Automático (LFT)"><span class="help">Vacío = según antigüedad (art. 76 LFT).</span></div>
      ${isNew ? `<div class="field full"><label class="check"><input type="checkbox" name="create_user"> Crear cuenta de acceso al portal (rol Empleado) con el correo indicado</label></div>` : ''}
    </form>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="save">${isNew ? 'Registrar' : 'Guardar cambios'}</button>`,
  });
  m.$('#save').addEventListener('click', async () => {
    const f = m.$('#ef'); const data = formData(f);
    for (const k of ['emp_no', 'first_name', 'last_name']) if (!data[k].trim()) { f[k].classList.add('invalid'); f[k].focus(); return toast('Complete los campos obligatorios', 'warn'); }
    try {
      const r = await busy(m.$('#save'), () => (isNew ? post('/api/employees', data) : put(`/api/employees/${e.id}`, data)));
      m.close();
      toast(isNew ? 'Empleado registrado. Se generó su gafete QR.' : 'Cambios guardados', 'good');
      if (r?.tempPassword) showSecret('Cuenta creada', 'Contraseña temporal (el empleado deberá cambiarla al ingresar). Compártala por un medio seguro; no se volverá a mostrar:', r.tempPassword);
      onSaved?.(r?.id || e.id);
    } catch (err) { errToast(err); }
  });
}

export function showSecret(title, text, secret) {
  const m = modal({ title, body: `<p style="margin-top:0">${esc(text)}</p><div class="row"><code class="mono" style="font-size:15px;padding:10px 12px;background:var(--surface-3);border-radius:8px;flex:1;word-break:break-all">${esc(secret)}</code><button class="btn" id="cp">Copiar</button></div>`, foot: '<button class="btn primary" data-close>Entendido</button>' });
  m.$('#cp').onclick = () => navigator.clipboard?.writeText(secret).then(() => toast('Copiado', 'good'));
}

function importDialog(onDone) {
  const m = modal({
    title: 'Importar empleados', wide: true,
    body: `<div class="alert info" style="margin-bottom:14px">${icon('info')}<div>Use un archivo <b>.xlsx</b> o <b>.csv</b> con encabezados: <span class="mono">numero, nombre, apellidos, curp, correo, telefono, departamento, puesto, fecha_contratacion, tipo_contrato</span>. Si el número de empleado ya existe, se actualiza. Los departamentos y puestos nuevos se crean automáticamente.</div></div>
      <div class="row"><input type="file" id="file" accept=".xlsx,.csv,text/csv" class="input" style="padding:6px;height:auto;flex:1"><button class="btn" id="tpl">${icon('download')}Plantilla</button></div>
      <div id="res" style="margin-top:14px"></div>`,
    foot: '<button class="btn" data-close>Cerrar</button><button class="btn" id="dry" disabled>Validar</button><button class="btn primary" id="go" disabled>Importar</button>',
  });
  let payload = null;
  m.$('#tpl').onclick = () => download('/api/employees/import-template').catch(errToast);
  m.$('#file').onchange = async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    try { payload = { filename: f.name, data: await fileToDataURL(f, 8 * 1024 * 1024) }; m.$('#dry').disabled = false; m.$('#go').disabled = false; } catch (e) { errToast(e); }
  };
  const run = async (dryRun, btn) => {
    try {
      const r = await busy(btn, () => post('/api/employees/import', { ...payload, dryRun }));
      const errs = r.results.filter((x) => x.result === 'error');
      m.$('#res').innerHTML = `<div class="alert ${errs.length ? 'warn' : 'good'}">${icon(errs.length ? 'alert' : 'check')}<div><b>${dryRun ? 'Validación (sin guardar)' : 'Importación completada'}:</b> ${r.created} nuevos · ${r.updated} actualizados · ${r.errors} con error</div></div>
        ${errs.length ? `<div class="table-wrap" style="max-height:240px;margin-top:10px"><table class="table"><thead><tr><th>Línea</th><th>Número</th><th>Error</th></tr></thead><tbody>${errs.map((x) => `<tr><td>${x.line}</td><td>${esc(x.emp_no)}</td><td>${esc(x.error)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
      if (!dryRun) { onDone(); toast('Importación terminada', 'good'); }
    } catch (e) { errToast(e); }
  };
  m.$('#dry').onclick = () => run(true, m.$('#dry'));
  m.$('#go').onclick = () => run(false, m.$('#go'));
}

// ---------- Expediente individual ----------
async function detail({ el, can, catalog, setTitle, onRealtime }, id) {
  const cat = await catalog();
  const render = async (tab = 'expediente') => {
    const e = await api(`/api/employees/${id}`);
    setTitle(`Expediente · ${e.name}`);
    const sched = e.schedule_today;
    el.innerHTML = `
      <div class="page-head"><div class="row" style="gap:16px;align-items:center">
        <a class="icon-btn" href="#/empleados" aria-label="Volver">${icon('arrowLeft')}</a>
        ${avatar(e.name, e.photo, 'lg')}
        <div><h1>${esc(e.name)}${demoTag(e.is_demo)}</h1><p><span class="mono">${esc(e.emp_no)}</span> · ${esc(e.position || 'Sin puesto')} · ${esc(e.department || 'Sin departamento')}</p><div class="row" style="margin-top:6px">${badge(e.status)}${e.user ? `<span class="badge info plain">Cuenta: ${esc(e.user.role)}</span>` : ''}</div></div></div>
        <div class="actions">
          ${can('employees.manage') ? `<button class="btn" id="photo">${icon('upload')}Fotografía</button><button class="btn" id="edit">${icon('edit')}Editar</button>` : ''}
          ${can('employees.manage') ? (e.status === 'activo' ? `<button class="btn" id="suspend">Suspender</button><button class="btn danger" id="terminate">Dar de baja</button>` : `<button class="btn success" id="reactivate">${icon('refresh')}Reactivar</button>`) : ''}
        </div></div>
      ${e.status !== 'activo' ? `<div class="alert warn" style="margin-bottom:16px">${icon('alert')}<div>Empleado <b>${esc(label(e.status))}</b>${e.termination_reason ? `: ${esc(e.termination_reason)}` : ''}${e.termination_date ? ` (desde ${fmtDate(e.termination_date)})` : ''}. Sus credenciales están bloqueadas y no puede checar ni ingresar.</div></div>` : ''}
      <div class="tabs" role="tablist">${[['expediente', 'Expediente'], ...(e.history ? [['asistencia', 'Historial de asistencia'], ['incidencias', 'Incidencias']] : []), ['credenciales', 'Credenciales y accesos'], ...(e.records ? [['registros', 'Registros del checador']] : [])]
    .map(([k, l]) => `<button role="tab" data-tab="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div>
      <div id="tab"></div>`;
    el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => render(b.dataset.tab)));
    const T = el.querySelector('#tab');
    if (tab === 'expediente') {
      T.innerHTML = `<div class="grid g-main">
        <div class="card"><div class="card-head"><h2>Datos generales</h2></div><div class="card-body"><dl class="kv">
          <dt>Nombre completo</dt><dd>${esc(e.name)}</dd><dt>Número de empleado</dt><dd class="mono">${esc(e.emp_no)}</dd>
          <dt>CURP</dt><dd class="mono">${esc(e.curp || '—')}</dd><dt>Correo</dt><dd>${esc(e.email || '—')}</dd><dt>Teléfono</dt><dd>${esc(e.phone || '—')}</dd>
          <dt>Departamento</dt><dd>${esc(e.department || '—')}</dd><dt>Puesto</dt><dd>${esc(e.position || '—')}</dd>
          <dt>Fecha de contratación</dt><dd>${fmtDate(e.hire_date)}</dd>${e.birth_date ? `<dt>Cumpleaños</dt><dd>${esc(new Date(e.birth_date + 'T12:00:00Z').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'UTC' }))}</dd>` : ''}<dt>Tipo de contrato</dt><dd>${esc(label(e.contract_type))}</dd>
          <dt>Supervisor</dt><dd>${e.supervisor_id ? `<a href="#/empleados/${e.supervisor_id}">${esc(e.supervisor_name)}</a>` : '—'}</dd>
          <dt>Estado</dt><dd>${badge(e.status)}</dd>
        </dl></div></div>
        <div class="stack">
          <div class="card"><div class="card-head"><h2>Horario asignado</h2>${can('schedules.manage') ? '<a class="btn sm" href="#/horarios">Gestionar</a>' : ''}</div><div class="card-body">
            ${sched.shift ? `<div style="font-size:18px;font-weight:650">${esc(sched.shift.start_time)} – ${esc(sched.shift.end_time)}</div><div class="muted">${esc(sched.shift.name)} · tolerancia ${sched.shift.tolerance_min} min${sched.shift.lunch_minutes ? ` · comida ${sched.shift.lunch_minutes} min` : ''}</div><div class="subtle" style="margin-top:6px">Días: ${daysText(sched.shift.days)} · Origen: ${esc(sched.source)}</div>` : '<span class="muted">Sin horario asignado</span>'}
            ${sched.rest ? `<div class="badge" style="margin-top:8px">Hoy: ${esc(sched.holiday || 'descanso')}</div>` : ''}
          </div></div>
          ${e.vacation ? `<div class="card"><div class="card-head"><h2>Vacaciones</h2></div><div class="card-body"><div class="row between"><div><div class="value" style="font-size:24px;font-weight:680">${e.vacation.available}</div><div class="subtle">días disponibles</div></div><div class="subtle" style="text-align:right">Derecho: ${e.vacation.entitled}<br>Usados: ${e.vacation.used} · En trámite: ${e.vacation.pending}</div></div>${e.vacation.periodStart ? `<div class="subtle" style="margin-top:8px">Periodo ${fmtDate(e.vacation.periodStart)} – ${fmtDate(e.vacation.periodEnd)} · ${e.vacation.years} año(s) de antigüedad</div>` : ''}</div></div>` : ''}
          ${can('employees.sensitive') ? `<div class="card"><div class="card-head"><h2>Identificación en checador</h2></div><div class="card-body stack" style="gap:10px">
            <div class="row between"><span>NIP de checador</span><span>${e.has_pin ? badge('activa', 'Asignado') : badge('', 'Sin NIP')} <button class="btn sm" id="pin">${e.has_pin ? 'Cambiar' : 'Asignar'}</button></span></div>
            <div class="row between"><span>Biométrico (dispositivo externo)</span><span>${e.biometric_linked ? badge('activa', 'Vinculado') : badge('', 'No vinculado')} <button class="btn sm" id="bio">${e.biometric_linked ? 'Desvincular' : 'Vincular'}</button></span></div>
          </div></div>` : ''}
        </div></div>`;
    } else if (tab === 'asistencia') {
      T.innerHTML = '<div class="card"><div class="card-head"><div><h2>Últimos 30 días</h2><p>Calculado contra el horario asignado</p></div></div><div class="card-body tight" id="h"></div></div>';
      dataTable(T.querySelector('#h'), { rows: e.history, pageSize: 31, columns: [
        { key: 'date', label: 'Fecha', render: (r) => esc(fmtDate(r.date, { weekday: 'short' })) },
        { key: 'shift', label: 'Turno', render: (r) => (r.shift ? `${r.shift.start}–${r.shift.end}` : r.rest ? 'Descanso' : '—') },
        { key: 'firstIn', label: 'Entrada', render: (r) => esc(r.firstIn?.slice(0, 5) || '—') }, { key: 'lastOut', label: 'Salida', render: (r) => esc(r.lastOut?.slice(0, 5) || '—') },
        { key: 'workedMin', label: 'Trabajado', cls: 'num', render: (r) => hm(r.workedMin) }, { key: 'lateMin', label: 'Retardo', cls: 'num', render: (r) => (r.lateMin ? r.lateMin + ' min' : '—') },
        { key: 'overtimeMin', label: 'Extra', cls: 'num', render: (r) => (r.overtimeMin ? hm(r.overtimeMin) : '—') },
        { key: 'status', label: 'Estado', render: (r) => badge(r.status) + (r.problems.length ? `<div class="subtle">${esc(r.problems.join('; '))}</div>` : '') + (r.leave ? `<div class="subtle">${esc(label(r.leave))}</div>` : '') }] });
    } else if (tab === 'incidencias') {
      T.innerHTML = '<div class="card"><div class="card-body tight" id="h"></div></div>';
      dataTable(T.querySelector('#h'), { rows: e.incidents, columns: [
        { key: 'date_from', label: 'Fecha', render: (i) => `${fmtDate(i.date_from)}${i.date_to !== i.date_from ? ' – ' + fmtDate(i.date_to) : ''}` },
        { key: 'kind', label: 'Tipo', render: (i) => esc(label(i.kind)) }, { key: 'source', label: 'Origen', render: (i) => esc(label(i.source)) },
        { key: 'description', label: 'Detalle', render: (i) => `<span class="subtle">${esc(i.description || '')}</span>` }, { key: 'status', label: 'Estado', render: (i) => badge(i.status) }], empty: 'Sin incidencias' });
    } else if (tab === 'credenciales') {
      T.innerHTML = `<div class="grid g-2">
        <div class="card"><div class="card-head"><h2>Credenciales</h2>${can('credentials.manage') && e.status === 'activo' ? `<div class="row"><button class="btn sm" id="new-qr">${icon('qr')}Nuevo QR</button><button class="btn sm" id="new-rfid">${icon('chip')}Registrar tarjeta</button></div>` : ''}</div>
          <div class="card-body tight"><ul class="list">${e.credentials.length ? e.credentials.map((c) => `<li><span class="feed-ico ${c.status === 'activa' ? 'good' : 'bad'}">${icon(c.kind === 'qr' ? 'qr' : 'chip')}</span><div style="flex:1;min-width:0"><b style="font-weight:580">${esc(c.label || c.kind.toUpperCase())}</b><div class="subtle">Emitida ${fmtDate(c.issued_at)}${c.expires_at ? ` · vence ${fmtDate(c.expires_at)}` : ''}${c.blocked_reason ? ` · ${esc(c.blocked_reason)}` : ''}</div></div>${badge(c.status)}
            ${c.kind === 'qr' && c.status === 'activa' && can('credentials.manage') ? `<button class="btn sm" data-print="${c.id}" title="Imprimir gafete">${icon('printer')}</button>` : ''}
            ${can('credentials.manage') && c.status !== 'revocada' ? `<button class="btn sm" data-cred="${c.id}" data-st="${c.status}">${c.status === 'activa' ? 'Bloquear' : 'Desbloquear'}</button><button class="btn sm danger" data-revoke="${c.id}">Revocar</button>` : ''}</li>`).join('') : '<li class="subtle">Sin credenciales</li>'}</ul></div></div>
        <div class="card"><div class="card-head"><h2>Permisos de zona</h2>${can('access.manage') ? '<a class="btn sm" href="#/accesos">Gestionar</a>' : ''}</div><div class="card-body tight"><ul class="list">${e.zone_permissions.length ? e.zone_permissions.map((p) => `<li>${icon('door')}<div><b style="font-weight:580">${esc(p.zone)}</b><div class="subtle">${daysText(p.days)} · ${esc(p.start_time)}–${esc(p.end_time)} ${p.department_id ? '· por departamento' : '· individual'}</div></div></li>`).join('') : '<li class="subtle">Solo zonas no restringidas</li>'}</ul></div></div>
        ${e.access?.length ? `<div class="card span-2"><div class="card-head"><h2>Últimos accesos</h2></div><div class="card-body tight" id="acc"></div></div>` : ''}
      </div>`;
      if (e.access?.length) dataTable(T.querySelector('#acc'), { rows: e.access, columns: [{ key: 'ts', label: 'Fecha y hora', render: (a) => fmtDateTime(a.ts) }, { key: 'zone', label: 'Zona' }, { key: 'direction', label: 'Dirección', render: (a) => label(a.direction) }, { key: 'method', label: 'Método', render: (a) => label(a.method) }, { key: 'result', label: 'Resultado', render: (a) => badge(a.result) + (a.reason ? `<div class="subtle">${esc(a.reason)}</div>` : '') }] });
    } else if (tab === 'registros') {
      T.innerHTML = `<div class="card"><div class="card-head"><div><h2>Registros originales</h2><p>Los registros no se modifican; las correcciones se hacen mediante movimientos justificados desde Asistencia.</p></div></div><div class="card-body tight" id="h"></div></div>`;
      dataTable(T.querySelector('#h'), { rows: e.records, columns: [
        { key: 'ts', label: 'Fecha', render: (r) => `${fmtDate(r.local_date)} ${esc(r.local_time.slice(0, 5))}` }, { key: 'kind', label: 'Movimiento', render: (r) => label(r.kind) },
        { key: 'method', label: 'Método', render: (r) => label(r.method) }, { key: 'device', label: 'Dispositivo', render: (r) => esc(r.device || '—') },
        { key: 'status', label: 'Estado', render: (r) => (r.voided ? badge('rechazada', 'Anulado') : badge(r.status)) }] });
    }
    bind(e);
  };

  const bind = (e) => {
    const $ = (s) => el.querySelector(s);
    $('#edit')?.addEventListener('click', () => employeeForm(cat, e, () => render()));
    $('#photo')?.addEventListener('click', () => {
      const inp = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
      inp.onchange = async () => { try { const data = await resizeImage(inp.files[0]); await post(`/api/employees/${e.id}/photo`, { data }); toast('Fotografía actualizada', 'good'); render(); } catch (err) { errToast(err); } };
      inp.click();
    });
    const changeStatus = async (status, title, msg, danger) => {
      const reason = await confirmDialog({ title, message: msg, danger, confirmText: title, input: status === 'activo' ? null : { label: 'Motivo', required: true } });
      if (reason === null) return;
      try { await post(`/api/employees/${e.id}/status`, { status, reason: reason === true ? null : reason }); toast('Estado actualizado', 'good'); render(); } catch (err) { errToast(err); }
    };
    $('#suspend')?.addEventListener('click', () => changeStatus('suspendido', 'Suspender', `Se bloquearán las credenciales y la cuenta de <b>${esc(e.name)}</b> hasta reactivarlo.`));
    $('#terminate')?.addEventListener('click', () => changeStatus('inactivo', 'Dar de baja', `<b>${esc(e.name)}</b> quedará inactivo. Su expediente e historial se conservan.`, true));
    $('#reactivate')?.addEventListener('click', () => changeStatus('activo', 'Reactivar', `¿Reactivar a <b>${esc(e.name)}</b>? Se desbloquearán las credenciales bloqueadas automáticamente.`));
    $('#pin')?.addEventListener('click', () => {
      const m = modal({ title: 'NIP de checador', body: `<div class="field"><label>Nuevo NIP (4 a 6 dígitos)</label><input class="input mono" id="pin-v" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></div><p class="subtle">Se guarda con hash; nadie podrá consultarlo después.</p>`, foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar</button>' });
      m.$('#ok').onclick = async () => { try { await busy(m.$('#ok'), () => post(`/api/employees/${e.id}/pin`, { pin: m.$('#pin-v').value })); m.close(); toast('NIP asignado', 'good'); render(); } catch (err) { errToast(err); } };
    });
    $('#bio')?.addEventListener('click', async () => {
      if (e.biometric_linked) {
        if (!(await confirmDialog({ title: 'Desvincular biométrico', message: 'Se eliminará la referencia y el consentimiento registrado. Recuerde también borrar la plantilla en el dispositivo.', danger: true, confirmText: 'Desvincular' }))) return;
        try { await post(`/api/employees/${e.id}/biometric`, { unlink: true }); render(); } catch (err) { errToast(err); }
        return;
      }
      const m = modal({ title: 'Vincular con dispositivo biométrico', body: `<div class="alert warn" style="margin-bottom:12px">${icon('shield')}<div>Los datos biométricos son <b>datos personales sensibles</b> (LFPDPPP). El sistema <b>no almacena huellas ni rostros</b>: solo guarda, cifrado, el ID con el que el dispositivo identifica al empleado. Debe contar con <b>consentimiento expreso y por escrito</b>.</div></div>
        <div class="field"><label>ID del usuario en el dispositivo biométrico</label><input class="input mono" id="ref"></div>
        <label class="check" style="margin-top:12px"><input type="checkbox" id="consent"> Confirmo que el titular firmó el consentimiento expreso para el tratamiento de sus datos biométricos.</label>`, foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Vincular</button>' });
      m.$('#ok').onclick = async () => { try { await post(`/api/employees/${e.id}/biometric`, { ref: m.$('#ref').value, consent: m.$('#consent').checked }); m.close(); toast('Vinculado', 'good'); render(); } catch (err) { errToast(err); } };
    });
    $('#new-qr')?.addEventListener('click', async () => {
      const replace = await confirmDialog({ title: 'Emitir nuevo gafete QR', message: 'Se generará un código nuevo y se <b>revocarán</b> los QR anteriores del empleado.', confirmText: 'Emitir' });
      if (!replace) return;
      try { await post(`/api/employees/${e.id}/credentials`, { kind: 'qr', replace: true }); toast('Gafete QR emitido', 'good'); render('credenciales'); } catch (err) { errToast(err); }
    });
    $('#new-rfid')?.addEventListener('click', () => {
      const m = modal({ title: 'Registrar tarjeta RFID/NFC', body: `<div class="field"><label>UID de la tarjeta</label><input class="input mono" id="uid" placeholder="Acerque la tarjeta al lector USB o escriba el UID (hex)"></div><div class="field" style="margin-top:12px"><label>Vigencia (opcional)</label><input class="input" type="date" id="exp"></div>`, foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Registrar</button>' });
      m.$('#ok').onclick = async () => { try { await post(`/api/employees/${e.id}/credentials`, { kind: 'rfid', uid: m.$('#uid').value, expires_at: m.$('#exp').value || null }); m.close(); toast('Tarjeta registrada', 'good'); render('credenciales'); } catch (err) { errToast(err); } };
    });
    el.querySelectorAll('[data-cred]').forEach((b) => b.addEventListener('click', async () => {
      const toActive = b.dataset.st !== 'activa';
      const reason = toActive ? true : await confirmDialog({ title: 'Bloquear credencial', message: 'La credencial dejará de funcionar en todos los lectores.', danger: true, confirmText: 'Bloquear', input: { label: 'Motivo', required: true } });
      if (!reason) return;
      try { await patch(`/api/credentials/${b.dataset.cred}`, { status: toActive ? 'activa' : 'bloqueada', reason: reason === true ? null : reason }); render('credenciales'); } catch (err) { errToast(err); }
    }));
    el.querySelectorAll('[data-revoke]').forEach((b) => b.addEventListener('click', async () => {
      const reason = await confirmDialog({ title: 'Revocar credencial', message: 'La revocación es definitiva.', danger: true, confirmText: 'Revocar', input: { label: 'Motivo', required: true } });
      if (!reason) return;
      try { await patch(`/api/credentials/${b.dataset.revoke}`, { status: 'revocada', reason }); render('credenciales'); } catch (err) { errToast(err); }
    }));
    el.querySelectorAll('[data-print]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const q = await api(`/api/credentials/${b.dataset.print}/qr`);
        const m = modal({ title: 'Gafete del empleado', body: `<div id="badge-print" style="width:300px;margin:0 auto;border:1px solid var(--border);border-radius:14px;overflow:hidden;text-align:center;background:#fff;color:#0b1f3a">
          <div style="background:#0b1f3a;color:#fff;padding:12px;font-weight:700;letter-spacing:.06em;font-size:12px">${esc(q.company)}</div>
          <div style="padding:16px">${qrSVG(q.payload, { size: 180 })}<div style="font-weight:700;font-size:16px;margin-top:8px">${esc(q.name)}</div><div style="font-family:monospace">${esc(q.emp_no)}</div></div></div>`, foot: `<button class="btn" data-close>Cerrar</button><button class="btn primary" id="pr">${icon('printer')}Imprimir</button>` });
        m.$('#pr').onclick = () => { const w = window.open('', '_blank', 'width=400,height=600'); w.document.write(`<title>Gafete</title><body style="margin:0;display:grid;place-items:center;font-family:sans-serif">${m.$('#badge-print').outerHTML}</body>`); w.document.close(); w.focus(); w.print(); };
      } catch (err) { errToast(err); }
    }));
  };
  await render();
  onRealtime(['employees', 'credentials'], () => {});
}
