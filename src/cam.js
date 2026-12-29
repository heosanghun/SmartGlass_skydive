// Turns a validated part spec into a 3-axis milling program (FANUC style, tool-centre path, G54 = part centre, Z0 = finished top).
// Cutting data are general starting values for carbide tools. They are not proven on a real machine.
import { curved, deepest, flip, floorOf } from '../public/floor.js';
import { Region, segLength } from './region.js';

export const CUT = { // vc m/min, fz as a share of tool diameter, ap/ae as a share of diameter; drill vc and feed per rev share
  AL6061: { vc: 250, fz: 0.008, ap: 0.5, dvc: 80, df: 0.02 }, AL7075: { vc: 220, fz: 0.0075, ap: 0.5, dvc: 70, df: 0.02 },
  S45C: { vc: 120, fz: 0.005, ap: 0.3, dvc: 60, df: 0.016 }, SUS304: { vc: 70, fz: 0.004, ap: 0.25, dvc: 30, df: 0.012 },
  BRASS: { vc: 180, fz: 0.007, ap: 0.4, dvc: 80, df: 0.018 }, POM: { vc: 250, fz: 0.01, ap: 0.7, dvc: 80, df: 0.025 },
};
const ENDMILLS = [1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16];
export const S_MAX = 10000, SAFE = 30, NEAR = 2, SIDE = 3, TOP = 1, GRIP = 8, BELOW = 0.5, LEAVE = 0.2;

export const num = (v) => { const s = (Math.round(v * 1000) / 1000 || 0).toFixed(3).replace(/0+$/, ''); return s; }; // FANUC wants the decimal point
const LABEL = { face: '페이스밀', end: '엔드밀', ball: '볼엔드밀', drill: '드릴', spot: '센터드릴', chamfer: '면취공구' };
export const CODE = { face: 'FACE MILL', end: 'END MILL', ball: 'BALL END MILL', drill: 'DRILL', spot: 'SPOT DRILL', chamfer: 'CHAMFER MILL' };
/** A cutter with its speed and feed for the material. */
export function cutter(type, d, cut) {
  const flutes = type === 'face' ? 5 : type === 'end' && d >= 50 ? 6 : type === 'end' && d >= 20 ? 4 : type === 'end' && d >= 3 ? 3 : 2, drill = type === 'drill' || type === 'spot';
  const rpm = Math.min(S_MAX, Math.round(((drill ? cut.dvc : cut.vc) * 1000) / (Math.PI * d) / 10) * 10);
  const feed = drill ? rpm * d * cut.df : rpm * flutes * (type === 'face' ? 0.1 : Math.min(0.15, Math.max(0.005, d * cut.fz)));
  return { type, d, flutes, rpm, feed: Math.max(20, Math.round(feed)), reach: 0, name: `${LABEL[type]} Ø${+d.toFixed(2)}` };
}
export const stick = (t) => Math.max(t.reach + 6, 3 * t.d, 22);
const fit = (limit) => ENDMILLS.filter((d) => d <= limit + 1e-9).at(-1);

