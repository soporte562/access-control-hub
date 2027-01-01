import { api, post, put, del, qs } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, fmtDate, dataTable, modal, options, confirmDialog, daysPicker, readDays, daysText, todayLocal, addDays } from '../ui.js';

export default async function ({ el, can, catalog, onRealtime }) {
  const manage = can('schedules.manage');
  let tab = 'calendario';
  el.innerHTML = `<div class="page-head"><div><h1>Horarios y turnos</h1><p>Turnos, asignaciones individuales, por departamento y rotativas, días de descanso y festivos</p></div><div class="actions" id="acts"></div></div>
    <div class="tabs">${[['calendario', 'Calendario'], ['turnos', 'Turnos'], ['asignaciones', 'Asignaciones'], ['festivos', 'Días festivos y jornadas especiales']].map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div><div id="body"></div>`;
  const body = el.querySelector('#body'); const acts = el.querySelector('#acts');

  const views = {
    async calendario() {
      const cat = await catalog();
      acts.innerHTML = '';
      body.innerHTML = `<div class="card"><div class="toolbar"><input class="input" type="date" id="from" value="${todayLocal()}"><select class="input" id="days"><option value="7">7 días</option><option value="14">14 días</option><option value="28">28 días</option></select><select class="input" id="dep">${options(cat.departments, '', { empty: 'Todos los departamentos' })}</select></div><div class="table-wrap" id="cal"></div></div>`;
      const load = async () => {
        const from = body.querySelector('#from').value;
        const r = await api('/api/schedules/calendar' + qs({ from, to: addDays(from, Number(body.querySelector('#days').value) - 1), department_id: body.querySelector('#dep').value }));
        body.querySelector('#cal').innerHTML = `<table class="cal"><thead><tr><th>Empleado</th>${r.dates.map((d) => `<th>${esc(fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: undefined }))}</th>`).join('')}</tr></thead>
          <tbody>${r.rows.map((row) => `<tr><td><b style="font-weight:580">${esc(row.name)}</b><div class="subtle">${esc(row.department || '')}</div></td>${row.days.map((d) => `<td>${d.holiday && d.rest ? `<span class="badge info plain" title="${esc(d.holiday)}">Festivo</span>` : d.rest ? '<span class="rest">Descanso</span>' : d.shift ? `<span class="pill" style="background:${esc(d.shift.color || '#257de0')}" title="${esc(d.shift.name)} · ${esc(d.source)}">${esc(d.shift.start)}–${esc(d.shift.end)}</span>` : '<span class="rest">—</span>'}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${r.dates.length + 1}" class="subtle">Sin empleados</td></tr>`}</tbody></table>`;
      };
      ['#from', '#days', '#dep'].forEach((s) => body.querySelector(s).addEventListener('change', load));
      await load(); return load;
    },
    async turnos() {
      acts.innerHTML = manage ? `<button class="btn primary" id="new">${icon('plus')}Nuevo turno</button>` : '';
      body.innerHTML = '<div class="card"><div id="tbl"></div></div>';
      const r = await api('/api/shifts');
      dataTable(body.querySelector('#tbl'), { rows: r.shifts, onRow: manage ? (s) => shiftForm(s) : null, columns: [
        { key: 'name', label: 'Turno', render: (s) => `<span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${esc(s.color || '#257de0')};margin-right:8px"></span><b style="font-weight:580">${esc(s.name)}</b>` },
        { key: 'start_time', label: 'Horario', render: (s) => `${esc(s.start_time)} – ${esc(s.end_time)}${s.end_time <= s.start_time ? ' <span class="subtle">(nocturno)</span>' : ''}` },
        { key: 'tolerance_min', label: 'Tolerancia', render: (s) => `${s.tolerance_min} min` },
        { key: 'lunch_minutes', label: 'Comida', render: (s) => (s.lunch_minutes ? `${esc(s.lunch_start || '')} · ${s.lunch_minutes} min` : '—') },
        { key: 'days', label: 'Días laborables', render: (s) => `<span class="mono">${daysText(s.days)}</span>` },
        { key: 'assignments', label: 'Asignaciones', cls: 'num' }, { key: 'active', label: 'Estado', render: (s) => badge(s.active ? 'activo' : 'inactivo', s.active ? 'Activo' : 'Inactivo') }] });
      acts.querySelector('#new')?.addEventListener('click', () => shiftForm(null));
    },
    async asignaciones() {
      const cat = await catalog();
      acts.innerHTML = manage ? `<button class="btn primary" id="new">${icon('plus')}Asignar horario</button>` : '';
      body.innerHTML = '<div class="card"><div id="tbl"></div></div>';
      const r = await api('/api/schedule-assignments');
      const today = todayLocal();
      dataTable(body.querySelector('#tbl'), { rows: r.assignments, columns: [
        { key: 'target', label: 'Asignado a', render: (a) => (a.employee ? `${icon('user', '')} ${esc(a.employee)} <span class="subtle mono">${esc(a.emp_no)}</span>` : `<b style="font-weight:580">Departamento:</b> ${esc(a.department)}`) },
        { key: 'shift', label: 'Turno', render: (a) => (a.rotation ? `<span class="badge info plain">Rotativo</span> ${esc((a.rotation_names || []).join(' → '))} <span class="subtle">cada ${a.rotation_days} días</span>` : esc(a.shift)) },
        { key: 'start_date', label: 'Vigencia', render: (a) => `${fmtDate(a.start_date)} – ${a.end_date ? fmtDate(a.end_date) : 'indefinida'}` },
        { key: 'st', label: 'Estado', render: (a) => (a.end_date && a.end_date < today ? badge('', 'Concluida') : a.start_date > today ? badge('pendiente', 'Programada') : badge('activo', 'Vigente')) },
        { key: 'x', label: '', sortable: false, render: (a) => (manage ? `<button class="btn sm danger" data-del="${a.id}">${icon('trash')}</button>` : '') }], empty: 'Sin asignaciones. Los empleados toman el turno predeterminado de su departamento.' });
      body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Eliminar asignación', message: 'Los días afectados se recalcularán con la siguiente regla aplicable.', danger: true, confirmText: 'Eliminar' }))) return;
        try { await del(`/api/schedule-assignments/${b.dataset.del}`); toast('Asignación eliminada', 'good'); show('asignaciones'); } catch (e) { errToast(e); }
      }));
      acts.querySelector('#new')?.addEventListener('click', async () => {
        const shifts = (await api('/api/shifts')).shifts.filter((s) => s.active);
        const m = modal({ title: 'Asignar horario', wide: true, body: `<form id="f" class="form-grid">
          <div class="field full"><label>Tipo de asignación</label><div class="row"><label class="check"><input type="radio" name="target" value="emp" checked> Individual</label><label class="check"><input type="radio" name="target" value="dep"> Por departamento</label></div></div>
          <div class="field full" id="f-emp"><label>Empleado</label><select class="input" name="employee_id">${options((cat.employees || []).filter((e) => e.status !== 'inactivo'), '', { empty: '— Seleccione —', text: (e) => `${e.name} (${e.emp_no})` })}</select></div>
          <div class="field full" id="f-dep" hidden><label>Departamento</label><select class="input" name="department_id">${options(cat.departments, '', { empty: '— Seleccione —' })}</select></div>
          <div class="field full"><label class="check"><input type="checkbox" name="rotating"> Horario rotativo</label></div>
          <div class="field full" id="f-shift"><label>Turno</label><select class="input" name="shift_id">${options(shifts, '', { empty: '— Seleccione —', text: (s) => `${s.name} (${s.start_time}–${s.end_time})` })}</select></div>
          <div class="field full" id="f-rot" hidden><label>Secuencia de turnos (en orden)</label><div class="stack" style="gap:6px">${[0, 1, 2, 3].map((i) => `<select class="input" data-rot>${options(shifts, '', { empty: i < 2 ? '— Turno ' + (i + 1) + ' —' : '(opcional)', text: (s) => `${s.name} (${s.start_time}–${s.end_time})` })}</select>`).join('')}</div>
            <div class="field" style="margin-top:8px"><label>Cambiar cada (días)</label><input class="input" type="number" name="rotation_days" value="7" min="1" max="60"></div></div>
          <div class="field"><label>Inicio de vigencia</label><input class="input" type="date" name="start_date" value="${todayLocal()}"></div>
          <div class="field"><label>Fin de vigencia (opcional)</label><input class="input" type="date" name="end_date"></div></form>`,
        foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Asignar</button>' });
        const f = m.$('#f');
        f.querySelectorAll('[name=target]').forEach((r) => r.addEventListener('change', () => { m.$('#f-emp').hidden = f.target.value !== 'emp'; m.$('#f-dep').hidden = f.target.value !== 'dep'; }));
        f.rotating.addEventListener('change', () => { m.$('#f-rot').hidden = !f.rotating.checked; m.$('#f-shift').hidden = f.rotating.checked; });
        m.$('#ok').onclick = async () => {
          const data = { start_date: f.start_date.value, end_date: f.end_date.value || null, rotation_days: f.rotation_days.value };
          if (f.target.value === 'emp') data.employee_id = f.employee_id.value; else data.department_id = f.department_id.value;
          if (f.rotating.checked) data.rotation = m.$$('[data-rot]').map((s) => s.value).filter(Boolean); else data.shift_id = f.shift_id.value;
          try { await busy(m.$('#ok'), () => post('/api/schedule-assignments', data)); m.close(); toast('Horario asignado', 'good'); show('asignaciones'); } catch (e) { errToast(e); }
        };
      });
    },
    async festivos() {
      const cat = await catalog();
      const year = todayLocal().slice(0, 4);
      acts.innerHTML = manage ? `<button class="btn primary" id="new">${icon('plus')}Agregar día</button>` : '';
      body.innerHTML = `<div class="card"><div class="toolbar"><select class="input" id="y">${[Number(year) - 1, Number(year), Number(year) + 1].map((y) => `<option ${String(y) === year ? 'selected' : ''}>${y}</option>`).join('')}</select><span class="subtle">Los días de descanso obligatorio de la LFT (art. 74) se cargan automáticamente.</span></div><div id="tbl"></div></div>`;
      const load = async () => {
        const r = await api('/api/holidays?year=' + body.querySelector('#y').value);
        dataTable(body.querySelector('#tbl'), { rows: r.holidays, columns: [
          { key: 'date', label: 'Fecha', render: (h) => esc(fmtDate(h.date, { weekday: 'long' })) }, { key: 'name', label: 'Nombre' },
          { key: 'kind', label: 'Tipo', render: (h) => (h.kind === 'festivo' ? badge('festivo', 'Descanso') : badge('pendiente', `Jornada especial · ${h.shift || ''}`)) },
          { key: 'department', label: 'Aplica a', render: (h) => esc(h.department || 'Toda la empresa') },
          { key: 'x', label: '', sortable: false, render: (h) => (manage ? `<button class="btn sm danger" data-del="${h.id}">${icon('trash')}</button>` : '') }], empty: 'Sin días registrados' });
        body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => { try { await del(`/api/holidays/${b.dataset.del}`); load(); } catch (e) { errToast(e); } }));
      };
      body.querySelector('#y').addEventListener('change', load);
      await load();
      acts.querySelector('#new')?.addEventListener('click', async () => {
        const shifts = (await api('/api/shifts')).shifts;
        const m = modal({ title: 'Agregar día festivo o jornada especial', body: `<form id="f" class="form-grid">
          <div class="field"><label>Fecha</label><input class="input" type="date" name="date"></div><div class="field"><label>Nombre</label><input class="input" name="name" placeholder="Ej. Inventario anual"></div>
          <div class="field"><label>Tipo</label><select class="input" name="kind"><option value="festivo">Día de descanso</option><option value="especial">Jornada especial (horario distinto)</option></select></div>
          <div class="field"><label>Turno de la jornada</label><select class="input" name="shift_id">${options(shifts, '', { empty: '— Solo para jornada especial —' })}</select></div>
          <div class="field full"><label>Aplica a</label><select class="input" name="department_id">${options(cat.departments, '', { empty: 'Toda la empresa' })}</select></div></form>`,
        foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar</button>' });
        m.$('#ok').onclick = async () => { try { await post('/api/holidays', Object.fromEntries(new FormData(m.$('#f')))); m.close(); toast('Día registrado', 'good'); load(); } catch (e) { errToast(e); } };
      });
    },
  };

  const shiftForm = (s) => {
    const isNew = !s; s = s || { days: '1111100', tolerance_min: 10, lunch_minutes: 60, overtime_after_min: 15, color: '#257de0', active: 1 };
    const m = modal({ title: isNew ? 'Nuevo turno' : `Editar turno · ${s.name}`, body: `<form id="f" class="form-grid">
      <div class="field full"><label>Nombre</label><input class="input" name="name" value="${esc(s.name || '')}"></div>
      <div class="field"><label>Hora de entrada</label><input class="input" type="time" name="start_time" value="${esc(s.start_time || '09:00')}"></div>
      <div class="field"><label>Hora de salida</label><input class="input" type="time" name="end_time" value="${esc(s.end_time || '18:00')}"><span class="help">Si es menor que la entrada, el turno cruza la medianoche.</span></div>
      <div class="field"><label>Tolerancia de entrada (min)</label><input class="input" type="number" name="tolerance_min" min="0" max="120" value="${s.tolerance_min}"></div>
      <div class="field"><label>Horas extra a partir de (min)</label><input class="input" type="number" name="overtime_after_min" min="0" max="240" value="${s.overtime_after_min}"></div>
      <div class="field"><label>Inicio de comida</label><input class="input" type="time" name="lunch_start" value="${esc(s.lunch_start || '')}"></div>
      <div class="field"><label>Duración de comida (min)</label><input class="input" type="number" name="lunch_minutes" min="0" max="180" value="${s.lunch_minutes}"></div>
      <div class="field full"><label>Días laborables (los demás son de descanso)</label>${daysPicker('d', s.days)}</div>
      <div class="field"><label>Color</label><input class="input" type="color" name="color" value="${esc(s.color || '#257de0')}" style="padding:2px;width:80px"></div>
      <div class="field"><label>Estado</label><label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Activo</label></div></form>`,
    foot: `${isNew ? '' : `<button class="btn danger" id="dels">${icon('trash')}Eliminar</button><span style="flex:1"></span>`}<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Guardar</button>` });
    m.$('#dels')?.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Eliminar turno', message: `Se eliminará el turno <b>${esc(s.name)}</b>${s.assignments ? ` y sus <b>${s.assignments}</b> asignación(es) vigentes` : ''}. Los empleados afectados quedarán con el horario de su departamento o sin horario. La asistencia ya registrada no se modifica.`, danger: true, confirmText: 'Eliminar' }))) return;
      try { await del(`/api/shifts/${s.id}`); m.close(); toast('Turno eliminado', 'good'); catalog(true); show('turnos'); } catch (e) { errToast(e); }
    });
    m.$('#ok').onclick = async () => {
      const f = m.$('#f');
      const data = { name: f.name.value, start_time: f.start_time.value, end_time: f.end_time.value, tolerance_min: f.tolerance_min.value, overtime_after_min: f.overtime_after_min.value, lunch_start: f.lunch_start.value || null, lunch_minutes: f.lunch_minutes.value, days: readDays(f, 'd'), color: f.color.value, active: f.active.checked };
      try { await busy(m.$('#ok'), () => (isNew ? post('/api/shifts', data) : put(`/api/shifts/${s.id}`, data))); m.close(); toast('Turno guardado', 'good'); catalog(true); show('turnos'); } catch (e) { errToast(e); }
    };
  };

  let reload;
  const show = async (t) => { tab = t; el.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('active', b.dataset.t === t)); body.innerHTML = '<div class="loader"></div>'; reload = await views[t](); };
  el.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => show(b.dataset.t)));
  await show('calendario');
  onRealtime(['schedules'], () => show(tab));
}
