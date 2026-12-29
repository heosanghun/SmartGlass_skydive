// The workpiece as a fine grid of heights. Each tool movement lowers every cell the tool sweeps over.
const T59 = Math.tan((59 * Math.PI) / 180);
export const profile = (tool, r) => tool.type === 'ball' ? tool.d / 2 - Math.sqrt(Math.max(0, (tool.d * tool.d) / 4 - r * r)) : tool.type === 'drill' ? r / T59 : tool.type === 'spot' || tool.type === 'chamfer' ? r : 0;

/** How a point of the part (measured from its middle) lies in a clamping: for x, y and z of the program, which axis of the part it is and in which direction. */
export const placed = (up, turned) => { const r = up === 'x' ? [[2, -1], [1, 1], [0, 1]] : up === 'y' ? [[0, 1], [2, -1], [1, 1]] : [[0, 1], [1, 1], [2, 1]]; return turned ? [[r[0][0], -r[0][1]], r[1], [r[2][0], -r[2][1]]] : r; };

export class Stock {
  constructor(stock, cells = 260_000) {
    this.stock = stock; this.cells = cells;
    const { length: L, width: W, cx = 0, cy = 0 } = stock; // cx, cy: where the middle of the stock is in program coordinates
    this.cell = Math.max(0.1, Math.sqrt((L * W) / cells));
    this.nx = Math.ceil(L / this.cell) + 5; this.ny = Math.ceil(W / this.cell) + 5;
    this.x0 = cx - ((this.nx - 1) * this.cell) / 2; this.y0 = cy - ((this.ny - 1) * this.cell) / 2;
    this.h = new Float32Array(this.nx * this.ny); this.mark = new Uint8Array(this.nx * this.ny * 4); // mark: offset from the cutter centre / R, cut flag, R * 4
    this.reset();
  }
  reset() {
    const { shape, length: L, width: W, top, bottom, cx = 0, cy = 0 } = this.stock;
    for (let j = 0, k = 0; j < this.ny; j++) for (let i = 0; i < this.nx; i++, k++) {
      const x = this.x0 + i * this.cell - cx, y = this.y0 + j * this.cell - cy, r = Math.hypot(x, y);
      const inside = shape === 'box' ? Math.abs(x) <= L / 2 && Math.abs(y) <= W / 2 : r <= L / 2;
      this.h[k] = inside ? top : bottom;
      let dx = 0, dy = 0; // pretend a tool outside made the raw side faces, so they light correctly
      if (!inside) { if (shape !== 'box') { dx = -x / r; dy = -y / r; } else if (Math.abs(x) > L / 2) dx = -Math.sign(x); else dy = -Math.sign(y); }
      this.mark.set([128 + dx * 127, 128 + dy * 127, 0, 255], k * 4);
    }
    this.removed = 0; if (this.turned) this.turnOver(this.turned); if (this.given) { this.h.set(this.given.h); this.mark.set(this.given.mark); }
  }
  /** Puts in the workpiece another run has left, turned over about Y. height: of the finished part, which joins the two zero points. */
  turnOver(done) {
    this.turned = done; const { first, height } = done, { nx, ny, h } = this, { bottom } = this.stock; this.under ??= new Float32Array(nx * ny); // under: where the material of a cell ends below; cut down to there, nothing is left
    for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) {
      const q = j * nx + nx - 1 - i; this.under[k] = -height - first.h[q];
      if (first.mark[q * 4 + 2]) this.mark.set([255 - first.mark[q * 4], first.mark[q * 4 + 1], h[k] > bottom ? 0 : 255, first.mark[q * 4 + 3]], k * 4);
    }
  }
  /** Puts in the workpiece that earlier clampings have left, seen from another side. earlier and me: { grid, up, turned, height }; target: the finished part on this grid. */
  takeOver(earlier, me, target) {
    const { nx, ny, cell: c, h, mark } = this, { bottom, top } = this.stock, mine = placed(me.up, me.turned), under = (this.under = new Float32Array(nx * ny)), n = earlier.length, H = me.height;
    // a point is material when no clamping has cut that deep there; along one column only one coordinate of each clamping changes
    const views = earlier.map((e) => ({ g: e.grid, half: e.height / 2, map: placed(e.up, e.turned).map(([axis, sign]) => { const k = mine.findIndex((m) => m[0] === axis); return [k, sign * mine[k][1]]; }) })), q = [0, 0, 0];
    const solid = (z) => { q[2] = z + H / 2; for (let e = 0; e < n; e++) { const { g, half, map: [a, b, d] } = views[e], i = Math.round((q[a[0]] * a[1] - g.x0) / g.cell), j = Math.round((q[b[0]] * b[1] - g.y0) / g.cell); if (i < 0 || j < 0 || i >= g.nx || j >= g.ny || q[d[0]] * d[1] - half > g.h[j * g.nx + i] - 1e-3) return false; } return true; };
    const edge = (inside, outside) => { for (let k = 0; k < 6; k++) { const m = (inside + outside) / 2; if (solid(m)) inside = m; else outside = m; } return inside; };
    for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) {
      q[0] = this.x0 + i * c; q[1] = this.y0 + j * c; let z = top; while (z > bottom && !solid(z)) z -= c; if (z <= bottom) { h[k] = bottom; under[k] = bottom; continue; } h[k] = edge(z, Math.min(top, z + c)); let u = bottom; while (u < z && !solid(u)) u += c; under[k] = u <= bottom ? bottom : edge(Math.min(u, z), u - c);
    }
    // the grids of two clampings do not meet exactly: what is about a cell thick there is not material, and what seems to be missing from the part is still there (each clamping is compared with the part by itself)
    const near = 1.6 * Math.max(c, ...earlier.map((e) => e.grid.cell)), more = new Uint8Array(nx * ny), core = new Uint8Array(nx * ny); for (let k = 0; k < h.length; k++) more[k] = h[k] > Math.max(target[k], bottom) + near ? 1 : 0;
    for (let j = 1; j < ny - 1; j++) for (let i = 1, k = j * nx + 1; i < nx - 1; i++, k++) core[k] = more[k] & more[k - 1] & more[k + 1] & more[k - nx] & more[k + nx] & more[k - nx - 1] & more[k - nx + 1] & more[k + nx - 1] & more[k + nx + 1];
    for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) { let real = false; if (more[k]) for (let b = -1; b <= 1 && !real; b++) for (let a = -1; a <= 1; a++) if (core[k + b * nx + a]) { real = true; break; } if (!real || h[k] < target[k]) h[k] = Math.max(target[k], bottom); if (h[k] > 0 && h[k] < near) h[k] = 0; if (h[k] <= bottom + 1e-3) h[k] = bottom; if (under[k] >= h[k] || (target[k] > bottom && under[k] > target[k] - c)) under[k] = bottom; /* a leftover above the part: below it comes the part, not air */ mark.set([128, 128, 255, 0], k * 4); }
    this.given = { h: h.slice(), mark: mark.slice() }; this.removed = 0;
  }
  /** The same workpiece as worked out before by takeOver(): what is left (h) and its underside, one Float32 per point each. */
  give(buffer) {
    const n = this.h.length; if (buffer.byteLength !== 8 * n) throw new Error('앞 가공의 모양이 맞지 않습니다'); const mark = new Uint8Array(4 * n); for (let k = 0; k < n; k++) mark.set([128, 128, 255, 0], 4 * k);
    this.under = new Float32Array(buffer, 4 * n, n); this.given = { h: new Float32Array(buffer, 0, n), mark }; this.h.set(this.given.h); this.mark.set(mark); this.removed = 0;
  }
  /** Moves the tool tip in a straight line; returns the removed volume in mm3. rapid = the spindle should be in air. */
  cut(tool, a, b) {
    const { h, mark, nx, ny, cell, under } = this, R = tool.d / 2, R2 = R * R;
    if (Math.min(a.z, b.z) >= this.stock.top) return 0;
    const i0 = Math.max(0, Math.ceil((Math.min(a.x, b.x) - R - this.x0) / cell)), i1 = Math.min(nx - 1, Math.floor((Math.max(a.x, b.x) + R - this.x0) / cell));
    const j0 = Math.max(0, Math.ceil((Math.min(a.y, b.y) - R - this.y0) / cell)), j1 = Math.min(ny - 1, Math.floor((Math.max(a.y, b.y) + R - this.y0) / cell));
    const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy, dz = b.z - a.z, flat = tool.type === 'face' || tool.type === 'end', edge = (R - 1.6 * cell) ** 2;
    let sum = 0;
    for (let j = j0; j <= j1; j++) {
      const y = this.y0 + j * cell - a.y;
      for (let i = i0, k = j * nx + i0; i <= i1; i++, k++) {
        const x = this.x0 + i * cell - a.x;
        let t = len2 > 0 ? (x * dx + y * dy) / len2 : dz < 0 ? 1 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = x - t * dx, ey = y - t * dy, d2 = ex * ex + ey * ey;
        if (d2 > R2) continue;
        const z = a.z + t * dz + (flat ? 0 : profile(tool, Math.sqrt(d2)));
        if (z > h[k] + 1e-4) continue;
        if (under && z <= under[k] + 1e-3) { sum += Math.max(0, h[k] - Math.max(under[k], z)); h[k] = this.stock.bottom; mark[k * 4 + 2] = 255; continue; } // through: the edge that shows was made from the other side
        sum += h[k] - z; h[k] = z;
        let ux = ex, uy = ey;
        if (d2 < edge && len2 > 0) { const s = Math.min(1, t + Math.sqrt((R2 - d2) / len2)); ux = x - s * dx; uy = y - s * dy; } // floor: where the cutter last left this spot
        const q = 127 / Math.max(R, 1e-6); mark[k * 4] = 128 + ux * q; mark[k * 4 + 1] = 128 + uy * q; mark[k * 4 + 2] = 255; mark[k * 4 + 3] = Math.min(255, R * 4);
      }
    }
    sum *= cell * cell; this.removed += sum;
    return sum;
  }
}

