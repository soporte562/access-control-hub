'use strict';
const db = require('./db');
const att = require('./attendance');
const rt = require('./realtime');
const audit = require('./audit');

let timer;
// Tareas periódicas: cierre de días, expiración de sesiones, vencimiento de pases y retención de datos
function tick() {
  try { att.closePendingDays(); } catch (e) { console.error('[job cierre]', e.message); }
  try {
    const now = new Date().toISOString();
    db.run("DELETE FROM sessions WHERE revoked=1 OR expires_at < ?", now);
    // Visitas aprobadas que vencieron sin llegar
    const n = db.run("UPDATE visitors SET status='cancelado', decision_note=COALESCE(decision_note,'') || ' [Pase vencido sin uso]' WHERE status IN ('aprobado','pendiente') AND valid_until < ?", now).changes;
    if (n) rt.broadcast('visitors', {}, ['visitors.view', 'dashboard.view']);
    retention();
  } catch (e) { console.error('[job]', e.message); }
}

// Política de conservación: anonimiza visitantes antiguos (LFPDPPP: datos solo por el tiempo necesario)
function retention() {
  const days = Number(db.setting('retention_visitors_days', 365));
  if (days > 0) {
    const cutoff = new Date(Date.now() - days * 86400000).toISOString();
    db.run(`UPDATE visitors SET full_name='[Anonimizado]', id_document_enc=NULL, plates=NULL, photo=NULL, pass_token=NULL, anonymized=1
      WHERE anonymized=0 AND status IN ('salio','rechazado','cancelado') AND created_at < ?`, cutoff);
  }
  const nd = db.run('DELETE FROM notifications WHERE created_at < ?', new Date(Date.now() - 90 * 86400000).toISOString()).changes;
  // Asistencia y accesos: se eliminan al superar el plazo de conservación (LFT art. 804: mínimo 1 año tras la relación laboral)
  const years = Number(db.setting('retention_attendance_years', 5));
  let purged = 0;
  if (years >= 1) {
    const cutoff = new Date(Date.now() - years * 365.25 * 86400000);
    const cutoffDate = cutoff.toISOString().slice(0, 10);
    if (db.one('SELECT 1 FROM attendance_records WHERE local_date < ? LIMIT 1', cutoffDate) || db.one('SELECT 1 FROM access_events WHERE ts < ? LIMIT 1', cutoff.toISOString())) {
      db.run("INSERT OR REPLACE INTO settings(key,value) VALUES ('__retention_purge','1')");
      try {
        db.tx(() => {
          db.run('DELETE FROM attendance_adjustments WHERE record_id IN (SELECT id FROM attendance_records WHERE local_date < ?)', cutoffDate);
          purged += db.run('DELETE FROM attendance_records WHERE local_date < ?', cutoffDate).changes;
          purged += db.run('DELETE FROM access_events WHERE ts < ?', cutoff.toISOString()).changes;
        });
        audit.log({ user: { email: 'sistema' }, action: 'retencion.depurar', changes: { antes_de: cutoffDate, registros: purged } });
      } finally { db.run("DELETE FROM settings WHERE key='__retention_purge'"); }
    }
  }
  return { notifications: nd, purged };
}

module.exports = {
  start() { if (!timer) { timer = setInterval(tick, 5 * 60 * 1000); timer.unref(); } require('./mailer').start(); },
  stop() { clearInterval(timer); timer = null; require('./mailer').stop(); },
  tick, retention,
};
