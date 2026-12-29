// Measures the outlines in a straightened plan view: finds the dark lines, fits straight lines and arcs to them, in mm. It only calculates: no model has a say in it.
const TAU = 2 * Math.PI, NEAR = 0.17, ALIGNED = Math.cos((14 * Math.PI) / 180), GAP = 1.3, SHORT = 2.4;
const turn = (a) => ((a % TAU) + TAU) % TAU, dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The middle of every dark line as points { x, y (mm), nx, ny (across the line), s (how strong it is drawn) }. picture: { data (grey), w, h, k (pixels per mm), cx, cy (pixel of the origin) } */
export function ridges({ data, w, h, k, cx, cy }) {
  const g = blur(data, w, h, Math.max(1.2, 0.15 * k)), out = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, gx = (g[i + 1] - g[i - 1]) / 2, gy = (g[i + w] - g[i - w]) / 2, xx = g[i + 1] - 2 * g[i] + g[i - 1], yy = g[i + w] - 2 * g[i] + g[i - w], xy = (g[i + w + 1] - g[i + w - 1] - g[i - w + 1] + g[i - w - 1]) / 4;
    const mean = (xx + yy) / 2, r = Math.hypot((xx - yy) / 2, xy), s = mean + r; if (s < 0.25 || s < 2 * Math.abs(mean - r)) continue; // a line bends across, not along
    const a = 0.5 * Math.atan2(2 * xy, xx - yy), nx = Math.cos(a), ny = Math.sin(a), t = -(gx * nx + gy * ny) / s; if (Math.abs(t * nx) > 0.5 || Math.abs(t * ny) > 0.5) continue;
    out.push({ x: (x + t * nx + 0.5 - cx) / k, y: (cy - y - t * ny - 0.5) / k, nx, ny: -ny, s });
  }
  return out;
}
function blur(data, w, h, sigma) {
  const n = Math.ceil(3 * sigma), kernel = Array.from({ length: 2 * n + 1 }, (_, i) => Math.exp(-((i - n) ** 2) / (2 * sigma * sigma))), sum = kernel.reduce((a, b) => a + b), a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let i = -n; i <= n; i++) v += kernel[i + n] * data[y * w + Math.min(w - 1, Math.max(0, x + i))]; a[y * w + x] = v / sum; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let i = -n; i <= n; i++) v += kernel[i + n] * a[Math.min(h - 1, Math.max(0, y + i)) * w + x]; b[y * w + x] = v / sum; }
  return b;
}

