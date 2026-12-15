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
 */
export function stackedArea(host, { points, series, markers = [], fmt, fmtShort }) {
  host.innerHTML = '';
  const W = 640, H = 280, L = 56, R = 12, T = 16, B = 28;
  const n = points.length;
  if (n < 2) { host.textContent = 'Add people and pensions to see the projection.'; return; }
  const totals = points.map((_, i) => series.reduce((s, ser) => s + Math.max(0, ser.values[i]), 0));
  const yMax = niceMax(Math.max(...totals));
  const x0 = points[0].x, x1 = points[n - 1].x;
  const X = (x) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v) => T + (1 - v / yMax) * (H - T - B);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Projected savings and pension pots by year' });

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
  for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) {
    const t = el('text', { x: X(x), y: H - 8, class: 'tick', 'text-anchor': 'middle' });
    t.textContent = x;
    svg.append(t);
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
      const t = el('text', { x: X(m.x) + 4, y: T + 10 + (m.row || 0) * 13, class: 'mlabel' });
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