/** side 2: the part is turned over about the Y axis (X changes sign) and what the vise held is taken off, then the features of the underside are cut. Z0 is then the finished bottom. */
export function makeProgram(spec, { number = 1, side = 1 } = {}) {
  const { base, corners, material } = spec, { holes = [], pockets = [], cavities = [] } = side === 2 ? flip(spec.bottom) : spec, cut = CUT[material], H = base.height;
  const box = base.shape === 'box', warnings = [], tools = [], tasks = [], lines = [], ops = [], cones = [];
  const L = box ? base.length : base.diameter, W = box ? base.width : base.diameter;
  const stock = { shape: base.shape, length: L + 2 * SIDE, width: W + 2 * SIDE, top: TOP, bottom: -(H + GRIP) };

  function tool(type, d, reach) {
    let t = tools.find((x) => x.type === type && x.d === d);
    if (!t) tools.push(t = cutter(type, d, cut));
    t.reach = Math.max(t.reach, reach);
    return t;
  }
  const task = (phase, t, name, run) => tasks.push({ phase, t, name, run });

  // --- output helpers ---
  const at = { x: null, y: null, z: null, f: null, g: null };
  const out = (s) => lines.push(s);
  function move(g, p, f, extra = '') {
    let s = '';
    for (const a of ['x', 'y', 'z']) if (p[a] !== undefined && (extra || num(p[a]) !== (at[a] === null ? null : num(at[a])))) { s += ` ${a.toUpperCase()}${num(p[a])}`; at[a] = p[a]; }
    if (!s) return;
    if (f !== undefined && g !== 0 && f !== at.f) { extra += ` F${Math.round(f)}`; at.f = f; }
    out((at.g === g && !extra.includes('I') ? s.trim() : `G${g}${s}`) + extra); at.g = g;
  }
  const rapid = (p) => move(0, p), line = (p, f) => move(1, p, f);
  // arc to p around c; ccw = G3
  const arc = (p, c, ccw, f) => move(ccw ? 3 : 2, p, f, ` I${num(c.x - at.x)} J${num(c.y - at.y)}`);
  const levels = (from, to, step) => { const n = Math.max(1, Math.ceil((from - to) / step - 1e-6)); return Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n); };

  // A closed path starting and ending at its left-hand middle point. d = distance outward from the shape's wall.
  function outer(d, f) { // clockwise = climb milling outside
    if (!box) { const r = L / 2 + d; return arc({ x: -r, y: 0 }, { x: 0, y: 0 }, false, f); }
    const x = L / 2, y = W / 2, c = corners.size;
    if (corners.type === 'chamfer') {
      const v = [[-x, y - c], [-x + c, y], [x - c, y], [x, y - c], [x, -y + c], [x - c, -y], [-x + c, -y], [-x, -y + c]];
      v.forEach((p, i) => {
        const q = v[(i + 1) % 8], o = v[(i + 7) % 8];
        const nrm = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; }; // left of a clockwise edge = outside
        const n0 = nrm(o, p), n1 = nrm(p, q);
        line({ x: p[0] + n0[0] * d, y: p[1] + n0[1] * d }, f); arc({ x: p[0] + n1[0] * d, y: p[1] + n1[1] * d }, { x: p[0], y: p[1] }, false, f);
      });
      return line({ x: -x - d, y: 0 }, f);
    }
    const r = corners.type === 'fillet' ? c : 0, X = x + d, Y = y + d, k = r + d;
    line({ x: -X, y: Y - k }, f); arc({ x: -X + k, y: Y }, { x: -X + k, y: Y - k }, false, f);
    line({ x: X - k, y: Y }, f); arc({ x: X, y: Y - k }, { x: X - k, y: Y - k }, false, f);
    line({ x: X, y: -Y + k }, f); arc({ x: X - k, y: -Y }, { x: X - k, y: -Y + k }, false, f);
    line({ x: -X + k, y: -Y }, f); arc({ x: -X, y: -Y + k }, { x: -X + k, y: -Y + k }, false, f);
    line({ x: -X, y: 0 }, f);
  }
  function inner(c, hx, hy, r, f) { // counter-clockwise = climb milling inside; hx, hy, r describe the tool-centre path
    if (r === null) return arc({ x: c.x - hx, y: c.y }, c, true, f);
    const X = (s) => c.x + s * hx, Y = (s) => c.y + s * hy, k = Math.min(Math.max(r, 0), hx, hy);
    const corner = (p, o) => k > 1e-6 && arc(p, o, true, f);
    line({ x: X(-1), y: Y(-1) + k }, f); corner({ x: X(-1) + k, y: Y(-1) }, { x: X(-1) + k, y: Y(-1) + k });
    line({ x: X(1) - k, y: Y(-1) }, f); corner({ x: X(1), y: Y(-1) + k }, { x: X(1) - k, y: Y(-1) + k });
    line({ x: X(1), y: Y(1) - k }, f); corner({ x: X(1) - k, y: Y(1) }, { x: X(1) - k, y: Y(1) - k });
    line({ x: X(-1) + k, y: Y(1) }, f); corner({ x: X(-1), y: Y(1) - k }, { x: X(-1) + k, y: Y(1) - k });
    line({ x: X(-1), y: c.y }, f);
  }

  let vise = null; const reach = []; // reach: tools that leave their own radius in inside corners
   if (side === 2) second(); else { first(); outside(); }

  // --- facing ---
  function first() {
  const face = tool('face', 50, TOP);
  task(0, face, '윗면 가공', () => {
    const n = Math.ceil(stock.width / (0.7 * face.d)), far = stock.length / 2 + face.d / 2 + 5;
    for (let i = 0; i < n; i++) {
      const y = -stock.width / 2 + ((i + 0.5) * stock.width) / n, s = i % 2 ? 1 : -1;
      if (!i) { rapid({ x: s * far, y }); rapid({ z: NEAR + TOP }); line({ z: 0 }, face.feed); } else line({ y }, face.feed);
      line({ x: -s * far }, face.feed);
    }
    rapid({ z: SAFE });
  });
  }

  // --- outside contour ---
  function outside() {
    const t = tool('end', Math.min(L, W) >= 30 ? 12 : 8, H + BELOW), R = t.d / 2, f = t.feed, bottom = -(H + BELOW);
    const c = corners.size;
    const reach = !box ? SIDE : Math.SQRT2 * SIDE + (corners.type === 'fillet' ? 0.4143 * c : corners.type === 'chamfer' ? c / Math.SQRT2 : 0);
    const rings = Math.ceil(Math.max(0, reach - t.d + 0.5) / (0.7 * t.d));
    const pass = (d, z, feed) => {
      const e = L / 2 + d, k = SIDE + 2;
      rapid({ x: -e - k, y: -k }); rapid({ z: Math.min(z + NEAR, SAFE) }); line({ z }, feed);
      arc({ x: -e, y: 0 }, { x: -e - k, y: 0 }, true, feed); outer(d, feed); arc({ x: -e - k, y: k }, { x: -e - k, y: 0 }, true, feed);
    };
    task(1, t, '바깥 윤곽 황삭', () => { for (const z of levels(0, bottom, cut.ap * t.d)) for (let i = rings; i >= 0; i--) pass(R + LEAVE + i * 0.7 * t.d, z, f); rapid({ z: SAFE }); });
    task(1, t, '바깥 윤곽 정삭', () => { for (const z of levels(0, bottom, 2 * t.d)) pass(R, z, f * 0.6); rapid({ z: SAFE }); });
    if (H > 4 * t.d) warnings.push(`두께 ${H}mm는 Ø${t.d} 엔드밀로 한 번에 깎기에 깊습니다. 긴 공구나 뒤집기 가공이 필요합니다.`);
  }

  // --- pockets, counterbores and large holes share one routine: helix in, clear outwards, finish the wall ---
  function clear(t, c, hx, hy, r, zTop, zEnd) { // hx, hy = half size of the opening; r = corner radius, null = round
    const R = t.d / 2, ae = 0.45 * t.d, f = t.feed, ox = hx - R - LEAVE, oy = hy - R - LEAVE;
    const rings = []; for (let o = 0; Math.min(ox, oy) - o > 0.02; o += ae) rings.unshift(o);
    if (!rings.length) rings.push(0);
    const X = Math.max(ox, 0.02), Y = Math.max(oy, 0.02), rh = Math.max(0.02, Math.min(0.4 * t.d, X, Y));
    rapid({ x: c.x - rh, y: c.y }); rapid({ z: zTop + NEAR });
    let z = zTop + 0.2; line({ z }, f * 0.5);
    for (const level of levels(zTop, zEnd, cut.ap * t.d)) {
      for (const h of levels(z, level, Math.max(0.05, 0.33 * rh))) arc({ x: c.x - rh, y: c.y, z: h }, c, true, f * 0.5);
      arc({ x: c.x - rh, y: c.y }, c, true, f); z = level;
      for (const o of rings) { line({ x: c.x - Math.max(X - o, 0.02), y: c.y }, f); inner(c, Math.max(X - o, 0.02), Math.max(Y - o, 0.02), r === null ? null : r - R - LEAVE - o, f); }
      rapid({ z: level + 0.5 }); rapid({ x: c.x - rh, y: c.y }); line({ z: level }, f * 0.5);
    }
    rapid({ z: zTop + NEAR });
  }
  function wall(t, c, hx, hy, r, zTop, zEnd, extra = 0) { // finish pass(es), first `extra` mm away from the wall for what a bigger tool left in corners
    const R = t.d / 2, X = hx - R, Y = hy - R, f = t.feed * 0.6, ae = 0.45 * t.d, n = Math.ceil(extra / ae);
    let done = zTop + NEAR - 0.5; // finished down to here: below it roughing has left stock on the wall, so go down at feed, not in rapid
    for (const z of levels(zTop, zEnd, extra ? cut.ap * t.d : 2 * t.d)) { for (let i = n; i >= 0; i--) {
      const x = X - i * ae, y = Y - i * ae; if (Math.min(x, y) <= 0.02) continue;
      const k = Math.min(0.25 * t.d, x, y);
      if (i === n) { rapid({ x: c.x - x + k, y: c.y + k }); rapid({ z: done + 0.5 }); line({ z }, f); } else line({ x: c.x - x + k, y: c.y + k }, f);
      arc({ x: c.x - x, y: c.y }, { x: c.x - x + k, y: c.y }, true, f); inner(c, x, y, r === null ? null : r - R - i * ae, f);
      arc({ x: c.x - x + k, y: c.y - k }, { x: c.x - x + k, y: c.y }, true, f);
    } done = z; }
    rapid({ z: SAFE });
  }
  const small = (size, what) => { const d = fit(0.7 * size); if (d) return d; warnings.push(`${what}이 너무 좁아 특수 공구가 필요합니다.`); return Math.round(60 * size) / 100; };

  pockets.forEach((p, i) => {
    const name = pockets.length > 1 ? `${i + 1}번 포켓` : '포켓', side = Math.min(p.length, p.width), rough = Math.min(small(side, name), 16);
    let fine = p.corner_radius > 0 ? Math.min(rough, fit(2 * p.corner_radius) ?? 1) : Math.min(rough, 4);
    if (p.corner_radius < fine / 2 - 1e-9) warnings.push(`${name} 안쪽 모서리는 공구가 둥글어 R${fine / 2}로 남습니다.`);
    const r = Math.max(p.corner_radius, fine / 2), a = tool('end', rough, p.depth), b = tool('end', fine, p.depth), hx = p.length / 2, hy = p.width / 2;
    if (p.depth > 5 * fine) warnings.push(`${name} 깊이 ${p.depth}mm는 Ø${fine} 엔드밀에 깊습니다. 공구가 휘거나 부러질 수 있습니다.`);
    task(2 - rough / 100, a, `${name} 황삭`, () => { clear(a, p, hx, hy, r, 0, -p.depth); rapid({ z: SAFE }); });
    const extra = Math.max(0, 0.4143 * (rough / 2 + LEAVE - r)) + LEAVE;
    task(3 - fine / 100, b, `${name} 정삭`, () => wall(b, p, hx, hy, r, 0, -p.depth, fine < rough ? extra : 0));
  });

  // --- free-form pockets with islands ---
  const onPart = (x, y) => box ? Math.abs(x) < L / 2 && Math.abs(y) < W / 2 : Math.hypot(x, y) < L / 2;
  const regions = cavities.map((c) => ({ ...c, region: new Region(c) }));
  regions.forEach(({ depth: d0, region }, i) => { const depth = Math.max(d0, deepest(cavities[i]));
    const name = regions.length > 1 ? `${i + 1}번 윤곽 포켓` : '윤곽 포켓', shape = curved(cavities[i]) ? floorOf(cavities[i]) : null, fits = ENDMILLS.filter((d) => d >= 2).reverse().map((d) => [d, region.unreachable(d / 2 + 0.02, onPart)]);
    const [d, miss] = fits.find(([, m]) => m < 0.003) ?? fits.reduce((a, b) => (b[1] < a[1] ? b : a));
    if (miss >= 0.003) warnings.push(`${name}에 공구가 들어가지 못하는 좁은 곳이 있습니다.`);
    if (depth > 5 * d) warnings.push(`${name} 깊이 ${depth}mm는 Ø${d} 엔드밀에 깊습니다.`);
    const t = tool('end', d, depth), R = d / 2, f = t.feed, slope = Math.tan((3 * Math.PI) / 180), ae = 0.45 * d;
    const go = (s, z, feed) => (s.cx === undefined ? line({ x: s.x, y: s.y, z }, feed) : arc({ x: s.x, y: s.y, ...(num(z) === num(at.z) ? {} : { z }) }, { x: s.cx, y: s.cy }, s.ccw, feed));
    const nearest = (loop) => { let b = 0, m = Infinity; loop.forEach((s, k) => { const l = Math.hypot(s.x - (at.x ?? 0), s.y - (at.y ?? 0)); if (l < m) { m = l; b = k; } }); return [...loop.slice(b + 1), ...loop.slice(0, b + 1)]; };
    if (shape) return sculpt(cavities[i], region, name, shape, t);
    if (region.corners(onPart).length) { reach.push({ d }); warnings.push(`${name}의 뾰족한 안쪽 구석은 공구가 둥글어 R${d / 2}로 남습니다.`); }
    task(2 - d / 100, t, `${name} 황삭`, () => {
      const rings = []; for (let v = R + LEAVE; v < region.field().max - 0.02; v += ae) rings.unshift(...region.loops(v));
      let top = 0;
      for (const level of levels(0, -depth, cut.ap * d)) {
        for (const ring of rings) {
          const loop = nearest(ring), s = loop.at(-1), gap = at.z === level ? Math.hypot(s.x - at.x, s.y - at.y) : Infinity;
          const clearWay = gap < 1.5 * ae && [0.25, 0.5, 0.75].every((k) => region.at(at.x + k * (s.x - at.x), at.y + k * (s.y - at.y)) >= R + LEAVE - 0.01);
          if (clearWay) { line({ x: s.x, y: s.y }, f); for (const e of loop) go(e, level, f); continue; }
          rapid({ z: SAFE / 6 }); rapid({ x: s.x, y: s.y }); if (top + 0.5 < SAFE / 6) rapid({ z: top + 0.5 });
          let z = top + 0.1, k = 0, prev = s; line({ z }, f * 0.5);
          while (z > level + 1e-9) { const e = loop[k % loop.length]; z = Math.max(level, z - segLength(prev, e) * slope); go(e, z, f * 0.5); prev = e; k++; }
          for (let m = 0; m < loop.length; m++) go(loop[(k + m) % loop.length], level, f); // one full lap at depth
        }
        top = level;
      }
      rapid({ z: SAFE });
    });
    task(3 - d / 100, t, `${name} 정삭`, () => {
      for (const ring of region.loops(R)) {
        const loop = nearest(ring), s = loop.at(-1), h = 1e-3, gx = (region.at(s.x + h, s.y) - region.at(s.x - h, s.y)) / (2 * h), gy = (region.at(s.x, s.y + h) - region.at(s.x, s.y - h)) / (2 * h);
        let off = 1.5; while (off > 0.05 && region.at(s.x + gx * off, s.y + gy * off) < R + off * 0.7) off /= 2;
        rapid({ x: s.x + gx * off, y: s.y + gy * off });
        let done = NEAR - 0.5; for (const z of levels(0, -depth, 2 * d)) { rapid({ z: done + 0.5 }); done = z; line({ z }, f * 0.5); line({ x: s.x, y: s.y }, f * 0.6); for (const e of loop) go(e, z, f * 0.6); line({ x: s.x + gx * off, y: s.y + gy * off }, f * 0.6); }
        rapid({ z: SAFE / 6 });
      }
      rapid({ z: SAFE });
    });
  });

  /** A floor that slopes, winds or is round: steps with an end mill, then its walls, then the floor in fine lines with a ball end mill. */
  function sculpt(c, region, name, shape, t) {
    const R = t.d / 2, f = t.feed, ae = 0.45 * t.d, deep = deepest(c), slope = Math.tan((3 * Math.PI) / 180), rest = 0.3, hollow = c.floor.type === 'bowl' || c.floor.type === 'trough';
    const db = [2, 3, 4, 6].filter((v) => v <= t.d && (!hollow || v < 1.6 * c.floor.size)).at(-1) ?? 2, b = tool('ball', db, deep), Rb = db / 2;
    let near = 1; if (shape.turn) near = Math.max(1, -region.at(c.floor.x, c.floor.y)); // a winding floor is steepest close to its centre, where an island usually stands
    const steep = Math.min(4, shape.steep / near), step = Math.max(0.15, (0.1 * db) / Math.sqrt(1 + steep * steep)); reach.push({ d: db, ball: true });
    const points = (loop, gap) => { let a = loop.at(-1); const out = []; for (const s of loop) { const n = Math.max(1, Math.ceil(segLength(a, s) / gap)); if (s.cx === undefined) for (let k = 1; k <= n; k++) out.push({ x: a.x + ((s.x - a.x) * k) / n, y: a.y + ((s.y - a.y) * k) / n }); else { const r = Math.hypot(a.x - s.cx, a.y - s.cy), a0 = Math.atan2(a.y - s.cy, a.x - s.cx), w = (segLength(a, s) / r) * (s.ccw ? 1 : -1); for (let k = 1; k <= n; k++) out.push({ x: s.cx + r * Math.cos(a0 + (w * k) / n), y: s.cy + r * Math.sin(a0 + (w * k) / n) }); } a = s; } return out; };
    const highest = (p) => shape.drop(p.x, p.y, 1.5 * t.d, false) + rest + 0.5; // above all that the end mill can have left around p
    const height = (p, r, round, add) => { const z = shape.drop(p.x, p.y, r, round) + add; return { x: p.x, y: p.y, z: z > -0.004 + add ? Math.max(z, 0.3) : z }; };
    const split = (a, b, r, round, add, n) => { if (!n) return [b]; const m = height({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, r, round, add); if (Math.abs(a.z - b.z) < 0.4 && Math.abs(m.z - (a.z + b.z) / 2) < 0.008) return [b]; return [...split(a, m, r, round, add, n - 1), ...split(m, b, r, round, add, n - 1)]; }; // closer points at a step or a bend
    const heights = (pts, r, round, add) => { const h = pts.map((p) => height(p, r, round, add)); return h.flatMap((p, i) => split(h[(i + h.length - 1) % h.length], p, r, round, add, 5)); }; // where the floor has come up to the face there is nothing to cut
    const startNear = (pts) => { let k = 0, m = Infinity; pts.forEach((p, i) => { const l = Math.hypot(p.x - (at.x ?? 0), p.y - (at.y ?? 0)); if (l < m) { m = l; k = i; } }); return [...pts.slice(k), ...pts.slice(0, k + 1)]; }; // closed: the first point comes again at the end
    const follow = (pts, feed, tol = 0.004) => { for (let i = 0; i < pts.length - 1;) { // the fewest straight lines within tol
      const fits = (j) => { const p = pts[i], q = pts[j], v = [q.x - p.x, q.y - p.y, q.z - p.z], l2 = v[0] ** 2 + v[1] ** 2 + v[2] ** 2; if (l2 < 1e-12) return false; for (let k = i + 1; k < j; k++) { const w = [pts[k].x - p.x, pts[k].y - p.y, pts[k].z - p.z], s = (w[0] * v[0] + w[1] * v[1] + w[2] * v[2]) / l2; if (Math.hypot(w[0] - s * v[0], w[1] - s * v[1], w[2] - s * v[2]) > tol) return false; } return true; };
      let j = i + 1; while (j + 1 < pts.length && j - i < 200 && fits(j + 1)) j++; line({ x: pts[j].x, y: pts[j].y, z: pts[j].z }, feed); i = j; } };
    const bridge = (p, gap) => at.z !== null && at.z < NEAR && Math.hypot(p.x - at.x, p.y - at.y) < gap && Math.abs(p.z - at.z) < gap * (steep + 0.2);
    task(2 - t.d / 100, t, `${name} 황삭`, () => {
      const rings = []; for (let v = R + LEAVE; v < region.field().max - 0.02; v += ae) rings.unshift(...region.loops(v)); const paths = rings.map((r) => heights(points(r, 0.8), R, false, rest)); let top = 0;
      for (const level of levels(0, -deep + rest, cut.ap * t.d)) {
        for (const path of paths) {
          if (path.every((p) => p.z >= top - 1e-6)) continue; // finished in the step before
          const pts = startNear(path), z0 = Math.min(NEAR, Math.max(top + 0.5, highest(pts[0]))); rapid({ z: SAFE / 6 }); rapid({ x: pts[0].x, y: pts[0].y }); rapid({ z: z0 });
          let way = 0, prev = pts[0], k = 0; const ramp = []; const z1 = Math.min(z0, Math.max(top, pts[0].z) + 0.1); line({ z: z1 }, f * 0.5);
          for (;; k++) { const p = pts[k % (pts.length - 1)]; way += Math.hypot(p.x - prev.x, p.y - prev.y); prev = p; const low = z1 - way * slope; ramp.push({ x: p.x, y: p.y, z: Math.max(level, p.z, low) }); if (low <= level) break; }
          follow([{ x: at.x, y: at.y, z: at.z }, ...ramp], f * 0.5, 0.01);
          const lap = []; for (let m = 0; m < pts.length; m++) { const p = pts[(k + m) % (pts.length - 1)]; lap.push({ x: p.x, y: p.y, z: Math.max(level, p.z) }); } follow(lap, f, 0.01);
        }
        top = level;
      }
      rapid({ z: SAFE });
    });
    task(3 - t.d / 100, t, `${name} 벽 정삭`, () => {
      for (const ring of region.loops(R)) {
        const pts = startNear(heights(points(ring, 0.8), R, false, 0)), s = pts[0], h = 1e-3, gx = (region.at(s.x + h, s.y) - region.at(s.x - h, s.y)) / (2 * h), gy = (region.at(s.x, s.y + h) - region.at(s.x, s.y - h)) / (2 * h);
        let off = 1.5; while (off > 0.05 && region.at(s.x + gx * off, s.y + gy * off) < R + off * 0.7) off /= 2; const x = s.x + gx * off, y = s.y + gy * off;
        rapid({ x, y }); let top = 0; for (const level of levels(0, -deep, 2 * t.d)) { if (pts.every((p) => p.z >= top - 1e-6) && top < 0) break; const z = Math.max(level, s.z, shape.drop(x, y, R, false)); rapid({ z: Math.min(NEAR, Math.max(top + 0.5, highest({ x, y }))) }); line({ z }, f * 0.5); follow([{ x, y, z }, ...pts.map((p) => ({ ...p, z: Math.max(level, p.z) })), { x, y, z }], f * 0.6); rapid({ z: SAFE / 6 }); top = level; }
      }
      rapid({ z: SAFE });
    });
    task(3.6, b, `${name} 바닥 곡면`, () => {
      for (let v = Rb; v < region.field().max - 0.01; v += step) for (const ring of region.loops(v)) {
        const path = heights(points(ring, 0.5), Rb, true, 0); if (path.every((p) => p.z > 0)) continue; const pts = startNear(path), s = pts[0];
        if (!bridge(s, 3 * step)) { rapid({ z: SAFE / 6 }); rapid({ x: s.x, y: s.y }); rapid({ z: Math.min(NEAR, highest(s)) }); } line(s, b.feed * 0.6); follow(pts, b.feed);
      }
      rapid({ z: SAFE });
    });
    warnings.push(`${name}은 바닥이 평평하지 않아 볼엔드밀 Ø${db}로 깎습니다. 벽과 만나는 구석에는 R${Rb} 정도가 남습니다.`);
  }

  const floorAt = (h) => Math.max(h.cbore_depth, ...regions.filter((c) => c.region.at(h.x, h.y) >= h.diameter / 2 - 1e-6).map((c) => (curved(c) ? -floorOf(c).drop(h.x, h.y, h.diameter / 2, false) : c.depth)), ...pockets.filter((p) => Math.abs(h.x - p.x) + h.diameter / 2 <= p.length / 2 && Math.abs(h.y - p.y) + h.diameter / 2 <= p.width / 2).map((p) => p.depth), 0);
  const bore = (c, d, zTop, zEnd, name, phase) => {
    const t = tool('end', Math.min(small(d, name), 16), -zEnd);
    task(phase - t.d / 100, t, name, () => { clear(t, c, d / 2, d / 2, null, zTop, zEnd); wall(t, c, d / 2, d / 2, null, zTop, zEnd); });
  };
  const drills = new Map();
  const open = side === 2 ? flip(spec).holes.filter((h) => !h.depth || h.depth >= H) : []; // drilled through from the first side
  for (const h of holes) {
    if (h.cbore_diameter > 0) bore(h, h.cbore_diameter, 0, -h.cbore_depth, `자리파기 Ø${h.cbore_diameter}`, 3.2);
    const through = !h.depth || h.depth >= H, top = -floorAt(h);
    if (-top >= (h.depth || H) || open.some((o) => Math.hypot(o.x - h.x, o.y - h.y) < 0.01 && o.diameter >= h.diameter)) continue; // already open
    if (h.diameter > 13) { bore(h, h.diameter, top, through ? -(H + BELOW) : -h.depth, `큰 구멍 Ø${h.diameter}`, 3.4); continue; }
    const tip = (h.diameter / 2) / Math.tan((59 * Math.PI) / 180);
    let z = -(H + tip + BELOW);
    if (!through) {
      z = -(h.depth + tip);
      if (h.depth + tip > H - 0.5) { z = -h.depth; warnings.push(`Ø${h.diameter} 막힌 구멍은 바닥이 얇아 드릴 끝을 깊이에 맞췄습니다.`); }
      cones.push({ x: h.x, y: h.y, r: h.diameter / 2 });
    }
    if (-z + top > 8 * h.diameter) warnings.push(`Ø${h.diameter} 구멍은 지름에 비해 깊어 전용 드릴이 필요할 수 있습니다.`);
    if (!drills.has(h.diameter)) drills.set(h.diameter, []);
    // room around the hole for the spot drill's body when the hole starts below the top
    const room = top === 0 ? Infinity : h.cbore_depth > 0 ? h.cbore_diameter / 2 : Math.max(...regions.map((c) => c.region.at(h.x, h.y)), ...pockets.map((p) => Math.min(p.length / 2 - Math.abs(h.x - p.x), p.width / 2 - Math.abs(h.y - p.y))));
    drills.get(h.diameter).push({ x: h.x, y: h.y, top, z, room });
  }
  const cycle = (t, list, z, g) => {
    list.forEach((h, i) => {
      const words = `X${num(h.x)} Y${num(h.y)}`, prev = list[i - 1], same = prev && prev.top === h.top && z(prev) === z(h);
      if (!i) rapid({ x: h.x, y: h.y });
      out(same ? words : `G98 ${g === 83 ? 'G83' : 'G81'} ${words} Z${num(z(h))} R${num(h.top + NEAR)}${g === 83 ? ` Q${num((cut.ap >= 0.4 ? 1 : 0.5) * t.d)}` : ''} F${t.feed}`);
    });
    out('G80'); Object.assign(at, { x: list.at(-1).x, y: list.at(-1).y, z: SAFE, g: null, f: null });
  };
  if (drills.size) {
    const all = [...drills].flatMap(([d, list]) => list.map((h) => ({ ...h, d }))).filter((h) => h.room >= 3.2);
    if (all.length) { const t = tool('spot', 6, Math.max(...all.map((h) => -h.top)) + 3); task(4, t, '센터 자리 내기', () => cycle(t, all, (h) => h.top - Math.min(0.4 * h.d, 2.5), 81)); }
    for (const [d, list] of [...drills].sort((a, b) => b[0] - a[0])) {
      const q = tool('drill', d, Math.max(...list.map((h) => -h.z)));
      task(5 - d / 100, q, `Ø${d} 드릴 ${list.length}개`, () => cycle(q, list, (h) => h.z, 83));
    }
  }

  // --- top rim of a round part ---
  if (side === 1 && !box && corners.type === 'chamfer') {
    const c = corners.size, over = Math.min(1, H + BELOW - c), d = [10, 20].find((v) => v / 2 >= c + over + 0.2) ?? Math.ceil(2 * (c + over + 0.5));
    if (d > 20) warnings.push(`C${c} 모따기는 큰 전용 공구가 필요합니다.`);
    const t = tool('chamfer', d, c + over), r = L / 2 + over;
    task(6, t, '윗모서리 모따기', () => { rapid({ x: -r - d, y: 0 }); rapid({ z: NEAR }); line({ z: -c - over }, t.feed); line({ x: -r }, t.feed); outer(over, t.feed * 0.6); line({ x: -r - d }, t.feed); rapid({ z: SAFE }); });
  } else if (side === 1 && !box && corners.type === 'fillet') {
    const c = corners.size, t = tool('ball', 6, c), R = 3, n = Math.min(120, Math.ceil(((Math.PI / 2) * (c + R)) / 0.35));
    task(6, t, '윗모서리 둥글리기', () => {
      for (let i = 0; i <= n; i++) {
        const a = (Math.PI / 2) * (i / n), r = L / 2 - c + (c + R) * Math.sin(a), z = -c + (c + R) * Math.cos(a) - R;
        if (!i) { rapid({ x: -r, y: 0 }); rapid({ z: NEAR }); }
        line({ x: -r, y: 0, z }, t.feed); arc({ x: -r, y: 0 }, { x: 0, y: 0 }, false, t.feed);
      }
      rapid({ z: SAFE });
    });
  }

  return program();

  // --- second side: face off the slab that was in the vise ---
  function second() {
    const t = tool('face', 50, GRIP), n = Math.ceil(stock.width / (0.7 * t.d)), far = stock.length / 2 + t.d / 2 + 5, FINE = 0.3;
    const layer = (z, feed, s0) => { for (let i = 0; i < n; i++) {
      const y = -stock.width / 2 + ((i + 0.5) * stock.width) / n, s = (i + s0) % 2 ? 1 : -1;
      if (!i) { rapid({ x: s * far, y }); rapid({ z: Math.min(SAFE, z + NEAR + 2) }); line({ z }, feed); } else line({ y }, feed);
      line({ x: -s * far }, feed);
    } rapid({ z: SAFE }); };
    task(0, t, '바닥면 황삭', () => levels(GRIP, FINE, 2).forEach((z) => layer(z, t.feed, 0)));
    task(1, t, '바닥면 정삭', () => layer(0, t.feed * 0.6, 0));
    warnings.push('좌우로 뒤집어 물리고, 평행블록에서 두께만큼 올라온 곳을 Z0으로 잡으세요.', '1차에서 다듬은 옆면을 물게 됩니다. 자국이 나지 않게 보호판을 대고 약하게 조이세요.');
    if (spec.cavities?.length || spec.pockets.length) warnings.push('파낸 면이 아래로 갑니다. 얇은 벽이 눌리지 않는지 확인하세요.');
    // the jaws hold the sides below what is cut away at the edge of the underside
    const edge = Math.max(0, ...cavities.filter((c) => { const r = new Region(c), m = 0.5; return Array.from({ length: 200 }, (_, i) => { const a = (Math.PI * i) / 100; if (!box) return [(L / 2 - m) * Math.cos(a), (L / 2 - m) * Math.sin(a)]; const u = Math.cos(a), v = Math.sin(a), k = Math.max(Math.abs(u), Math.abs(v)); return [(u / k) * (L / 2 - m), (v / k) * (W / 2 - m)]; }).some(([x, y]) => r.at(x, y) > 0); }).map(deepest));
    const usual = Math.max(Math.min(3, H / 2), H - 15), down = Math.max(usual, edge ? edge + 1.5 : 0); if (down > H - 3) warnings.push('밑면 가장자리를 깊게 깎아 바이스로 물 곳이 거의 없습니다. 다른 고정 방법이 필요합니다.');
    vise = { top: -Math.min(down, H - 1), length: L, width: W }; stock.top = GRIP; stock.bottom = -H;
  }

  // --- program ---
  function program() {
  tasks.sort((a, b) => a.phase - b.phase);
  const used = []; for (const k of tasks) if (!used.includes(k.t)) used.push(k.t);
  used.forEach((t, i) => { t.n = i + 1; });
  out('%'); const file = `O${(side === 2 ? 5000 : 1000) + (number % 4000)}`; out(`${file} (SMARTGLASS PART ${number}${side === 2 ? ' SIDE 2' : ''})`); if (side === 2) out('(TURN THE PART OVER ABOUT Y - Z0 IS THE FINISHED BOTTOM)');
  out('(SIMULATION ONLY - NOT PROVEN ON A MACHINE)');
  out(`(${material} STOCK ${box ? `${num(stock.length)} X ${num(stock.width)}` : `DIA ${num(stock.length)}`} X ${num(side === 2 ? H + GRIP : H + TOP + GRIP)})`);
  for (const t of used) out(`(T${t.n} ${CODE[t.type]} D${num(t.d)})`);
  out('G21 G17 G40 G49 G80 G90'); out('G91 G28 Z0.'); out('G90 G54');
  let now = null;
  for (const k of tasks) {
    if (k.t !== now) {
      if (now) { out('M9'); out('M5'); out('G91 G28 Z0.'); out('G90'); }
      out(`N${k.t.n * 10} T${k.t.n} M6`); ops.push({ name: k.name, tool: k.t.n, line: lines.length - 1 });
      out(`S${k.t.rpm} M3`); out(`G43 H${k.t.n} Z${num(SAFE)}`); out('M8');
      Object.assign(at, { x: null, y: null, z: SAFE, f: null, g: null }); now = k.t;
    } else ops.push({ name: k.name, tool: k.t.n, line: lines.length });
    k.run();
  }
  out('M9'); out('M5'); out('G91 G28 Z0.'); out('G28 Y0.'); out('G90'); out('M30'); out('%');
  if (side === 1) warnings.push(`바닥 ${GRIP}mm는 바이스에 물린 자리라 남습니다. 2차 뒤집기에서 깎습니다.`, ...(Object.values(spec.bottom ?? {}).some((v) => v.length) ? ['밑면의 구멍과 단차는 2차 뒤집기에서 깎습니다.'] : []));
  return { side, file, gcode: lines.join('\n') + '\n', ops, stock, ...(side === 2 && { vise }), height: H, material, cones, reach, later: side === 1 && Object.values(spec.bottom ?? {}).some((v) => v.length), warnings: [...new Set(warnings)],
    tools: used.map(({ reach, ...t }) => ({ ...t, stick: stick({ ...t, reach }) })) };
  }
}
