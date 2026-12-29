// Milling programs for a part opened from a STEP file. There is no list of pockets and holes to follow, only the finished shape, so the paths come from the shape itself:
// at every depth the tool may go wherever its edge stays clear of all that stands higher, and it goes there only while the simulated stock still has something to remove.
import { Stock, heightsOf, layDown, placed, profile, triangles } from '../public/cutsim.js';
import { BELOW, CODE, CUT, GRIP, LEAVE, NEAR, SAFE, SIDE, TOP, cutter, num, stick } from './cam.js';

const ENDS = [80, 63, 50, 40, 32, 25, 20, 16, 12, 10, 8, 6, 5, 4, 3, 2], BALLS = [16, 12, 10, 8, 6, 4, 3, 2], CLEAR = 5, EPS = 0.002, TAN59 = Math.tan((59 * Math.PI) / 180);
const deepest = (d) => (d >= 20 ? 6 : 8) * d; // how deep a cutter with its holder can work

/** The finished part as triangles, in the coordinates of one program: X0 Y0 = its middle, Z0 = its upper side. */
export class Shape {
  constructor(points, ids, height, turned) {
    const n = points.length / 9; this.H = height; this.n = n; this.p = new Float64Array(points.length); this.nz = new Float64Array(n); this.lo = new Float64Array(n); this.hi = new Float64Array(n);
    for (let i = 0; i < points.length; i += 3) { this.p[i] = turned ? -points[i] : points[i]; this.p[i + 1] = points[i + 1]; this.p[i + 2] = turned ? -points[i + 2] : points[i + 2] - height; }
    const { p } = this;
    for (let t = 0, k = 0; t < n; t++, k += 9) {
      const ux = p[k + 3] - p[k], uy = p[k + 4] - p[k + 1], uz = p[k + 5] - p[k + 2], vx = p[k + 6] - p[k], vy = p[k + 7] - p[k + 1], vz = p[k + 8] - p[k + 2], x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      this.nz[t] = z / (Math.hypot(x, y, z) || 1); this.lo[t] = Math.min(p[k + 2], p[k + 5], p[k + 8]); this.hi[t] = Math.max(p[k + 2], p[k + 5], p[k + 8]);
    }
    // the outline of what stands above a level is made of these edges and of the cut through the triangles at that level
    const seen = new Map(), rim = []; for (let t = 0; t < n; t++) for (let e = 0; e < 3; e++) { const a = ids[t * 3 + e], b = ids[t * 3 + ((e + 1) % 3)], key = a < b ? a * 4194304 + b : b * 4194304 + a, o = seen.get(key); if (o === undefined) seen.set(key, t * 3 + e); else { seen.set(key, -1); if (o < 0 || !((this.nz[t] > 1e-6 && this.nz[(o / 3) | 0] > 1e-6) || (this.nz[t] < -1e-6 && this.nz[(o / 3) | 0] < -1e-6))) rim.push(t * 3 + e); } }
    for (const o of seen.values()) if (o >= 0) rim.push(o);
    this.rim = rim; this.bins();
  }
  bins() { // upward triangles by place, for asking the height at a point
    const { p, n } = this; let x = 1, y = 1; for (let i = 0; i < p.length; i += 3) { x = Math.max(x, Math.abs(p[i])); y = Math.max(y, Math.abs(p[i + 1])); }
    this.bin = Math.max(1, Math.sqrt((4 * x * y) / 40_000)); this.bx = -x - 0.01; this.by = -y - 0.01; this.bw = Math.ceil((2 * x + 0.02) / this.bin); this.bh = Math.ceil((2 * y + 0.02) / this.bin); this.at = Array.from({ length: this.bw * this.bh }, () => []); this.asked = new Int32Array(n); this.ask = 0;
    for (let t = 0, k = 0; t < n; t++, k += 9) {
      if (this.nz[t] <= 1e-6) continue; const c = (v, o, m) => Math.min(m - 1, Math.max(0, Math.floor((v - o) / this.bin)));
      const i0 = c(Math.min(p[k], p[k + 3], p[k + 6]), this.bx, this.bw), i1 = c(Math.max(p[k], p[k + 3], p[k + 6]), this.bx, this.bw), j0 = c(Math.min(p[k + 1], p[k + 4], p[k + 7]), this.by, this.bh), j1 = c(Math.max(p[k + 1], p[k + 4], p[k + 7]), this.by, this.bh);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.at[j * this.bw + i].push(t);
    }
  }
  /** How low the tip of a ball end mill can go at x, y without touching the part. r = 0: the height of the part itself. */
  drop(x, y, r) {
    const { p, bin, bw, bh } = this; let best = -Infinity; this.ask++;
    const i0 = Math.max(0, Math.floor((x - r - this.bx) / bin)), i1 = Math.min(bw - 1, Math.floor((x + r - this.bx) / bin)), j0 = Math.max(0, Math.floor((y - r - this.by) / bin)), j1 = Math.min(bh - 1, Math.floor((y + r - this.by) / bin));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) for (const t of this.at[j * bw + i]) {
      if (this.asked[t] === this.ask || this.hi[t] <= best) continue; this.asked[t] = this.ask; const k = t * 9;
      const ax = p[k], ay = p[k + 1], az = p[k + 2], bx = p[k + 3], by = p[k + 4], bz = p[k + 5], cx = p[k + 6], cy = p[k + 7], cz = p[k + 8];
      const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const area = nz, l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const qx = x - r * nx, qy = y - r * ny, s = ((qx - ax) * vy - (qy - ay) * vx) / area, w = (ux * (qy - ay) - uy * (qx - ax)) / area;
      if (s >= -1e-7 && w >= -1e-7 && s + w <= 1 + 1e-7) { const z = az + s * uz + w * vz + r * nz - r; if (z > best) best = z; continue; } // on the face: nothing of this triangle is higher
      if (!r) continue;
      for (let e = 0; e < 3; e++) {
        const o = k + e * 3, q = k + ((e + 1) % 3) * 3, dx = p[q] - p[o], dy = p[q + 1] - p[o + 1], dz = p[q + 2] - p[o + 2], px = x - p[o], py = y - p[o + 1], d2 = px * px + py * py;
        if (d2 <= r * r) { const z = p[o + 2] + Math.sqrt(r * r - d2) - r; if (z > best) best = z; }
        const len = Math.hypot(dx, dy); if (len < 1e-9) continue; const off = (px * dy - py * dx) / len; if (Math.abs(off) >= r) continue;
        const along = (px * dx + py * dy) / len, rr = Math.sqrt(r * r - off * off), m = dz / len, h = Math.sqrt(1 + m * m), touch = along + (rr * m) / h; if (touch < 0 || touch > len) continue;
        const z = p[o + 2] + m * along + rr * h - r; if (z > best) best = z;
      }
    }
    return best;
  }
}

