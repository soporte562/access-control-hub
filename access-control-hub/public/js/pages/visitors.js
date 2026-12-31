import { api, post, qs } from '../api.js';
import { esc, icon, toast, errToast, busy, badge, label, fmtDate, fmtDateTime, fmtTime, dataTable, modal, options, confirmDialog, todayLocal, addDays, demoTag, debounce, resizeImage, getTZ } from '../ui.js';
import { qrSVG } from '../qr.js';

export default async function ({ el, can, user, catalog, onRealtime }) {
  const cat = await catalog();
  const staff = can('visitors.view');
  const tabs = [...(staff ? [['hoy', 'Visitas de hoy'], ['dentro', 'Dentro de las instalaciones'], ['historial', 'Historial']] : []), ...(user.employee ? [['mias', 'Mis visitas']] : [])];
  let tab = tabs[0][0];
  el.innerHTML = `<div class="page-head"><div><h1>Visitantes y proveedores</h1><p>Registro, autorización del anfitrión y pases QR con vigencia limitada</p></div>
    <div class="actions">${user.employee ? `<button class="btn" id="invite">${icon('mail')}Invitar a mi visitante</button>` : ''}${can('visitors.manage') ? `<button class="btn primary" id="new">${icon('plus')}Registrar visitante</button>` : ''}</div></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'active' : ''}">${l}</button>`).join('')}</div><div id="body"></div>`;
  const body = el.querySelector('#body');
  let table;

  const actions = (v) => {
    const isHost = user.employee && user.employee.id === v.host_employee_id;
    const b = [];
    if (v.status === 'pendiente' && (isHost || can('visitors.approve'))) b.push(`<button class="btn sm success" data-act="aprobar" data-id="${v.id}">Aprobar</button><button class="btn sm danger" data-act="rechazar" data-id="${v.id}">Rechazar</button>`);
    if (can('visitors.manage') && v.status === 'aprobado' && !v.expired) b.push(`<button class="btn sm primary" data-act="checkin" data-id="${v.id}">${icon('login')}Entrada</button>`);
    if (can('visitors.manage') && v.status === 'dentro') b.push(`<button class="btn sm" data-act="checkout" data-id="${v.id}">${icon('logout')}Salida</button>`);
    if ((can('visitors.manage') || isHost) && ['aprobado', 'dentro'].includes(v.status) && !v.anonymized) b.push(`<button class="btn sm" data-act="pass" data-id="${v.id}" title="Pase QR">${icon('qr')}</button>`);
    if (can('visitors.manage') && ['pendiente', 'aprobado'].includes(v.status)) b.push(`<button class="btn sm ghost" data-act="cancel" data-id="${v.id}" title="Cancelar">${icon('x')}</button>`);
    return `<div class="row" style="gap:6px;flex-wrap:nowrap;justify-content:flex-end">${b.join('')}</div>`;
  };
  const cols = [
    { key: 'full_name', label: 'Visitante', render: (v) => `<b style="font-weight:580">${esc(v.full_name)}${demoTag(v.is_demo)}</b><div class="subtle">${esc(v.company || 'Particular')} · ${label(v.kind)}${v.plates ? ` · ${icon('car', '')} ${esc(v.plates)}` : ''}</div>` },
    { key: 'host', label: 'Visita a', render: (v) => `${esc(v.host || '—')}<div class="subtle">${esc(v.host_department || '')}</div>` },
    { key: 'reason', label: 'Motivo', cls: 'hide-sm' },
    { key: 'valid_from', label: 'Vigencia', render: (v) => `${fmtDate(v.visit_date)}<div class="subtle">${fmtTime(v.valid_from)}–${fmtTime(v.valid_until)}</div>` },
    { key: 'check_in_at', label: 'Entrada / salida', render: (v) => `${v.check_in_at ? fmtTime(v.check_in_at) : '—'} / ${v.check_out_at ? fmtTime(v.check_out_at) : '—'}` },
    { key: 'status', label: 'Estado', render: (v) => badge(v.status) + (v.expired && ['aprobado', 'pendiente'].includes(v.status) ? ' ' + badge('rechazado', 'Vencido') : '') },
    { key: 'x', label: '', sortable: false, render: actions },
  ];
  body.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-act]'); if (!b) return;
    const id = b.dataset.id, act = b.dataset.act;
    try {
      if (act === 'aprobar' || act === 'rechazar') {
        const note = act === 'rechazar' ? await confirmDialog({ title: 'Rechazar visita', message: 'Se notificará a quien registró la visita.', danger: true, confirmText: 'Rechazar', input: { label: 'Motivo', required: true } }) : '';
        if (note === null) return;
        await busy(b, () => post(`/api/visitors/${id}/decision`, { decision: act, note: note || null })); toast(act === 'aprobar' ? 'Visita aprobada' : 'Visita rechazada', 'good');
      } else if (act === 'checkin' || act === 'checkout') {
        await busy(b, () => post(`/api/visitors/${id}/${act}`)); toast(act === 'checkin' ? 'Entrada registrada' : 'Salida registrada', 'good');
      } else if (act === 'cancel') {
        const note = await confirmDialog({ title: 'Cancelar visita', message: 'El pase quedará inválido.', danger: true, confirmText: 'Cancelar visita', input: { label: 'Motivo' } });
        if (note === null) return;
        await post(`/api/visitors/${id}/cancel`, { note });
      } else if (act === 'pass') return showPass(id);
      load();
    } catch (e) { errToast(e); }
  });

  const load = async () => {
    let rows;
    if (tab === 'mias') rows = (await api('/api/me/visits')).visitors;
    else if (tab === 'dentro') rows = (await api('/api/visitors?status=dentro')).visitors;
    else if (tab === 'hoy') rows = (await api('/api/visitors' + qs({ from: todayLocal(), to: todayLocal(), q: body.querySelector('#q')?.value }))).visitors;
    else rows = (await api('/api/visitors' + qs({ from: body.querySelector('#from').value, to: body.querySelector('#to').value, status: body.querySelector('#st').value, q: body.querySelector('#q').value }))).visitors;
    if (!table) table = dataTable(body.querySelector('#tbl'), { columns: cols, rows, pageSize: 30, empty: 'Sin visitas' });
    else table.update(rows);
  };

  const show = async (t) => {
    tab = t; table = null;
    el.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('active', b.dataset.t === t));
    const filters = t === 'historial' ? `<div class="toolbar"><input class="input" type="date" id="from" value="${addDays(todayLocal(), -30)}"><input class="input" type="date" id="to" value="${addDays(todayLocal(), 30)}"><select class="input" id="st"><option value="">Todos</option>${['pendiente', 'aprobado', 'dentro', 'salio', 'rechazado', 'cancelado'].map((s) => `<option value="${s}">${label(s)}</option>`).join('')}</select><div class="search">${icon('search')}<input class="input" id="q" placeholder="Nombre, empresa o placas"></div></div>`
      : t === 'hoy' ? `<div class="toolbar"><div class="search">${icon('search')}<input class="input" id="q" placeholder="Nombre, empresa o placas"></div></div>` : '';
    body.innerHTML = `<div class="card">${filters}<div id="tbl"></div></div>`;
    body.querySelectorAll('.toolbar select, .toolbar input[type=date]').forEach((x) => x.addEventListener('change', load));
    body.querySelector('#q')?.addEventListener('input', debounce(load));
    await load();
  };

  const showPass = async (id) => {
    const p = await api(`/api/visitors/${id}/pass`);
    const url = location.origin + p.url;
    const m = modal({ title: 'Pase de visitante', body: `<div style="text-align:center"><div class="qr-box">${qrSVG(p.payload, { size: 200 })}</div>
      <h2 style="margin-top:10px">${esc(p.name)}</h2><p class="muted">Visita a ${esc(p.host || '')} · ${esc(p.company)}</p>
      <p><b>Válido:</b> ${fmtDateTime(p.valid_from)} – ${fmtTime(p.valid_until)}</p>
      <div class="field" style="text-align:left"><label>Enlace del pase para el visitante</label><div class="row"><input class="input mono" readonly value="${esc(url)}" style="flex:1"><button class="btn" id="cp">Copiar</button></div><span class="help">Compártalo por un medio seguro. Deja de funcionar al vencer o al registrar la salida.</span></div></div>`,
    foot: `<button class="btn" data-close>Cerrar</button><button class="btn primary" id="pr">${icon('printer')}Imprimir</button>` });
    m.$('#cp').onclick = () => navigator.clipboard?.writeText(url).then(() => toast('Enlace copiado', 'good'));
    m.$('#pr').onclick = () => { const w = window.open('', '_blank', 'width=420,height=640'); w.document.write(`<title>Pase</title><body style="font-family:sans-serif;text-align:center;padding:20px">${m.$('.modal-body').innerHTML.replace(/<div class="field"[\s\S]*$/, '')}</body>`); w.document.close(); w.print(); };
  };

  const visitForm = (mode) => {
    const isInvite = mode === 'invite';
    // Horario sugerido: desde ahora (hora oficial) y por 4 horas, sin pasar de medianoche
    const nowHM = new Intl.DateTimeFormat('en-GB', { timeZone: getTZ(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    const nm = Number(nowHM.slice(0, 2)) * 60 + Number(nowHM.slice(3));
    const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const defFrom = nm < 8 * 60 ? '08:00' : hhmm(nm - (nm % 15));
    const defTo = nm < 8 * 60 ? '19:00' : hhmm(Math.min(23 * 60 + 59, Math.max(19 * 60, nm + 240)));
    const m = modal({ title: isInvite ? 'Invitar a un visitante' : 'Registrar visitante o proveedor', wide: true, body: `<form id="f" class="form-grid">
      <div class="field"><label>Nombre completo *</label><input class="input" name="full_name"></div>
      <div class="field"><label>Empresa de procedencia</label><input class="input" name="company"></div>
      <div class="field"><label>Tipo</label><select class="input" name="kind"><option value="visitante">Visitante</option><option value="proveedor">Proveedor</option><option value="contratista">Contratista</option></select></div>
      ${isInvite ? '' : `<div class="field"><label>Persona que visita (anfitrión) *</label><select class="input" name="host_employee_id">${options((cat.employees || []).filter((e) => e.status !== 'inactivo'), '', { empty: '— Seleccione —' })}</select></div>`}
      <div class="field full"><label>Motivo de la visita *</label><input class="input" name="reason"></div>
      <div class="field"><label>Fecha</label><input class="input" type="date" name="visit_date" value="${todayLocal()}" min="${todayLocal()}"></div>
      <div class="row" style="gap:10px"><div class="field" style="flex:1"><label>Desde</label><input class="input" type="time" name="from_time" value="${defFrom}"></div><div class="field" style="flex:1"><label>Hasta</label><input class="input" type="time" name="to_time" value="${defTo}"></div></div>
      ${isInvite ? '' : `<div class="field"><label>Identificación (opcional)</label><input class="input" name="id_document" placeholder="Tipo y número; se guarda cifrada"></div>`}
      <div class="field"><label>Placas del vehículo</label><input class="input" name="plates" style="text-transform:uppercase"></div>
      <div class="field full"><label>Zonas adicionales autorizadas</label><div class="row">${cat.zones.filter((z) => !z.is_perimeter).map((z) => `<label class="check"><input type="checkbox" name="zone_ids" data-group="1" value="${z.id}">${esc(z.name)}</label>`).join('')}</div></div>
      ${isInvite ? '' : `<div class="field"><label>Fotografía (opcional)</label><input class="input" type="file" accept="image/*" capture="user" name="photo_file" style="padding:6px;height:auto"></div>`}
      ${!isInvite && can('visitors.approve') ? '<div class="field"><label>&nbsp;</label><label class="check"><input type="checkbox" name="preapproved"> Autorizada previamente (no requiere aprobación del anfitrión)</label></div>' : ''}
      <div class="alert info full">${icon('shield')}<span>Aviso de privacidad: los datos del visitante se usan solo para control de acceso y se anonimizan conforme a la política de conservación.</span></div></form>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" id="ok">${isInvite ? 'Crear invitación' : 'Registrar'}</button>` });
    m.$('#ok').onclick = async () => {
      const f = m.$('#f');
      const data = { full_name: f.full_name.value, company: f.company.value, kind: f.kind.value, reason: f.reason.value, visit_date: f.visit_date.value, from_time: f.from_time.value, to_time: f.to_time.value, plates: f.plates.value, zone_ids: [...f.querySelectorAll('[name=zone_ids]:checked')].map((x) => Number(x.value)) };
      if (!isInvite) { data.host_employee_id = f.host_employee_id.value; data.id_document = f.id_document.value; data.preapproved = !!f.preapproved?.checked; }
      try {
        if (!isInvite && f.photo_file.files[0]) data.photo = await resizeImage(f.photo_file.files[0], 400);
        const r = await busy(m.$('#ok'), () => post(isInvite ? '/api/me/visits' : '/api/visitors', data));
        m.close();
        toast(r.status === 'pendiente' ? 'Visitante registrado. Se envió la solicitud de autorización al anfitrión.' : 'Visita autorizada. Ya puede compartir el pase.', 'good');
        if (r.status === 'aprobado') showPass(r.id);
        load();
      } catch (e) { errToast(e); }
    };
  };
  el.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => show(b.dataset.t)));
  el.querySelector('#new')?.addEventListener('click', () => visitForm('staff'));
  el.querySelector('#invite')?.addEventListener('click', () => visitForm('invite'));
  await show(tab);
  onRealtime(['visitors'], load);
}