/** The longest stretch without a gap: { from, to, length } along the shape. round: the length of a full turn. */
function stretch(at, round = 0) {
  if (at.length < 4) return null; const s = Float64Array.from(at).sort(); let best = null, from = 0;
  const all = round ? [...s, ...s.map((v) => v + round)] : s;
  for (let i = 1; i <= all.length; i++) if (i === all.length || all[i] - all[i - 1] > GAP) { const length = Math.min(all[i - 1] - all[from], round || Infinity); if (!best || length > best.length) best = { from: all[from], to: all[from] + length, length }; from = i; }
  return best;
}
const onLine = (l, p) => Math.abs((p.x - l.x) * l.nx + (p.y - l.y) * l.ny) < NEAR && Math.abs(p.nx * l.nx + p.ny * l.ny) > ALIGNED;
const onArc = (c, p) => { const dx = p.x - c.x, dy = p.y - c.y, d = Math.hypot(dx, dy); return Math.abs(d - c.r) < NEAR && Math.abs(p.nx * dx + p.ny * dy) > ALIGNED * d; };
const along = (o, p) => (o.r ? turn(Math.atan2(p.y - o.y, p.x - o.x)) * o.r : (p.y - o.y) * o.nx - (p.x - o.x) * o.ny), on = (o, p) => (o.r ? onArc(o, p) : onLine(o, p));
function run(o, points) { const at = []; for (const p of points) if (on(o, p)) at.push(along(o, p)); return stretch(at, o.r ? TAU * o.r : 0); }
const within = (o, s, p) => { let v = along(o, p); if (o.r && v < s.from) v += TAU * o.r; return v >= s.from - 0.05 && v <= s.to + 0.05; };
/** Least squares through points. */
function refit(o, points) {
  if (!o.r) { let x = 0, y = 0; for (const p of points) { x += p.x; y += p.y; } x /= points.length; y /= points.length; let xx = 0, yy = 0, xy = 0; for (const p of points) { xx += (p.x - x) ** 2; yy += (p.y - y) ** 2; xy += (p.x - x) * (p.y - y); } const a = 0.5 * Math.atan2(2 * xy, xx - yy); return { x, y, nx: -Math.sin(a), ny: Math.cos(a) }; }
  let c = o; for (let n = 0; n < 6; n++) { const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], v = [0, 0, 0]; for (const p of points) { const dx = p.x - c.x, dy = p.y - c.y, d = Math.hypot(dx, dy) || 1, j = [dx / d, dy / d, 1], e = d - c.r; for (let a = 0; a < 3; a++) { v[a] += j[a] * e; for (let b = 0; b < 3; b++) m[a][b] += j[a] * j[b]; } } const s = solve(m, v); if (!s) return o; c = { x: c.x + s[0], y: c.y + s[1], r: c.r + s[2] }; } return c.r > 0.5 && c.r < 400 ? c : o;
}
function solve(m, v) { const a = m.map((r, i) => [...r, v[i]]); for (let i = 0; i < 3; i++) { let p = i; for (let j = i + 1; j < 3; j++) if (Math.abs(a[j][i]) > Math.abs(a[p][i])) p = j; if (Math.abs(a[p][i]) < 1e-9) return null; [a[i], a[p]] = [a[p], a[i]]; for (let j = 0; j < 3; j++) if (j !== i) { const f = a[j][i] / a[i][i]; for (let c = i; c < 4; c++) a[j][c] -= f * a[i][c]; } } return a.map((r, i) => r[3] / r[i]); }

/** Straight lines and arcs through the points, longest first: { x, y, nx, ny } or { x, y, r }, each with ends [[x, y], [x, y]], length and whole (a full circle). */
export function shapes(points, most = 90) {
  let seed = 7; const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, out = []; let left = points, tries = [];
  const cells = new Map(), cell = (x, y) => `${Math.floor(x / 3)},${Math.floor(y / 3)}`; for (const p of points) { const c = cell(p.x, p.y); if (!cells.has(c)) cells.set(c, []); cells.get(c).push(p); } const gone = new Set();
  const pick = (list) => list?.[Math.floor(random() * list.length)], beside = (p) => pick(cells.get(cell(p.x + (random() - 0.5) * 12, p.y + (random() - 0.5) * 12))); // two points of a small arc are found among neighbours only
  const more = (n) => { for (let i = 0; i < n; i++) { const p = pick(left), q = i % 3 ? beside(p) : pick(left); if (!q || gone.has(q)) continue; const d = Math.hypot(p.x - q.x, p.y - q.y); if (d < 0.8 || d > 30) continue;
    const ux = (q.x - p.x) / d, uy = (q.y - p.y) / d, a = Math.abs(ux * p.nx + uy * p.ny), b = Math.abs(ux * q.nx + uy * q.ny); if (a < 0.06 && b < 0.06) { if (d > 1.5) tries.push({ x: p.x, y: p.y, nx: -uy, ny: ux }); continue; }
    const cross = p.nx * q.ny - p.ny * q.nx; if (Math.abs(cross) < 0.05) { if (a > 0.995 && b > 0.995) tries.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, r: d / 2 }); continue; }
    const t = ((q.x - p.x) * q.ny - (q.y - p.y) * q.nx) / cross, x = p.x + t * p.nx, y = p.y + t * p.ny, r = Math.abs(t), other = Math.hypot(q.x - x, q.y - y); if (Math.abs(r - other) < 0.35 && r > 0.8 && r < 150) tries.push({ x, y, r: (r + other) / 2 }); } };
  while (out.length < most && left.length > 20) {
    tries = tries.slice(0, 1500); more(9000); const few = left.filter((_, i) => i % 3 === 0); for (const o of tries) { const s = run(o, few); o.v = s ? s.length - (o.r ? 0.6 : 0) : 0; } tries.sort((a, b) => b.v - a.v);
    let best = null; for (const o of tries.slice(0, 12)) { let c = o, s = null; for (let n = 0; n < 3; n++) { s = run(c, left); if (!s) break; const mine = left.filter((p) => on(c, p) && within(c, s, p)); if (mine.length < 8) { s = null; break; } c = refit(c, mine); } s = s && run(c, left); if (s && (!best || s.length - (c.r ? 0.6 : 0) > best.s.length - (best.c.r ? 0.6 : 0))) best = { c, s }; }
    if (!best || best.s.length < SHORT) break; const { c, s } = best, whole = Boolean(c.r) && s.length > 0.86 * TAU * c.r, end = (v) => (c.r ? [c.x + c.r * Math.cos(v / c.r), c.y + c.r * Math.sin(v / c.r)] : [c.x - c.ny * v, c.y + c.nx * v]);
    const mine = left.filter((p) => on(c, p) && within(c, s, p)); out.push({ ...c, length: s.length, whole, ends: [end(s.from), end(s.to)], strong: mine.map((p) => p.s).sort((a, b) => a - b)[mine.length >> 1] });
    for (const p of mine) gone.add(p); left = left.filter((p) => !gone.has(p)); tries = tries.filter((o) => o.v >= SHORT / 2 && o !== c);
  }
  return out;
}