/** Distances to everything that stands above a level, on a grid that reaches beyond the stock. */
export class Plan {
  constructor(shape, sim, pad, fixture) {
    this.shape = shape; this.sim = sim; this.c = sim.cell; this.m = Math.ceil(pad / this.c) + 3; this.nx = sim.nx + 2 * this.m; this.ny = sim.ny + 2 * this.m; this.x0 = sim.x0 - this.m * this.c; this.y0 = sim.y0 - this.m * this.c; this.fixture = fixture; this.cache = new Map();
    const { nx, ny, x0, y0, c } = this, { p, n, nz } = shape; this.target = new Float32Array(nx * ny).fill(-Infinity); this.slope = new Float32Array(nx * ny).fill(1);
    for (let t = 0, k = 0; t < n; t++, k += 9) {
      if (nz[t] <= 1e-6) continue; const ax = p[k], ay = p[k + 1], az = p[k + 2], bx = p[k + 3], by = p[k + 4], bz = p[k + 5], cx = p[k + 6], cy = p[k + 7], cz = p[k + 8], det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(det) < 1e-9) continue;
      const i0 = Math.ceil((Math.min(ax, bx, cx) - x0) / c), i1 = Math.floor((Math.max(ax, bx, cx) - x0) / c), j0 = Math.ceil((Math.min(ay, by, cy) - y0) / c), j1 = Math.floor((Math.max(ay, by, cy) - y0) / c);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = x0 + i * c, y = y0 + j * c, u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, w = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det; if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue; const q = j * nx + i, z = u * az + w * bz + (1 - u - w) * cz; if (z > this.target[q]) { this.target[q] = z; this.slope[q] = nz[t]; } }
    }
    this.keep = Float32Array.from(this.target); // the target with the drilled holes closed: no end mill goes in there
  }
  close(h) { const { nx, x0, y0, c } = this, r = h.d / 2 + 0.02; for (let j = Math.ceil((h.y - r - y0) / c); j <= (h.y + r - y0) / c; j++) for (let i = Math.ceil((h.x - r - x0) / c); i <= (h.x + r - x0) / c; i++) if (Math.hypot(x0 + i * c - h.x, y0 + j * c - h.y) <= r) this.keep[j * nx + i] = Math.max(this.keep[j * nx + i], h.z1); }
  /** The stock on this grid; beyond it there is air. */
  stockAt() { const { nx, m, sim } = this, out = new Float32Array(nx * this.ny).fill(-Infinity); for (let j = 0; j < sim.ny; j++) for (let i = 0; i < sim.nx; i++) { const h = sim.h[j * sim.nx + i]; if (h > sim.stock.bottom + 1e-3) out[(j + m) * nx + i + m] = h; } return out; }
  level(z) {
    const key = Math.round(z * 1000), old = this.cache.get(key); if (old) { this.cache.delete(key); this.cache.set(key, old); return old; }
    const { nx, ny, x0, y0, c, shape: { p, n, lo, hi, nz, rim }, keep } = this, cut = z + EPS, segs = [], steep = [], put = (a, b, d, e, s) => { segs.push(a, b, d, e); steep.push(s); };
    for (const e of rim) { const a = ((e / 3) | 0) * 9 + (e % 3) * 3, b = ((e / 3) | 0) * 9 + ((e + 1) % 3) * 3, za = p[a + 2], zb = p[b + 2]; if (za <= cut && zb <= cut) continue; if (za > cut && zb > cut) put(p[a], p[a + 1], p[b], p[b + 1], 0); else { const s = (cut - za) / (zb - za), x = p[a] + s * (p[b] - p[a]), y = p[a + 1] + s * (p[b + 1] - p[a + 1]); if (za > cut) put(p[a], p[a + 1], x, y, 0); else put(x, y, p[b], p[b + 1], 0); } }
    for (let t = 0; t < n; t++) { if (lo[t] > cut || hi[t] <= cut) continue; const q = []; for (let e = 0; e < 3; e++) { const a = t * 9 + e * 3, b = t * 9 + ((e + 1) % 3) * 3, za = p[a + 2], zb = p[b + 2]; if (za > cut === zb > cut) continue; const s = (cut - za) / (zb - za); q.push(p[a] + s * (p[b] - p[a]), p[a + 1] + s * (p[b + 1] - p[a + 1])); } if (q.length === 4) put(q[0], q[1], q[2], q[3], nz[t]); }
    for (const f of this.fixture) if (f.top > z) for (let i = 0; i < 4; i++) put(...f.box[i], ...f.box[(i + 1) % 4], 0);
    const S = Float64Array.from(segs), N = new Int32Array(nx * ny).fill(-1), D = new Float32Array(nx * ny).fill(1e9);
    for (let k = 0; k < D.length; k++) if (keep[k] > cut) D[k] = -1; for (const f of this.fixture) if (f.top > z) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = x0 + i * c, y = y0 + j * c; if (x >= f.box[0][0] && x <= f.box[2][0] && y >= f.box[0][1] && y <= f.box[2][1]) D[j * nx + i] = -1; }
    for (let i = 0; i < nx; i++) D[i] = D[(ny - 1) * nx + i] = -1; for (let j = 0; j < ny; j++) D[j * nx] = D[j * nx + nx - 1] = -1; // the world ends here
    const dist = (s, x, y) => { const k = s * 4, ax = S[k], ay = S[k + 1], dx = S[k + 2] - ax, dy = S[k + 3] - ay, l2 = dx * dx + dy * dy; let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; const ex = x - ax - t * dx, ey = y - ay - t * dy; return Math.sqrt(ex * ex + ey * ey); };
    const test = (q, i, j, s) => { if (s < 0 || N[q] === s || D[q] < 0) return; const d = dist(s, x0 + i * c, y0 + j * c); if (d < D[q]) { D[q] = d; N[q] = s; } };
    const head = new Int32Array(nx * ny).fill(-1), chain = []; for (let s = 0, k = 0; k < S.length; s++, k += 4) { let was = -1; const m = Math.max(1, Math.ceil(Math.hypot(S[k + 2] - S[k], S[k + 3] - S[k + 1]) / c)); for (let w = 0; w <= m; w++) { const i = Math.floor((S[k] + ((S[k + 2] - S[k]) * w) / m - x0) / c), j = Math.floor((S[k + 1] + ((S[k + 3] - S[k + 1]) * w) / m - y0) / c); if (i < 1 || j < 1 || i > nx - 3 || j > ny - 3) continue; const q = j * nx + i; if (q !== was) { chain.push(s, head[q]); head[q] = chain.length / 2 - 1; was = q; } test(q, i, j, s); test(q + 1, i + 1, j, s); test(q + nx, i, j + 1, s); test(q + nx + 1, i + 1, j + 1, s); } }
    for (let round = 0; round < 2; round++) {
      for (let j = 1; j < ny - 1; j++) { for (let i = 1, q = j * nx + 1; i < nx - 1; i++, q++) if (D[q] >= 0) { test(q, i, j, N[q - 1]); test(q, i, j, N[q - nx - 1]); test(q, i, j, N[q - nx]); test(q, i, j, N[q - nx + 1]); } for (let i = nx - 2, q = j * nx + i; i > 0; i--, q--) if (D[q] >= 0) test(q, i, j, N[q + 1]); }
      for (let j = ny - 2; j > 0; j--) { for (let i = nx - 2, q = j * nx + i; i > 0; i--, q--) if (D[q] >= 0) { test(q, i, j, N[q + 1]); test(q, i, j, N[q + nx + 1]); test(q, i, j, N[q + nx]); test(q, i, j, N[q + nx - 1]); } for (let i = 1, q = j * nx + 1; i < nx - 1; i++, q++) if (D[q] >= 0) test(q, i, j, N[q - 1]); }
    }
    const f = new Level(this, z, S, steep, N, D, head, Int32Array.from(chain)); this.cache.set(key, f); if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value); return f;
  }
  /** Distance from every node to the nearest marked one. */
  far(mark) {
    const { nx, ny, c } = this, f = new Float64Array(nx * ny), n = Math.max(nx, ny), v = new Int32Array(n), z = new Float64Array(n + 1), g = new Float64Array(n); for (let k = 0; k < f.length; k++) f[k] = mark[k] ? 0 : 1e12;
    const line = (o, step, len) => { for (let i = 0; i < len; i++) g[i] = f[o + i * step]; let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity; for (let q = 1; q < len; q++) { let s = (g[q] + q * q - g[v[k]] - v[k] * v[k]) / (2 * (q - v[k])); while (s <= z[k]) { k--; s = (g[q] + q * q - g[v[k]] - v[k] * v[k]) / (2 * (q - v[k])); } v[++k] = q; z[k] = s; z[k + 1] = Infinity; } k = 0; for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; f[o + q * step] = (q - v[k]) ** 2 + g[v[k]]; } };
    for (let i = 0; i < nx; i++) line(i, nx, ny); for (let j = 0; j < ny; j++) line(j * nx, 1, nx);
    const out = new Float32Array(nx * ny); for (let k = 0; k < f.length; k++) out[k] = Math.sqrt(f[k]) * c; return out;
  }
  read(field, x, y) { const { nx, ny, x0, y0, c } = this, u = Math.min(nx - 1.001, Math.max(0, (x - x0) / c)), v = Math.min(ny - 1.001, Math.max(0, (y - y0) / c)), i = u | 0, j = v | 0, a = u - i, b = v - j, q = j * nx + i; return (1 - b) * ((1 - a) * field[q] + a * field[q + 1]) + b * ((1 - a) * field[q + nx] + a * field[q + nx + 1]); }
}

