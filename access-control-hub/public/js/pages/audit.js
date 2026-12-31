import { api, qs } from '../api.js';
import { esc, icon, toast, errToast, busy, fmtDateTime, modal, debounce, todayLocal, addDays } from '../ui.js';

export default async function ({ el }) {
  let page = 1;
  el.innerHTML = `<div class="page-head"><div><h1>Bitácora de auditoría</h1><p>Registro inalterable de todas las acciones. Cada entrada se encadena con la anterior mediante SHA-256.</p></div>
    <div class="actions"><button class="btn" id="verify">${icon('shield')}Verificar integridad</button></div></div>
    <div id="vres"></div>
    <div class="card"><div class="toolbar"><div class="search">${icon('search')}<input class="input" id="q" placeholder="Acción, usuario, registro o cambio"></div>
      <select class="input" id="act"><option value="">Todas las acciones</option>${['auth', 'empleado', 'asistencia', 'acceso', 'visitante', 'incidencia', 'credencial', 'horario', 'turno', 'zona', 'usuario', 'roles', 'configuracion', 'reporte', 'dispositivo', 'respaldo'].map((a) => `<option value="${a}">${a}</option>`).join('')}</select>
      <input class="input" type="date" id="from" value="${addDays(todayLocal(), -30)}"><input class="input" type="date" id="to" value="${todayLocal()}"></div>
      <div id="tbl"></div></div>`;
  const load = async () => {
    const r = await api('/api/audit' + qs({ q: el.querySelector('#q').value, action: el.querySelector('#act').value, from: el.querySelector('#from').value, to: el.querySelector('#to').value, page }));
    el.querySelector('#tbl').innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Registro afectado</th><th class="hide-sm">IP</th><th>Cambios</th></tr></thead><tbody>
      ${r.rows.map((a) => `<tr><td class="nowrap">${fmtDateTime(a.ts)}</td><td>${esc(a.user_email || 'Sistema')}</td><td><span class="mono">${esc(a.action)}</span></td><td>${a.entity ? `<span class="subtle">${esc(a.entity)}</span> #${esc(a.entity_id || '')}` : '—'}</td><td class="hide-sm mono">${esc(a.ip || '—')}</td>
        <td>${a.changes ? `<button class="btn sm" data-ch="${a.id}">Ver</button>` : '—'}</td></tr>`).join('') || '<tr><td colspan="6"><div class="empty">Sin registros</div></td></tr>'}</tbody></table></div>
      <div class="pager"><span>${r.total} registro(s) · página ${r.page} de ${Math.max(1, r.pages)}</span><div class="row"><button class="btn sm" id="prev" ${page <= 1 ? 'disabled' : ''}>Anterior</button><button class="btn sm" id="next" ${page >= r.pages ? 'disabled' : ''}>Siguiente</button></div></div>`;
    el.querySelector('#prev').onclick = () => { page--; load(); };
    el.querySelector('#next').onclick = () => { page++; load(); };
    el.querySelectorAll('[data-ch]').forEach((b) => b.addEventListener('click', () => {
      const a = r.rows.find((x) => String(x.id) === b.dataset.ch);
      let pretty = a.changes; try { pretty = JSON.stringify(JSON.parse(a.changes), null, 2); } catch {}
      modal({ title: `${a.action} · #${a.id}`, wide: true, body: `<pre class="mono" style="white-space:pre-wrap;background:var(--surface-3);padding:14px;border-radius:8px;margin:0">${esc(pretty)}</pre><p class="subtle" style="word-break:break-all">Hash: ${esc(a.hash)}<br>Anterior: ${esc(a.prev_hash)}</p>` });
    }));
  };
  el.querySelector('#q').addEventListener('input', debounce(() => { page = 1; load(); }));
  ['#act', '#from', '#to'].forEach((s) => el.querySelector(s).addEventListener('change', () => { page = 1; load(); }));
  el.querySelector('#verify').onclick = async (ev) => {
    try {
      const r = await busy(ev.currentTarget, () => api('/api/audit/verify'));
      el.querySelector('#vres').innerHTML = `<div class="alert ${r.ok ? 'good' : 'bad'}" style="margin-bottom:16px">${icon(r.ok ? 'check' : 'alert')}<span>${r.ok ? `Integridad verificada: ${r.checked} registros encadenados correctamente.` : `Se detectó una alteración en el registro #${r.brokenAt}.`}</span></div>`;
    } catch (e) { errToast(e); }
  };
  await load();
}
