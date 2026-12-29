// Parts that are not cut out of one block from above and below: housings, brackets with ribs, anything hollow or with holes in its sides.
// They are a list of simple solids, added and taken away in order. Millimetres; X and Y from the middle of the part, Z from its underside.
import { triangles } from '../public/cutsim.js';
import { Region } from './region.js';

const num = (min, max) => ({ type: 'number', minimum: min, maximum: max }), pick = (...e) => ({ type: 'string', enum: e }), obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties }), at = num(-1000, 1000), size = num(0, 1000);
export const solidsSchema = { type: 'array', minItems: 1, maxItems: 80, items: obj({
  op: pick('add', 'cut'), shape: pick('box', 'cylinder', 'cone', 'prism'), axis: pick('x', 'y', 'z'), from: at, to: at, u: at, v: at, length: size, width: size, radius: size, diameter: size, end_diameter: size,
  outline: { type: 'array', maxItems: 60, items: obj({ u: at, v: at, bulge: num(-100, 100) }) }, count: { type: 'integer', minimum: 1, maximum: 60 }, pitch_diameter: size, start_angle: num(-360, 360), mirror: pick('none', 'x', 'y', 'xy'), label: { type: 'string', maxLength: 30 } }) };
export const sectionsSchema = { type: 'array', maxItems: 3, items: obj({ name: { type: 'string', maxLength: 6 }, axis: pick('x', 'y'), at, toward: pick('+', '-') }) };