const foot = (l, p) => { const d = (p[0] - l.x) * l.nx + (p[1] - l.y) * l.ny; return [p[0] - d * l.nx, p[1] - d * l.ny]; }, nearest = (all, p) => all.reduce((a, b) => (dist(b, p) < dist(a, p) ? b : a));
/** The point next to p where two shapes cross or touch, or null. */
function meet(a, b, p) {
  if (!a.r && !b.r) { const c = a.nx * b.ny - a.ny * b.nx; if (Math.abs(c) < 0.1) return null; const u = a.x * a.nx + a.y * a.ny, v = b.x * b.nx + b.y * b.ny; return [(u * b.ny - v * a.ny) / c, (v * a.nx - u * b.nx) / c]; }
  if (a.r && b.r) { const d = Math.hypot(b.x - a.x, b.y - a.y); if (d < 0.5) return null; const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d, t = (d * d + a.r * a.r - b.r * b.r) / (2 * d); if (Math.abs(t) > a.r - 0.3) return Math.abs(t) > a.r + 1 ? null : [a.x + ux * a.r * Math.sign(t), a.y + uy * a.r * Math.sign(t)]; const e = Math.sqrt(a.r * a.r - t * t), m = [a.x + ux * t, a.y + uy * t]; return nearest([[m[0] - uy * e, m[1] + ux * e], [m[0] + uy * e, m[1] - ux * e]], p); }
  const l = a.r ? b : a, c = a.r ? a : b, f = foot(l, [c.x, c.y]), d = dist(f, [c.x, c.y]); if (d > c.r + 0.5) return null; if (d > c.r - 0.3) return f; const e = Math.sqrt(c.r * c.r - d * d); return nearest([[f[0] - l.ny * e, f[1] + l.nx * e], [f[0] + l.ny * e, f[1] - l.nx * e]], p);
}
const REACH = 2.6; // mm between the end of a measured line and the corner it belongs to
const sidesOf = (half) => [{ x: half[0], y: 0, nx: 1, ny: 0 }, { x: -half[0], y: 0, nx: 1, ny: 0 }, { x: 0, y: half[1], nx: 0, ny: 1 }, { x: 0, y: -half[1], nx: 0, ny: 1 }];
/** How far along the shape a point lies, in mm; its own ends are at a and b. */
function where(s, p) { if (!s.r) return (p[1] - s.y) * s.nx - (p[0] - s.x) * s.ny; let v = turn(Math.atan2(p[1] - s.y, p[0] - s.x)) * s.r; const full = TAU * s.r, mid = (s.a + s.b) / 2; while (v - mid > full / 2) v -= full; while (mid - v > full / 2) v += full; return v; }
/** Finds the corners where the shapes meet each other or the outer edge: s.nodes = [{ p, v (where on s), to (the other shape) or rim }]. */
export function joints(all, half) {
  const lines = all.filter((s) => !s.whole), past = (s, v) => (v < s.a ? s.a - v : v > s.b ? v - s.b : 0), atEnd = (s, v) => Math.min(Math.abs(v - s.a), Math.abs(v - s.b)) < REACH;
  for (const s of lines) { s.a = 0; s.b = 0; if (s.r) { s.a = turn(Math.atan2(s.ends[0][1] - s.y, s.ends[0][0] - s.x)) * s.r; s.b = s.a + s.length; } else { s.a = where(s, s.ends[0]); s.b = where(s, s.ends[1]); } s.nodes = []; }
  lines.forEach((s, i) => {
    for (const t of lines.slice(i + 1)) { const spots = new Map(); for (const p of [...s.ends, ...t.ends]) { const m = meet(s, t, p); if (m) spots.set(m.map((v) => v.toFixed(1)).join(), m); } for (const m of spots.values()) { const u = where(s, m), v = where(t, m); if (past(s, u) > REACH || past(t, v) > REACH || (!atEnd(s, u) && !atEnd(t, v))) continue; s.nodes.push({ p: m, v: u, to: t }); t.nodes.push({ p: m, v, to: s }); } }
    for (const e of sidesOf(half)) for (const p of s.ends) if (Math.abs((p[0] - e.x) * e.nx + (p[1] - e.y) * e.ny) < 1.2) { const m = meet(s, e, p); if (m && dist(m, p) < REACH) s.nodes.push({ p: m, v: where(s, m), rim: true }); }
  });
  return all;
}
/** Without the pieces that lead nowhere, such as the dashes of a centre line: a line of the part goes on at both of its ends. */
export function connected(all, half) {
  let left = all; for (let n = -1; n !== left.length;) {
    n = left.length; const here = new Set(left), goesOn = (s, e) => { const v = e ? s.b : s.a, p = s.ends[e]; return s.nodes.some((m) => (m.rim || here.has(m.to)) && Math.abs(m.v - v) < REACH + 0.5) || left.some((t) => t !== s && !t.whole && t.ends.some((q) => dist(p, q) < 4 && !straight(s, t))) || toEdge(s, e, half) < 6; };
    left = left.filter((s) => s.whole || (goesOn(s, 0) && goesOn(s, 1)));
  }
  return left;
}
/** How far it is from an end of the shape straight ahead to the outer edge. */
function toEdge(s, e, half) { const p = s.ends[e], d = ahead(s, e); return Math.min(...sidesOf(half).map((q) => { const c = d[0] * q.nx + d[1] * q.ny, v = Math.abs(c) < 0.3 ? -1 : ((q.x - p[0]) * q.nx + (q.y - p[1]) * q.ny) / c; return v > 0 ? v : Infinity; })); }
const ahead = (s, e) => { const p = s.ends[e], u = s.r ? [-(p[1] - s.y) / s.r, (p[0] - s.x) / s.r] : [-s.ny, s.nx]; return e ? u : u.map((v) => -v); };
const straight = (s, t) => !s.r && !t.r && Math.abs(s.nx * t.nx + s.ny * t.ny) > 0.995 && Math.abs((t.x - s.x) * s.nx + (t.y - s.y) * s.ny) < 0.3; // two dashes of one line
/** Joins the lines of the part into outlines: [{ closed, points: [{ x, y, bulge }] }]. An open one starts and ends on the outer edge. Lines may run on past their corner; a short piece that was not found is bridged. */
export function assemble(lines, half) {
  const out = lines.filter((s) => s.whole).map(({ x, y, r }) => ({ closed: true, points: [[r, 0], [0, r], [-r, 0], [0, -r]].map(([u, v]) => ({ x: x + u, y: y + v, bulge: Math.tan(Math.PI / 8) })) })), open = lines.filter((s) => !s.whole), joint = new Map(open.map((s) => [s, [null, null]]));
  const end = (s, v) => (Math.abs(v - s.a) < Math.abs(v - s.b) ? 0 : 1), off = (s, v) => Math.min(Math.abs(v - s.a), Math.abs(v - s.b)), free = (s, e) => !joint.get(s)[e], set = (s, e, x) => { joint.get(s)[e] = x; };
  const pairs = []; for (const s of open) for (const m of s.nodes) if (m.to && joint.has(m.to) && open.indexOf(m.to) > open.indexOf(s)) { const w = where(m.to, m.p); pairs.push({ s, t: m.to, e: end(s, m.v), f: end(m.to, w), p: m.p, cost: off(s, m.v) + off(m.to, w) }); }
  for (const { s, t, e, f, p } of pairs.sort((a, b) => a.cost - b.cost)) if (free(s, e) && free(t, f)) { set(s, e, { to: t, end: f, p }); set(t, f, { to: s, end: e, p }); }
  const loose = () => open.flatMap((s) => [0, 1].filter((e) => free(s, e)).map((e) => ({ s, e, p: s.ends[e] })));
  for (const { s, e } of loose()) { const m = s.nodes.find((n) => n.rim && end(s, n.v) === e); if (m) set(s, e, { rim: true, p: m.p }); }
  const gaps = loose(), near = gaps.flatMap((a, i) => gaps.slice(i + 1).filter((b) => b.s !== a.s).map((b) => ({ a, b, d: dist(a.p, b.p) }))).filter((g) => g.d < 6).sort((x, y) => x.d - y.d);
  for (const { a, b } of near) if (free(a.s, a.e) && free(b.s, b.e)) { set(a.s, a.e, { to: b.s, end: b.e, p: a.p }); set(b.s, b.e, { to: a.s, end: a.e, p: b.p }); }
  for (const { s, e, p } of loose()) { // on straight ahead to the outer edge
    const v = toEdge(s, e, half), d = ahead(s, e); if (v < 6) set(s, e, { rim: true, p, on: [p[0] + d[0] * v, p[1] + d[1] * v] });
  }
  const left = new Set(open), walk = (s, e) => { // from end e of s to its other end and on
    const points = [], start = s, first = joint.get(s)[e]; if (first?.on) points.push({ x: first.on[0], y: first.on[1], bulge: 0 });
    for (let from = first?.p ?? s.ends[e]; ;) {
      left.delete(s); const next = joint.get(s)[1 - e], to = next?.p ?? s.ends[1 - e]; points.push({ x: from[0], y: from[1], bulge: s.r ? Math.tan((where(s, to) - where(s, from)) / s.r / 4) : 0 });
      const stop = !next?.to || !left.has(next.to), there = next?.to ? joint.get(next.to)[next.end].p : to; if (dist(there, to) > 0.05) points.push({ x: to[0], y: to[1], bulge: 0 });
      if (stop) { if (next?.to === start) return { closed: true, points }; points.push({ x: to[0], y: to[1], bulge: 0 }); if (next?.on) points.push({ x: next.on[0], y: next.on[1], bulge: 0 }); return { closed: false, whole: Boolean(first?.rim && next?.rim), points }; }
      s = next.to; e = next.end; from = there;
    }
  };
  for (const s of open) for (const e of [0, 1]) if (left.has(s) && !joint.get(s)[e]?.to) out.push(walk(s, e));
  for (const s of open) if (left.has(s)) out.push(walk(s, 0));
  return out;
}
/** Everything together: { strong, shapes }. Lines drawn much thinner than the outer edge of the part (dimensions, leaders) do not count. */
export function trace(picture, half) {
  const all = ridges(picture), rim = all.filter((p) => (Math.abs(Math.abs(p.x) - half[0]) < 0.25 && Math.abs(p.y) < half[1] && Math.abs(p.nx) > 0.97) || (Math.abs(Math.abs(p.y) - half[1]) < 0.25 && Math.abs(p.x) < half[0] && Math.abs(p.ny) > 0.97)).map((p) => p.s).sort((a, b) => a - b), strong = rim[rim.length >> 1] ?? 0;
  const points = all.filter((p) => p.s > 0.5 * strong && Math.abs(p.x) < half[0] - 0.3 && Math.abs(p.y) < half[1] - 0.3);
  const found = connected(joints(shapes(points).filter((s) => !(s.r < 1.2)), half), half), here = new Set(found); for (const s of found) if (s.nodes) s.nodes = s.nodes.filter((m) => m.rim || here.has(m.to));
  return { strong, shapes: found };
}

