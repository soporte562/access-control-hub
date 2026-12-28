import { api, post, put, del } from '../api.js';
import { esc, icon, toast, errToast, ago, fmtDateTime, options } from '../ui.js';

export default async function ({ el, catalog, refreshBadges, onRealtime }) {
  const cat = await catalog();
  const render = async () => {
    const [n, p] = await Promise.all([api('/api/notifications'), api('/api/notifications/preferences')]);
    el.innerHTML = `<div class="page-head"><div><h1>Notificaciones</h1><p>${n.unread} sin leer</p></div>
      <div class="actions"><button class="btn" id="read">${icon('check')}Marcar todo como leído</button><button class="btn" id="clear">${icon('trash')}Borrar leídas</button></div></div>
      <div class="grid g-main">
        <div class="card"><ul class="list">${n.notifications.length ? n.notifications.map((x) => `<li style="${x.read_at ? '' : 'background:var(--electric-50)'};cursor:${x.link ? 'pointer' : 'default'}" data-id="${x.id}" data-link="${esc(x.link || '')}">
          <span class="feed-ico ${x.event === 'acceso_rechazado' ? 'bad' : x.event === 'retardo' ? 'warn' : 'info'}">${icon(x.event === 'acceso_rechazado' ? 'lock' : x.event.startsWith('visit') ? 'badge' : x.event.startsWith('solicitud') ? 'plane' : 'bell')}</span>
          <div style="flex:1;min-width:0"><b style="font-weight:${x.read_at ? 500 : 650}">${esc(x.title)}</b><div class="subtle">${esc(x.body || '')}</div></div><span class="subtle nowrap" title="${fmtDateTime(x.created_at)}">${ago(x.created_at)}</span></li>`).join('') : `<li><div class="empty" style="width:100%">${icon('bell')}<div>No tiene notificaciones</div></div></li>`}</ul></div>
        <div class="card"><div class="card-head"><div><h2>Preferencias</h2><p>Elija qué eventos le notificamos</p></div></div><div class="card-body stack" style="gap:12px">
          ${p.events.map((e) => `<div><div class="row between"><span>${esc(e.label)}</span><label class="switch"><input type="checkbox" data-ev="${e.id}" ${e.enabled ? 'checked' : ''}><span></span></label></div>
            ${e.departments.map((d) => `<div class="subtle row between" style="margin-left:10px">↳ ${esc(cat.departments.find((x) => x.id === d.department_id)?.name || '')}: ${d.enabled ? 'activado' : 'desactivado'} <button class="btn ghost sm" data-rm="${e.id}" data-dep="${d.department_id}">Quitar</button></div>`).join('')}</div>`).join('')}
          <hr style="border:0;border-top:1px solid var(--border);width:100%">
          <div><b style="font-weight:600">Regla por departamento</b><p class="subtle" style="margin:4px 0 8px">Ej. recibir entradas y salidas solo de Almacén.</p>
            <div class="stack" style="gap:8px"><select class="input" id="pe" aria-label="Evento">${p.events.map((e) => `<option value="${e.id}">${esc(e.label)}</option>`).join('')}</select><select class="input" id="pd" aria-label="Departamento">${options(cat.departments)}</select>
            <div class="row"><select class="input" id="pv" style="flex:1" aria-label="Acción"><option value="1">Activar para este departamento</option><option value="0">Desactivar para este departamento</option></select><button class="btn" id="padd">Agregar</button></div></div></div>
        </div></div></div>`;
    el.querySelector('#read').onclick = async () => { await post('/api/notifications/read'); refreshBadges(); render(); };
    el.querySelector('#clear').onclick = async () => { await del('/api/notifications'); render(); };
    el.querySelectorAll('li[data-id]').forEach((li) => li.addEventListener('click', async () => { await post('/api/notifications/read', { ids: [Number(li.dataset.id)] }); refreshBadges(); if (li.dataset.link) location.hash = li.dataset.link; else render(); }));
    el.querySelectorAll('[data-ev]').forEach((c) => c.addEventListener('change', async () => { try { await put('/api/notifications/preferences', { preferences: [{ event: c.dataset.ev, enabled: c.checked }] }); toast('Preferencia guardada', 'good'); } catch (e) { errToast(e); } }));
    el.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', async () => { await put('/api/notifications/preferences', { preferences: [{ event: b.dataset.rm, department_id: Number(b.dataset.dep), remove: true }] }); render(); }));
    el.querySelector('#padd').onclick = async () => { try { await put('/api/notifications/preferences', { preferences: [{ event: el.querySelector('#pe').value, department_id: Number(el.querySelector('#pd').value), enabled: el.querySelector('#pv').value === '1' }] }); toast('Regla agregada', 'good'); render(); } catch (e) { errToast(e); } };
  };
  await render();
  onRealtime('*', () => {});
}
