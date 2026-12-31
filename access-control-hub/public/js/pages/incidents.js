import { api, post, qs } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, label, fmtDate, fmtDateTime, dataTable, modal, options, confirmDialog, todayLocal, addDays } from '../ui.js';

export const KINDS = ['retardo', 'falta', 'salida_anticipada', 'omision', 'incapacidad', 'vacaciones', 'permiso', 'fuera_oficina'];

export async function incidentDetail(id, { canManage, isOwn, onChange }) {
  const { incident: i, history } = await api(`/api/incidents/${id}`);
  const m = modal({ title: `${label(i.kind)} · ${i.employee}`, wide: true, body: `
    <dl class="kv"><dt>Empleado</dt><dd>${esc(i.employee)} <span class="mono subtle">${esc(i.emp_no)}</span> · ${esc(i.department || '')}</dd>
    <dt>Periodo</dt><dd>${fmtDate(i.date_from)}${i.date_to !== i.date_from ? ' al ' + fmtDate(i.date_to) : ''}${i.days != null ? ` · ${i.days} día(s) laborable(s)` : ''}${i.minutes ? ` · ${i.minutes} min` : ''}</dd>
    <dt>Origen</dt><dd>${label(i.source)}${i.created_by_name ? ` · ${esc(i.created_by_name)}` : ''}</dd>
    <dt>Descripción</dt><dd style="white-space:pre-wrap">${esc(i.description || '—')}</dd>
    <dt>Estado</dt><dd>${badge(i.status)}${i.resolved_by_name ? ` <span class="subtle">por ${esc(i.resolved_by_name)} · ${fmtDateTime(i.resolved_at)}</span>` : ''}</dd>
    ${i.resolution_note ? `<dt>Comentario</dt><dd>${esc(i.resolution_note)}</dd>` : ''}</dl>
    <h3 style="margin:18px 0 8px">Historial de autorizaciones</h3>
    <ul class="list" style="border:1px solid var(--border);border-radius:8px">${history.map((h) => `<li><span class="feed-ico">${icon('log')}</span><div style="flex:1"><b style="font-weight:580">${h.from_status ? `${label(h.from_status)} → ` : ''}${label(h.to_status)}</b><div class="subtle">${esc(h.note || '')}</div></div><span class="subtle nowrap">${esc(h.user || 'Sistema')} · ${fmtDateTime(h.ts)}</span></li>`).join('')}</ul>`,
  foot: `<button class="btn" data-close>Cerrar</button>${canManage && !isOwn && i.status === 'pendiente' ? `${['retardo', 'falta', 'salida_anticipada', 'omision'].includes(i.kind) ? '<button class="btn" data-d="justificar">Justificar</button><button class="btn primary" data-d="aprobar">Confirmar incidencia</button>' : '<button class="btn danger" data-d="rechazar">Rechazar</button><button class="btn success" data-d="aprobar">Aprobar</button>'}` : ''}` });
  m.$$('[data-d]').forEach((b) => b.addEventListener('click', async () => {
    const d = b.dataset.d;
    const note = d === 'aprobar' ? '' : await confirmDialog({ title: d === 'rechazar' ? 'Rechazar solicitud' : 'Justificar incidencia', message: 'El comentario se enviará al empleado y quedará en el historial.', confirmText: d === 'rechazar' ? 'Rechazar' : 'Justificar', danger: d === 'rechazar', input: { label: 'Comentario', required: true } });
    if (note === null) return;
    try { await busy(b, () => post(`/api/incidents/${id}/decision`, { decision: d, note: note || null })); m.close(); toast('Resolución registrada', 'good'); onChange?.(); } catch (e) { errToast(e); }
  }));
}

