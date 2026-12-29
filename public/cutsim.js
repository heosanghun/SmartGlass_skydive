// The workpiece as a fine grid of heights. Each tool movement lowers every cell the tool sweeps over.
const T59 = Math.tan((59 * Math.PI) / 180);
export const profile = (tool, r) => tool.type === 'ball' ? tool.d / 2 - Math.sqrt(Math.max(0, (tool.d * tool.d) / 4 - r * r)) : tool.type === 'drill' ? r / T59 : tool.type === 'spot' || tool.type === 'chamfer' ? r : 0;

export class Stock {
  constructor(stock, cells = 260_000) {
    this.stock = stock;
    const { length: L, width: W, cx = 0, cy = 0 } = stock; // cx, cy: where the middle of the stock is in program coordinates
    this.cell = Math.max(0.1, Math.sqrt((L * W) / cells));
    this.nx = Math.ceil(L / this.cell) + 5; this.ny = Math.ceil(W / this.cell) + 5;
    this.x0 = cx - ((this.nx - 1) * this.cell) / 2; this.y0 = cy - ((this.ny - 1) * this.cell) / 2;
    this.h = new Float32Array(this.nx * this.ny); this.mark = new Uint8Array(this.nx * this.ny * 4); // mark: offset from the cutter centre / R, cut flag, R * 4
    this.reset();
  }
  /** Begins from a workpiece that is already partly machined (workpieceFromStl) instead of a plain block. */
  startFrom({ heights, hollows }) { if (heights.length !== this.h.length) throw new Error('소재 모양의 칸 수가 다릅니다'); this.start = heights; this.hollows = hollows; this.reset(); }
  reset() {
    const { shape, length: L, width: W, top, bottom, cx = 0, cy = 0 } = this.stock;
    for (let j = 0, k = 0; j < this.ny; j++) for (let i = 0; i < this.nx; i++, k++) {
      const x = this.x0 + i * this.cell - cx, y = this.y0 + j * this.cell - cy, r = Math.hypot(x, y);
      const inside = shape === 'box' ? Math.abs(x) <= L / 2 && Math.abs(y) <= W / 2 : r <= L / 2;
      this.h[k] = !inside ? bottom : this.start ? Math.min(top, Math.max(bottom, this.start[k])) : top;
      let dx = 0, dy = 0; // pretend a tool outside made the raw side faces, so they light correctly
      if (!inside) { if (shape !== 'box') { dx = -x / r; dy = -y / r; } else if (Math.abs(x) > L / 2) dx = -Math.sign(x); else dy = -Math.sign(y); }
      this.mark.set([128 + dx * 127, 128 + dy * 127, 0, 255], k * 4);
    }
    this.removed = 0; if (this.turned) this.turnOver(this.turned);
  }
  /** Puts in the workpiece another run has left, turned over about Y. height: of the finished part, which joins the two zero points. */
  turnOver(done) {
    this.turned = done; const { first, height } = done, { nx, ny, h } = this, { bottom } = this.stock; this.under ??= new Float32Array(nx * ny); // under: where the material of a cell ends below; cut down to there, nothing is left
    for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) {
      const q = j * nx + nx - 1 - i; this.under[k] = -height - first.h[q];
      if (first.mark[q * 4 + 2]) this.mark.set([255 - first.mark[q * 4], first.mark[q * 4 + 1], h[k] > bottom ? 0 : 255, first.mark[q * 4 + 3]], k * 4);
    }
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
        let t2 = t, far = d2; // on a slope the tool is lowest here a little before or after it is nearest
        if (dz !== 0 && len2 > 0 && (flat || tool.type === 'ball')) {
          const t0 = (x * dx + y * dy) / len2, len = Math.sqrt(len2), half = Math.sqrt(Math.max(0, R2 - (x - t0 * dx) ** 2 - (y - t0 * dy) ** 2)), slope = dz / len;
          t2 = t0 - (flat ? Math.sign(dz) * half : (slope * half) / Math.sqrt(1 + slope * slope)) / len; t2 = t2 < 0 ? 0 : t2 > 1 ? 1 : t2; far = Math.min(R2, (x - t2 * dx) ** 2 + (y - t2 * dy) ** 2);
        }
        const z = a.z + t2 * dz + (flat ? 0 : profile(tool, Math.sqrt(far)));
        if (z > h[k] + 1e-4) continue;
        if (under && z <= under[k] + 1e-3) { sum += Math.max(0, h[k] - Math.max(under[k], z)); h[k] = this.stock.bottom; mark[k * 4 + 2] = 255; continue; } // through: the edge that shows was made from the other side
        let old = h[k];
        if (this.hollows) for (const { from, to } of this.hollows) if (from[k] < old && z <= from[k] + 1e-3) { sum += old - from[k]; old = to[k]; } // cut through into the hollow below
        if (z < old) { sum += old - z; old = z; } h[k] = old;
        let ux = ex, uy = ey;
        if (d2 < edge && len2 > 0) { const s = Math.min(1, t + Math.sqrt((R2 - d2) / len2)); ux = x - s * dx; uy = y - s * dy; } // floor: where the cutter last left this spot
        const q = 127 / Math.max(R, 1e-6); mark[k * 4] = 128 + ux * q; mark[k * 4 + 1] = 128 + uy * q; mark[k * 4 + 2] = 255; mark[k * 4 + 3] = Math.min(255, R * 4);
      }
    }
    sum *= cell * cell; this.removed += sum;
    return sum;
  }
}