class Level {
  constructor(plan, z, S, steep, N, D, head, chain) { Object.assign(this, { plan, z, S, steep, N, D, head, chain }); let max = 0; for (const d of D) if (d < 1e8 && d > max) max = d; this.max = max; }
  /** The exact distance at any point and the direction away from what is nearest. */
  exact(x, y) {
    const { nx, ny, x0, y0, c } = this.plan, { S, N, head, chain } = this; let d = 1e9, gx = 0, gy = 0, near = -1;
    const test = (s) => { const k = s * 4, ax = S[k], ay = S[k + 1], dx = S[k + 2] - ax, dy = S[k + 3] - ay, l2 = dx * dx + dy * dy; let t = l2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; const ex = x - ax - t * dx, ey = y - ay - t * dy, r = Math.sqrt(ex * ex + ey * ey); if (r < d) { d = r; gx = ex / (r || 1); gy = ey / (r || 1); near = s; } };
    const i = Math.floor((x - x0) / c), j = Math.floor((y - y0) / c); for (let b = -1; b <= 2; b++) for (let a = -1; a <= 2; a++) if (i + a >= 0 && j + b >= 0 && i + a < nx && j + b < ny) { const s = N[(j + b) * nx + i + a]; if (s >= 0 && s !== near) test(s); }
    for (let turn = 0, was = -1; turn < 3 && near >= 0 && near !== was; turn++) { was = near; const u = Math.floor((x - gx * d - x0) / c), v = Math.floor((y - gy * d - y0) / c); for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (u + a >= 0 && v + b >= 0 && u + a < nx && v + b < ny) for (let e = head[(v + b) * nx + u + a]; e >= 0; e = chain[e * 2 + 1]) test(chain[e * 2]); } // short edges close to the point touched may be nearer than those the grid knows
    return { d, gx, gy, near };
  }
  /** Lines at distance v from the part, with the free side on the left: that is climb milling. */
  lines(v) {
    const { plan, D } = this, { nx, ny, x0, y0, c } = plan, next = new Map(), at = new Map();
    const cross = (q, step) => { const id = q * 2 + (step === 1 ? 0 : 1); if (!at.has(id)) { const t = (v - D[q]) / (D[q + step] - D[q]), i = q % nx, j = (q / nx) | 0; at.set(id, this.pull({ x: x0 + (i + (step === 1 ? t : 0)) * c, y: y0 + (j + (step === 1 ? 0 : t)) * c }, v)); } return id; };
    for (let j = 0; j < ny - 1; j++) for (let i = 0, q = j * nx; i < nx - 1; i++, q++) {
      const a = D[q] > v, b = D[q + 1] > v, e = D[q + nx + 1] > v, f = D[q + nx] > v, code = a | (b << 1) | (e << 2) | (f << 3); if (!code || code === 15) continue;
      const s = () => cross(q, 1), r = () => cross(q + 1, nx), n = () => cross(q + nx, 1), w = () => cross(q, nx), add = (from, to) => next.set(from, to);
      if (code === 1) add(s(), w()); else if (code === 2) add(r(), s()); else if (code === 3) add(r(), w()); else if (code === 4) add(n(), r()); else if (code === 6) add(n(), s()); else if (code === 7) add(n(), w()); else if (code === 8) add(w(), n()); else if (code === 9) add(s(), n()); else if (code === 11) add(r(), n()); else if (code === 12) add(w(), r()); else if (code === 13) add(s(), r()); else if (code === 14) add(w(), s()); else if (code === 5) { add(s(), w()); add(n(), r()); } else { add(r(), s()); add(w(), n()); }
    }
    const out = []; for (const start of [...next.keys()]) { if (!next.has(start)) continue; const ids = []; let k = start; do { ids.push(k); const n = next.get(k); next.delete(k); k = n; } while (k !== undefined && next.has(k)); if (k === start && ids.length > 2) out.push(this.fine(ids.map((i) => at.get(i)), v)); }
    return out;
  }
  pull(p, v) { for (let k = 0; k < 8; k++) { const e = this.exact(p.x, p.y), m = v - e.d; if (Math.abs(m) < 5e-4 || Math.abs(m) > this.plan.c * 1.5) break; p = { x: p.x + e.gx * m, y: p.y + e.gy * m }; } return p; }
  fine(pts, v) { // closer points where a straight line would leave the path
    const out = [], split = (a, b, n) => { const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, e = this.exact(m.x, m.y).d - v; if (n && Math.abs(e) > 0.003 && Math.hypot(a.x - b.x, a.y - b.y) > 0.02) { const q = this.pull(m, v); if (Math.hypot(q.x - m.x, q.y - m.y) > 1e-3) { split(a, q, n - 1); split(q, b, n - 1); return; } } out.push(b); };
    for (let i = 0; i < pts.length; i++) split(pts[i], pts[(i + 1) % pts.length], 6); return out;
  }
}

/** Fewer, longer moves within a tolerance: straight lines and, on flat paths, arcs. */
function compact(pts, tol = 0.004) {
  const out = [], flat = pts.every((p) => p.z === pts[0].z), arc = (i, j) => { // through the first, middle and last of the points
    const a = pts[i], m = pts[(i + j) >> 1], b = pts[j], d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y)); if (Math.abs(d) < 1e-6) return null;
    const A = a.x * a.x + a.y * a.y, M = m.x * m.x + m.y * m.y, B = b.x * b.x + b.y * b.y, cx = (A * (m.y - b.y) + M * (b.y - a.y) + B * (a.y - m.y)) / d, cy = (A * (b.x - m.x) + M * (a.x - b.x) + B * (m.x - a.x)) / d, r = Math.hypot(a.x - cx, a.y - cy); if (r > 500 || r < 0.2) return null;
    let turn = 0; for (let k = i; k < j; k++) { const p = pts[k], q = pts[k + 1], w = Math.atan2((p.x - cx) * (q.y - cy) - (p.y - cy) * (q.x - cx), (p.x - cx) * (q.x - cx) + (p.y - cy) * (q.y - cy)); if (turn && Math.sign(w) !== Math.sign(turn)) return null; turn += w; if (Math.abs(Math.hypot(q.x - cx, q.y - cy) - r) > tol || Math.abs(w) * r > 12 * tol + 2 * Math.sqrt(2 * tol * r) + 0.4) return null; const mid = Math.hypot((p.x + q.x) / 2 - cx, (p.y + q.y) / 2 - cy); if (r - mid > 1.6 * tol) return null; } return Math.abs(turn) < 5.5 ? { cx, cy, ccw: turn > 0 } : null;
  };
  const line = (i, j) => { const p = pts[i], q = pts[j], vx = q.x - p.x, vy = q.y - p.y, vz = q.z - p.z, l2 = vx * vx + vy * vy + vz * vz; if (l2 < 1e-12) return false; for (let k = i + 1; k < j; k++) { const wx = pts[k].x - p.x, wy = pts[k].y - p.y, wz = pts[k].z - p.z, s = (wx * vx + wy * vy + wz * vz) / l2; if (s < -1e-6 || s > 1 + 1e-6 || Math.hypot(wx - s * vx, wy - s * vy, wz - s * vz) > tol) return false; } return true; };
  const longest = (i, ok) => { let good = i + 1, step = 1; while (good + step < pts.length && step < 4096) { if (ok(i, good + step)) { good += step; step *= 2; } else if (step > 1) step = Math.max(1, step >> 2); else break; } return good; };
  for (let i = 0; i < pts.length - 1;) { const j = longest(i, line); let to = j, a = null; if (flat && i + 3 < pts.length) { let k = i + 3; const first = arc(i, k); if (first) { k = longest(i, (s, e) => e < s + 4 || !!arc(s, e)); if (k > j + 1) { a = arc(i, k); if (a) to = k; } } } out.push({ ...pts[to], ...(a ?? {}) }); i = to; }
  return out;
}

