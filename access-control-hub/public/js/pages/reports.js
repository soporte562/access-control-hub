import { api, download, qs } from '../api.js';
import { esc, icon, errToast, busy, options, todayLocal, addDays, label, dataTable } from '../ui.js';
import { KINDS } from './incidents.js';

const ICONS = { diario: 'calendar', semanal: 'calendar', mensual: 'calendar', retardos: 'clock', faltas: 'x', horas: 'activity', extra: 'zap', visitantes: 'badge', accesos: 'door', incidencias: 'alert', dentro: 'building' };

export default async function ({ el, can, catalog }) {
  const cat = await catalog();
  const { reports } = await api('/api/reports');
  const avail = reports.filter((r) => r.available);
  let current = avail[0];
  el.innerHTML = `<div class="page-head"><div><h1>Centro de reportes</h1><p>Genere, consulte y exporte a Excel, CSV o PDF</p></div></div>
    <div class="grid" style="grid-template-columns:260px minmax(0,1fr);align-items:start" id="wrap">
      <div class="card"><ul class="list" id="rl">${avail.map((r, i) => `<li data-r="${r.id}" style="cursor:pointer;${i === 0 ? 'background:var(--electric-50)' : ''}"><span class="feed-ico info">${icon(ICONS[r.id] || 'file')}</span><span style="font-weight:560;font-size:13px">${esc(r.title.replace('Reporte ', '').replace(/^de /, '').replace(/^./, (c) => c.toUpperCase()))}</span></li>`).join('')}</ul></div>
      <div class="stack">
        <div class="card"><div class="card-head"><div><h2 id="rt"></h2><p id="rs"></p></div><div class="actions">${can('reports.export') ? ['xlsx', 'csv', 'pdf'].map((f) => `<button class="btn sm" data-f="${f}">${icon('download')}${f === 'xlsx' ? 'Excel' : f.toUpperCase()}</button>`).join('') : ''}</div></div>
          <div class="toolbar" id="filters"></div><div id="out"></div></div>
      </div></div>`;
  if (matchMedia('(max-width: 860px)').matches) el.querySelector('#wrap').style.gridTemplateColumns = '1fr';

  const filtersFor = (r) => {
    const today = todayLocal();
    const range = r.noRange ? '' : r.single ? `<label class="subtle">Fecha</label><input class="input" type="date" name="from" value="${today}" max="${today}">`
      : `<label class="subtle">Desde</label><input class="input" type="date" name="from" value="${addDays(today, -(r.defaultDays - 1))}"><label class="subtle">Hasta</label><input class="input" type="date" name="to" value="${today}">`;
    const att = ['diario', 'semanal', 'mensual', 'retardos', 'faltas', 'horas', 'extra'].includes(r.id);
    return `${range}
      ${r.id !== 'dentro' ? `<select class="input" name="employee_id">${options(cat.employees || [], '', { empty: 'Todos los empleados', text: (e) => e.name })}</select>
      <select class="input" name="department_id">${options(cat.departments, '', { empty: 'Todos los departamentos' })}</select>` : ''}
      ${att || r.id === 'incidencias' ? `<select class="input" name="position_id">${options(cat.positions, '', { empty: 'Todos los puestos' })}</select>` : ''}
      ${att ? `<select class="input" name="shift_id">${options(cat.shifts, '', { empty: 'Todos los turnos' })}</select>` : ''}
      ${r.id === 'incidencias' ? `<select class="input" name="incident_kind"><option value="">Todos los tipos</option>${KINDS.map((k) => `<option value="${k}">${label(k)}</option>`).join('')}</select>` : ''}
      ${r.id === 'accesos' ? `<select class="input" name="movement"><option value="">Entradas y salidas</option><option value="entrada">Entradas</option><option value="salida">Salidas</option></select><select class="input" name="zone_id">${options(cat.zones, '', { empty: 'Todas las zonas' })}</select><select class="input" name="result"><option value="">Todos</option><option value="permitido">Permitidos</option><option value="rechazado">Rechazados</option></select>` : ''}
      ${['diario', 'horas'].includes(r.id) ? `<select class="input" name="movement"><option value="">Cualquier movimiento</option>${['entrada', 'salida', 'salida_comida', 'regreso_comida', 'inicio_turno', 'fin_turno'].map((k) => `<option value="${k}">Con ${label(k).toLowerCase()}</option>`).join('')}</select>` : ''}
      <button class="btn primary sm" id="run">${icon('refresh')}Generar</button>`;
  };
  const params = () => { const o = {}; el.querySelectorAll('#filters [name]').forEach((x) => { if (x.value) o[x.name] = x.value; }); return o; };
  const run = async () => {
    const out = el.querySelector('#out');
    out.innerHTML = '<div class="loader">Generando reporte…</div>';
    try {
      const r = await api(`/api/reports/${current.id}` + qs(params()));
      el.querySelector('#rs').textContent = `${r.subtitle} · ${r.total} registro(s)`;
      dataTable(out, { columns: r.columns.map((c) => ({ key: c.key, label: c.label, render: (row) => esc(row[c.key] === 0 ? '0' : row[c.key] ?? '') })), rows: r.rows, pageSize: 50, empty: 'Sin registros para los filtros seleccionados' });
    } catch (e) { out.innerHTML = ''; errToast(e); }
  };
  const select = (id) => {
    current = avail.find((r) => r.id === id);
    el.querySelectorAll('#rl li').forEach((li) => { li.style.background = li.dataset.r === id ? 'var(--electric-50)' : ''; });
    el.querySelector('#rt').textContent = current.title;
    el.querySelector('#filters').innerHTML = filtersFor(current);
    el.querySelector('#run').onclick = run;
    run();
  };
  el.querySelectorAll('#rl li').forEach((li) => li.addEventListener('click', () => select(li.dataset.r)));
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => busy(b, () => download(`/api/reports/${current.id}` + qs({ ...params(), format: b.dataset.f }))).catch(errToast)));
  if (current) select(current.id); else el.querySelector('#out').innerHTML = '<div class="empty">Su rol no tiene reportes disponibles</div>';
}
