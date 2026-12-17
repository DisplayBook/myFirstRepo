// Stacked area chart (SVG) for the retirement projection, with a hover crosshair,
// tooltip, retirement markers and bucket-list markers.

const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/**
 * series: [{key, label, cls, values: [number per point]}], stacked bottom-up.
 * points: [{x: year, label: tooltip heading}]
 * markers: [{x, label, kind: 'retire'|'bucket'|'out'}]
 * ageRows: [{label, cls, values: [age per point]}], shown under the years on the x axis.
 */
export function stackedArea(host, { points, series, markers = [], fmt, fmtShort, ageRows = [], title = 'Projected savings and pension pots by year' }) {
  host.innerHTML = '';
  const ROW = 15;
  // Draw at the space available (text stays the same size on big screens), at least 640 wide.
  const W = Math.max(640, Math.round(host.clientWidth || 640));
  const H = Math.round(Math.min(440, Math.max(280, W * 0.32))) + ageRows.length * ROW, L = 64, R = 12, T = 16, B = 28 + ageRows.length * ROW;
  const n = points.length;
  if (n < 2) { host.textContent = 'Add people and pensions to see the projection.'; return; }
  const totals = points.map((_, i) => series.reduce((s, ser) => s + Math.max(0, ser.values[i]), 0));
  const yMax = niceMax(Math.max(...totals));
  const x0 = points[0].x, x1 = points[n - 1].x;
  const X = (x) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v) => T + (1 - v / yMax) * (H - T - B);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': title });

  // Grid and y labels.
  for (let i = 0; i <= 4; i += 1) {
    const v = (yMax / 4) * i;
    svg.append(el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: i ? 'grid' : 'axis' }));
    const t = el('text', { x: L - 6, y: Y(v) + 4, class: 'tick', 'text-anchor': 'end' });
    t.textContent = fmtShort(v);
    svg.append(t);
  }
  // X labels: about 6.
  const step = Math.max(1, Math.round((x1 - x0) / 6 / 5) * 5);
  const yearY = H - B + 18;
  const label = (x, y, text, cls, anchor = 'middle') => {
    const t = el('text', { x, y, class: cls, 'text-anchor': anchor });
    t.textContent = text;
    svg.append(t);
  };
  if (ageRows.length) label(L - 8, yearY, 'Year', 'tick rowname', 'end');
  ageRows.forEach((r, j) => label(L - 8, yearY + (j + 1) * ROW, r.label.length > 9 ? `${r.label.slice(0, 8)}…` : r.label, `tick rowname ${r.cls || ''}`, 'end'));
  for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
    label(X(x), yearY, x, 'tick');
    const i = points.findIndex((p) => p.x === x);
    ageRows.forEach((r, j) => { if (i >= 0) label(X(x), yearY + (j + 1) * ROW, r.values[i], `tick age ${r.cls || ''}`); });
  }

  // Stacked areas, bottom-up, with a 2px surface gap via stroke.
  const base = new Array(n).fill(0);
  for (const ser of series) {
    const top = base.map((b, i) => b + Math.max(0, ser.values[i]));
    const up = points.map((p, i) => `${X(p.x)},${Y(top[i])}`);
    const down = points.map((p, i) => `${X(p.x)},${Y(base[i])}`).reverse();
    svg.append(el('polygon', { points: [...up, ...down].join(' '), class: `area ${ser.cls}` }));
    svg.append(el('polyline', { points: up.join(' '), class: `edge ${ser.cls}` }));
    top.forEach((v, i) => { base[i] = v; });
  }

  // Markers.
  for (const m of markers) {
    if (m.x < x0 || m.x > x1) continue;
    const g = el('g', { class: `marker ${m.kind}` });
    if (m.kind === 'bucket') {
      const i = points.findIndex((p) => p.x === m.x);
      g.append(el('circle', { cx: X(m.x), cy: Y(totals[i] ?? 0) - 10, r: 5 }));
    } else {
      g.append(el('line', { x1: X(m.x), x2: X(m.x), y1: T, y2: H - B }));
      // Labels near the right edge go to the left of the line so they aren't cut off.
      const right = X(m.x) > W - R - 150;
      const t = el('text', { x: X(m.x) + (right ? -4 : 4), y: T + 10 + (m.row || 0) * 13, class: 'mlabel', 'text-anchor': right ? 'end' : 'start' });
      t.textContent = m.label;
      g.append(t);
    }
    svg.append(g);
  }

  // Hover layer.
  const cross = el('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' });
  svg.append(cross);
  const hit = el('rect', { x: L, y: T, width: W - L - R, height: H - T - B, fill: 'transparent' });
  svg.append(hit);
  host.append(svg);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  host.append(tip);
  const show = (clientX) => {
    const r = svg.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((sx - L) / (W - L - R)) * (n - 1))));
    const p = points[i];
    cross.setAttribute('x1', X(p.x)); cross.setAttribute('x2', X(p.x)); cross.setAttribute('visibility', 'visible');
    const here = markers.filter((m) => m.x === p.x);
    tip.innerHTML = `<b>${p.label}</b>${series.map((s) => `<div><i class="sw ${s.cls}"></i>${s.label}<span>${fmt(s.values[i])}</span></div>`).join('')}`
      + `<div class="tot">Total<span>${fmt(totals[i])}</span></div>${here.map((m) => `<div class="tnote">${m.kind === 'bucket' ? '★ ' : ''}${m.label}</div>`).join('')}`;
    tip.hidden = false;
    const px = (X(p.x) / W) * r.width;
    tip.style.left = `${Math.min(Math.max(px - tip.offsetWidth / 2, 0), r.width - tip.offsetWidth)}px`;
  };
  hit.addEventListener('pointermove', (e) => show(e.clientX));
  hit.addEventListener('pointerdown', (e) => show(e.clientX));
  hit.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
}