/** One clamping: what the simulated stock still has to lose compared with the shape is cut away, large tools first. */
function clamping({ shape, sim, spec, holes, side, number, vise, done, up, turned = side === 2, note }) {
  const { L, W, H, material } = spec, cut = CUT[material], ops = [], tools = [], warnings = [], cones = [], bottom = side > 1 ? -H : -(H + BELOW), at = { x: null, y: null, z: null, f: null, g: null };
  const jaws = vise ? [[[-L / 2 - 200, W / 2 + 0.01], [L / 2 + 200, W / 2 + 0.01], [L / 2 + 200, W / 2 + 200], [-L / 2 - 200, W / 2 + 200]], [[-L / 2 - 200, -W / 2 - 200], [L / 2 + 200, -W / 2 - 200], [L / 2 + 200, -W / 2 - 0.01], [-L / 2 - 200, -W / 2 - 0.01]]].map((box) => ({ box, top: vise.top + 1.5 })) : [];
  let lines = [], tool = null;
  const pick = (type, d) => { let t = tools.find((x) => x.type === type && x.d === d); if (!t) tools.push(t = cutter(type, d, cut)); return t; };
  // --- writing moves, and making them in the simulated stock at the same time ---
  const feedTo = (p) => { const b = { x: p.x ?? at.x, y: p.y ?? at.y, z: p.z ?? at.z }; if (at.x !== null && b.z < sim.stock.top) sim.cut(tool, { x: at.x, y: at.y, z: at.z }, b); tool.reach = Math.max(tool.reach, -b.z); };
  function move(g, p, f, centre) {
    let s = ''; for (const a of ['x', 'y', 'z']) if (p[a] !== undefined && (centre && a !== 'z' ? true : num(p[a]) !== (at[a] === null ? null : num(at[a])))) s += ` ${a.toUpperCase()}${num(p[a])}`; if (!s) return;
    if (centre) { s += ` I${num(centre.cx - at.x)} J${num(centre.cy - at.y)}`; const r = Math.hypot(at.x - centre.cx, at.y - centre.cy), a0 = Math.atan2(at.y - centre.cy, at.x - centre.cx); let w = Math.atan2(p.y - centre.cy, p.x - centre.cx) - a0; if (centre.ccw) while (w <= 1e-7) w += 2 * Math.PI; else while (w >= -1e-7) w -= 2 * Math.PI; const n = Math.max(2, Math.ceil(Math.abs(w) / Math.min(0.35, 2 * Math.acos(Math.max(0, 1 - 0.01 / Math.max(r, 0.011)))))); for (let i = 1; i <= n; i++) { const q = i === n ? { x: p.x, y: p.y } : { x: centre.cx + r * Math.cos(a0 + (w * i) / n), y: centre.cy + r * Math.sin(a0 + (w * i) / n) }; feedTo(q); at.x = q.x; at.y = q.y; } } else feedTo(p);
    if (g && f !== at.f) { s += ` F${Math.round(f)}`; at.f = f; } lines.push(at.g === g && !centre ? s.trim() : `G${g}${s}`); at.g = g; for (const a of ['x', 'y', 'z']) if (p[a] !== undefined) at[a] = p[a];
  }
  const rapid = (p) => move(0, p), line = (p, f) => move(1, { x: p.x, y: p.y, z: p.z }, f), follow = (pts, f, tol) => { for (const p of compact([{ x: at.x, y: at.y, z: at.z }, ...pts], tol)) if (p.cx === undefined) line(p, f); else move(p.ccw ? 3 : 2, { x: p.x, y: p.y }, f, p); };
  const stockUnder = (x, y, r) => { const { cell, nx, ny } = sim, q = r + cell; let h = -Infinity; for (let j = Math.max(0, Math.ceil((y - q - sim.y0) / cell)), j1 = Math.min(ny - 1, (y + q - sim.y0) / cell); j <= j1; j++) for (let i = Math.max(0, Math.ceil((x - q - sim.x0) / cell)), i1 = Math.min(nx - 1, (x + q - sim.x0) / cell); i <= i1; i++) if (sim.h[j * nx + i] > h && Math.hypot(sim.x0 + i * cell - x, sim.y0 + j * cell - y) <= q) h = sim.h[j * nx + i]; return h > sim.stock.bottom + 1e-3 ? h : -Infinity; };
  /** One operation: kept only when it takes something off. */
  function op(t, name, run) { const from = sim.removed; lines = []; tool = t; Object.assign(at, { x: null, y: null, z: SAFE, f: null, g: null }); run(); if (!lines.length) return 0; if (at.z !== SAFE) rapid({ z: SAFE }); ops.push({ t, name, lines }); return sim.removed - from; }

  // --- facing ---
  const wide = sim.stock.width, far = sim.stock.length / 2, face = pick('face', Math.min(L, W) > 250 ? 100 : 50), layer = (z, feed) => { const n = Math.ceil(wide / (0.7 * face.d)), e = far + face.d / 2 + 5; for (let i = 0; i < n; i++) { const y = -wide / 2 + ((i + 0.5) * wide) / n, s = i % 2 ? 1 : -1; if (!i) { rapid({ x: s * e, y }); rapid({ z: z + NEAR + 1 }); line({ z }, feed); } else line({ y }, feed); line({ x: -s * e }, feed); } rapid({ z: SAFE }); };
  if (side > 2) { let n = 0; for (const h of sim.h) if (h > 0.05) n++; if (n > 8) op(face, '윗면 가공', () => layer(0, face.feed)); } else if (side === 1) op(face, '윗면 가공', () => layer(0, face.feed)); else { op(face, '바닥면 황삭', () => [6, 4, 2, 0.3].forEach((z) => layer(z, face.feed))); op(face, '바닥면 정삭', () => layer(0, face.feed * 0.6)); }

  const big = Math.min(L, W), first = ENDS.find((d) => d <= (big > 500 ? 80 : big > 300 ? 50 : big > 180 ? 25 : big > 90 ? 16 : big > 45 ? 12 : big > 20 ? 8 : 5)), plan = new Plan(shape, sim, first + 2, jaws), c = plan.c, { nx, target } = plan;
  // --- holes for the drill ---
  const drills = []; for (const h of holes) {
    if (done.has(h.id) || h.d < 0.8) continue; const depth = h.z1 - h.z0, ring = (r) => Math.max(...Array.from({ length: 12 }, (_, i) => shape.drop(h.x + r * Math.cos((i * Math.PI) / 6), h.y + r * Math.sin((i * Math.PI) / 6), 0))), centre = shape.drop(h.x, h.y, 0), rim = Math.max(centre, ring(h.d * 0.25), ring(h.d * 0.48));
    if (rim > h.z0 + 0.05) { if (rim > h.z1 - 0.05 || centre > h.z0 + 0.05) continue; } if (h.d > 30 || (h.d > 13 && depth < 2.5 * h.d)) continue; // shut from this side, or wide enough to mill
    const tip = h.d / 2 / TAN59, open = centre <= h.z0 - 0.05, step = open && ring(h.d * 0.46) > h.z0 - 0.1 && centre < h.z0 - tip - 0.05; if (step && depth < 6 * h.d && h.d > 4) continue; // a flat seat around a smaller hole: an end mill makes it
    const through = h.z0 <= -H + 0.05 || (centre === -Infinity && ring(h.d * 0.48) === -Infinity), z = through ? h.z0 - tip - BELOW : step ? h.z0 : h.z0 - tip; if (-z > 22 * h.d + 60) { warnings.push(`Ø${+h.d.toFixed(2)} 구멍은 너무 깊어 이 프로그램에서 뺐습니다. 건드릴 같은 전용 공구가 필요합니다.`); continue; }
    if (!through) cones.push({ x: h.x, y: h.y, r: h.d / 2 }); drills.push({ ...h, z, clear: ring(3.1) <= h.z1 + 0.05 }); done.add(h.id); plan.close(h);
  }
  const before = plan.stockAt(), flats = (() => { // level floors that can be seen from here
    const area = new Map(); for (let k = 0; k < target.length; k++) if (plan.slope[k] > 0.99999 && target[k] > -H + 0.01 && target[k] < -0.01 && plan.keep[k] === target[k]) { const z = Math.round(target[k] * 200) / 200; area.set(z, (area.get(z) ?? 0) + 1); } return [...area].filter(([, n]) => n > 4).map(([z]) => z).sort((a, b) => b - a);
  })();
  const steps = (stops, step, low) => { const out = []; let z = 0; for (const s of [...stops.filter((v) => v > low + 0.05), low]) { const n = Math.max(1, Math.ceil((z - s) / step - 1e-6)); for (let i = 1; i <= n; i++) out.push(z + ((s - z) * i) / n); z = s; } return out; };
  const length = (pts) => pts.reduce((s, p, i) => s + (i ? Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

  /** The parts of closed lines where wanted(p) holds, as { pts, closed }. */
  function wantedParts(loops, wanted, join, lead) {
    const out = []; for (const loop of loops) {
      const n = loop.length, ok = new Uint8Array(n), gap = loop.map((p, i) => { const q = loop[(i + 1) % n]; return Math.hypot(q.x - p.x, q.y - p.y); }); let any = 0; for (let i = 0; i < n; i++) if (wanted(loop[i])) { ok[i] = 1; any++; } else if (gap[i] > 2 * c) { const q = loop[(i + 1) % n], m = Math.ceil(gap[i] / c); for (let k = 1; k < m && !ok[i]; k++) if (wanted({ x: loop[i].x + ((q.x - loop[i].x) * k) / m, y: loop[i].y + ((q.y - loop[i].y) * k) / m })) { ok[i] = 1; any++; } }
      if (!any) continue; const start = ok.findIndex((v, i) => !v && ok[(i + 1) % n]);
      if (start < 0) { out.push({ pts: loop, closed: true }); continue; }
      const runs = []; let run = null; for (let k = 1; k <= n; k++) { const i = (start + k) % n; if (ok[i]) { run ??= { a: start + k, b: start + k }; run.b = start + k; } else if (run) { runs.push(run); run = null; } } if (run) runs.push(run);
      const dist = (a, b) => { let s = 0; for (let k = a; k < b; k++) s += gap[k % n]; return s; }, merged = [runs[0]]; for (const r of runs.slice(1)) if (dist(merged.at(-1).b, r.a) < join) merged.at(-1).b = r.b; else merged.push(r);
      if (dist(merged.at(-1).b, merged[0].a + n) < join + 2 * lead && merged.length === 1) { out.push({ pts: loop, closed: true }); continue; }
      for (const r of merged) { let { a, b } = r; for (let s = 0; s < lead && a > r.a - n / 3; a--) s += gap[(a - 1 + n) % n]; for (let s = 0; s < lead && b < r.b + n / 3; b++) s += gap[b % n]; const pts = []; for (let k = a; k <= b + 1; k++) pts.push(loop[(k + n) % n]); out.push({ pts, closed: false }); }
    } return out;
  }
  /** Goes to a path and down to its depth: straight down where the way is free, else slanting along the path. Then cuts it. */
  function cutPath(part, z, feed, f, v, gapMax) {
    let { pts } = part; const r = tool.d / 2, nearest = (list) => { let b = 0, m = Infinity; list.forEach((p, i) => { const l = Math.hypot(p.x - (at.x ?? 0), p.y - (at.y ?? 0)); if (l < m) { m = l; b = i; } }); return [b, m]; }, [b, gap] = nearest(pts);
    if (part.closed) pts = [...pts.slice(b), ...pts.slice(0, b + 1)]; else if (Math.hypot(pts.at(-1).x - (at.x ?? 0), pts.at(-1).y - (at.y ?? 0)) < Math.hypot(pts[0].x - (at.x ?? 0), pts[0].y - (at.y ?? 0)) && !part.oneWay) pts = [...pts].reverse();
    const s = pts[0], d = Math.hypot(s.x - (at.x ?? 1e9), s.y - (at.y ?? 1e9)), n = Math.max(2, Math.ceil(d / c)), way = at.z === z && d < gapMax && Array.from({ length: n - 1 }, (_, i) => f.exact(at.x + ((s.x - at.x) * (i + 1)) / n, at.y + ((s.y - at.y) * (i + 1)) / n).d >= v - 0.008).every(Boolean), on = pts.map((p) => ({ x: p.x, y: p.y, z }));
    if (way) { line({ x: s.x, y: s.y }, feed); return follow(on.slice(1), feed); }
    if (at.z < CLEAR) rapid({ z: CLEAR }); rapid({ x: s.x, y: s.y }); const h = stockUnder(s.x, s.y, r);
    if (h <= z + 0.01) { if (z + 0.5 < CLEAR) rapid({ z: z + 0.5 }); line({ z }, feed * 0.5); return follow(on.slice(1), feed); }
    const top = Math.min(CLEAR, h + 0.3), slope = 0.06, total = length(pts); if (top < at.z) rapid({ z: top }); let low = top, i = 0, dir = 1; const ramp = [], limit = 60_000; let guard = 0;
    while (low > z + 1e-9 && guard++ < limit) { let k = i + dir; if (k >= pts.length || k < 0) { if (part.closed) { i = 0; k = 1; } else { dir = -dir; k = i + dir; } } const l = Math.hypot(pts[k].x - pts[i].x, pts[k].y - pts[i].y), fall = l * (total < 3 * tool.d ? 0.12 : slope); if (low - fall < z && l > 0) { const t = (low - z) / fall; ramp.push({ x: pts[i].x + t * (pts[k].x - pts[i].x), y: pts[i].y + t * (pts[k].y - pts[i].y), z }); low = z; ramp.push({ x: pts[k].x, y: pts[k].y, z }); } else { low -= fall; ramp.push({ x: pts[k].x, y: pts[k].y, z: low }); } i = k; }
    follow(ramp, feed * 0.5, 0.01); const rest = part.closed ? [...on.slice(i + 1), ...on.slice(1, i + 1)] : [...on.slice(0, i).reverse(), ...on.slice(1)]; follow(rest, feed);
  }
  /** Clears an area from the inside outwards. parts carry k, their ring number. */
  function clearArea(list, z, feed, f, gapMax) {
    const left = list.map((p) => ({ ...p, len: length(p.pts) })), small = (p) => p.closed && p.len < 0.6 * tool.d; let last = null;
    const far = (p) => { let m = Infinity; for (const q of p.pts) { const l = Math.hypot(q.x - (at.x ?? 0), q.y - (at.y ?? 0)); if (l < m) m = l; } return m; };
    while (left.length) {
      let best = -1, score = Infinity; left.forEach((p, i) => { const l = far(p), s = last && Math.abs(p.k - last.k) <= 1 && l < gapMax ? l - 1e6 - p.k : (small(p) ? 1e5 : 0) - p.k * 1e3 + l; if (s < score) { score = s; best = i; } });
      const [p] = left.splice(best, 1); if (small(p) && score > -1e5) continue; // too narrow to go down here; a smaller tool does it
      cutPath(p, z, feed, f, p.v, gapMax); last = p;
    }
  }
  const count = (test) => { let n = 0; for (let k = 0; k < target.length; k++) if (test(k)) n++; return n; };
  const widest = (f, q, r) => { let m = 0; for (let k = 0; k < q.length; k++) if (q[k] < r && f.D[k] > m && f.D[k] < 1e8) m = f.D[k]; return m; }; // the farthest from any wall that the tool has something to do
  const finishers = [];
  function rough(t, stops, low) {
    const R = t.d / 2, ae = 0.6 * t.d, step = Math.min(cut.ap * t.d, 15);
    return (name) => op(t, name, () => { for (const z of steps(stops.map((v) => v + LEAVE), step, low)) {
      const now = plan.stockAt(), floor = Math.max(z, sim.stock.bottom) + 0.02, left = (k) => now[k] > floor && plan.keep[k] <= z + EPS; if (count(left) < 4) continue;
      const f = plan.level(z), mark = new Uint8Array(target.length); let n = 0; for (let k = 0; k < mark.length; k++) if (left(k) && f.D[k] > LEAVE + 0.02) { mark[k] = 1; n++; } if (n < 4) continue;
      const q = plan.far(mark), list = [], top = widest(f, q, R); for (let k = 0, v = R + LEAVE; v < top; k++, v += ae) for (const part of wantedParts(f.lines(v), (p) => plan.read(q, p.x, p.y) < R - Math.max(0.02, 0.2 * c), t.d, c + 1.5)) list.push({ ...part, k, v });
      clearArea(list, z, t.feed, f, 1.7 * ae);
    } });
  }
  function finish(t, stops, low) {
    const R = t.d / 2, ae = 0.6 * t.d, feed = t.feed * 0.6, floors = new Set(stops);
    return (name) => op(t, name, () => { for (const z of steps(stops, Math.min(1.5 * t.d, 25), low)) {
      let f = null; const now = plan.stockAt();
      if (floors.has(z)) { const mark = new Uint8Array(target.length); let n = 0; for (let k = 0; k < mark.length; k++) if (Math.abs(plan.keep[k] - z) < 0.006 && now[k] > z + 0.01 && now[k] < z + LEAVE + 0.3) { mark[k] = 1; n++; } if (n > 3) { f = plan.level(z); const q = plan.far(mark), list = [], top = widest(f, q, R); for (let k = 0, v = R; v < top; k++, v += ae) for (const part of wantedParts(f.lines(v), (p) => plan.read(q, p.x, p.y) < R - Math.max(0.02, 0.2 * c), t.d, c)) list.push({ ...part, k, v }); clearArea(list, z, feed, f, 1.7 * ae); } }
      const floor = Math.max(z, sim.stock.bottom) + 0.05, had = new Uint8Array(target.length); let n = 0; for (let k = 0; k < had.length; k++) if (before[k] > floor && plan.keep[k] <= z + EPS) { had[k] = 1; n++; } if (n < 4) continue;
      f ??= plan.level(z); const q = plan.far(had), wall = (p) => { if (plan.read(q, p.x, p.y) > R - Math.max(0.3, 0.3 * c)) return false; const e = f.exact(p.x, p.y), x = p.x - e.gx * e.d, y = p.y - e.gy * e.d; return !finishers.some((o) => z >= -deepest(o) && f.exact(x + (e.gx * o) / 2, y + (e.gy * o) / 2).d >= o / 2 - 0.01) && stockUnder(p.x, p.y, R - c) < z + step(t); };
      for (const part of wantedParts(f.lines(R), wall, t.d, 1)) if (length(part.pts) > 0.3 || part.closed) wallPath(part, z, feed, f, R);
    } finishers.push(t.d); });
  }
  const step = (t) => 2.5 * t.d;
  /** A wall is met and left sideways, so that no mark stays on it. */
  function wallPath(part, z, feed, f, v) {
    const s = part.pts[0], e = f.exact(s.x, s.y); let off = Math.min(1.5, tool.d / 4); while (off > 0.05 && f.exact(s.x + e.gx * off, s.y + e.gy * off).d < v + off * 0.7) off /= 2; if (off <= 0.05) return cutPath(part, z, feed, f, v, 0);
    const a = { x: s.x + e.gx * off, y: s.y + e.gy * off }; if (at.z < CLEAR) rapid({ z: CLEAR }); rapid(a); const h = stockUnder(a.x, a.y, v); if (Math.max(h, z) + 0.5 < CLEAR) rapid({ z: Math.max(h, z) + 0.5 }); line({ z }, feed * 0.5); const pts = part.closed ? [...part.pts, s] : part.pts; follow(pts.map((p) => ({ x: p.x, y: p.y, z })), feed); const l = pts.at(-1), g = f.exact(l.x, l.y); line({ x: l.x + g.gx * off, y: l.y + g.gy * off }, feed);
  }
  // --- end mills, from large to small ---
  const ends = [first]; while (ends.at(-1) > 3) { const d = ENDS.find((v) => v <= ends.at(-1) * 0.62); if (!d || d / 2 < c) break; ends.push(d); }
  const long = []; let used = 0, least = null; const removable = Math.max(2, L * W * H * 6e-6);
  for (const d of ends) {
    const t = pick('end', d), low = Math.max(bottom, -deepest(d)), stops = flats.filter((z) => z >= low - 0.01), keepH = sim.h.slice(), keepM = sim.mark.slice(), was = sim.removed, n = ops.length; note?.(`Ø${d}`);
    const a = rough(t, stops, low)(used ? '남은 곳 황삭' : '황삭'), b = finish(t, stops, low)(used ? '남은 곳 정삭' : '벽과 바닥 정삭');
    if (a + b < removable && used) { ops.length = n; sim.h.set(keepH); sim.mark.set(keepM); sim.removed = was; if (finishers.at(-1) === d) finishers.pop(); continue; } used++; least = t; if (t.reach > 5 * d) long.push(`Ø${d} ${Math.round(t.reach)}mm`);
  }
  if (long.length) warnings.push(`엔드밀이 깊이 들어갑니다(${long.join(', ')}). 긴 공구라 휘거나 떨릴 수 있습니다.`);

  // --- slopes and round faces ---
  const reach = least ? [{ d: least.d }] : []; {
    const { p, n, nz, lo, hi } = shape, slopes = []; for (let t = 0; t < n; t++) if (nz[t] > 0.02 && nz[t] < 0.6 && hi[t] - lo[t] > 0.05) { const k = t * 9, x = (p[k] + p[k + 3] + p[k + 6]) / 3, y = (p[k + 1] + p[k + 4] + p[k + 7]) / 3, z = (p[k + 2] + p[k + 5] + p[k + 8]) / 3; if (shape.drop(x, y, 0) < z + 0.05) slopes.push([lo[t], hi[t]]); }
    const t = least && tools.filter((v) => v.type === 'end' && v.d <= 12 && ops.some((o) => o.t === v)).sort((a, b) => b.d - a.d)[0] || least; if (slopes.length && t) {
      const dz = Math.max(0.3, H / 400, c / 2), low = Math.max(bottom, -deepest(t.d)), R = t.d / 2, zs = new Set(); for (const [a, b] of slopes) for (let i = Math.ceil(-b / dz); i <= -a / dz; i++) if (i > 0 && -i * dz >= low) zs.add(i);
      note?.('slopes'); op(t, '경사면 계단 정삭', () => { for (const i of [...zs].sort((a, b) => a - b)) {
        const z = -i * dz, f = plan.level(z), now = plan.stockAt(), mark = new Uint8Array(target.length); let m = 0; for (let k = 0; k < mark.length; k++) if (now[k] > Math.max(z, sim.stock.bottom) + 0.05 && f.D[k] > 0.01 && f.D[k] < R) { mark[k] = 1; m++; } if (m < 3) continue; const q = plan.far(mark);
        for (const part of wantedParts(f.lines(R), (s) => { const e = f.exact(s.x, s.y); return e.near >= 0 && f.steep[e.near] > 0.02 && plan.read(q, s.x, s.y) < R - 0.02; }, t.d, c)) if (length(part.pts) > 0.5) cutPath(part, z, t.feed, f, R, 0);
      } });
    }
    let start = big > 300 ? 16 : big > 150 ? 10 : big > 60 ? 6 : 4, passes = 0; for (const d of BALLS.filter((v) => v <= start && v / 2 >= c * 0.9)) {
      if (passes && d > start * 0.65) continue; const taken = sculpt(d, passes); if (taken === null) break; if (taken > 0) { passes++; start = d; reach.push({ d, ball: true }); } if (passes > 2) break;
    }
  }
  /** Follows sloping and round faces line by line with a ball end mill, only where material is left on them. */
  function sculpt(d, again) {
    const r = d / 2, now = plan.stockAt(), mark = new Uint8Array(target.length), low = -deepest(d) * 1.2; let n = 0; for (let k = 0; k < mark.length; k++) { const l = now[k] - plan.keep[k]; if (l > 0.04 && plan.keep[k] > -H + 0.01 && plan.keep[k] >= low && plan.slope[k] < 0.99999 && plan.slope[k] > 0.35 && l < 3 * d) { mark[k] = 1; n++; } } if (n < 12) return null;
    note?.(`ball ${d}`); const q = plan.far(mark), pitch = Math.max(Math.sqrt(8 * r * 0.012), c * 0.45), s = Math.min(pitch, Math.max(0.4, c * 0.6)), t = pick('ball', d), h = (x, y) => shape.drop(x, y, r), rows = [];
    let gx = 0, gy = 0; for (let k = 0; k < mark.length; k++) if (mark[k]) { gx += Math.abs(target[k + 1] - target[k - 1]) || 0; gy += Math.abs(target[k + nx] - target[k - nx]) || 0; } const across = Number.isFinite(gx) && Number.isFinite(gy) ? (gx > gy) !== !!again : !again, X = across ? L / 2 + r : W / 2 + r, Y = across ? W / 2 + r : L / 2 + r, pt = (u, v) => (across ? { x: u, y: v } : { x: v, y: u }); // along the slope the ridges stay lowest
    const { cell } = sim, bites = (p) => { const i0 = Math.max(0, Math.ceil((p.x - r - sim.x0) / cell)), i1 = Math.min(sim.nx - 1, (p.x + r - sim.x0) / cell), j0 = Math.max(0, Math.ceil((p.y - r - sim.y0) / cell)), j1 = Math.min(sim.ny - 1, (p.y + r - sim.y0) / cell); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const l = Math.hypot(sim.x0 + i * cell - p.x, sim.y0 + j * cell - p.y); if (l <= r && sim.h[j * sim.nx + i] > p.z + profile(t, l) + 0.025) return true; } return false; };
    for (let v = -Y, j = 0; v <= Y; v += pitch, j++) { let run = null, idle = 0; const row = []; for (let u = -X; u <= X; u += s) { const p = pt(u, v); let good = false; if (plan.read(q, p.x, p.y) < r + c) { p.z = h(p.x, p.y); good = p.z > -H - r && p.z >= low && (p.z < sim.stock.top) && !(jaws.length && p.z < jaws[0].top && Math.abs(p.y) > W / 2 - r) && bites(p); } if (good) { run ??= []; run.push(p); idle = 0; } else if (run) { idle += s; if (idle > d || p.z === undefined || !(p.z > -H - r)) { row.push(run); run = null; } else if (p.z >= low) run.push(p); else { row.push(run); run = null; } } } if (run) row.push(run); for (const p of row) if (p.length > 1) rows.push({ j, pts: p }); }
    if (!rows.length) return 0;
    return op(t, '곡면 정삭', () => { const left = rows, split = (a, b, k) => { const m = pt((across ? a.x + b.x : a.y + b.y) / 2, (across ? a.y + b.y : a.x + b.x) / 2); m.z = h(m.x, m.y); return k && m.z - (a.z + b.z) / 2 > 0.004 || (k > 3 && Math.abs(m.z - (a.z + b.z) / 2) > 0.02) ? [...split(a, m, k - 1), ...split(m, b, k - 1)] : [b]; }; let j = -9;
      while (left.length) {
        let best = 0, score = Infinity, back = false; for (let i = 0; i < left.length; i++) { const o = left[i]; if (o.j > j + 1 && score < 1e5 && o.j > j + 40) break; for (const e of [false, true]) { const p = e ? o.pts.at(-1) : o.pts[0], l = Math.hypot(p.x - (at.x ?? 0), p.y - (at.y ?? 0)) + (Math.abs(o.j - j) <= 1 ? 0 : 1000 + o.j); if (l < score) { score = l; best = i; back = e; } } }
        const [o] = left.splice(best, 1), pts = back ? o.pts.reverse() : o.pts, a = pts[0]; j = o.j; const path = [a]; for (let i = 1; i < pts.length; i++) path.push(...split(pts[i - 1], pts[i], 5));
        const g = at.z < CLEAR ? Math.hypot(a.x - at.x, a.y - at.y) : Infinity; if (g < 4 * pitch) { const m = Math.ceil(g / 0.3), link = [], from = { ...at }; for (let i = 1; i < m; i++) { const x = from.x + ((a.x - from.x) * i) / m, y = from.y + ((a.y - from.y) * i) / m; link.push({ x, y, z: h(x, y) }); } if (link.every((p) => p.z > -H - r)) { follow([...link, ...path], t.feed); continue; } }
        if (at.z < CLEAR) rapid({ z: CLEAR }); rapid({ x: a.x, y: a.y }); const top = Math.max(a.z, stockUnder(a.x, a.y, r)) + 0.5; if (top < CLEAR) rapid({ z: top }); line({ z: a.z }, t.feed * 0.5); follow(path.slice(1), t.feed);
      } });
  }

  // --- drilling ---
  const cycle = (t, name, list, depth, g) => op(t, name, () => {
    let prev = null; const order = [], rest = [...list]; while (rest.length) { let b = 0, m = Infinity; rest.forEach((h, i) => { const l = Math.hypot(h.x - (prev?.x ?? -L), h.y - (prev?.y ?? -W)); if (l < m) { m = l; b = i; } }); prev = rest.splice(b, 1)[0]; order.push(prev); } prev = null; rapid({ x: order[0].x, y: order[0].y });
    for (const h of order) { const z = depth(h), top = Math.max(h.z1, stockUnder(h.x, h.y, t.d / 2)), R = Math.min(top, sim.stock.top) + NEAR, words = `X${num(h.x)} Y${num(h.y)}`; lines.push(prev && prev.z === num(z) && prev.R === num(R) ? words : `G98 G${g} ${words} Z${num(z)} R${num(R)}${g === 83 ? ` Q${num((cut.ap >= 0.4 ? 1 : 0.5) * t.d)}` : ''} F${t.feed}`); prev = { z: num(z), R: num(R) }; sim.cut(t, { x: h.x, y: h.y, z: R }, { x: h.x, y: h.y, z }); t.reach = Math.max(t.reach, -z); }
    lines.push('G80'); Object.assign(at, { x: order.at(-1).x, y: order.at(-1).y, z: SAFE });
  });
  const spots = drills.filter((h) => h.clear && h.d > 1.5); if (spots.length) cycle(pick('spot', 6), '센터 자리 내기', spots, (h) => h.z1 - Math.min(0.4 * h.d, 2.5), 81);
  const sizes = new Map(); for (const h of drills) { const d = Math.round(h.d * 100) / 100; sizes.set(d, [...(sizes.get(d) ?? []), h]); } for (const [d, list] of [...sizes].sort((a, b) => b[0] - a[0])) { cycle(pick('drill', d), `Ø${d} 드릴 ${list.length}개`, list, (h) => h.z, 83); if (Math.max(...list.map((h) => h.z1 - h.z)) > 8 * d) warnings.push(`Ø${d} 구멍은 지름에 비해 깊어 전용 드릴이 필요할 수 있습니다.`); }

  // --- program ---
  const order = []; for (const o of ops) if (!order.includes(o.t)) order.push(o.t); order.forEach((t, i) => { t.n = i + 1; }); const file = side > 2 ? `O${[6, 7, 8, 4][side - 3]}${String(number % 1000).padStart(3, '0')}` : `O${(side === 2 ? 5000 : 1000) + (number % 4000)}`, all = ['%', `${file} (SMARTGLASS PART ${number}${side > 1 ? ` SIDE ${side}` : ''})`], list = [];
  if (side > 2) all.push(`(STAND THE PART UP - ITS ${turned ? '-' : '+'}${up.toUpperCase()} SIDE IS ON TOP)`); else if (up !== 'z') all.push(`(PART LIES DOWN - ITS ${up.toUpperCase()} AXIS POINTS UP)`); if (side === 2) all.push('(TURN THE PART OVER ABOUT Y - Z0 IS THE FINISHED BOTTOM)'); all.push('(SIMULATION ONLY - NOT PROVEN ON A MACHINE)', side > 2 ? `(PART ${num(L)} X ${num(W)} X ${num(H)})` : `(${material} STOCK ${num(sim.stock.length)} X ${num(sim.stock.width)} X ${num(side === 2 ? H + GRIP : H + TOP + GRIP)})`, ...order.map((t) => `(T${t.n} ${CODE[t.type]} D${num(t.d)})`), 'G21 G17 G40 G49 G80 G90', 'G91 G28 Z0.', 'G90 G54'); let now = null;
  for (const o of ops) { if (o.t !== now) { if (now) all.push('M9', 'M5', 'G91 G28 Z0.', 'G90'); all.push(`N${o.t.n * 10} T${o.t.n} M6`); list.push({ name: o.name, tool: o.t.n, line: all.length - 1 }); all.push(`S${o.t.rpm} M3`, `G43 H${o.t.n} Z${num(SAFE)}`, 'M8'); now = o.t; } else list.push({ name: o.name, tool: o.t.n, line: all.length }); for (const l of o.lines) all.push(l); }
  all.push('M9', 'M5', 'G91 G28 Z0.', 'G28 Y0.', 'G90', 'M30', '%');
  return { side, step: true, up, turned, file, gcode: all.join('\n') + '\n', ops: list, stock: { ...sim.stock }, ...(vise && { vise }), height: H, material, cones, reach, later: side !== 2, warnings: [...new Set(warnings)], tools: order.map(({ reach: deep, ...t }) => ({ ...t, stick: stick({ ...t, reach: deep }) })) };
}

/** What two clampings, from above and from below, cannot take away when this axis points up (mm3). */
function hidden(points, L, W) { const n = 260, c = Math.max(L, W) / n, nx = Math.ceil(L / c), ny = Math.ceil(W / c), top = new Float32Array(nx * ny).fill(-1), low = new Float32Array(nx * ny).fill(1e9), full = new Float32Array(nx * ny); // full: how much of the column is material
  for (let k = 0; k < points.length; k += 9) { const ax = points[k], ay = points[k + 1], bx = points[k + 3], by = points[k + 4], cx = points[k + 6], cy = points[k + 7], det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(det) < 1e-9) continue; const f = (v, s) => (v + s / 2) / c - 0.4713; for (let j = Math.max(0, Math.ceil(f(Math.min(ay, by, cy), W))); j <= Math.min(ny - 1, f(Math.max(ay, by, cy), W)); j++) for (let i = Math.max(0, Math.ceil(f(Math.min(ax, bx, cx), L))); i <= Math.min(nx - 1, f(Math.max(ax, bx, cx), L)); i++) { const x = (i + 0.4713) * c - L / 2, y = (j + 0.4713) * c - W / 2, u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, w = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det; if (u < 0 || w < 0 || u + w > 1) continue; const z = u * points[k + 2] + w * points[k + 5] + (1 - u - w) * points[k + 8], q = j * nx + i; full[q] += det > 0 ? z : -z; if (z > top[q]) top[q] = z; if (z < low[q]) low[q] = z; } }
  let shut = 0, solid = 0; for (let k = 0; k < top.length; k++) if (top[k] > low[k]) { const all = top[k] - low[k], v = Math.min(all, Math.max(0, full[k])); solid += v; if (all - v > 0.05) shut += all - v; } return { shut: shut * c * c, solid: solid * c * c }; }

