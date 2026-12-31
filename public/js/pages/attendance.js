import { api, post, qs, download } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, label, hm, fmtDate, dataTable, modal, options, person, debounce, todayLocal, addDays } from '../ui.js';

const KINDS = ['entrada', 'salida', 'salida_comida', 'regreso_comida'];
const ALL_KINDS = [...KINDS, 'inicio_turno', 'fin_turno']; // los antiguos se conservan para filtrar el historial

export default async function ({ el, can, catalog, onRealtime }) {
  const cat = await catalog();
  let tab = 'dia';
  el.innerHTML = `
    <div class="page-head"><div><h1>Asistencia</h1><p>Comparación automática de los registros contra el horario asignado</p></div>
      <div class="actions">${can('reports.export') ? `<button class="btn" id="xls">${icon('download')}Exportar día</button>` : ''}${can('attendance.correct') ? `<button class="btn primary" id="add">${icon('plus')}Registro justificado</button>` : ''}</div></div>
    <div class="tabs"><button data-t="dia" class="active">Asistencia del día</button><button data-t="registros">Registros del checador</button></div>
    <div id="body"></div>`;
  const body = el.querySelector('#body');

  const dayView = async () => {
    body.innerHTML = `<div class="card"><div class="toolbar">
      <input class="input" type="date" id="date" value="${todayLocal()}" max="${todayLocal()}" aria-label="Fecha">
      <div class="search">${icon('search')}<input class="input" id="q" placeholder="Buscar empleado"></div>
      <select class="input" id="dep">${options(cat.departments, '', { empty: 'Todos los departamentos' })}</select>
      <select class="input" id="st"><option value="">Todos los estados</option>${['presente', 'retardo', 'falta', 'sin_registro', 'incompleto', 'justificado', 'descanso', 'festivo', 'sin_horario'].map((s) => `<option value="${s}">${label(s)}</option>`).join('')}</select>
    </div><div id="sum" class="row" style="padding:12px 18px;border-bottom:1px solid var(--border);gap:16px"></div><div id="tbl"></div></div>`;
    let table;
    const load = async () => {
      const date = body.querySelector('#date').value;
      const r = await api('/api/attendance/day' + qs({ date, q: body.querySelector('#q').value, department_id: body.querySelector('#dep').value, status: body.querySelector('#st').value }));
      const count = (s) => r.rows.filter((x) => x.status === s).length;
      body.querySelector('#sum').innerHTML = [['presente', 'Presentes'], ['retardo', 'Retardos'], ['falta', 'Faltas'], ['sin_registro', 'Sin registro'], ['incompleto', 'Incompletos'], ['justificado', 'Justificados']].map(([s, l]) => `<span>${badge(s, `${l}: ${count(s)}`)}</span>`).join('');
      const cols = [
        { key: 'name', label: 'Empleado', render: (x) => person(x.name, `${x.emp_no} · ${x.department || ''}`, x.photo) },
        { key: 'shift', label: 'Turno', cls: 'nowrap', sortValue: (x) => x.shift?.start, render: (x) => (x.shift ? `${x.shift.start}–${x.shift.end}` : x.rest ? `<span class="subtle">${esc(x.holiday || 'Descanso')}</span>` : '—') },
        { key: 'firstIn', label: 'Entrada', cls: 'nowrap', render: (x) => esc(x.firstIn?.slice(0, 5) || '—') },
        { key: 'lastOut', label: 'Salida', cls: 'nowrap', render: (x) => esc(x.lastOut?.slice(0, 5) || (x.open ? 'En curso' : '—')) },
        { key: 'workedMin', label: 'Trabajado', cls: 'num', render: (x) => hm(x.workedMin) },
        { key: 'lateMin', label: 'Retardo', cls: 'num', render: (x) => (x.lateMin ? `<span style="color:var(--warn);font-weight:600">${x.lateMin} min</span>` : '—') },
        { key: 'overtimeMin', label: 'Extra', cls: 'num hide-sm', render: (x) => (x.overtimeMin ? hm(x.overtimeMin) : '—') },
        { key: 'status', label: 'Estado', render: (x) => badge(x.status) + (x.problems.length ? `<div class="subtle">${esc(x.problems.join('; '))}</div>` : '') + (x.leave ? `<div class="subtle">${esc(label(x.leave))}</div>` : '') },
        { key: 'records', label: 'Movimientos', sortable: false, cls: 'hide-sm', render: (x) => `<span class="subtle">${x.records.map((rr) => `${label(rr.kind)} ${rr.time.slice(0, 5)}`).join(' · ') || '—'}</span>` },
      ];
      if (!table) table = dataTable(body.querySelector('#tbl'), { columns: cols, rows: r.rows, pageSize: 50, onRow: (x) => dayDetail(x, date, load) });
      else table.update(r.rows);
    };
    body.querySelector('#q').addEventListener('input', debounce(load));
    ['#date', '#dep', '#st'].forEach((s) => body.querySelector(s).addEventListener('change', load));
    await load();
    return load;
  };

  const dayDetail = (x, date, reload) => {
    const m = modal({ title: `${x.name} · ${fmtDate(date, { weekday: 'long' })}`, wide: true, body: `
      <div class="grid g-4" style="margin-bottom:14px">
        <div><div class="subtle">Turno</div><b>${x.shift ? `${x.shift.start}–${x.shift.end}` : '—'}</b></div><div><div class="subtle">Trabajado</div><b>${hm(x.workedMin)}</b></div>
        <div><div class="subtle">Retardo</div><b>${x.lateMin ? x.lateMin + ' min' : '—'}</b></div><div><div class="subtle">Estado</div>${badge(x.status)}</div></div>
      <h3 style="margin-bottom:8px">Movimientos válidos</h3>
      <table class="table"><thead><tr><th>Hora</th><th>Movimiento</th><th>Método</th><th></th></tr></thead><tbody>
      ${x.records.length ? x.records.map((r) => `<tr><td class="mono">${esc(r.time)}</td><td>${label(r.kind)}</td><td>${label(r.method)}</td><td style="text-align:right">${can('attendance.correct') ? `<button class="btn sm danger" data-void="${r.id}">Anular</button>` : ''}</td></tr>`).join('') : '<tr><td colspan="4" class="subtle">Sin registros</td></tr>'}
      </tbody></table>
      <p class="subtle" style="margin-top:12px">Las correcciones no borran el registro original: quedan como movimientos justificados en la bitácora.</p>`,
    foot: `<button class="btn" data-close>Cerrar</button>${can('attendance.correct') ? `<button class="btn primary" id="add-here">${icon('plus')}Agregar movimiento</button>` : ''}` });
    m.$$('[data-void]').forEach((b) => b.addEventListener('click', () => { m.close(); adjust({ action: 'anular', record_id: Number(b.dataset.void) }, reload); }));
    m.$('#add-here')?.addEventListener('click', () => { m.close(); adjust({ action: 'agregar', employee_id: x.employee_id, date }, reload); });
  };

  const adjust = (pre, reload) => {
    const isAdd = pre.action === 'agregar';
    const m = modal({ title: isAdd ? 'Agregar movimiento justificado' : 'Anular registro', body: `<form id="af" class="form-grid">
      ${isAdd ? `<div class="field full"><label>Empleado</label><select class="input" name="employee_id">${options((cat.employees || []).filter((e) => e.status !== 'inactivo'), pre.employee_id, { empty: '— Seleccione —', text: (e) => `${e.name} (${e.emp_no})` })}</select></div>
        <div class="field"><label>Fecha</label><input class="input" type="date" name="date" value="${pre.date || todayLocal()}" max="${todayLocal()}"></div>
        <div class="field"><label>Hora</label><input class="input" type="time" name="time"></div>
        <div class="field full"><label>Movimiento</label><select class="input" name="kind">${KINDS.map((k) => `<option value="${k}">${label(k)}</option>`).join('')}</select></div>` : `<div class="alert warn full">${icon('alert')}<span>El registro se marcará como anulado. El original se conserva para auditoría.</span></div>`}
      <div class="field full"><label>Justificación (obligatoria)</label><textarea class="input" name="reason" placeholder="Ej. El empleado olvidó checar; validado por su supervisor con bitácora de acceso."></textarea><span class="help">Mínimo 10 caracteres. Queda registrada con su usuario, fecha e IP.</span></div></form>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn ${isAdd ? 'primary' : 'danger'}" id="ok">${isAdd ? 'Agregar' : 'Anular registro'}</button>` });
    m.$('#ok').onclick = async () => {
      const f = Object.fromEntries(new FormData(m.$('#af')));
      try { const r = await busy(m.$('#ok'), () => post('/api/attendance/adjust', { ...pre, ...f })); m.close(); toast(`Corrección registrada. Estado del día: ${label(r.day.status)}`, 'good'); reload?.(); } catch (err) { errToast(err); }
    };
  };

  const recordsView = async () => {
    body.innerHTML = `<div class="card"><div class="toolbar">
      <label class="subtle">Desde</label><input class="input" type="date" id="from" value="${addDays(todayLocal(), -6)}">
      <label class="subtle">Hasta</label><input class="input" type="date" id="to" value="${todayLocal()}">
      <select class="input" id="emp">${options(cat.employees || [], '', { empty: 'Todos los empleados', text: (e) => `${e.name} (${e.emp_no})` })}</select>
      <select class="input" id="kind"><option value="">Todos los movimientos</option>${ALL_KINDS.map((k) => `<option value="${k}">${label(k)}</option>`).join('')}</select>
      <select class="input" id="method"><option value="">Todos los métodos</option>${['qr', 'nip', 'rfid', 'web', 'biometrico', 'manual'].map((k) => `<option value="${k}">${label(k)}</option>`).join('')}</select>
    </div><div id="tbl"></div></div>`;
    let table;
    const load = async () => {
      const r = await api('/api/attendance/records' + qs({ from: body.querySelector('#from').value, to: body.querySelector('#to').value, employee_id: body.querySelector('#emp').value, kind: body.querySelector('#kind').value, method: body.querySelector('#method').value }));
      const cols = [
        { key: 'ts', label: 'Fecha y hora', render: (x) => `${fmtDate(x.local_date)} <span class="mono">${esc(x.local_time)}</span>` },
        { key: 'employee', label: 'Empleado', render: (x) => `${esc(x.employee)} <span class="subtle mono">${esc(x.emp_no)}</span>` },
        { key: 'kind', label: 'Movimiento', render: (x) => label(x.kind) }, { key: 'method', label: 'Método', render: (x) => label(x.method) },
        { key: 'device', label: 'Dispositivo', cls: 'hide-sm', render: (x) => esc(x.device || '—') },
        { key: 'location_ok', label: 'Ubicación', cls: 'hide-sm', render: (x) => (x.location_ok == null ? '—' : x.location_ok ? badge('valido', 'Autorizada') : badge('fuera_de_ubicacion')) },
        { key: 'status', label: 'Estado', render: (x) => (x.voided ? badge('rechazada', 'Anulado') : badge(x.status)) + (x.adjustment_reason ? `<div class="subtle" title="${esc(x.adjustment_reason)}">${esc(x.adjustment_reason.slice(0, 60))}</div>` : '') },
      ];
      if (!table) table = dataTable(body.querySelector('#tbl'), { columns: cols, rows: r.records, pageSize: 50 });
      else table.update(r.records);
    };
    ['#from', '#to', '#emp', '#kind', '#method'].forEach((s) => body.querySelector(s).addEventListener('change', load));
    await load();
    return load;
  };

  let reload = await dayView();
  el.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', async () => {
    el.querySelectorAll('[data-t]').forEach((x) => x.classList.toggle('active', x === b));
    tab = b.dataset.t; reload = tab === 'dia' ? await dayView() : await recordsView();
  }));
  el.querySelector('#add')?.addEventListener('click', () => adjust({ action: 'agregar' }, () => reload()));
  el.querySelector('#xls')?.addEventListener('click', (ev) => {
    const d = body.querySelector('#date')?.value || todayLocal();
    busy(ev.currentTarget, () => download(`/api/reports/diario?format=xlsx&from=${d}`)).catch(errToast);
  });
  onRealtime(['attendance', 'incidents'], () => reload());
}
