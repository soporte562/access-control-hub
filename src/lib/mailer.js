'use strict';
// Avisos por correo con Brevo (plan gratuito: 300 correos al día).
// Variables de entorno: BREVO_API_KEY (clave de API de Brevo) y MAIL_FROM (remitente verificado en Brevo).
// Opcionales: MAIL_FROM_NAME, PUBLIC_URL (si no, se usa RENDER_EXTERNAL_URL).
const db = require('./db');
const att = require('./attendance');
const T = require('./time');

const apiUrl = () => process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email';
const enabled = () => !!(process.env.BREVO_API_KEY && process.env.MAIL_FROM);
const publicUrl = () => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/+$/, '');
let lastOk = null, lastError = null, busy = false, timer = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || ''));

function layout(title, inner) {
  const url = publicUrl();
  return `<!doctype html><html lang="es"><body style="margin:0;background:#FCFAF6;font-family:Poppins,Arial,sans-serif;color:#2E3A3C">
  <div style="max-width:640px;margin:0 auto;padding:24px">
    <div style="background:#ffffff;border:1px solid #E1EAE9;border-radius:16px;overflow:hidden">
      <div style="background:#006D78;color:#ffffff;padding:18px 24px;font-weight:700;font-size:18px">${esc(title)}</div>
      <div style="padding:24px;font-size:15px;line-height:1.55">${inner}
        ${url ? `<p style="margin-top:24px"><a href="${esc(url)}" style="display:inline-block;background:#006D78;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:999px;font-weight:600">Abrir el sistema</a></p>` : ''}
      </div>
    </div>
    <p style="font-size:12px;color:#5E6B6D;text-align:center;margin-top:14px">${esc(db.setting('company_name', ''))} · Mensaje automático del reloj checador. No responda a este correo.</p>
  </div></body></html>`;
}

async function send({ to, subject, html }) {
  if (!enabled()) throw new Error('El envío de correos no está configurado (faltan BREVO_API_KEY y MAIL_FROM en Render)');
  const list = (Array.isArray(to) ? to : [to]).filter(isEmail);
  if (!list.length) throw new Error('Sin destinatarios válidos');
  const res = await fetch(apiUrl(), {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: process.env.MAIL_FROM, name: process.env.MAIL_FROM_NAME || db.setting('company_name', 'Reloj checador') },
      to: list.map((email) => ({ email })), subject, htmlContent: html,
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    let msg = txt; try { msg = JSON.parse(txt).message || txt; } catch {}
    lastError = `Brevo respondió ${res.status}: ${String(msg).slice(0, 200)}`;
    throw new Error(lastError);
  }
  lastOk = new Date().toISOString(); lastError = null;
  return true;
}

const sent = (key) => !!db.one('SELECT 1 FROM mail_log WHERE key=?', key);
const mark = (key) => db.run('INSERT OR IGNORE INTO mail_log(key) VALUES (?)', key);

// Recordatorio a quien no ha registrado su entrada (una vez por día y por empleado)
async function reminders(now = new Date()) {
  if (!db.setting('mail_reminder_enabled', false)) return 0;
  const after = Number(db.setting('mail_reminder_after_min', 30));
  const tz = att.tz(); const today = att.today();
  const nowMin = T.toMin(T.local(now, tz).hm);
  const emps = db.all("SELECT * FROM employees WHERE status='activo' AND is_demo=0 AND email IS NOT NULL AND email<>''");
  let n = 0;
  for (const e of emps) {
    if (!isEmail(e.email) || (e.hire_date && e.hire_date > today)) continue;
    const key = `recordatorio:${today}:${e.id}`;
    if (sent(key)) continue;
    const recs = db.all('SELECT * FROM attendance_records WHERE employee_id=? AND local_date=?', e.id, today);
    const sched = att.scheduleFor(e, today);
    const d = att.computeDay(e, today, recs, sched);
    if (d.rest || !d.shift || d.status === 'justificado' || d.leave || d.punches) continue;
    const start = T.toMin(d.shift.start), end = T.toMin(d.shift.end);
    const due = start + (sched.shift?.tolerance_min ?? 0) + after;
    if (nowMin < due || (end > start && nowMin >= end)) continue;
    await send({
      to: e.email, subject: 'Recordatorio: no hemos registrado tu entrada de hoy',
      html: layout('Recordatorio de asistencia', `<p>Hola ${esc(e.first_name)}:</p>
        <p>Tu horario de hoy empezó a las <b>${esc(d.shift.start)}</b> y todavía no tenemos registrada tu entrada.</p>
        <p>Si ya estás en la oficina, regístrala en el kiosco. Si tienes un permiso, vacaciones o trabajas fuera hoy, avisa a Recursos Humanos.</p>`),
    });
    mark(key); n++;
  }
  return n;
}

