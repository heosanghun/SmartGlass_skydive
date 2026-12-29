// Writes the sizes onto the part itself: every hole, pocket and outer dimension is named where it is.
import { floorOf, floorText } from './floor.js';
const n = (v) => String(+v.toFixed(3));
const inside = ([x, y], poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
const toEdge = ([x, y], poly) => Math.min(...poly.map((a, i) => { const b = poly[(i + 1) % poly.length], dx = b.x - a.x, dy = b.y - a.y, k = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a.x - k * dx, y - a.y - k * dy); }));
/** A point on the floor of a contour pocket, as far from every wall as possible: its middle may be an island. */
function floorPoint({ outline, islands }, halfX, halfY) {
  let best = [0, 0], room = -1;
  for (let i = 1; i < 24; i++) for (let j = 1; j < 24; j++) {
    const p = [halfX * (i / 12 - 1), halfY * (j / 12 - 1)]; if (!inside(p, outline) || islands.some((s) => inside(p, s))) continue;
    const d = Math.min(...[outline, ...islands].map((s) => toEdge(p, s)), halfX - Math.abs(p[0]), halfY - Math.abs(p[1])); if (d > room) { room = d; best = p; }
  }
  return best;
}
/** What can be pointed at on a part: { title, text, points: [[x, y, z]], below, faces }, z from the underside. below: it is cut from the underside. faces: which way each point looks, when it can only be seen from there. */
export function features(s) {
  const top = s.base.height, below = s.bottom ? oneSide({ ...s.bottom, base: s.base, corners: { type: 'none' } }).map((f) => ({ ...f, title: `밑면 ${f.title}`, below: true, points: f.points.map(([x, y, z]) => [x, y, top - z]) })) : [];
  return [...(s.solids ? named(s) : oneSide(s)), ...below];
}
/** Parts built of solids name their own features. Each is pointed at where it opens to the outside. */
function named({ solids, base }) {
  const join = { x: (w, u, v) => [w, u, v], y: (w, u, v) => [u, w, v], z: (w, u, v) => [u, v, w] }, half = { x: 0, y: 0, z: base.height / 2 }, all = new Map(), foot = (s) => s.axis === 'z' && s.from <= 0 && s.to < base.height * 0.8; // open above and below, like a hole in a foot
  for (const s of solids) {
    if (!s.label || (!all.has(s.label) && all.size >= 10)) continue; const end = foot(s) || Math.abs(s.to - half[s.axis]) >= Math.abs(s.from - half[s.axis]) ? 1 : -1, w = end > 0 ? s.to : s.from, seen = s.op === 'cut' && (foot(s) ? [0, Math.sign(s.v), 1] : join[s.axis](end, 0, 0)), f = all.get(s.label) ?? { points: [], faces: [] }, put = (x, y, p) => { f.points.push([p[0] * x, p[1] * y, p[2]]); f.faces.push(seen ? [seen[0] * x, seen[1] * y, seen[2]] : null); }; all.set(s.label, f);
    for (let i = 0; i < s.count; i++) {
      const a = ((s.start_angle + (360 * i) / s.count) * Math.PI) / 180, r = s.count > 1 ? s.pitch_diameter / 2 : 0, l = s.outline.length || 1, mid = (k) => (s.shape === 'prism' ? s.outline.reduce((t, p) => t + p[k], 0) / l : s[k]), p = join[s.axis](w, mid('u') + r * Math.cos(a) - (s.op === 'add' && s.count === 1 ? s.diameter * 0.44 : 0), mid('v') + r * Math.sin(a));
      put(1, 1, p); if (s.mirror.includes('y')) put(1, -1, p); if (s.mirror.includes('x')) put(-1, 1, p); if (s.mirror === 'xy') put(-1, -1, p);
    }
  }
  return [...all].map(([label, f]) => { const at = label.search(/[ØØ⌀0-9]|\bM\d/); return { title: at > 0 ? label.slice(0, at).trim() || label : label, text: at > 0 ? label.slice(at) : '', ...f }; });
}
/** Does point k of a feature look at the eye, which is measured from the middle of the part? */
const toward = (f, k, eye, height) => { const d = f.faces?.[k], p = f.points[k]; return !d || d[0] * (eye.x - p[0]) + d[1] * (eye.y - p[1]) + d[2] * (eye.z + height / 2 - p[2]) > 0; };
function oneSide(s) {
  const round = s.base.shape === 'cylinder', hx = (round ? s.base.diameter : s.base.length) / 2, hy = (round ? s.base.diameter : s.base.width) / 2, top = s.base.height, holes = new Map(), out = [];
  for (const h of s.holes) {
    const k = `Ø${n(h.diameter)} ${h.depth ? `깊이 ${n(h.depth)}` : '관통'}${h.cbore_diameter ? `, 자리파기 Ø${n(h.cbore_diameter)}×${n(h.cbore_depth)}` : ''}`;
    holes.set(k, [...(holes.get(k) ?? []), [h.x, h.y, top]]);
  }
  for (const [text, points] of holes) out.push({ title: points.length > 1 ? `구멍 ${points.length}개` : '구멍', text, points });
  for (const c of s.cavities ?? []) out.push({ title: '윤곽 포켓', text: `${floorText(c)}${c.islands.length ? `, 섬 ${c.islands.length}개` : ''}`, points: [floorPoint(c, hx, hy)].map(([x, y]) => [x, y, top + floorOf(c).at(x, y)]) });
  for (const p of s.pockets) out.push({ title: '포켓', text: `${n(p.length)} × ${n(p.width)}, 깊이 ${n(p.depth)}, R${n(p.corner_radius)}`, points: [[p.x, p.y, top - p.depth]] });
  if (s.corners.type !== 'none') out.push({ title: '모서리', text: `${s.corners.type === 'fillet' ? 'R' : 'C'}${n(s.corners.size)}`, points: [round ? [0, hy, top] : [-hx, hy, top]] });
  return out;
}
/** Puts labels ({ x: wanted middle, w: width }) side by side between left and right, in as many rows as they need. Returns { x: left edge, row } for each. */
export function place(labels, left, right, gap = 8) {
  const rows = []; let row = [], used = -gap;
  for (const l of labels.map((l, i) => ({ ...l, i })).sort((a, b) => a.x - b.x)) { if (row.length && used + gap + l.w > right - left) { rows.push(row); row = []; used = -gap; } row.push(l); used += gap + l.w; }
  if (row.length) rows.push(row);
  const out = [];
  rows.forEach((r, k) => {
    let from = left; for (const l of r) { l.at = Math.max(from, l.x - l.w / 2); from = l.at + l.w + gap; }
    let to = right; for (const l of [...r].reverse()) { l.at = Math.max(left, Math.min(l.at, to - l.w)); to = l.at - gap; out[l.i] = { x: l.at, row: k }; }
  });
  return out;
}

