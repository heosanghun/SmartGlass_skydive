// Free-form areas bounded by lines and arcs. A path is a closed list of {x, y, bulge}; bulge = tan(sweep / 4) of the edge to the next point, positive = counter-clockwise.
const TAU = 2 * Math.PI;

export function edges(path) {
  return path.map((p, i) => {
    const q = path[(i + 1) % path.length], b = p.bulge ?? 0, dx = q.x - p.x, dy = q.y - p.y;
    if (Math.abs(b) < 1e-9) return { p, q, dx, dy, l2: dx * dx + dy * dy };
    const k = (1 - b * b) / (4 * b), cx = (p.x + q.x) / 2 - dy * k, cy = (p.y + q.y) / 2 + dx * k;
    return { p, q, cx, cy, r: Math.hypot(p.x - cx, p.y - cy), a0: Math.atan2(p.y - cy, p.x - cx), sweep: 4 * Math.atan(b) };
  });
}
function toEdge(e, x, y) {
  if (e.r === undefined) { const t = e.l2 ? Math.min(1, Math.max(0, ((x - e.p.x) * e.dx + (y - e.p.y) * e.dy) / e.l2)) : 0; return Math.hypot(x - e.p.x - t * e.dx, y - e.p.y - t * e.dy); }
  let a = Math.atan2(y - e.cy, x - e.cx) - e.a0; if (e.sweep < 0) a = -a; a = ((a % TAU) + TAU) % TAU;
  return a <= Math.abs(e.sweep) ? Math.abs(Math.hypot(x - e.cx, y - e.cy) - e.r) : Math.min(Math.hypot(x - e.p.x, y - e.p.y), Math.hypot(x - e.q.x, y - e.q.y));
}
const flatten = (es) => es.flatMap((e) => {
  if (e.r === undefined) return [[e.p.x, e.p.y]];
  const n = Math.max(2, Math.ceil(Math.abs(e.sweep) / 0.05)); return Array.from({ length: n }, (_, i) => { const a = e.a0 + (e.sweep * i) / n; return [e.cx + e.r * Math.cos(a), e.cy + e.r * Math.sin(a)]; });
});
function inside(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; }
  return c;
}

export class Region {
  constructor({ outline, islands }) {
    const o = edges(outline), is = islands.map(edges); this.all = [o, ...is].flat(); this.o = flatten(o); this.is = is.map(flatten);
    const turn = (p) => Math.sign(p.reduce((s, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return s + x * v - u * y; }, 0)); this.paths = [{ es: o, keep: turn(this.o) }, ...is.map((es, i) => ({ es, keep: -turn(this.is[i]) }))];
    const xs = this.o.map((p) => p[0]), ys = this.o.map((p) => p[1]);
    this.box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }
  /** Distance to the nearest wall; positive where material is to be removed. */
  at(x, y) {
    let d = Infinity; for (const e of this.all) { const v = toEdge(e, x, y); if (v < d) d = v; }
    return inside(this.o, x, y) && !this.is.some((p) => inside(p, x, y)) ? d : -d;
  }
  /** Sharp inside corners that a round tool cannot fill, where counts(x, y) is true: [[x, y]]. */
  corners(counts) {
    const heading = (e, end) => (e.r === undefined ? Math.atan2(e.dy, e.dx) : e.a0 + (end ? e.sweep : 0) + (Math.sign(e.sweep) * Math.PI) / 2), out = [];
    for (const { es, keep } of this.paths) es.forEach((e, i) => { const n = es[(i + 1) % es.length]; let t = heading(n, false) - heading(e, true); t = Math.atan2(Math.sin(t), Math.cos(t)); if (t * keep > 0.1 && counts(e.q.x, e.q.y)) out.push([e.q.x, e.q.y]); });
    return out;
  }
  field() {
    if (this.f) return this.f;
    const { x0, x1, y0, y1 } = this.box, s = Math.max(0.25, Math.max(x1 - x0, y1 - y0) / 320), nx = Math.ceil((x1 - x0) / s) + 3, ny = Math.ceil((y1 - y0) / s) + 3, v = new Float64Array(nx * ny);
    let max = 0; for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const d = this.at(x0 + (i - 1) * s, y0 + (j - 1) * s); v[j * nx + i] = d; if (d > max) max = d; }
    return (this.f = { x0: x0 - s, y0: y0 - s, s, nx, ny, v, max });
  }
  /** Share of the area a cutter of radius R cannot reach, looking only where counts(x, y) is true. */
  unreachable(R, counts) {
    const { x0, y0, s, nx, ny, v } = this.field(), k = Math.max(1, Math.round(0.5 / s)), n = Math.ceil(R / (s * k)), lim = (R / (s * k) + 1.1) ** 2, near = [];
    for (let b = -n - 1; b <= n + 1; b++) for (let a = -n - 1; a <= n + 1; a++) if (a * a + b * b <= lim) near.push([a * k, b * k, a * a + b * b]);
    near.sort((a, b) => a[2] - b[2]); let all = 0, miss = 0;
    for (let j = 0; j < ny; j += k) for (let i = 0; i < nx; i += k) {
      if (v[j * nx + i] <= 0 || !counts(x0 + i * s, y0 + j * s)) continue; all++;
      if (!near.some(([a, b]) => i + a >= 0 && i + a < nx && j + b >= 0 && j + b < ny && v[(j + b) * nx + i + a] >= R)) miss++;
    }
    return all ? miss / all : 1;
  }
  /** Closed tool-centre paths at a fixed distance from the walls, walls on the right (climb milling), as lines and arcs. */
  loops(iso) {
    const { x0, y0, s, nx, ny, v } = this.field(), next = new Map(), pts = new Map();
    const cross = (i0, j0, i1, j1) => { const a = v[j0 * nx + i0] - iso, b = v[j1 * nx + i1] - iso, t = a / (a - b); return [x0 + (i0 + t * (i1 - i0)) * s, y0 + (j0 + t * (j1 - j0)) * s]; };
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const c = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], keys = [2 * (j * nx + i), 2 * (j * nx + i + 1) + 1, 2 * ((j + 1) * nx + i), 2 * (j * nx + i) + 1], on = c.map(([a, b]) => v[b * nx + a] > iso), hit = [];
      for (let k = 0; k < 4; k++) { const m = (k + 1) % 4; if (on[k] !== on[m]) { hit.push([keys[k], on[k]]); if (!pts.has(keys[k])) pts.set(keys[k], cross(...c[k], ...c[m])); } }
      hit.forEach(([key, leaving], k) => { if (leaving) next.set(key, hit[(k + hit.length - 1) % hit.length][0]); });
    }
    const out = [];
    while (next.size) {
      const start = next.keys().next().value, loop = []; let k = start;
      do { loop.push(pts.get(k)); const n = next.get(k); next.delete(k); k = n; } while (k !== undefined && k !== start);
      if (loop.length < 8) continue;
      for (const p of loop) for (let r = 0; r < 2; r++) { // slide each point exactly onto the wanted distance
        const h = 1e-4, d = this.at(p[0], p[1]) - iso, gx = (this.at(p[0] + h, p[1]) - this.at(p[0] - h, p[1])) / (2 * h), gy = (this.at(p[0], p[1] + h) - this.at(p[0], p[1] - h)) / (2 * h), g = gx * gx + gy * gy;
        if (g > 0.8 && Math.abs(d) < s) { p[0] -= (d * gx) / g; p[1] -= (d * gy) / g; }
      }
      out.push(fitPath(loop));
    }
    return out;
  }
}

