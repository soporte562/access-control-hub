'use strict';
// Utilidades de zona horaria sin dependencias (Intl)
const fmtCache = new Map();
function fmt(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', weekday: 'short',
    }));
  }
  return fmtCache.get(tz);
}
const DOW = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

// Partes locales de una fecha UTC. dow: 0 = lunes ... 6 = domingo
function local(date, tz) {
  const p = {};
  for (const { type, value } of fmt(tz).formatToParts(date)) p[type] = value;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}:${p.second}`,
    hm: `${p.hour}:${p.minute}`,
    dow: DOW[p.weekday],
  };
}
// Desfase (minutos) de la zona respecto a UTC en un instante
function offsetMin(date, tz) {
  const l = local(date, tz);
  const asUtc = Date.parse(`${l.date}T${l.time}Z`);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}
// Convierte fecha local 'YYYY-MM-DD' + 'HH:MM' en la zona a Date (UTC)
function zoned(dateStr, hm, tz) {
  const guess = new Date(`${dateStr}T${hm.length === 5 ? hm + ':00' : hm}Z`);
  let off = offsetMin(guess, tz);
  let d = new Date(guess.getTime() - off * 60000);
  const off2 = offsetMin(d, tz);
  if (off2 !== off) d = new Date(guess.getTime() - off2 * 60000);
  return d;
}
function dowOf(dateStr) { // 0 = lunes
  return (new Date(dateStr + 'T12:00:00Z').getUTCDay() + 6) % 7;
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000); }
function dateRange(from, to, max = 400) {
  const out = []; let d = from;
  while (d <= to && out.length < max) { out.push(d); d = addDays(d, 1); }
  return out;
}
const toMin = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + (m || 0); };
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const isHM = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

module.exports = { local, zoned, dowOf, addDays, daysBetween, dateRange, toMin, isDate, isHM, offsetMin };