/** The corners of every triangle of an STL file: x, y, z, x, y, z, ... */
export function triangles(buffer) {
  const v = new DataView(buffer), pts = [], head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(5, buffer.byteLength)));
  if (head === 'solid' && buffer.byteLength !== 84 + v.getUint32(80, true) * 50) for (const m of new TextDecoder().decode(buffer).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) pts.push(+m[1], +m[2], +m[3]);
  else for (let n = v.getUint32(80, true), i = 0; i < n; i++) for (let k = 0; k < 9; k++) pts.push(v.getFloat32(96 + i * 50 + k * 4, true));
  return pts;
}
/** Lays a part down for machining: its x or y axis points up instead of z. Changes the points; again centred, with the bottom at Z=0. */
export function layDown(pts, up) {
  if (up !== 'x' && up !== 'y') return pts;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let p = 0; p < pts.length; p += 3) { const [x, y, z] = [pts[p], pts[p + 1], pts[p + 2]], q = up === 'x' ? [-z, y, x] : [x, -z, y]; for (let k = 0; k < 3; k++) { pts[p + k] = q[k]; if (q[k] < lo[k]) lo[k] = q[k]; if (q[k] > hi[k]) hi[k] = q[k]; } }
  const off = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]; for (let p = 0; p < pts.length; p++) pts[p] -= off[p % 3]; return pts;
}
/** Top-down height map of a part STL (bottom at Z=0) on the stock's grid, in program coordinates (Z0 = top). Empty = -height. turned: the part lies turned over about Y, and its underside is Z0. up: the axis of the part that points up. */
export const heightsFromStl = (buffer, grid, height, turned = false, up = 'z') => heightsOf(layDown(triangles(buffer), up), grid, height, turned);
export function heightsOf(points, grid, height, turned) {
  const out = new Float32Array(grid.nx * grid.ny).fill(-height), pts = turned ? points.slice() : points;
  if (turned) for (let p = 0; p < pts.length; p += 3) { pts[p] = -pts[p]; pts[p + 2] = height - pts[p + 2]; }
  for (let p = 0; p < pts.length; p += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = pts.slice(p, p + 9), det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue; // vertical face
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - grid.x0) / grid.cell)), i1 = Math.min(grid.nx - 1, Math.floor((Math.max(ax, bx, cx) - grid.x0) / grid.cell));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - grid.y0) / grid.cell)), j1 = Math.min(grid.ny - 1, Math.floor((Math.max(ay, by, cy) - grid.y0) / grid.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = grid.x0 + i * grid.cell, y = grid.y0 + j * grid.cell;
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, w = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
      if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue;
      const k = j * grid.nx + i, z = u * az + w * bz + (1 - u - w) * cz - height; if (z > out[k]) out[k] = z;
    }
  }
  return out;
}