const mm = (v) => String(Math.round(v * 10) / 10 || 0), at = ([x, y]) => `(${mm(x)}, ${mm(y)})`;
/** What was measured, one line of words for each shape. */
export function inWords({ shapes: all, strong }) {
  const id = new Map(all.map((s, i) => [s, i + 1]));
  return all.map((s) => {
    const n = `#${id.get(s)}`, dark = `dark ${(s.strong / strong).toFixed(1)}`; if (s.whole) return `${n} circle centre ${at([s.x, s.y])} R${mm(s.r)}, ${dark}`;
    const meets = []; for (const m of [...s.nodes].sort((a, b) => a.v - b.v)) if (!meets.some((o) => o.to === m.to && Math.abs(o.v - m.v) < 0.5)) meets.push(m);
    const corners = meets.length ? `; meets ${meets.map((m) => `${m.rim ? 'outer edge' : `#${id.get(m.to)}`} at ${at(m.p)}`).join(', ')}` : ''; if (!s.r) return `${n} line ${at(s.ends[0])} to ${at(s.ends[1])}, ${dark}${corners}`;
    const a = (s.a + s.b) / 2 / s.r; return `${n} arc ${at(s.ends[0])} counter-clockwise through ${at([s.x + s.r * Math.cos(a), s.y + s.r * Math.sin(a)])} to ${at(s.ends[1])}, centre ${at([s.x, s.y])} R${mm(s.r)}, ${dark}${corners}`;
  });
}
/** An outline in words: its corners, and for every arc the bulge, radius and centre. */
export const outlineInWords = ({ closed, whole, points }) => `${closed ? 'closed' : whole ? 'from outer edge to outer edge' : 'a stretch whose ends were not found'}: ${points.map((p, i) => { const q = points[(i + 1) % points.length], d = dist([p.x, p.y], [q.x, q.y]), r = p.bulge ? (d * (1 + p.bulge ** 2)) / (4 * Math.abs(p.bulge)) : 0; return `${at([p.x, p.y])}${p.bulge ? ` bulge ${p.bulge.toFixed(4)} [R${mm(r)}]` : ''}`; }).join(' ')}`;
/** The shapes in colour with their numbers, as SVG elements. X, Y: from mm to pixels. */
export function numbered(all, X, Y) {
  const colours = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#008080', '#9a6324', '#d0009a'], lines = [], labels = [];
  all.forEach((s, i) => {
    const c = colours[i % 8], N = 24, start = s.whole ? 0 : Math.atan2(s.ends[0][1] - s.y, s.ends[0][0] - s.x), points = s.r ? Array.from({ length: N + 1 }, (_, q) => { const a = start + ((s.length / s.r) * q) / N; return [s.x + s.r * Math.cos(a), s.y + s.r * Math.sin(a)]; }) : s.ends;
    const [x, y] = s.r ? points[N / 2] : [0, 1].map((d) => 0.55 * s.ends[0][d] + 0.45 * s.ends[1][d]), n = String(i + 1), w = 12 + 10 * n.length;
    lines.push(`<path d="M${points.map(([u, v]) => `${X(u).toFixed(1)} ${Y(v).toFixed(1)}`).join('L')}" fill="none" stroke="${c}" stroke-width="3" opacity=".75"/>`);
    labels.push(`<rect x="${X(x) - w / 2}" y="${Y(y) - 10}" width="${w}" height="20" rx="4" fill="#fff" stroke="${c}"/><text x="${X(x)}" y="${Y(y) + 6}" text-anchor="middle" fill="${c}" font-weight="bold">${n}</text>`);
  });
  return lines.join('') + labels.join('');
}