/** Every single body an entry stands for: around its pitch circle, and on the other side when it is mirrored. */
function copies(s) {
  const out = []; for (let i = 0; i < s.count; i++) {
    const a = ((s.start_angle + (360 * i) / s.count) * Math.PI) / 180, r = s.count > 1 ? s.pitch_diameter / 2 : 0;
    for (const x of ['x', 'xy'].includes(s.mirror) ? [1, -1] : [1]) for (const y of ['y', 'xy'].includes(s.mirror) ? [1, -1] : [1]) out.push({ x, y, du: r * Math.cos(a), dv: r * Math.sin(a) });
  } return out;
}
const split = { x: (x, y, z) => [x, y, z], y: (x, y, z) => [y, x, z], z: (x, y, z) => [z, x, y] }; // along the axis, then u and v
/** What an entry covers across its axis: a test and its extent, both for u, v as given. */
function across(s) {
  if (s.shape === 'prism') { const r = new Region({ outline: s.outline.map((p) => ({ x: p.u, y: p.v, bulge: p.bulge })), islands: [] }), { x0, y0, x1, y1 } = r.box; return { in: (u, v) => r.at(u, v) > 0, b: [x0, y0, x1, y1] }; }
  if (s.shape === 'box') { const { u, v, radius: r } = s, l = s.length / 2, w = s.width / 2; return { b: [u - l, v - w, u + l, v + w], in: (a, b) => { const p = Math.abs(a - u) - l + r, q = Math.abs(b - v) - w + r; return p > 0 && q > 0 ? Math.hypot(p, q) < r : p < r && q < r; } }; }
  const big = Math.max(s.diameter, s.shape === 'cone' ? s.end_diameter : 0) / 2; return { b: [s.u - big, s.v - big, s.u + big, s.v + big], in: (a, b, k) => Math.hypot(a - s.u, b - s.v) < (s.shape === 'cone' ? s.diameter + (s.end_diameter - s.diameter) * k : s.diameter) / 2 };
}
/** Is there material at (x, y, z)? Worked out from the numbers alone, without the solid modeller. */
export function insideOf({ solids }) {
  const list = solids.flatMap(testsOf).reverse();
  return (x, y, z) => { for (const s of list) if (s.in(x, y, z)) return s.add; return false; }; // the last one that reaches a point decides
}
/** One test per copy of a solid: { add, in(x, y, z) }. */
function testsOf(s) {
  { const c = across(s), cut = split[s.axis]; return copies(s).map((m) => ({ add: s.op === 'add', in: (x, y, z) => { const [w, a, b] = cut(x * m.x, y * m.y, z); if (w <= s.from || w >= s.to) return false; const u = a - m.du, v = b - m.dv; return u > c.b[0] && v > c.b[1] && u < c.b[2] && v < c.b[3] && c.in(u, v, (w - s.from) / (s.to - s.from)); } })); }
}
/** [x0, y0, z0, x1, y1, z1] around everything that is added. */
export function extent({ solids }) {
  const e = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], join = { x: (w, u, v) => [w, u, v], y: (w, u, v) => [u, w, v], z: (w, u, v) => [u, v, w] };
  for (const s of solids) if (s.op === 'add') { const { b } = across(s); for (const m of copies(s)) for (const [w, u, v] of [[s.from, b[0], b[1]], [s.to, b[2], b[3]]]) { const [x, y, z] = join[s.axis](w, u + m.du, v + m.dv); [x * m.x, y * m.y, z].forEach((q, i) => { e[i] = Math.min(e[i], q); e[i + 3] = Math.max(e[i + 3], q); }); } }
  return e;
}
/** The flat faces and silhouettes of every solid: { axis, at, box, of }; box is the extent of the solid, of its number in the list. */
export function faces({ solids }) {
  const join = { x: (w, u, v) => [w, u, v], y: (w, u, v) => [u, w, v], z: (w, u, v) => [u, v, w] }, out = [];
  solids.forEach((s, of) => { const { b } = across(s), steps = s.shape === 'prism' ? s.outline.map((p, i) => [p, s.outline[(i + 1) % s.outline.length]]) : []; for (const m of copies(s)) {
    const at = (w, u, v) => { const [x, y, z] = join[s.axis](w, u + m.du, v + m.dv); return [x * m.x, y * m.y, z]; }, box = (p, q) => p.map((v, i) => [Math.min(v, q[i]), Math.max(v, q[i])]), all = box(at(s.from, b[0], b[1]), at(s.to, b[2], b[3])); all.forEach((span, i) => { for (const v of span) out.push({ axis: 'xyz'[i], at: v, box: all, of }); });
    for (const [p, q] of steps) { const e = box(at(s.from, p.u, p.v), at(s.to, q.u, q.v)); e.forEach((span, i) => { if (span[1] - span[0] < 0.01) out.push({ axis: 'xyz'[i], at: span[0], box: e, of }); }); } } });
  return out;
}
const r3 = (v) => Math.round(v * 1000) / 1000 + 0;
/** The same solid on the other side of X = 0 or Y = 0. */
function reflect(s, side) {
  const t = { ...s, mirror: 'none' }; if (s.axis === side) return { ...t, from: r3(-s.to), to: r3(-s.from), ...(s.shape === 'cone' && { diameter: s.end_diameter, end_diameter: s.diameter }) };
  const k = side === 'x' || s.axis === 'x' ? 'u' : 'v'; // across the axis X is always u; Y is u for solids along X and v for those along Z
  return { ...t, [k]: r3(-s[k]), start_angle: k === 'u' ? r3(((180 - s.start_angle) % 360)) : r3(-s.start_angle), outline: s.outline.map((p) => ({ ...p, [k]: r3(-p[k]), bulge: 0 - p.bulge })) };
}
/** Moves a part that was given from any origin to the middle of its extent, underside at Z = 0. */
export function centred(spec) {
  const e = extent(spec); if (!e.every(Number.isFinite)) return spec; const dx = -(e[0] + e[3]) / 2, dy = -(e[1] + e[4]) / 2, dz = -e[2], tiny = (v) => Math.abs(v) < 0.002; if ([dx, dy, dz].every(tiny)) return spec;
  const open = (s) => { let l = [s]; for (const [k, d] of [['x', dx], ['y', dy]]) if (!tiny(d) && s.mirror.includes(k)) l = l.flatMap((q) => [{ ...q, mirror: q.mirror.replace(k, '') || 'none' }, { ...reflect(q, k), mirror: q.mirror.replace(k, '') || 'none' }]); return l; }; // a mirror only works about the middle
  const shift = (s) => { const [w, u, v] = split[s.axis](dx, dy, dz); return { ...s, from: r3(s.from + w), to: r3(s.to + w), u: s.shape === 'prism' ? 0 : r3(s.u + u), v: s.shape === 'prism' ? 0 : r3(s.v + v), outline: s.outline.map((p) => ({ ...p, u: r3(p.u + u), v: r3(p.v + v) })) }; };
  return { ...spec, solids: spec.solids.flatMap(open).map(shift), sections: (spec.sections ?? []).map((c) => ({ ...c, at: r3(c.at + (c.axis === 'x' ? dx : dy)) })) };
}
export function validateSolids(spec) {
  const out = [], { solids, base } = spec; if (base.shape !== 'box') out.push('입체를 더해 만드는 부품의 base는 전체를 감싸는 상자여야 합니다');
  if (spec.holes.length || spec.pockets.length || spec.cavities.length || spec.corners.type !== 'none' || Object.values(spec.bottom ?? {}).some((l) => l.length)) out.push('solids가 있으면 holes, pockets, cavities, bottom, corners는 비어 있어야 합니다');
  solids.forEach((s, i) => { const n = `${i + 1}번 입체${s.label ? `(${s.label})` : ''}`;
    if (s.to - s.from < 0.05) out.push(`${n}의 to는 from보다 커야 합니다`);
    if (s.shape === 'box' && (s.length < 0.1 || s.width < 0.1)) out.push(`${n}의 length와 width가 필요합니다`); if (s.shape === 'box' && s.radius > Math.min(s.length, s.width) / 2 + 1e-6) out.push(`${n}의 모서리 R이 너무 큽니다`);
    if (s.shape === 'cylinder' && s.diameter < 0.1) out.push(`${n}의 지름이 필요합니다`); if (s.shape === 'cone' && Math.max(s.diameter, s.end_diameter) < 0.1) out.push(`${n}의 지름이 필요합니다`);
    if (s.shape === 'prism' && s.outline.length < 3) out.push(`${n}의 outline은 점이 3개 이상이어야 합니다`); if (s.count > 1 && s.pitch_diameter < 0.1) out.push(`${n}은 여러 개인데 피치원 지름이 없습니다`); });
  if (solids[0].op !== 'add') out.push('첫 입체는 add여야 합니다'); if (out.length) return out;
  const e = extent(spec), want = [-base.length / 2, -base.width / 2, 0, base.length / 2, base.width / 2, base.height], names = ['왼쪽 끝 X', '앞쪽 끝 Y', '아래 끝 Z', '오른쪽 끝 X', '뒤쪽 끝 Y', '위 끝 Z'];
  e.forEach((v, i) => { if (Math.abs(v - want[i]) > 0.05) out.push(`${names[i]}가 ${+v.toFixed(2)}인데 전체 크기로는 ${+want[i].toFixed(2)}여야 합니다`); }); return out;
}
const grid = (e, step) => { const l = []; for (let v = e[0] + step * 0.37; v < e[1]; v += step) l.push(v); return l; };
/** Share of sample points where the mesh and the numbers disagree, of all points with material. A solid modeller can fail without saying so. */
export function meshDiffers(spec, stl, step = 3) {
  const t = triangles(stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength)), { length: L, width: W, height: H } = spec.base, xs = grid([-L / 2, L / 2], step), ys = grid([-W / 2, W / 2], step), zs = grid([0, H], step), hits = Array.from({ length: xs.length * ys.length }, () => []), x0 = xs[0], y0 = ys[0];
  for (let p = 0; p < t.length; p += 9) {
    const ax = t[p], ay = t[p + 1], az = t[p + 2], bx = t[p + 3], by = t[p + 4], bz = t[p + 5], cx = t[p + 6], cy = t[p + 7], cz = t[p + 8], det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(det) < 1e-9) continue;
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - x0) / step)), i1 = Math.min(xs.length - 1, Math.floor((Math.max(ax, bx, cx) - x0) / step)), j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - y0) / step)), j1 = Math.min(ys.length - 1, Math.floor((Math.max(ay, by, cy) - y0) / step));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = xs[i], y = ys[j], u = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det, w = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det; if (u >= 0 && w >= 0 && u + w <= 1) hits[j * xs.length + i].push(u * az + w * bz + (1 - u - w) * cz); }
  }
  const inside = insideOf(spec); let bad = 0, all = 0;
  ys.forEach((y, j) => xs.forEach((x, i) => { const h = hits[j * xs.length + i].sort((a, b) => a - b).filter((q, k, l) => !k || q - l[k - 1] > 1e-4); for (const z of zs) { const want = inside(x, y, z), made = h.filter((q) => q < z).length % 2 === 1; if (want || made) all++; if (want !== made && !h.some((q) => Math.abs(q - z) < 0.15)) bad++; } }));
  return all ? bad / all : 1;
}
/** How much of two parts lies in the same place: 1 = the same part. */
export function overlap(a, b, step = 3) {
  const p = insideOf(a), q = insideOf(b), m = ['length', 'width', 'height'].map((k) => Math.max(a.base[k], b.base[k])); let both = 0, one = 0;
  for (const x of grid([-m[0] / 2, m[0] / 2], step)) for (const y of grid([-m[1] / 2, m[1] / 2], step)) for (const z of grid([0, m[2]], step)) { const s = p(x, y, z), t = q(x, y, z); if (s && t) both++; if (s || t) one++; }
  return one ? both / one : 0;
}