/** How low an end mill can bring the surface at a cell without touching the target: it leaves its own radius in inside corners. The tool may stand between two cells, so it is taken a little too big and its path a little too far away. */
function reachOf(grid, target, height, { d, ball }) {
  const R = d / 2, c = grid.cell, n = Math.ceil(R / c) + 1, near = [], tips = new Map(), up = (r) => (ball ? R - Math.sqrt(Math.max(0, R * R - r * r)) : 0);
  for (let b = -n; b <= n; b++) for (let a = -n; a <= n; a++) { const r = Math.hypot(a, b) * c; if (r <= R + 0.7 * c) near.push([a, b, up(Math.max(0, r - 0.7 * c)), r + c > R ? (ball && r <= R ? R : Infinity) : up(r + c)]); }
  const over = (i, j, f, s, pick) => { let v = s; for (const [a, b, z, w] of near) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < grid.nx && y < grid.ny) v = pick(v, f(x, y, z, w)); } return v; };
  const tip = (i, j) => {
    const k = j * grid.nx + i; if (ball && target[k] <= -height + 1e-4) return Infinity; // beyond the edge nothing is known about the floor
    if (!tips.has(k)) tips.set(k, over(i, j, (x, y, z) => target[y * grid.nx + x] - z, -Infinity, Math.max)); return tips.get(k);
  };
  return (i, j) => over(i, j, (x, y, _z, w) => (w === Infinity ? w : tip(x, y) + w), Infinity, Math.min);
}
/** Compares the machined stock with the design, ignoring one grid step around edges. Depths in mm. later: what is still closed may be opened from the other side; reach: [{ d, ball }], the tools whose radius stays in inside corners. */
export function compare(grid, target, height, cones = [], { later = false, reach = [] } = {}) {
  const lows = reach.map((t) => reachOf(grid, target, height, t)); let over = 0, left = 0, bad = 0, checked = 0;
  for (let j = 2; j < grid.ny - 2; j++) for (let i = 2; i < grid.nx - 2; i++) {
    const k = j * grid.nx + i; let lo = Infinity, hi = -Infinity;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const v = target[k + b * grid.nx + a]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const x = grid.x0 + i * grid.cell, y = grid.y0 + j * grid.cell, z = grid.h[k]; checked++;
    const cone = cones.some((c) => Math.hypot(x - c.x, y - c.y) <= c.r + grid.cell);
    const o = lo > -height + 1e-4 && !cone ? lo - z : 0; let l = later && lo <= -height + 1e-4 ? 0 : z - hi; if (l > 0.05 && lows.length) l = Math.max(0, z - Math.max(hi, ...lows.map((f) => f(i, j))));
    if (o > over) over = o; if (l > left) left = l; if (o > 0.05 || l > 0.05) bad++;
  }
  return { overcut: over, leftover: left, badShare: bad / checked };
}
