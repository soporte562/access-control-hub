import { esc, icon } from './ui.js';
import { qrSVG } from './qr.js';

const el = document.getElementById('p');
const token = location.pathname.split('/').pop();
const fmt = (iso, tz, o) => new Date(iso).toLocaleString('es-MX', { timeZone: tz, ...o });
fetch(`/api/public/pass/${encodeURIComponent(token)}`).then(async (r) => {
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'Pase no válido');
  const msg = d.usable ? '' : d.expired ? 'Este pase está vencido.' : d.status === 'pendiente' ? 'Su visita aún no ha sido autorizada por el anfitrión.' : d.status === 'salio' ? 'Este pase ya fue utilizado.' : `Visita ${d.status}.`;
  el.innerHTML = `<div style="background:#0b1f3a;color:#fff;padding:16px"><div style="font-weight:700;letter-spacing:.05em">${esc(d.company)}</div><div style="opacity:.75;font-size:12px">Pase de visitante</div></div>
    <div style="padding:22px">
      ${d.payload ? `<div class="qr-box" style="border:1px solid var(--border)">${qrSVG(d.payload, { size: 230 })}</div>` : `<div class="alert ${d.expired ? 'bad' : 'warn'}" style="text-align:left">${icon('alert')}<span>${esc(msg)}</span></div>`}
      <h2 style="margin-top:14px;font-size:20px">Hola, ${esc(d.name)}</h2>
      ${d.host ? `<p class="muted" style="margin:4px 0">Visita a ${esc(d.host)}</p>` : ''}
      <p style="margin:12px 0 0"><b>Válido</b><br>${esc(fmt(d.valid_from, d.timezone, { weekday: 'long', day: 'numeric', month: 'long' }))}<br>${esc(fmt(d.valid_from, d.timezone, { hour: '2-digit', minute: '2-digit' }))} – ${esc(fmt(d.valid_until, d.timezone, { hour: '2-digit', minute: '2-digit' }))}</p>
      ${d.payload ? '<p class="subtle" style="margin-top:14px">Presente este código en recepción o en el lector de acceso. Es personal e intransferible.</p>' : ''}
    </div>`;
}).catch((e) => { el.innerHTML = `<div class="card-body"><div class="alert bad">${icon('alert')}<span>${esc(e.message)}</span></div></div>`; });