/** Calls hit(cell, z, facesUp) for every place where a vertical line through a grid cell meets the STL (bottom at Z=0), in program coordinates (Z0 = top). */
function scan(buffer, grid, height, hit) {
  const v = new DataView(buffer), pts = [], gx = grid.x0 + 3.7e-4, gy = grid.y0 + 2.3e-4; // a hair aside: a line exactly along a wall meets only half of its faces
  const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(5, buffer.byteLength)));
  if (head === 'solid' && buffer.byteLength !== 84 + v.getUint32(80, true) * 50) for (const m of new TextDecoder().decode(buffer).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) pts.push(+m[1], +m[2], +m[3]);
  else for (let n = v.getUint32(80, true), i = 0; i < n; i++) for (let k = 0; k < 9; k++) pts.push(v.getFloat32(96 + i * 50 + k * 4, true));
  for (let p = 0; p < pts.length; p += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = pts.slice(p, p + 9), det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-9) continue; // vertical face
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - gx) / grid.cell)), i1 = Math.min(grid.nx - 1, Math.floor((Math.max(ax, bx, cx) - gx) / grid.cell));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - gy) / grid.cell)), j1 = Math.min(grid.ny - 1, Math.floor((Math.max(ay, by, cy) - gy) / grid.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = gx + i * grid.cell, y = gy + j * grid.cell;
      const u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, w = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
      if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue;
      hit(j * grid.nx + i, u * az + w * bz + (1 - u - w) * cz - height, det > 0);
    }
  }
}

/** Top-down height map of a part STL on the stock's grid. Where there is no part: empty. */
export function heightsFromStl(buffer, grid, height, empty = -height) {
  const out = new Float32Array(grid.nx * grid.ny).fill(empty);
  scan(buffer, grid, height, (k, z) => { if (z > out[k]) out[k] = z; });
  return out;
}

/** A partly machined workpiece for Stock.startFrom: its heights, and the hollows below them, so that a plate cut away over a hollow opens it. */
export function workpieceFromStl(buffer, grid, height, empty) {
  const heights = heightsFromStl(buffer, grid, height, empty), hollows = [], near = 1e-3;
  for (let top = heights, found = true; found && hollows.length < 6;) {
    const from = new Float32Array(top.length).fill(-Infinity), to = new Float32Array(top.length).fill(empty); found = false;
    scan(buffer, grid, height, (k, z, up) => { if (!up && z < top[k] - near && z > from[k]) from[k] = z; });
    scan(buffer, grid, height, (k, z, up) => { if (up && z < from[k] - near && z > to[k]) to[k] = z; });
    for (let k = 0; k < top.length; k++) if (from[k] <= empty + near) from[k] = -Infinity; else found = true;
    if (found) hollows.push({ from, to }); top = to;
  }
  return { heights, hollows };
}

/** What the second side should look like: flat at Z0 where the part is solid, open where it is not. top: the first side's design heights on the same grid. */
export const turnedDesign = (top, grid, height) => top.map((_, k) => { const i = k % grid.nx; return top[k - i + grid.nx - 1 - i] > -height + 1e-3 ? 0 : -height; });

/** Compares the machined stock with the design, ignoring one grid step around edges. Depths in mm. */
export function compare(grid, target, height, cones = []) {
  let over = 0, left = 0, bad = 0, checked = 0, standing = 0;
  for (let j = 2; j < grid.ny - 2; j++) for (let i = 2; i < grid.nx - 2; i++) {
    const k = j * grid.nx + i; let lo = Infinity, hi = -Infinity;
    for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const v = target[k + b * grid.nx + a]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const x = grid.x0 + i * grid.cell, y = grid.y0 + j * grid.cell, z = grid.h[k]; checked++;
    const cone = cones.some((c) => Math.hypot(x - c.x, y - c.y) <= c.r + grid.cell);
    const o = lo > -height + 1e-4 && !cone ? lo - z : 0, l = z - hi;
    if (o > over) over = o; if (l > left) left = l; if (l > 0.05) standing += l; if (o > 0.05 || l > 0.05) bad++;
  }
  return { overcut: over, leftover: left, badShare: bad / checked, leftVolume: standing * grid.cell * grid.cell };
}
