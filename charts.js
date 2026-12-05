// Tiny SVG charts (no library). Sizes are real pixels of the container.
const NS = 'http://www.w3.org/2000/svg';

function s(tag, attrs = {}, text) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}

const niceMax = (v) => {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p) * p;
};

// Daily bars with an optional goal line. values: number|null per label.
export function barChart({ labels, values, goal = null, width, height = 180, unit = '' }) {
  const pad = { l: 36, r: 8, t: 12, b: 22 };
  const max = niceMax(Math.max(goal || 0, ...values.map((v) => v || 0)) * 1.05);
  const svg = s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', class: 'chart' });
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const y = (v) => pad.t + ih - (v / max) * ih;
  for (const t of [0, max / 2, max]) {
    svg.append(s('line', { x1: pad.l, x2: width - pad.r, y1: y(t), y2: y(t), class: 'grid' }));
    svg.append(s('text', { x: pad.l - 6, y: y(t) + 4, 'text-anchor': 'end', class: 'tick' }, Math.round(t)));
  }
  const bw = iw / labels.length;
  labels.forEach((lab, i) => {
    const v = values[i];
    const x = pad.l + i * bw + bw * 0.15;
    if (v) {
      const over = goal && v > goal * 1.05;
      svg.append(s('rect', { x, y: y(v), width: bw * 0.7, height: Math.max(1, y(0) - y(v)), rx: 3, class: over ? 'bar over' : 'bar' }));
    }
    if (labels.length <= 16 || i % 2 === 0) {
      svg.append(s('text', { x: x + bw * 0.35, y: height - 6, 'text-anchor': 'middle', class: 'tick' }, lab));
    }
  });
  if (goal) {
    svg.append(s('line', { x1: pad.l, x2: width - pad.r, y1: y(goal), y2: y(goal), class: 'goal' }));
    svg.append(s('text', { x: width - pad.r, y: y(goal) - 4, 'text-anchor': 'end', class: 'tick goal-label' }, `obiettivo ${Math.round(goal)}${unit}`));
  }
  svg.setAttribute('aria-label', `Grafico a barre: ${labels.map((l, i) => `${l} ${values[i] ? Math.round(values[i]) : 0}`).join(', ')}`);
  return svg;
}

// Line over dated points [{date:'YYYY-MM-DD', v}], x spaced by real days.
export function lineChart({ points, width, height = 170, unit = '' }) {
  const svg = s('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', class: 'chart' });
  if (points.length < 2) return svg;
  const pad = { l: 40, r: 10, t: 12, b: 22 };
  const t = (d) => new Date(`${d}T12:00:00`).getTime();
  const xs = points.map((p) => t(p.date));
  const vs = points.map((p) => p.v);
  const x0 = Math.min(...xs); const x1 = Math.max(...xs);
  let lo = Math.min(...vs); let hi = Math.max(...vs);
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const iw = width - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const X = (v) => pad.l + ((v - x0) / (x1 - x0 || 1)) * iw;
  const Y = (v) => pad.t + ih - ((v - lo) / (hi - lo)) * ih;
  for (const v of [lo, (lo + hi) / 2, hi]) {
    svg.append(s('line', { x1: pad.l, x2: width - pad.r, y1: Y(v), y2: Y(v), class: 'grid' }));
    svg.append(s('text', { x: pad.l - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'tick' }, (Math.round(v * 10) / 10).toString().replace('.', ',')));
  }
  svg.append(s('polyline', { points: points.map((p) => `${X(t(p.date))},${Y(p.v)}`).join(' '), class: 'line' }));
  for (const p of points) svg.append(s('circle', { cx: X(t(p.date)), cy: Y(p.v), r: 3, class: 'dot' }));
  const fmtD = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
  svg.append(s('text', { x: pad.l, y: height - 6, class: 'tick' }, fmtD(points[0].date)));
  svg.append(s('text', { x: width - pad.r, y: height - 6, 'text-anchor': 'end', class: 'tick' }, fmtD(points[points.length - 1].date)));
  svg.setAttribute('aria-label', `Andamento ${unit}: da ${vs[0]} a ${vs[vs.length - 1]}`);
  return svg;
}