const AXES = 'xyz', NAMES = ['윗면', '뒤집기', '옆면', '옆면', '옆면', '옆면'];
const corners = (points) => { const names = new Map(), ids = new Int32Array(points.length / 3); for (let i = 0, k = 0; k < points.length; i++, k += 3) { const key = `${Math.round(points[k] * 2000)},${Math.round(points[k + 1] * 2000)},${Math.round(points[k + 2] * 2000)}`; let id = names.get(key); if (id === undefined) names.set(key, id = names.size); ids[i] = id; } return ids; };
/** How much parallel side the jaws find below their upper edge (mm2). */
function gripped({ p, lo, hi, n, H }, top, W) { let s = 0; for (let k = 0, t = 0; t < n; t++, k += 9) if (hi[t] < top + 0.5 && lo[t] >= -H - 0.1 && [0, 3, 6].every((e) => Math.abs(Math.abs(p[k + e + 1]) - W / 2) < 0.05)) { const ux = p[k + 3] - p[k], uz = p[k + 5] - p[k + 2], vx = p[k + 6] - p[k], vz = p[k + 8] - p[k + 2]; s += Math.abs(ux * vz - uz * vx) / 2; } return s; }

/** The programs for a part known by its shape: upper side, turned over, and then standing on its sides as long as that takes something more away. stl: ArrayBuffer of part.stl; bores: report.holes. */
export function stepPrograms(stl, spec, bores = [], { number = 1, cells = 260_000, note } = {}) {
  const raw = triangles(stl), { length, width, height } = spec.base, size = { z: [length, width, height], x: [height, width, length], y: [length, height, width] }, half = [length / 2, width / 2, height / 2];
  const ways = ['z', 'x', 'y'].map((up) => { const [L, W, H] = size[up], points = layDown(Float64Array.from(raw), up), deep = Math.max(0, H - 2 * deepest(Math.min(L, W) > 500 ? 80 : Math.min(L, W) > 300 ? 50 : Math.min(L, W) > 180 ? 25 : Math.min(L, W) > 90 ? 16 : 12)); return { up, L, W, H, points, ...hidden(points, L, W), deep: (deep / H) * L * W * H * 0.1 }; });
  for (const w of ways) w.score = (w.shut + w.deep) / (w.L * w.W * w.H) + (w.up === 'z' ? 0 : 0.01); const way = ways.reduce((a, b) => (b.score < a.score ? b : a)), { up, L, W, H, points } = way, ids = corners(points), done = new Set(), big = L * W * H - way.solid;
  const at = (b) => AXES.indexOf(b.axis), ends = bores.map((b) => { const p = [0, 0, 0], other = [0, 1, 2].filter((k) => k !== at(b)); p[other[0]] = b.u - (other[0] === 2 ? half[2] : 0); p[other[1]] = b.v - (other[1] === 2 ? half[2] : 0); const s = at(b) === 2 ? half[2] : 0; return { p, from: b.from - s, to: b.to - s }; }); // measured from the middle of the part
  const holesOf = (up, turned, H) => { const m = placed(up, turned), k = m[2][0]; return bores.flatMap((b, id) => { if (at(b) !== k) return []; const { p, from, to } = ends[id], z = [from * m[2][1] - H / 2, to * m[2][1] - H / 2]; return [{ id, x: p[m[0][0]] * m[0][1], y: p[m[1][0]] * m[1][1], d: b.d, z0: Math.min(...z), z1: Math.max(...z) }]; }); };
  const job = { L, W, H, material: spec.material }, stock = { shape: 'box', length: L + 2 * SIDE, width: W + 2 * SIDE, top: TOP, bottom: -(H + GRIP) }, one = new Stock(stock, cells), jaws = (H) => -Math.min(Math.max(Math.min(3, H / 2), H - 15), H - 1);
  const programs = [clamping({ shape: new Shape(points, ids, H, false), sim: one, spec: job, holes: holesOf(up, false, H), side: 1, number, vise: null, done, up, note })], cuts = [{ grid: one, up, turned: false, height: H }];
  const vise = { top: jaws(H), length: L, width: W }, two = new Stock({ ...stock, top: GRIP, bottom: -H }, cells); two.turnOver({ first: one, height: H });
  const shape = new Shape(points, ids, H, true); programs.push(clamping({ shape, sim: two, spec: job, holes: holesOf(up, true, H), side: 2, number, vise, done, up, note })); cuts.push({ grid: two, up, turned: true, height: H });
  const held = (shape, top, L, W, H) => gripped(shape, top, W) >= 0.25 * 2 * L * Math.min(15, H / 2), JIG = '바이스로 물 평평한 옆면이 부족합니다. 전용 지그가 필요합니다.';
  // --- the sides, the one with the most to do first ---
  const left = ways.filter((w) => w.up !== up).flatMap((w) => [false, true].map((turned) => ({ ...w, turned }))); while (left.length) {
    let best = null; for (const v of left) {
      const sim = new Stock({ shape: 'box', length: v.L + 2 * SIDE, width: v.W + 2 * SIDE, top: SIDE, bottom: -v.H }, Math.min(cells, ((v.L + 2 * SIDE) * (v.W + 2 * SIDE)) / 0.04)), target = heightsOf(v.points, sim, v.H, v.turned); sim.takeOver(cuts, { up: v.up, turned: v.turned, height: v.H }, target); let open = 0; for (let k = 0; k < target.length; k++) open += Math.max(0, sim.h[k] - Math.max(-v.H, sim.under[k], target[k])); open *= sim.cell ** 2;
      const own = holesOf(v.up, v.turned, v.H).filter((h) => !done.has(h.id)), score = open / big + 0.002 * own.filter((h) => { const i = Math.round((h.x - sim.x0) / sim.cell), j = Math.round((h.y - sim.y0) / sim.cell); return target[j * sim.nx + i] <= h.z0 + 0.1; }).length; if (!best || score > best.score) best = { v, sim, own, score };
    }
    if (best.score < 0.002) break; const { v, sim, own } = best, side = programs.length + 1; left.splice(left.indexOf(v), 1); note?.(`side ${side} ${v.turned ? '-' : '+'}${v.up} ${best.score.toFixed(4)}`);
    const given = Buffer.concat([sim.given.h, sim.under].map((a) => Buffer.from(a.slice().buffer))), s = new Shape(v.points, (v.ids ??= corners(v.points)), v.H, v.turned), hold = { top: jaws(v.H), length: v.L, width: v.W }, p = clamping({ shape: s, sim, spec: { L: v.L, W: v.W, H: v.H, material: spec.material }, holes: own, side, number, vise: hold, done, up: v.up, turned: v.turned, note }); if (!p.ops.length) continue;
    p.warnings.unshift(`부품을 세워 물립니다. 도면의 ${v.turned ? '-' : '+'}${v.up.toUpperCase()} 방향이 위로 갑니다. 맨 위를 Z0, 가운데를 X0 Y0으로 잡으세요.`, held(s, hold.top, v.L, v.W, v.H) ? '다듬은 면을 물게 됩니다. 보호판을 대고 약하게 조이세요.' : JIG); p.cells = sim.cells; p.given = given; programs.push(p); cuts.push({ grid: sim, up: v.up, turned: v.turned, height: v.H });
  }
  // --- what stays: material that no clamping has reached, column by column ---
  const inside = (q) => cuts.every((c) => { const [a, b, d] = placed(c.up, c.turned), g = c.grid, i = Math.round((q[a[0]] * a[1] - g.x0) / g.cell), j = Math.round((q[b[0]] * b[1] - g.y0) / g.cell); return i >= 0 && j >= 0 && i < g.nx && j < g.ny && q[d[0]] * d[1] - c.height / 2 < g.h[j * g.nx + i] - 1e-3; });
  const more = remains(points, L, W, H, placed(up, false), inside, one.cell), share = more / Math.max(1, big);
  const kept = bores.filter((b, id) => { const { p, from, to } = ends[id], k = at(b), [a, c] = [0, 1, 2].filter((e) => e !== k); return Array.from({ length: 9 }, (_, i) => from + ((to - from) * (i + 0.5)) / 9).some((t) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([u, v]) => { const q = [...p]; q[k] = t; q[a] += u * 0.25 * b.d; q[c] += v * 0.25 * b.d; return inside(q); })); }).length;
  const both = [...(up !== 'z' ? [`부품을 눕혀서 물립니다. 도면의 ${up.toUpperCase()}축 방향이 위로 갑니다. 이렇게 해야 깎을 수 있는 곳이 가장 많습니다.`] : []), ...(L > 1000 || W > 500 || H > 400 ? [`부품이 큽니다(${+L.toFixed(1)}×${+W.toFixed(1)}×${+H.toFixed(1)}mm). 가공 범위가 넉넉한 기계가 필요합니다.`] : [])];
  programs[0].warnings.unshift(...both, `바닥 ${GRIP}mm는 바이스에 물린 자리라 남습니다. 2차 뒤집기에서 깎습니다.`); programs[1].warnings.unshift(...both, '좌우로 뒤집어 물리고, 평행블록에서 두께만큼 올라온 곳을 Z0으로 잡으세요.', held(shape, vise.top, L, W, H) ? '1차에서 다듬은 옆면을 물게 됩니다. 보호판을 대고 약하게 조이세요.' : JIG);
  const short = [...(kept ? [`구멍 ${kept}개`] : []), ...(share > 0.004 ? [`깎아야 할 양의 ${(share * 100).toFixed(1)}%`] : [])].join('와 '), open = [...(kept ? [`구멍 ${kept}개는 공구가 닿지 않거나 비스듬해서 다 뚫지 못합니다.`] : []), ...(share > 0.004 ? [`모두 끝내도 약 ${more > 1e5 ? Math.round(more / 1000) : (more / 1000).toFixed(1)}cm³가 남습니다. 깎아야 할 양의 ${(share * 100).toFixed(1)}%이고, 깊거나 좁아서 공구가 닿지 않는 곳입니다.`] : [])];
  for (const p of programs) { p.warnings.push(...open); p.rest = short; p.sides = programs.map((q, i) => `${i + 1}차 ${NAMES[i]}`); } return programs;
}
/** Material left beside the finished part (mm3). A cell next to a surface does not count: there the grids of two clampings do not agree. */
function remains(points, L, W, H, map, inside, cell) {
  const c = Math.max(cell, Math.cbrt((L * W * H) / 1.5e6)), nx = Math.ceil(L / c), ny = Math.ceil(W / c), cols = Array.from({ length: nx * ny }, () => []); for (let k = 0; k < points.length; k += 9) { const ax = points[k], ay = points[k + 1], bx = points[k + 3], by = points[k + 4], cx = points[k + 6], cy = points[k + 7], det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(det) < 1e-9) continue; const f = (v, s) => (v + s / 2) / c - 0.4713; for (let j = Math.max(0, Math.ceil(f(Math.min(ay, by, cy), W))); j <= Math.min(ny - 1, f(Math.max(ay, by, cy), W)); j++) for (let i = Math.max(0, Math.ceil(f(Math.min(ax, bx, cx), L))); i <= Math.min(nx - 1, f(Math.max(ax, bx, cx), L)); i++) { const x = (i + 0.4713) * c - L / 2, y = (j + 0.4713) * c - W / 2, u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, w = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det; if (u >= 0 && w >= 0 && u + w <= 1) cols[j * nx + i].push(u * points[k + 2] + w * points[k + 5] + (1 - u - w) * points[k + 8]); } }
  const nz = Math.ceil(H / c), extra = new Uint8Array(nx * ny * nz), q = [0, 0, 0]; for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) { const z = cols[k].sort((a, b) => a - b); for (let e = 0; e < nz; e++) { const h = (e + 0.5) * c; let n = 0; for (const v of z) if (v < h) n++; if (n & 1) continue; q[map[0][0]] = ((i + 0.4713) * c - L / 2) * map[0][1]; q[map[1][0]] = ((j + 0.4713) * c - W / 2) * map[1][1]; q[map[2][0]] = (h - H / 2) * map[2][1]; if (inside(q)) extra[k * nz + e] = 1; } }
  // opened by one cell: thin skins vanish, everything thicker keeps its size
  const box = (from, all) => { const out = new Uint8Array(from.length), near = [1, -1, nz, -nz, nx * nz, -nx * nz]; for (let k = 0; k < from.length; k++) { let v = from[k]; if (all ? v : !v) for (const d of near) { const o = from[k + d] ?? 0; if (all ? !o : o) { v = all ? 0 : 1; break; } } out[k] = v; } return out; };
  const open = box(box(extra, true), false); let n = 0; for (let k = 0; k < open.length; k++) if (open[k] && extra[k]) n++; return n * c ** 3;
}
