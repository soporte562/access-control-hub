import { api, post } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, label, fmtDate, dataTable, modal, confirmDialog, todayLocal } from '../ui.js';
import { incidentDetail } from './incidents.js';

const REQ = [['vacaciones', 'plane', 'Vacaciones'], ['permiso', 'calendar', 'Permiso personal'], ['incapacidad', 'activity', 'Incapacidad'], ['fuera_oficina', 'pin', 'Trabajo fuera de oficina'], ['omision', 'clock', 'Omisión de checado']];

export default async function ({ el, user }) {
  const render = async () => {
    const r = await api('/api/me/incidents');
    const v = r.vacation;
    const pending = r.incidents.filter((i) => i.status === 'pendiente');
    el.innerHTML = `<div class="page-head"><div><h1>Permisos y vacaciones</h1><p>Solicitudes, justificaciones e incidencias personales</p></div>
      <div class="actions"><button class="btn primary" id="new">${icon('plus')}Nueva solicitud</button></div></div>
      <div class="grid g-4" style="margin-bottom:16px">
        <div class="card stat good"><div class="ico">${icon('plane')}</div><div><div class="label">Vacaciones disponibles</div><div class="value">${v?.available ?? 0} días</div><div class="hint">${v?.periodStart ? `Periodo ${fmtDate(v.periodStart)} – ${fmtDate(v.periodEnd)}` : ''}</div></div></div>
        <div class="card stat"><div class="ico">${icon('calendar')}</div><div><div class="label">Derecho del periodo</div><div class="value">${v?.entitled ?? 0}</div><div class="hint">${v?.years != null ? `${v.years} año(s) de antigüedad (LFT art. 76)` : ''}</div></div></div>
        <div class="card stat"><div class="ico">${icon('check')}</div><div><div class="label">Días disfrutados</div><div class="value">${v?.used ?? 0}</div></div></div>
        <div class="card stat warn"><div class="ico">${icon('clock')}</div><div><div class="label">Pendientes de respuesta</div><div class="value">${pending.length}</div></div></div>
      </div>
      <div class="card"><div class="card-head"><h2>Mis solicitudes e incidencias</h2></div><div id="tbl"></div></div>`;
    dataTable(el.querySelector('#tbl'), { rows: r.incidents, empty: 'No tiene solicitudes ni incidencias', onRow: (i) => incidentDetail(i.id, { canManage: false, isOwn: true }), columns: [
      { key: 'date_from', label: 'Fecha', render: (i) => `${fmtDate(i.date_from)}${i.date_to !== i.date_from ? ` – ${fmtDate(i.date_to)}` : ''}` },
      { key: 'kind', label: 'Tipo', render: (i) => esc(label(i.kind)) + (i.days != null ? ` <span class="subtle">(${i.days} día/s)</span>` : '') + (i.minutes ? ` <span class="subtle">(${i.minutes} min)</span>` : '') },
      { key: 'source', label: 'Origen', render: (i) => label(i.source) },
      { key: 'status', label: 'Estado', render: (i) => badge(i.status) + (i.resolution_note ? `<div class="subtle">${esc(i.resolution_note)}</div>` : '') },
      { key: 'x', label: '', sortable: false, render: (i) => (i.status === 'pendiente' ? (i.source === 'solicitud' ? `<button class="btn sm" data-cancel="${i.id}">Cancelar</button>` : `<button class="btn sm" data-just="${i.id}">Justificar</button>`) : '') }] });
    el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog({ title: 'Cancelar solicitud', message: '¿Desea cancelar esta solicitud?', confirmText: 'Cancelar solicitud', danger: true }))) return;
      try { await post(`/api/me/incidents/${b.dataset.cancel}/cancel`); toast('Solicitud cancelada', 'good'); render(); } catch (e) { errToast(e); }
    }));
    el.querySelectorAll('[data-just]').forEach((b) => b.addEventListener('click', async () => {
      const note = await confirmDialog({ title: 'Justificar incidencia', message: 'Explique el motivo. Recursos Humanos revisará su justificación.', confirmText: 'Enviar', input: { label: 'Justificación', required: true } });
      if (!note) return;
      try { await post(`/api/me/incidents/${b.dataset.just}/justify`, { note }); toast('Justificación enviada', 'good'); render(); } catch (e) { errToast(e); }
    }));
    el.querySelector('#new').addEventListener('click', () => {
      const m = modal({ title: 'Nueva solicitud', body: `<form id="f" class="form-grid">
        <div class="field full"><label>Tipo</label><div class="grid g-2" style="gap:8px">${REQ.map(([k, ic, l], i) => `<label class="check card" style="padding:10px 12px"><input type="radio" name="kind" value="${k}" ${i === 0 ? 'checked' : ''}>${icon(ic, '')} ${l}</label>`).join('')}</div></div>
        <div class="field"><label>Desde</label><input class="input" type="date" name="date_from" value="${todayLocal()}"></div>
        <div class="field"><label>Hasta</label><input class="input" type="date" name="date_to" value="${todayLocal()}"></div>
        <div class="field full"><label>Motivo</label><textarea class="input" name="description" placeholder="Describa el motivo de su solicitud"></textarea></div>
        <div class="alert info full" id="hint">${icon('info')}<span>Tiene ${v?.available ?? 0} días de vacaciones disponibles. Solo se descuentan días laborables según su horario.</span></div></form>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">Enviar solicitud</button>' });
      m.$('#ok').onclick = async () => {
        const f = m.$('#f');
        try { const res = await busy(m.$('#ok'), () => post('/api/me/incidents', { kind: f.kind.value, date_from: f.date_from.value, date_to: f.date_to.value, description: f.description.value })); m.close(); toast(`Solicitud enviada${res.days != null ? ` (${res.days} día/s laborable/s)` : ''}. Se notificó a su supervisor/RH.`, 'good'); render(); } catch (e) { errToast(e); }
      };
    });
  };
  await render();
}
