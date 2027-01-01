import { api } from '../api.js';
import { esc, icon, fmtDate, ago, label, badge } from '../ui.js';
import { barChart, lineChart, hbarChart } from '../charts.js';

const short = (d, long) => { const x = new Date(d + 'T12:00:00Z'); return x.toLocaleDateString('es-MX', long ? { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' } : { day: '2-digit', month: 'short', timeZone: 'UTC' }); };
const dow = (d, long) => { const x = new Date(d + 'T12:00:00Z'); return long ? short(d, true) : x.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }); };

export default async function ({ el, can, onRealtime }) {
  const render = async () => {
    const d = await api('/api/dashboard');
    const c = d.cards;
    const stat = (lbl, value, ico, cls = '', hint = '', href = '') => `<${href ? `a href="${href}" style="color:inherit;text-decoration:none"` : 'div'} class="card stat ${cls}"><div class="ico">${icon(ico)}</div><div><div class="label">${lbl}</div><div class="value">${value}</div>${hint ? `<div class="hint">${hint}</div>` : ''}</div></${href ? 'a' : 'div'}>`;
    el.innerHTML = `
      <div class="page-head"><div><h1>Panel de control</h1><p>${esc(short(d.date, true))} · Información en tiempo real</p></div>
        <div class="actions">${can('reports.view') ? `<a class="btn" href="#/reportes">${icon('chart')}Reportes</a>` : ''}${can('attendance.view_all') ? `<a class="btn primary" href="#/asistencia">${icon('activity')}Asistencia del día</a>` : ''}</div></div>
      <div class="grid g-4" style="margin-bottom:16px">
        ${stat('Total de empleados', c.total, 'users', '', 'Activos', can('employees.view') ? '#/empleados' : '')}
        ${stat('Presentes hoy', c.present, 'check', 'good', `${c.expected} programados hoy`)}
        ${stat('Ausentes', c.absent, 'x', 'bad', c.pendingArrival ? `${c.pendingArrival} aún dentro de su horario de llegada` : (c.onLeave ? `${c.onLeave} con permiso o vacaciones` : 'Sin registro tras su hora de entrada'))}
        ${stat('Con retardo', c.late, 'clock', 'warn', 'Después de la tolerancia')}
        ${stat('Dentro de las instalaciones', c.inside, 'building', '', `${c.insideEmployees} empleados · ${c.insideVisitors} visitantes`, can('access.view') ? '#/accesos' : '')}
        ${stat('Visitantes registrados hoy', c.visitorsToday, 'badge', '', '', '#/visitantes')}
        ${stat('Incidencias pendientes', c.pendingIncidents, 'alert', c.pendingIncidents ? 'warn' : '', 'Por revisar', can('incidents.view_all') ? '#/incidencias' : '')}
        ${stat('Asistencia del día', c.attendancePct == null ? '—' : c.attendancePct + '%', 'activity', c.attendancePct >= 90 ? 'good' : c.attendancePct >= 75 ? '' : 'bad', `<div class="meter" style="margin-top:6px;width:120px"><span style="width:${c.attendancePct || 0}%"></span></div>`)}
      </div>
      ${d.celebrations?.length ? `<div class="card celebrations" style="margin-bottom:16px"><div class="card-head"><div><h2>Cumpleaños y aniversarios</h2><p>Próximos 30 días</p></div></div>
        <div class="card-body"><div class="celebrate-list">${d.celebrations.slice(0, 12).map((c) => `<a class="celebrate ${c.inDays === 0 ? 'today' : ''}" href="#/empleados/${c.employee_id}">
          <span class="ce-ico ${c.kind}">${c.kind === 'cumpleanos' ? '🎂' : '🎉'}</span>
          <span><b>${esc(c.name)}</b><span class="subtle">${c.kind === 'cumpleanos' ? 'Cumpleaños' : `${c.years} ${c.years === 1 ? 'año' : 'años'} en la empresa`} · ${c.inDays === 0 ? '<b class="hoy">¡Hoy!</b>' : c.inDays === 1 ? 'Mañana' : esc(new Date(c.date + 'T12:00:00Z').toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }))}</span></span></a>`).join('')}</div></div></div>` : ''}
      <div class="grid g-main" style="margin-bottom:16px">
        <div class="card"><div class="card-head"><div><h2>Asistencia semanal</h2><p>Personas con registro, retardos y faltas por día</p></div></div><div class="card-body"><div id="ch-week"></div></div></div>
        <div class="card"><div class="card-head"><div><h2>Entradas y salidas por hora</h2><p>Hoy</p></div></div><div class="card-body"><div id="ch-hours"></div></div></div>
      </div>
      <div class="grid g-2" style="margin-bottom:16px">
        <div class="card"><div class="card-head"><div><h2>Asistencia mensual</h2><p>% de asistencia diaria, últimos 30 días</p></div></div><div class="card-body"><div id="ch-month"></div></div></div>
        <div class="card"><div class="card-head"><div><h2>Ausentismo</h2><p>Faltas no justificadas por mes</p></div></div><div class="card-body"><div id="ch-abs"></div></div></div>
      </div>
      <div class="grid g-3">
        <div class="card"><div class="card-head"><div><h2>Retardos por departamento</h2><p>Últimos 30 días</p></div></div><div class="card-body"><div id="ch-late"></div></div></div>
        <div class="card"><div class="card-head"><div><h2>Comparativa entre departamentos</h2><p>% de asistencia, últimos 30 días</p></div></div><div class="card-body"><div id="ch-dept"></div></div></div>
        <div class="card"><div class="card-head"><div><h2>Actividad reciente</h2><p>Últimos movimientos del sistema</p></div></div><div class="card-body tight"><ul class="list" id="feed" style="max-height:440px;overflow:auto"></ul></div></div>
      </div>`;

    barChart(el.querySelector('#ch-week'), { title: 'Día', labels: d.weekly.map((w) => w.date), xFmt: dow, series: [
      { name: 'Presentes', values: d.weekly.map((w) => w.presentes), color: '--series-1' },
      { name: 'Retardos', values: d.weekly.map((w) => w.retardos), color: '--series-4' },
      { name: 'Faltas', values: d.weekly.map((w) => w.faltas), color: '--series-2' }] });
    const hrs = d.hours.filter((h, i) => i >= 5 && i <= 23);
    barChart(el.querySelector('#ch-hours'), { title: 'Hora', labels: hrs.map((h) => h.hour), xFmt: (h) => `${h}h`, maxLabels: 10, series: [
      { name: 'Entradas', values: hrs.map((h) => h.entradas), color: '--series-1' }, { name: 'Salidas', values: hrs.map((h) => h.salidas), color: '--series-2' }] });
    lineChart(el.querySelector('#ch-month'), { title: 'Fecha', labels: d.monthly.map((m) => m.date), xFmt: (x, l) => short(x, l), yFmt: (v) => v + '%', yMax: 100, yMin: Math.max(0, Math.floor(Math.min(...d.monthly.map((m) => m.pct), 100) / 10) * 10 - 10), series: [{ name: 'Asistencia', values: d.monthly.map((m) => m.pct) }] });
    barChart(el.querySelector('#ch-abs'), { title: 'Mes', labels: d.absenteeism.map((a) => a.month), xFmt: (m) => new Date(m + '-15T12:00:00Z').toLocaleDateString('es-MX', { month: 'short', year: '2-digit', timeZone: 'UTC' }), series: [{ name: 'Faltas', values: d.absenteeism.map((a) => a.faltas), color: '--series-2' }] });
    const late = d.departments.slice().sort((a, b) => b.retardos - a.retardos);
    if (late.length) hbarChart(el.querySelector('#ch-late'), { title: 'Departamento', labels: late.map((x) => x.name), series: [{ name: 'Retardos', values: late.map((x) => x.retardos), color: '--series-4' }] });
    else el.querySelector('#ch-late').innerHTML = '<div class="empty">Sin datos</div>';
    if (d.departments.length) hbarChart(el.querySelector('#ch-dept'), { title: 'Departamento', labels: d.departments.map((x) => x.name), max: 100, yFmt: (v) => v + '%', series: [{ name: 'Asistencia', values: d.departments.map((x) => x.asistencia) }] });
    else el.querySelector('#ch-dept').innerHTML = '<div class="empty">Sin datos</div>';

    const feedIco = (a) => a.type === 'acceso' ? (a.result === 'rechazado' ? ['bad', 'lock'] : ['good', 'door']) : a.type === 'asistencia' ? ['info', 'clock'] : a.type === 'visitante' ? ['', 'badge'] : ['warn', 'alert'];
    el.querySelector('#feed').innerHTML = d.activity.length ? d.activity.map((a) => {
      const [cls, ic] = feedIco(a);
      const what = a.type === 'asistencia' ? `${label(a.what)} · ${label(a.detail)}` : a.type === 'acceso' ? `${a.what}${a.result === 'rechazado' ? ' · rechazado' : ''}` : a.type === 'incidencia' ? `${label(a.what)} (${label(a.detail)})` : `Visita ${label(a.detail).toLowerCase()}`;
      return `<li><span class="feed-ico ${cls}">${icon(ic)}</span><div style="min-width:0;flex:1"><b style="font-weight:580">${esc(a.who)}</b><div class="subtle">${esc(what)}</div></div><span class="subtle nowrap">${ago(a.ts)}</span></li>`;
    }).join('') : '<li class="subtle">Sin actividad todavía</li>';
  };
  await render();
  onRealtime(['attendance', 'access', 'visitors', 'incidents', 'employees'], render);
}