/** Draws over the picture. project([x, y, z from the underside]) gives screen pixels. */
export class Callouts {
  constructor(svg, labels, pick) { this.svg = svg; this.box = labels; this.pick = pick; this.list = []; this.on = -1; this.shown = true; }
  set(spec, size) {
    const { base } = spec; this.size = size; this.round = base.shape === 'cylinder'; this.on = -1; this.list = features(spec);
    this.tags = this.list.map((f, i) => { const b = document.createElement('button'), t = document.createElement('b'), s = document.createElement('span'); t.textContent = f.title; s.textContent = f.text; b.append(t, s); b.setAttribute('aria-pressed', 'false'); b.onclick = () => this.pick(i); return b; });
    this.sizes = (this.round ? [`Ø${n(base.diameter)}`, null, n(size[2])] : size.map(n)).map((t) => { const e = document.createElement('span'); e.className = 'size'; e.textContent = t; e.hidden = !t; return e; });
    this.box.replaceChildren(...this.sizes, ...this.tags); this.wide = this.tags.map((b) => b.offsetWidth);
  }
  /** The side to look from when a feature cannot be seen now, or null. */
  side(i, eye) {
    const f = this.list[i], a = f?.faces?.filter(Boolean); if (!a?.length || a.length < f.points.length || f.points.some((p, k) => toward(f, k, eye, this.size[2]))) return null;
    const [x, y, z] = a[0]; return z ? (z > 0 ? 'top' : 'bottom') : x ? (x > 0 ? 'right' : 'left') : y > 0 ? 'back' : 'front';
  }
  mark(i) { this.on = i; this.tags?.forEach((b, k) => b.setAttribute('aria-pressed', k === i)); }
  draw(eye, project, free) {
    if (!this.size) return; const out = [], line = (a, b, cls = '') => out.push(`<path class="${cls}" d="M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}"/>`);
    this.svg.style.display = this.box.style.display = this.shown ? '' : 'none'; if (!this.shown) return;
    const [L, W, H] = this.size, sx = Math.sign(eye.x) || 1, sy = Math.sign(eye.y) || -1, off = Math.hypot(L, W, H) * 0.07, x = (L / 2) * sx, y = (W / 2) * sy;
    const box = [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([a, b]) => [0, H].map((z) => project([(a * L) / 2, (b * W) / 2, z])));
    const a = project([x, -y, 0]), b = project([-x, y, 0]), [hx, hy, ox, oy] = a[0] < b[0] ? [x, -y, off * sx, -off * sy] : [-x, y, -off * sx, off * sy]; // the upright edge at the left of the picture
    const spans = [[[-L / 2, y, 0], [L / 2, y, 0], [0, off * sy, 0]], this.round ? null : [[x, -W / 2, 0], [x, W / 2, 0], [off * sx, 0, 0]], [[hx, hy, 0], [hx, hy, H], [ox, oy, 0]]];
    spans.forEach((s, i) => {
      const tag = this.sizes[i]; if (!s) return; const move = (p) => p.map((v, k) => v + s[2][k]), over = (p) => p.map((v, k) => v + s[2][k] * 1.35), p = project(move(s[0])), q = project(move(s[1])), long = Math.hypot(p[0] - q[0], p[1] - q[1]);
      tag.hidden = long < 26; if (tag.hidden) return;
      line(p, q); line(project(s[0]), project(over(s[0])), 'ext'); line(project(s[1]), project(over(s[1])), 'ext');
      tag.style.transform = `translate(${((p[0] + q[0]) / 2).toFixed(1)}px,${((p[1] + q[1]) / 2).toFixed(1)}px) translate(-50%,-50%)`;
    });
    const roomy = free.right - free.left > 560, above = eye.z > 0, pts = this.list.map((f) => f.points.filter((p, k) => toward(f, k, eye, this.size[2])).map(project)), open = this.list.map((f, i) => above !== Boolean(f.below) && pts[i].length > 0), tops = pts.map((p) => p.reduce((m, q) => (q[1] < m[1] ? q : m), p[0])), shown = this.list.map((f, i) => i).filter((i) => open[i]), spot = []; place(shown.map((i) => ({ x: tops[i][0], w: this.wide[i] })), free.left + 8, free.right - 8).forEach((s, k) => { spot[shown[k]] = s; });
    const rows = roomy ? Math.max(-1, ...shown.map((i) => spot[i].row)) + 1 : 1, high = Math.max(free.top + 8, Math.min(...box.map((p) => p[1])) - 36 - rows * 52);
    this.tags.forEach((b, i) => {
      const seen = open[i]; b.hidden = !seen || (!roomy && i !== this.on); if (!seen) return; const at = roomy ? spot[i] : { x: Math.max(free.left + 8, Math.min(free.right - 8 - this.wide[i], tops[i][0] - this.wide[i] / 2)), row: 0 }, // on a phone only the chosen one is named, or the labels would hide the part
         top = high + at.row * 52, p = tops[i], cls = i === this.on ? 'on' : ''; b.style.transform = `translate(${at.x.toFixed(1)}px,${top.toFixed(1)}px)`;
      if (!b.hidden) line([Math.max(at.x + 14, Math.min(at.x + this.wide[i] - 14, p[0])), top + 44], p, cls); for (const q of pts[i]) out.push(`<circle class="dot ${cls}" cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="4"/>`);
    });
    this.svg.innerHTML = `<g class="under">${out.join('')}</g>${out.join('')}`; // a dark edge keeps the lines visible on a bright face
  }
}