const TOL = 0.004;
function arcThrough(a, m, b) {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1])); if (Math.abs(d) < 1e-9) return null;
  const A = a[0] ** 2 + a[1] ** 2, M = m[0] ** 2 + m[1] ** 2, B = b[0] ** 2 + b[1] ** 2;
  const cx = (A * (m[1] - b[1]) + M * (b[1] - a[1]) + B * (a[1] - m[1])) / d, cy = (A * (b[0] - m[0]) + M * (a[0] - b[0]) + B * (m[0] - a[0])) / d;
  return { cx, cy, r: Math.hypot(a[0] - cx, a[1] - cy), ccw: (m[0] - a[0]) * (b[1] - a[1]) - (m[1] - a[1]) * (b[0] - a[0]) > 0 };
}
/** Replaces a dense closed polyline by the fewest lines and arcs within TOL. Result: [{x, y, cx?, cy?, ccw?}], each going from the previous point. */
function fitPath(p) {
  let turn = 0, best = -1; const n = p.length; // start at the sharpest bend so features are not cut in half
  for (let i = 0; i < n; i++) { const a = p[(i + n - 3) % n], b = p[i], c = p[(i + 3) % n], t = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]))); if (t > best) { best = t; turn = i; } }
  const q = [...p.slice(turn), ...p.slice(0, turn), p[turn]], out = [];
  const asLine = (i, j) => { const dx = q[j][0] - q[i][0], dy = q[j][1] - q[i][1], l = Math.hypot(dx, dy); if (l < 1e-9) return null; for (let k = i + 1; k < j; k++) if (Math.abs((q[k][0] - q[i][0]) * dy - (q[k][1] - q[i][1]) * dx) / l > TOL) return null; return {}; };
  const asArc = (i, j) => {
    if (j - i < 3) return null; const c = arcThrough(q[i], q[(i + j) >> 1], q[j]); if (!c || c.r > 2000) return null; let sweep = 0;
    for (let k = i + 1; k <= j; k++) { if (Math.abs(Math.hypot(q[k][0] - c.cx, q[k][1] - c.cy) - c.r) > TOL) return null; sweep += Math.hypot(q[k][0] - q[k - 1][0], q[k][1] - q[k - 1][1]) / c.r; }
    return sweep < 3 ? c : null;
  };
  const reach = (i, test) => { let lo = i + 1, step = 2, fit = null; for (;;) { const j = Math.min(q.length - 1, i + step), f = test(i, j); if (f) { lo = j; fit = f; if (j === q.length - 1) return [lo, fit]; step *= 2; } else { if (step < 8) { step *= 2; if (i + step / 2 >= q.length) break; continue; } let hi = j; while (hi - lo > 1) { const m = (lo + hi) >> 1, g = test(i, m); if (g) { lo = m; fit = g; } else hi = m; } break; } } return [lo, fit]; };
  for (let i = 0; i < q.length - 1;) {
    const [a] = reach(i, asLine), [b, arc] = reach(i, asArc);
    if (arc && b > a + 1) { out.push({ x: q[b][0], y: q[b][1], cx: arc.cx, cy: arc.cy, ccw: arc.ccw }); i = b; } else { out.push({ x: q[a][0], y: q[a][1] }); i = a; }
  }
  return out;
}
export const segLength = (a, b) => { const c = Math.hypot(b.x - a.x, b.y - a.y); if (b.cx === undefined) return c; const r = Math.hypot(a.x - b.cx, a.y - b.cy); let s = Math.atan2(b.y - b.cy, b.x - b.cx) - Math.atan2(a.y - b.cy, a.x - b.cx); if (!b.ccw) s = -s; return r * (((s % TAU) + TAU) % TAU); };