export default async function ({ el, can, user, catalog, onRealtime }) {
  const cat = await catalog();
  const manage = can('incidents.manage');
  el.innerHTML = `<div class="page-head"><div><h1>Incidencias</h1><p>Retardos, faltas, omisiones, incapacidades, vacaciones y permisos</p></div>
    <div class="actions">${manage ? `<button class="btn primary" id="new">${icon('plus')}Registrar incidencia</button>` : ''}</div></div>
    <div class="row" id="chips" style="margin-bottom:12px"></div>
    <div class="card"><div class="toolbar">
      <select class="input" id="st"><option value="pendiente">Pendientes</option><option value="">Todos los estados</option>${['aprobada', 'rechazada', 'justificada', 'cancelada'].map((s) => `<option value="${s}">${label(s)}</option>`).join('')}</select>
      <select class="input" id="kind"><option value="">Todos los tipos</option>${KINDS.map((k) => `<option value="${k}">${label(k)}</option>`).join('')}</select>
      <select class="input" id="src"><option value="">Todo origen</option><option value="automatica">Detectadas automáticamente</option><option value="solicitud">Solicitudes de empleados</option><option value="manual">Registro manual</option></select>
      <select class="input" id="dep">${options(cat.departments, '', { empty: 'Todos los departamentos' })}</select>
      <input class="input" type="date" id="from" title="Desde"><input class="input" type="date" id="to" title="Hasta">
    </div>
    <div id="bulk" class="row" style="padding:10px 18px;border-bottom:1px solid var(--border);display:none"></div>
    <div id="tbl"></div></div>`;
  let table; const sel = new Set();
  const load = async () => {
    const r = await api('/api/incidents' + qs({ status: el.querySelector('#st').value, kind: el.querySelector('#kind').value, source: el.querySelector('#src').value, department_id: el.querySelector('#dep').value, from: el.querySelector('#from').value, to: el.querySelector('#to').value }));
    el.querySelector('#chips').innerHTML = Object.entries(r.pendingByKind).map(([k, n]) => `<button class="badge warn" style="border:0;cursor:pointer" data-k="${k}">${label(k)}: ${n} pendientes</button>`).join('') || '<span class="subtle">No hay incidencias pendientes</span>';
    el.querySelectorAll('#chips [data-k]').forEach((b) => b.addEventListener('click', () => { el.querySelector('#kind').value = b.dataset.k; el.querySelector('#st').value = 'pendiente'; load(); }));
    sel.clear(); updateBulk();
    const cols = [
      ...(manage ? [{ key: 'sel', label: '', sortable: false, render: (i) => (i.status === 'pendiente' && i.kind !== 'vacaciones' && i.employee_id !== user.employee?.id ? `<input type="checkbox" data-sel="${i.id}" aria-label="Seleccionar">` : '') }] : []),
      { key: 'date_from', label: 'Fecha', render: (i) => `${fmtDate(i.date_from)}${i.date_to !== i.date_from ? `<div class="subtle">al ${fmtDate(i.date_to)}</div>` : ''}` },
      { key: 'employee', label: 'Empleado', render: (i) => `<b style="font-weight:580">${esc(i.employee)}</b><div class="subtle">${esc(i.emp_no)} · ${esc(i.department || '')}</div>` },
      { key: 'kind', label: 'Tipo', render: (i) => esc(label(i.kind)) + (i.minutes ? `<div class="subtle">${i.minutes} min</div>` : i.days != null ? `<div class="subtle">${i.days} día(s)</div>` : '') },
      { key: 'source', label: 'Origen', cls: 'hide-sm', render: (i) => label(i.source) },
      { key: 'description', label: 'Detalle', cls: 'hide-sm', render: (i) => `<span class="subtle">${esc((i.description || '').slice(0, 90))}</span>` },
      { key: 'status', label: 'Estado', render: (i) => badge(i.status) },
    ];
    const opts = { columns: cols, rows: r.incidents, pageSize: 40, empty: 'Sin incidencias con estos filtros', onRow: (i) => incidentDetail(i.id, { canManage: manage, isOwn: i.employee_id === user.employee?.id, onChange: load }) };
    if (!table) table = dataTable(el.querySelector('#tbl'), opts); else table.update(r.incidents);
    bindSel();
  };
  const bindSel = () => el.querySelectorAll('[data-sel]').forEach((c) => c.addEventListener('change', () => { c.checked ? sel.add(Number(c.dataset.sel)) : sel.delete(Number(c.dataset.sel)); updateBulk(); }));
  new MutationObserver(bindSel).observe(el.querySelector('#tbl'), { childList: true });
  const updateBulk = () => {
    const b = el.querySelector('#bulk');
    b.style.display = sel.size ? 'flex' : 'none';
    b.innerHTML = `<b>${sel.size} seleccionada(s)</b><button class="btn sm" data-b="justificar">Justificar</button><button class="btn sm success" data-b="aprobar">Aprobar / confirmar</button><button class="btn sm danger" data-b="rechazar">Rechazar</button>`;
    b.querySelectorAll('[data-b]').forEach((x) => x.addEventListener('click', async () => {
      const d = x.dataset.b;
      const note = d === 'aprobar' ? '' : await confirmDialog({ title: 'Resolución masiva', message: `Se aplicará a ${sel.size} incidencias.`, input: { label: 'Comentario', required: true }, confirmText: 'Aplicar' });
      if (note === null) return;
      try { const r = await post('/api/incidents/bulk-decision', { ids: [...sel], decision: d, note: note || null }); toast(`${r.updated} incidencias actualizadas`, 'good'); load(); } catch (e) { errToast(e); }
    }));
  };
  ['#st', '#kind', '#src', '#dep', '#from', '#to'].forEach((s) => el.querySelector(s).addEventListener('change', load));
  el.querySelector('#new')?.addEventListener('click', () => {
    const m = modal({ title: 'Registrar incidencia', wide: true, body: `<form id="f" class="form-grid">
      <div class="field full"><label>Empleado</label><select class="input" name="employee_id">${options((cat.employees || []).filter((e) => e.status !== 'inactivo'), '', { empty: '— Seleccione —', text: (e) => `${e.name} (${e.emp_no})` })}</select></div>
      <div class="field"><label>Tipo</label><select class="input" name="kind">${KINDS.map((k) => `<option value="${k}">${label(k)}</option>`).join('')}</select></div>
      <div class="field"><label>Minutos (retardo / salida anticipada)</label><input class="input" type="number" name="minutes" min="1"></div>
      <div class="field"><label>Desde</label><input class="input" type="date" name="date_from" value="${todayLocal()}"></div>
      <div class="field"><label>Hasta</label><input class="input" type="date" name="date_to" value="${todayLocal()}"></div>
      <div class="field full"><label>Descripción / folio</label><textarea class="input" name="description" placeholder="Ej. Incapacidad IMSS folio …"></textarea></div>
      <div class="field"><label class="check"><input type="checkbox" name="with_pay"> Con goce de sueldo</label></div>
      <div class="field"><label class="check"><input type="checkbox" name="approved" checked> Registrar como aprobada (permisos, incapacidades, vacaciones)</label></div></form>`,
    foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Registrar</button>' });
    m.$('#ok').onclick = async () => {
      const f = m.$('#f');
      const data = { employee_id: f.employee_id.value, kind: f.kind.value, minutes: f.minutes.value || null, date_from: f.date_from.value, date_to: f.date_to.value, description: f.description.value, with_pay: f.with_pay.checked, approved: f.approved.checked };
      try { await busy(m.$('#ok'), () => post('/api/incidents', data)); m.close(); toast('Incidencia registrada', 'good'); load(); } catch (e) { errToast(e); }
    };
  });
  await load();
  onRealtime(['incidents'], load);
}
