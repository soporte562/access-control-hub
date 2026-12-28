import { api, post } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, label, hm, fmtDate, getTZ, dataTable, modal } from '../ui.js';
import { serverNow } from '../app.js';
import { qrSVG } from '../qr.js';

const KINDS = [['entrada', 'login', 'primary'], ['salida', 'logout', ''], ['salida_comida', 'coffee', ''], ['regreso_comida', 'coffee', ''], ['inicio_turno', 'zap', ''], ['fin_turno', 'zap', '']];
const STATE = { fuera: 'Fuera de jornada', dentro: 'En jornada', comida: 'En horario de comida' };

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Su navegador no permite obtener la ubicación'));
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => reject(new Error('Permita el acceso a su ubicación para registrar asistencia')), { enableHighAccuracy: true, timeout: 10000 });
  });
}

export default async function ({ el, user, onRealtime, onCleanup }) {
  if (!user.employee) {
    el.innerHTML = `<div class="card"><div class="empty">${icon('info')}<h2 style="margin:8px 0 4px">Cuenta sin expediente</h2><div>Su usuario no está vinculado a un empleado. Para registrar asistencia use el <a href="/kiosco">kiosco checador</a> o solicite la vinculación al administrador.</div></div></div>`;
    return;
  }
  let timer;
  const render = async () => {
    const d = await api('/api/me/attendance');
    const today = d.days[0];
    el.innerHTML = `
      <div class="page-head"><div><h1>Reloj checador</h1><p>La hora de cada registro se toma del servidor (${esc(getTZ())}), no de su dispositivo.</p></div>
        <div class="actions"><a class="btn" href="/kiosco" target="_blank" rel="noopener">${icon('qr')}Abrir kiosco</a></div></div>
      <div class="card punch-hero" style="margin-bottom:16px">
        <div class="left">
          <div style="opacity:.75;font-size:13px">${esc(d.employee.name)} · ${esc(d.employee.emp_no)}</div>
          <div class="big-clock" id="big-clock">--:--:--</div>
          <div style="opacity:.8" id="big-date"></div>
          <div style="margin-top:12px"><span class="badge ${d.state === 'dentro' ? 'good' : d.state === 'comida' ? 'warn' : ''}" style="background:rgba(255,255,255,.12);color:#fff">${STATE[d.state]}</span></div>
          <div style="margin-top:14px;font-size:13px;opacity:.85">${today.shift ? `Turno de hoy: <b>${esc(today.shift.name)}</b> ${esc(today.shift.start)}–${esc(today.shift.end)}` : today.rest ? (today.holiday ? `Día festivo: ${esc(today.holiday)}` : 'Hoy es su día de descanso') : 'Sin horario asignado'}</div>
          <div class="timeline" style="margin-top:10px">${d.records.filter((r) => r.date === today.date).reverse().map((r) => `<span class="t">${esc(label(r.kind))} ${esc(r.time.slice(0, 5))}</span>`).join('') || '<span class="t">Sin registros hoy</span>'}</div>
        </div>
        <div class="punch-btns">
          ${d.webPunch ? KINDS.map(([k, ic]) => `<button class="btn ${k === d.suggested ? 'primary suggested' : ''}" data-kind="${k}">${icon(ic)}${label(k)}</button>`).join('')
            : `<div class="alert info" style="grid-column:1/-1">${icon('info')}<span>El registro desde el portal está deshabilitado. Use un kiosco o lector autorizado.</span></div>`}
          ${d.geofence ? `<div class="subtle" style="grid-column:1/-1">${icon('pin', '')} Se verificará que esté dentro de la ubicación autorizada.</div>` : ''}
        </div>
      </div>
      <div class="grid g-4" style="margin-bottom:16px">
        <div class="card stat"><div class="ico">${icon('clock')}</div><div><div class="label">Horas trabajadas (14 días)</div><div class="value">${hm(d.totals.worked)}</div></div></div>
        <div class="card stat warn"><div class="ico">${icon('alert')}</div><div><div class="label">Retardos</div><div class="value">${d.totals.late}</div></div></div>
        <div class="card stat bad"><div class="ico">${icon('x')}</div><div><div class="label">Faltas</div><div class="value">${d.totals.absences}</div></div></div>
        <div class="card stat good"><div class="ico">${icon('plane')}</div><div><div class="label">Vacaciones disponibles</div><div class="value">${d.vacation.available} días</div><div class="hint">de ${d.vacation.entitled} del periodo</div></div></div>
      </div>
      <div class="grid g-main">
        <div class="card"><div class="card-head"><div><h2>Mis asistencias</h2><p>Últimos 14 días</p></div><a class="btn sm" href="#/solicitudes">${icon('plane')}Solicitar permiso</a></div><div class="card-body tight" id="days"></div></div>
        <div class="stack">
          <div class="card"><div class="card-head"><h2>Mi gafete digital</h2></div><div class="card-body" style="text-align:center">
            ${d.qr ? `<div class="qr-box" id="my-qr"></div><p class="subtle">Muéstrelo en el kiosco o lector QR.</p>` : '<p class="subtle">No tiene una credencial QR activa.</p>'}</div></div>
          <div class="card"><div class="card-head"><h2>Mi horario</h2><p>Próximos 7 días</p></div><div class="card-body tight"><ul class="list">${d.week.map((w) => `<li><div style="width:110px" class="nowrap">${esc(fmtDate(w.date, { weekday: 'short', day: 'numeric', month: 'short', year: undefined }))}</div>
            <div class="subtle">${w.holiday ? `Festivo: ${esc(w.holiday)}` : w.rest ? 'Descanso' : w.shift ? `${esc(w.shift.start)}–${esc(w.shift.end)} · ${esc(w.shift.name)}${w.shift.lunch_minutes ? ` · comida ${w.shift.lunch_minutes} min` : ''}` : 'Sin horario'}</div></li>`).join('')}</ul></div></div>
        </div>
      </div>`;
    dataTable(el.querySelector('#days'), {
      rows: d.days, pageSize: 14,
      columns: [
        { key: 'date', label: 'Fecha', render: (r) => esc(fmtDate(r.date, { weekday: 'short' })) },
        { key: 'firstIn', label: 'Entrada', render: (r) => esc(r.firstIn?.slice(0, 5) || '—') },
        { key: 'lastOut', label: 'Salida', render: (r) => esc(r.lastOut?.slice(0, 5) || (r.open ? 'En curso' : '—')) },
        { key: 'workedMin', label: 'Trabajado', render: (r) => hm(r.workedMin), cls: 'num' },
        { key: 'lateMin', label: 'Retardo', render: (r) => (r.lateMin ? `${r.lateMin} min` : '—'), cls: 'num' },
        { key: 'status', label: 'Estado', render: (r) => badge(r.status) + (r.problems.length ? `<div class="subtle">${esc(r.problems.join('; '))}</div>` : '') },
      ],
    });
    if (d.qr) api(`/api/credentials/${d.qr}/qr`).then((q) => { const b = el.querySelector('#my-qr'); if (b) b.innerHTML = qrSVG(q.payload, { size: 170 }); }).catch(() => {});
    el.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await busy(b, async () => {
          let pos = {};
          if (d.geofence) pos = await getPosition();
          const r = await post('/api/attendance/punch', { kind: b.dataset.kind, ...pos });
          toast(`${r.label} registrada a las ${r.record.local_time.slice(0, 5)}${r.lateMin ? ` · retardo de ${r.lateMin} min` : ''}`, r.lateMin ? 'warn' : 'good', 'Registro guardado');
        });
        render();
      } catch (e) { errToast(e); }
    }));
    clearInterval(timer);
    const tick = () => {
      const c = el.querySelector('#big-clock'); if (!c) return;
      const n = serverNow();
      c.textContent = n.toLocaleTimeString('es-MX', { timeZone: getTZ(), hour12: false });
      el.querySelector('#big-date').textContent = n.toLocaleDateString('es-MX', { timeZone: getTZ(), weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    };
    tick(); timer = setInterval(tick, 1000);
  };
  onCleanup(() => clearInterval(timer));
  await render();
  onRealtime(['attendance'], (d) => { if (d.employeeId === user.employee.id) render(); });
}