// Resumen semanal para Dirección: semana anterior completa (lunes a domingo, o los 7 días previos al día de envío)
function weekSummary(endDate) {
  const from = T.addDays(endDate, -7), to = T.addDays(endDate, -1);
  const emps = db.all("SELECT e.*, d.name department FROM employees e LEFT JOIN departments d ON d.id=e.department_id WHERE e.status='activo' AND e.is_demo=0 ORDER BY e.last_name, e.first_name");
  const rows = [];
  for (const e of emps) {
    const recs = db.all(`SELECT r.* FROM attendance_records r WHERE r.employee_id=? AND r.local_date BETWEEN ? AND ?
      AND NOT EXISTS (SELECT 1 FROM attendance_adjustments a WHERE a.action='anular' AND a.record_id=r.id) ORDER BY r.ts`, e.id, from, to);
    const r = { name: `${e.first_name} ${e.last_name}`, department: e.department || '—', days: 0, late: 0, absent: 0, minutes: 0 };
    for (const date of T.dateRange(from, to)) {
      if (e.hire_date && e.hire_date > date) continue;
      const d = att.computeDay(e, date, recs, undefined, { isPast: true });
      if (d.punches) r.days++;
      if (d.lateMin) r.late++;
      if (d.status === 'falta') r.absent++;
      r.minutes += d.workedMin || 0;
    }
    rows.push(r);
  }
  return { from, to, rows };
}

function summaryHtml({ from, to, rows }) {
  const fmt = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('es-MX', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const hm = (m) => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
  const tot = rows.reduce((a, r) => ({ late: a.late + r.late, absent: a.absent + r.absent }), { late: 0, absent: 0 });
  const td = 'padding:8px 10px;border-bottom:1px solid #E1EAE9;text-align:left;font-size:13px';
  return layout('Resumen semanal de asistencia', `<p>Semana del <b>${fmt(from)}</b> al <b>${fmt(to)}</b>.</p>
    <p>Retardos: <b>${tot.late}</b> · Faltas: <b>${tot.absent}</b> · Empleados: <b>${rows.length}</b></p>
    ${rows.length ? `<table style="width:100%;border-collapse:collapse;margin-top:12px">
      <tr style="background:#E6F6F5"><th style="${td}">Empleado</th><th style="${td}">Departamento</th><th style="${td}">Días</th><th style="${td}">Retardos</th><th style="${td}">Faltas</th><th style="${td}">Horas</th></tr>
      ${rows.map((r) => `<tr><td style="${td}">${esc(r.name)}</td><td style="${td}">${esc(r.department)}</td><td style="${td}">${r.days}</td><td style="${td};color:${r.late ? '#A86400' : '#2E3A3C'}">${r.late}</td><td style="${td};color:${r.absent ? '#C62A2A' : '#2E3A3C'}">${r.absent}</td><td style="${td}">${hm(r.minutes)}</td></tr>`).join('')}
    </table>` : '<p>No hay empleados activos.</p>'}
    <p style="font-size:13px;color:#5E6B6D">Las faltas y retardos justificados se revisan en el sistema, en Incidencias.</p>`);
}

async function weekly(now = new Date()) {
  if (!db.setting('mail_summary_enabled', false)) return false;
  const to = String(db.setting('mail_summary_to', '') || '').split(/[,;\s]+/).filter(isEmail);
  if (!to.length) return false;
  const tz = att.tz(); const loc = T.local(now, tz);
  const dow = Number(db.setting('mail_summary_day', 1)); // 1 = lunes … 7 = domingo
  const hour = String(db.setting('mail_summary_hour', '08:00'));
  const todayDow = ((new Date(loc.date + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1;
  const sendDate = T.addDays(loc.date, -((todayDow - dow + 7) % 7)); // último día de envío (hoy incluido)
  if (sendDate === loc.date && T.toMin(loc.hm) < T.toMin(hour)) return false;
  const key = `resumen:${sendDate}`;
  if (sent(key)) return false;
  await send({ to, subject: `Resumen semanal de asistencia · ${db.setting('company_name', '')}`, html: summaryHtml(weekSummary(sendDate)) });
  mark(key);
  return true;
}

async function tick(now = new Date()) {
  if (!enabled() || busy) return;
  busy = true;
  try { await reminders(now); await weekly(now); }
  catch (e) { lastError = e.message; console.error('[correo]', e.message); }
  finally { busy = false; }
}

module.exports = {
  enabled, send, layout, reminders, weekly, weekSummary, summaryHtml, tick,
  status: () => ({ enabled: enabled(), from: process.env.MAIL_FROM || null, lastOk, lastError }),
  start() { if (!timer && enabled()) { timer = setInterval(() => tick(), 60 * 1000); timer.unref(); setTimeout(() => tick(), 5000).unref(); } },
  stop() { clearInterval(timer); timer = null; },
};
