// 学習グラフ。計算は純粋関数（テスト可能）、描画は素のSVG（ライブラリなし・色はCSS変数）。

/** 授業ごとの成績。reviews: [{lesson_id, quality}]、lessons: [{id, started_at}]。古い順に最新 max 件。 */
export function lessonStats(reviews, lessons, max = 12) {
  const by = new Map();
  for (const r of reviews || []) {
    if (!r.lesson_id) continue;
    const a = by.get(r.lesson_id) || { n: 0, ok: 0, sum: 0 };
    a.n += 1; a.sum += Number(r.quality) || 0; if (Number(r.quality) >= 3) a.ok += 1;
    by.set(r.lesson_id, a);
  }
  return [...(lessons || [])]
    .filter((l) => by.has(l.id))
    .sort((a, b) => new Date(a.started_at) - new Date(b.started_at))
    .map((l) => { const a = by.get(l.id); return { id: l.id, date: l.started_at, n: a.n, accuracy: a.ok / a.n, avgQuality: a.sum / a.n }; })
    .slice(-max);
}

/** 習得度（0〜5）ごとの件数。 */
export function masteryDistribution(items) {
  const c = [0, 0, 0, 0, 0, 0];
  for (const it of items || []) { const m = Math.min(5, Math.max(0, Number(it.mastery) || 0)); c[m] += 1; }
  return c;
}

const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const W = 320, H = 150, PAD = { l: 28, r: 20, t: 18, b: 24 };

/** 折れ線（値は 0〜max）。points: [{label, value}] */
export function lineChart(points, { max = 5, label = '' } = {}) {
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const x = (i) => PAD.l + (points.length === 1 ? iw / 2 : (i * iw) / (points.length - 1));
  const y = (v) => PAD.t + ih - (Math.min(max, Math.max(0, v)) / max) * ih;
  const grid = [0, max / 2, max].map((g) => el('g', {},
    el('line', { x1: PAD.l, x2: W - PAD.r, y1: y(g), y2: y(g), style: 'stroke:var(--line);stroke-width:1' }),
    el('text', { x: PAD.l - 4, y: y(g) + 4, 'text-anchor': 'end', style: 'fill:var(--muted);font-size:10px' }, Number.isInteger(g) ? g : g.toFixed(1))));
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
  const dots = points.map((p, i) => el('circle', { cx: x(i), cy: y(p.value), r: 3.5, style: 'fill:var(--brand)' }));
  const labels = points.map((p, i) => (points.length <= 8 || i % 2 === 0) && el('text', { x: x(i), y: H - 6, 'text-anchor': 'middle', style: 'fill:var(--muted);font-size:10px' }, p.label));
  return el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label, class: 'chart' }, grid, el('path', { d: path, style: 'fill:none;stroke:var(--brand);stroke-width:2.5' }), dots, labels);
}

/** 棒グラフ（値は 0〜max）。bars: [{label, value, text?}] */
export function barChart(bars, { max = 1, label = '', colorVar = '--gold', fmt = (v) => `${Math.round(v * 100)}` } = {}) {
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const bw = Math.min(28, (iw / bars.length) * 0.65);
  const y = (v) => PAD.t + ih - (Math.min(max, Math.max(0, v)) / max) * ih;
  const base = el('line', { x1: PAD.l, x2: W - PAD.r, y1: PAD.t + ih, y2: PAD.t + ih, style: 'stroke:var(--line);stroke-width:1' });
  const items = bars.map((b, i) => {
    const cx = PAD.l + ((i + 0.5) * iw) / bars.length;
    return el('g', {},
      el('rect', { x: cx - bw / 2, y: y(b.value), width: bw, height: Math.max(1, PAD.t + ih - y(b.value)), rx: 4, style: `fill:var(${colorVar})` }),
      el('text', { x: cx, y: y(b.value) - 3, 'text-anchor': 'middle', style: 'fill:var(--ink);font-size:10px' }, b.text ?? fmt(b.value)),
      (bars.length <= 8 || i % 2 === 0) && el('text', { x: cx, y: H - 6, 'text-anchor': 'middle', style: 'fill:var(--muted);font-size:10px' }, b.label));
  });
  return el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label, class: 'chart' }, base, items);
}
