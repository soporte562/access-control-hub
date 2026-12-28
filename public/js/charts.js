// Gráficas SVG ligeras (barras, barras horizontales, líneas) con tooltip y vista de tabla
import { esc } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
export const SERIES = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5', '--series-6'];

// Escala con pasos "redondos" (1, 2, 5 × 10^n) y número de marcas variable
function scale(v, fixedMax) {
  if (fixedMax) { const st = niceStep(fixedMax / 4); return { max: fixedMax, ticks: Math.round(fixedMax / st), step: st }; }
  v = Math.max(v, 1);
  const step = Math.max(1, niceStep(v / 4));
  const ticks = Math.max(2, Math.ceil(v / step));
  return { max: ticks * step, ticks, step };
}
function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 2, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}
const niceMax = (v) => scale(v).max;
function roundedBar(x, y, w, h, r = 4, dir = 'up') {
  if (h <= 0 || w <= 0) return '';
  r = Math.min(r, w / 2, h);
  if (dir === 'right') return `M${x},${y} h${w - r} a${r},${r} 0 0 1 ${r},${r} v${h - 2 * r} a${r},${r} 0 0 1 ${-r},${r} h${-(w - r)} Z`;
  return `M${x},${y + h} v${-(h - r)} a${r},${r} 0 0 1 ${r},${-r} h${w - 2 * r} a${r},${r} 0 0 1 ${r},${r} v${h - r} Z`;
}
function frame(el, { series, labels, yFmt, title }) {
  el.classList.add('chart');
  const legend = series.length > 1 ? `<div class="legend">${series.map((s, i) => `<span><i style="background:var(${s.color || SERIES[i]})"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  const table = `<details class="chart-table" style="margin-top:6px"><summary class="subtle" style="cursor:pointer">Ver datos en tabla</summary>
    <div class="table-wrap" style="max-height:220px;margin-top:6px"><table class="table"><thead><tr><th>${esc(title || '')}</th>${series.map((s) => `<th class="num">${esc(s.name)}</th>`).join('')}</tr></thead>
    <tbody>${labels.map((l, i) => `<tr><td>${esc(l)}</td>${series.map((s) => `<td class="num">${esc(yFmt(s.values[i] ?? 0))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
  el.innerHTML = legend + '<div class="plot" style="position:relative"></div>' + table;
  return el.querySelector('.plot');
}
function tooltip(plot) {
  const tip = document.createElement('div'); tip.className = 'tip'; tip.style.display = 'none'; plot.appendChild(tip);
  return {
    show(x, y, html) { tip.innerHTML = html; tip.style.display = 'block'; const w = plot.clientWidth; tip.style.left = Math.max(60, Math.min(w - 60, x)) + 'px'; tip.style.top = y + 'px'; },
    hide() { tip.style.display = 'none'; },
  };
}

export function barChart(el, { labels, series, height = 220, stacked = false, yFmt = (v) => v, xFmt = (l) => l, title = '', maxLabels = 14 }) {
  const plot = frame(el, { series, labels, yFmt, title });
  const W = Math.max(320, plot.clientWidth || el.clientWidth || 600), H = height;
  const m = { t: 10, r: 8, b: 26, l: 36 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const totals = labels.map((_, i) => (stacked ? series.reduce((a, s) => a + (s.values[i] || 0), 0) : Math.max(...series.map((s) => s.values[i] || 0))));
  const sc = scale(Math.max(1, ...totals)); const max = sc.max;
  const band = iw / labels.length;
  const groupW = Math.min(band * 0.72, stacked ? 36 : 22 * series.length + 2 * (series.length - 1));
  const barW = stacked ? groupW : (groupW - 2 * (series.length - 1)) / series.length;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}"><g class="grid">`;
  for (let k = 0; k <= sc.ticks; k++) { const y = m.t + ih - (ih * k) / sc.ticks; s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}"/>`; }
  s += '</g><g class="axis">';
  for (let k = 0; k <= sc.ticks; k++) { const y = m.t + ih - (ih * k) / sc.ticks; s += `<text x="${m.l - 6}" y="${y + 4}" text-anchor="end">${esc(yFmt(Math.round(sc.step * k * 10) / 10))}</text>`; }
  const step = Math.ceil(labels.length / maxLabels);
  labels.forEach((l, i) => { if (i % step === 0) s += `<text x="${m.l + band * i + band / 2}" y="${H - 8}" text-anchor="middle">${esc(xFmt(l))}</text>`; });
  s += '</g><g>';
  labels.forEach((l, i) => {
    const gx = m.l + band * i + (band - groupW) / 2;
    let acc = 0;
    series.forEach((se, j) => {
      const v = se.values[i] || 0;
      const h = (v / max) * ih;
      const color = css(se.color || SERIES[j]);
      if (stacked) {
        const y = m.t + ih - acc - h;
        const isTop = series.slice(j + 1).every((x) => !(x.values[i] > 0));
        if (h > 0) s += isTop ? `<path class="bar" d="${roundedBar(gx, y, barW, Math.max(0, h - (acc ? 2 : 0)))}" fill="${color}"/>` : `<rect class="bar" x="${gx}" y="${y + (acc ? 0 : 0)}" width="${barW}" height="${Math.max(0, h - 2)}" fill="${color}"/>`;
        acc += h;
      } else {
        const x = gx + j * (barW + 2);
        s += `<path class="bar" d="${roundedBar(x, m.t + ih - h, barW, h)}" fill="${color}"/>`;
      }
    });
    s += `<rect class="hit" data-i="${i}" x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ih}"/>`;
  });
  s += `</g><line class="baseline" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/></svg>`;
  plot.insertAdjacentHTML('beforeend', s);
  const tip = tooltip(plot);
  const svg = plot.querySelector('svg');
  plot.querySelectorAll('.hit').forEach((r) => {
    r.addEventListener('mousemove', () => {
      const i = Number(r.dataset.i); const sc = svg.clientWidth / W;
      tip.show((m.l + band * i + band / 2) * sc, (m.t + ih - (totals[i] / max) * ih) * sc, `<b>${esc(xFmt(labels[i], true))}</b>${series.map((se, j) => `<div><i style="background:var(${se.color || SERIES[j]})"></i>${esc(se.name)}: ${esc(yFmt(se.values[i] ?? 0))}</div>`).join('')}`);
    });
    r.addEventListener('mouseleave', tip.hide);
  });
}

export function hbarChart(el, { labels, series, yFmt = (v) => v, title = '', max: fixedMax }) {
  const plot = frame(el, { series, labels, yFmt, title });
  const W = Math.max(300, plot.clientWidth || 500);
  const rowH = 18 * series.length + 14, m = { t: 4, r: 44, b: 4, l: 150 };
  const H = m.t + m.b + rowH * labels.length;
  const max = fixedMax || niceMax(Math.max(1, ...series.flatMap((s) => s.values)));
  const iw = W - m.l - m.r;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">`;
  labels.forEach((l, i) => {
    const y0 = m.t + i * rowH + 7;
    s += `<text class="lbl" x="${m.l - 10}" y="${y0 + (rowH - 14) / 2 + 4}" text-anchor="end">${esc(l.length > 22 ? l.slice(0, 21) + '…' : l)}</text>`;
    series.forEach((se, j) => {
      const v = se.values[i] || 0; const w = (v / max) * iw; const y = y0 + j * 18;
      s += `<path class="bar" d="${roundedBar(m.l, y, Math.max(w, 0.01), 14, 4, 'right')}" fill="${css(se.color || SERIES[j])}"><title>${esc(l)} · ${esc(se.name)}: ${esc(yFmt(v))}</title></path>`;
      s += `<text class="axis" x="${m.l + w + 6}" y="${y + 11}" style="fill:var(--text-2);font-size:11px">${esc(yFmt(v))}</text>`;
    });
  });
  s += `<line class="baseline" x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${H - m.b}"/></svg>`;
  plot.insertAdjacentHTML('beforeend', s);
}

export function lineChart(el, { labels, series, height = 220, yFmt = (v) => v, xFmt = (l) => l, title = '', yMax, yMin = 0, maxLabels = 10 }) {
  const plot = frame(el, { series, labels, yFmt, title });
  const W = Math.max(320, plot.clientWidth || 600), H = height;
  const m = { t: 12, r: 12, b: 26, l: 40 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const sc = yMax != null ? { max: yMax, ticks: 4, step: (yMax - yMin) / 4 } : scale(Math.max(1, ...series.flatMap((s) => s.values)));
  const max = sc.max;
  const X = (i) => m.l + (labels.length === 1 ? iw / 2 : (iw * i) / (labels.length - 1));
  const Y = (v) => m.t + ih - ((v - yMin) / (max - yMin)) * ih;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}"><g class="grid">`;
  for (let k = 0; k <= sc.ticks; k++) { const y = m.t + ih - (ih * k) / sc.ticks; s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}"/>`; }
  s += '</g><g class="axis">';
  for (let k = 0; k <= sc.ticks; k++) { const v = yMin + ((max - yMin) * k) / sc.ticks; s += `<text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${esc(yFmt(Math.round(v * 10) / 10))}</text>`; }
  const step = Math.ceil(labels.length / maxLabels);
  labels.forEach((l, i) => { if (i % step === 0 || i === labels.length - 1) s += `<text x="${X(i)}" y="${H - 8}" text-anchor="middle">${esc(xFmt(l))}</text>`; });
  s += '</g>';
  series.forEach((se, j) => {
    const c = css(se.color || SERIES[j]);
    const pts = se.values.map((v, i) => `${X(i)},${Y(v)}`).join(' ');
    s += `<polyline points="${pts}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (labels.length <= 31) se.values.forEach((v, i) => { s += `<circle cx="${X(i)}" cy="${Y(v)}" r="3" fill="${c}" stroke="var(--surface)" stroke-width="2"/>`; });
  });
  s += `<line class="cross" x1="0" x2="0" y1="${m.t}" y2="${m.t + ih}" stroke="var(--border-strong)" stroke-dasharray="3 3" style="display:none"/>`;
  s += `<rect class="hit" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}"/></svg>`;
  plot.insertAdjacentHTML('beforeend', s);
  const tip = tooltip(plot);
  const svg = plot.querySelector('svg'); const cross = svg.querySelector('.cross');
  svg.querySelector('.hit').addEventListener('mousemove', (e) => {
    const sc = svg.clientWidth / W; const rect = svg.getBoundingClientRect();
    const x = (e.clientX - rect.left) / sc;
    const i = Math.max(0, Math.min(labels.length - 1, Math.round(((x - m.l) / iw) * (labels.length - 1))));
    cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.style.display = '';
    const top = Math.min(...series.map((se) => Y(se.values[i] ?? 0)));
    tip.show(X(i) * sc, top * sc, `<b>${esc(xFmt(labels[i], true))}</b>${series.map((se, j) => `<div><i style="background:var(${se.color || SERIES[j]})"></i>${esc(se.name)}: ${esc(yFmt(se.values[i] ?? 0))}</div>`).join('')}`);
  });
  svg.querySelector('.hit').addEventListener('mouseleave', () => { tip.hide(); cross.style.display = 'none'; });
}