/**
 * Stacked bars, one a year: `series` stack up from zero, `negative` (e.g. tax) hangs
 * below zero, and `line` (e.g. spending after tax) is drawn across the bars.
 * points: [{x: year, label}]; series/negative/line: {label, cls, values}.
 */
export function stackedBars(host, { points, series, negative = null, gap = null, line = null, markers = [], fmt, fmtShort, ageRows = [], title = 'Income by year', totalLabel = 'Before tax', onPick = null }) {
  host.innerHTML = '';
  const ROW = 15;
  const W = Math.max(640, Math.round(host.clientWidth || 640));
  const H = Math.round(Math.min(440, Math.max(280, W * 0.32))) + ageRows.length * ROW, L = 64, R = 12, T = 16, B = 28 + ageRows.length * ROW;
  const n = points.length;
  if (n < 1) { host.textContent = 'No years to show yet.'; return; }
  const totals = points.map((_, i) => series.reduce((s, ser) => s + Math.max(0, ser.values[i]), 0));
  const neg = points.map((_, i) => (negative ? Math.max(0, negative.values[i]) : 0));
  const gaps = points.map((_, i) => (gap ? Math.max(0, gap.values[i]) : 0));
  const top = Math.max(...totals.map((t, i) => t + gaps[i]), ...(line ? line.values : [0]), 1);
  const step = niceMax(top / 4);
  const yMax = Math.ceil(top / step) * step;
  const yMin = -Math.ceil(Math.max(...neg) / step) * step;
  const slot = (W - L - R) / n;
  const X = (i) => L + slot * (i + 0.5);
  const Y = (v) => T + ((yMax - v) / (yMax - yMin)) * (H - T - B);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart bars', role: 'img', 'aria-label': title });
  for (let v = yMin; v <= yMax + 0.5; v += step) {
    svg.append(el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: Math.abs(v) < 0.5 ? 'axis' : 'grid' }));
    const t = el('text', { x: L - 6, y: Y(v) + 4, class: 'tick', 'text-anchor': 'end' });
    t.textContent = v < 0 ? `−${fmtShort(-v)}` : fmtShort(v);
    svg.append(t);
  }
  const yearY = H - B + 18;
  const label = (x, y, text, cls, anchor = 'middle') => {
    const t = el('text', { x, y, class: cls, 'text-anchor': anchor });
    t.textContent = text;
    svg.append(t);
  };
  if (ageRows.length) label(L - 8, yearY, 'Year', 'tick rowname', 'end');
  ageRows.forEach((r, j) => label(L - 8, yearY + (j + 1) * ROW, r.label.length > 9 ? `${r.label.slice(0, 8)}…` : r.label, `tick rowname ${r.cls || ''}`, 'end'));
  const every = Math.max(1, Math.ceil(n / Math.max(4, Math.floor((W - L - R) / 90))));
  points.forEach((p, i) => {
    if (i % every) return;
    label(X(i), yearY, p.x, 'tick');
    ageRows.forEach((r, j) => label(X(i), yearY + (j + 1) * ROW, r.values[i], `tick age ${r.cls || ''}`));
  });
  const bw = Math.max(2, slot * 0.72);
  points.forEach((p, i) => {
    let base = 0;
    for (const ser of series) {
      const v = Math.max(0, ser.values[i]);
      if (v <= 0) continue;
      svg.append(el('rect', { x: X(i) - bw / 2, y: Y(base + v), width: bw, height: Math.max(0.5, Y(base) - Y(base + v)), class: `bar ${ser.cls}` }));
      base += v;
    }
    // What's missing: an outlined block on top of the bar.
    if (gaps[i] > 0.5) svg.append(el('rect', { x: X(i) - bw / 2 + 0.75, y: Y(base + gaps[i]), width: Math.max(0.5, bw - 1.5), height: Math.max(0.5, Y(base) - Y(base + gaps[i])), class: `bar ${gap.cls}` }));
    if (neg[i] > 0) svg.append(el('rect', { x: X(i) - bw / 2, y: Y(0), width: bw, height: Math.max(0.5, Y(-neg[i]) - Y(0)), class: `bar ${negative.cls}` }));
  });
  if (line) {
    svg.append(el('polyline', { points: points.map((_, i) => `${X(i)},${Y(line.values[i])}`).join(' '), class: `line ${line.cls || ''}` }));
  }
  for (const m of markers) {
    const i = points.findIndex((p) => p.x === m.x);
    if (i < 0) continue;
    const g = el('g', { class: `marker ${m.kind}` });
    g.append(el('line', { x1: X(i) - slot / 2, x2: X(i) - slot / 2, y1: T, y2: H - B }));
    const right = X(i) > W - R - 150;
    const t = el('text', { x: X(i) - slot / 2 + (right ? -4 : 4), y: T + 10 + (m.row || 0) * 13, class: 'mlabel', 'text-anchor': right ? 'end' : 'start' });
    t.textContent = m.label;
    g.append(t);
    svg.append(g);
  }
  const hl = el('rect', { y: T, height: H - T - B, width: slot, class: 'cross-band', visibility: 'hidden' });
  svg.append(hl);
  const hit = el('rect', { x: L, y: T, width: W - L - R, height: H - T - B, fill: 'transparent' });
  svg.append(hit);
  host.append(svg);
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  host.append(tip);
  const show = (clientX) => {
    const r = svg.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.floor((sx - L) / slot)));
    hl.setAttribute('x', X(i) - slot / 2); hl.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${points[i].label}</b>${series.filter((s) => s.values[i] > 0.5).map((s) => `<div><i class="sw ${s.cls}"></i>${s.label}<span>${fmt(s.values[i])}</span></div>`).join('')}`
      + `<div class="tot">${totalLabel}<span>${fmt(totals[i])}</span></div>`
      + (negative && neg[i] > 0 ? `<div><i class="sw ${negative.cls}"></i>${negative.label}<span>−${fmt(neg[i])}</span></div>` : '')
      + (line ? `<div class="tot">${line.label}<span>${fmt(line.values[i])}</span></div>` : '')
      + (gap && gaps[i] > 0.5 ? `<div class="short"><i class="sw ${gap.cls}"></i>${gap.label}<span>${fmt(gaps[i])}</span></div>` : '');
    tip.hidden = false;
    if (onPick) onPick(i);
    const px = (X(i) / W) * r.width;
    tip.style.left = `${Math.min(Math.max(px - tip.offsetWidth / 2, 0), r.width - tip.offsetWidth)}px`;
  };
  hit.addEventListener('pointermove', (e) => show(e.clientX));
  hit.addEventListener('pointerdown', (e) => show(e.clientX));
  hit.addEventListener('pointerleave', () => { tip.hidden = true; hl.setAttribute('visibility', 'hidden'); });
}
