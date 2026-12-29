// The judge of the learning loop. It only calculates: no model has a say in what counts as right.
import { makeProgram } from '../cam.js';
import { Region } from '../region.js';
import { validateSpec } from '../spec.js';
import { readProgram, toolTable } from '../../public/gcode.js';
import { compare, Stock } from '../../public/cutsim.js';
import { curved, floorOf } from '../../public/floor.js';

const PASS = 0.97;

/** What is cut from one face: how far below that face each feature reaches at (x, y), as a negative height. */
function cuts({ holes = [], pockets = [], cavities = [] }, H, where = '') {
  const areas = cavities.map((v) => ({ r: new Region(v), z: curved(v) ? floorOf(v).at : () => -v.depth }));
  return [
    ...holes.map((h, i) => { const r = Math.max(h.diameter, h.cbore_diameter) / 2, deep = h.depth ? -h.depth : -H; return { name: `${where}${i + 1}번 구멍`, z: (x, y) => { const d = Math.hypot(x - h.x, y - h.y); return d < h.diameter / 2 ? deep : d < r ? -h.cbore_depth : 0; } }; }),
    ...pockets.map((p, i) => ({ name: `${where}${i + 1}번 포켓`, z: (x, y) => { const r = p.corner_radius, dx = Math.abs(x - p.x) - p.length / 2 + r, dy = Math.abs(y - p.y) - p.width / 2 + r; return (dx > 0 && dy > 0 ? Math.hypot(dx, dy) < r : dx < r && dy < r) || (r === 0 && dx < 0 && dy < 0) ? -p.depth : 0; } })),
    ...areas.map((a, i) => ({ name: `${where}${i + 1}번 윤곽 포켓`, z: (x, y) => (a.r.at(x, y) > 0 ? a.z(x, y) : 0) })),
  ];
}
/** at: height of the finished top at (x, y): 0 = untouched top, -height = no material. low: height of its underside. Same rules as cad/build_part.py. */
export function surface(spec) {
  const { base: b, corners: c } = spec, H = b.height, box = b.shape === 'box', hx = b.length / 2, hy = b.width / 2, R = b.diameter / 2, above = cuts(spec, H), below = cuts(spec.bottom ?? {}, H, '밑면 ');
  const least = (list, z, x, y) => { for (const f of list) z = Math.min(z, f.z(x, y)); return z; };
  const blank = (x, y) => {
    if (!box) { const d = R - Math.hypot(x, y); if (d <= 0) return -H; if (c.type === 'none' || d >= c.size) return 0; return c.type === 'chamfer' ? d - c.size : Math.sqrt(c.size ** 2 - (c.size - d) ** 2) - c.size; }
    const dx = hx - Math.abs(x), dy = hy - Math.abs(y); if (dx <= 0 || dy <= 0) return -H;
    if (c.type === 'chamfer' && dx + dy < c.size) return -H; if (c.type === 'fillet' && dx < c.size && dy < c.size && Math.hypot(c.size - dx, c.size - dy) > c.size) return -H; return 0;
  };
  const low = (x, y) => -H - least(below, 0, x, y), upper = (x, y) => Math.max(-H, least(above, blank(x, y), x, y));
  return { H, half: box ? [hx, hy] : [R, R], features: [...above, ...below], blank, low, upper, at: (x, y) => { const z = upper(x, y); return z <= low(x, y) + 1e-9 ? -H : z; } }; // cut from both faces until nothing is left: open
}

/** How far two parts differ, as the share of wrongly standing or missing material. 0 = the same part. */
export function difference(want, got) {
  const a = surface(want), b = surface(got), w = Math.max(a.half[0], b.half[0]), h = Math.max(a.half[1], b.half[1]), s = Math.max(w, h) / 90, worst = a.features.map((f) => ({ name: f.name, all: 0, wrong: 0 }));
  let wrong = 0, cut = 0, stock = 0;
  for (let y = -h + s / 2; y < h; y += s) for (let x = -w + s / 2; x < w; x += s) {
    const za = a.at(x, y), zb = b.at(x, y), la = a.low(x, y), lb = b.low(x, y), ea = za <= -a.H, eb = zb <= -b.H, d = ea && eb ? 0 : ea ? zb - lb : eb ? za - la : Math.abs(za - zb) + Math.abs(la - lb);
    wrong += d; stock += a.H; if (a.blank(x, y) > -a.H) cut += ea ? a.blank(x, y) + a.H : a.blank(x, y) - za + la + a.H;
    a.features.forEach((f, i) => { const z = -f.z(x, y); if (z > 0) { worst[i].all += z; worst[i].wrong += Math.min(z, d); } });
  }
  return { share: wrong / Math.max(cut, stock * 0.03), features: worst.map((f) => ({ name: f.name, share: f.all ? f.wrong / f.all : 0 })) };
}

/** Cuts the part on the virtual machine and compares it with the drawing. This also tests our own G-code, without any model. The second side is cut too when the underside has features. */
export function machine(spec, cells = 60_000) {
  const a = setup(spec, cells, 1, null); if (!Object.values(spec.bottom ?? {}).some((v) => v.length) || !a.grid) return tell(a);
  const b = setup(spec, cells, 2, a.grid); return tell({ ...b, ok: a.ok && b.ok, notes: [...a.notes, ...b.notes.map((n) => `2차: ${n}`)], warnings: [...a.warnings, ...b.warnings], minutes: a.minutes + b.minutes });
}
const tell = ({ grid, ...r }) => r;
function setup(spec, cells, side, first) {
  try {
    const p = makeProgram(spec, { side }), prog = readProgram(p.gcode), grid = new Stock(p.stock, cells), tools = toolTable(p.tools, prog.moves), part = surface(spec); let crash = 0; if (first) grid.turnOver({ first, height: p.height });
    for (const m of prog.moves) if (m.kind !== 'change' && m.tool) { const v = grid.cut(tools.get(m.tool), { x: m.x0, y: m.y0, z: m.z0 }, { x: m.x1, y: m.y1, z: m.z1 }); if (m.kind === 'rapid') crash += v; }
    const target = new Float32Array(grid.nx * grid.ny); for (let j = 0, k = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++, k++) { const x = grid.x0 + i * grid.cell, y = grid.y0 + j * grid.cell; target[k] = !first ? part.at(x, y) : part.at(-x, y) <= -part.H ? -part.H : -part.low(-x, y) - part.H; }
    const c = compare(grid, target, p.height, p.cones, p), notes = [];
    if (crash > 0.01) notes.push(`급속 이송이 소재를 ${crash.toFixed(1)}mm3 건드립니다`); if (c.overcut > 0.06) notes.push(`${c.overcut.toFixed(2)}mm 더 깎습니다`);
    const known = p.warnings.some((w) => !w.includes('바이스')); if (c.leftover > 0.06 && !known) notes.push(`${c.leftover.toFixed(2)}mm 덜 깎고 알리지 않습니다`);
    return { ok: !notes.length, notes, warnings: p.warnings, minutes: prog.seconds / 60, ...c, grid };
  } catch (e) { return { ok: false, notes: [e.message], warnings: [], minutes: 0 }; }
}

/** Score from 0 to 1, and in words what was wrong. A wrong part never scores as much as asking back: otherwise the loop learns to guess. */
export function grade(want, got) {
  if (got.error) return { score: 0, pass: false, notes: [got.error] };
  if (want.action === 'design' && got.action === 'question') return { score: 0.5, pass: false, notes: ['만들 수 있는데 되물었습니다'] };
  if (got.action !== want.action) return { score: 0, pass: false, notes: [`"${want.action}"이어야 하는데 "${got.action}"으로 답했습니다`] };
  if (want.action === 'view') { const ok = want.view === got.view; return { score: ok ? 1 : 0, pass: ok, notes: ok ? [] : [`화면 동작이 "${want.view}"이어야 하는데 "${got.view}"입니다`] }; }
  if (want.action !== 'design') return { score: 1, pass: true, notes: [] };
  const problems = validateSpec(got.spec); if (problems.length) return { score: 0.05, pass: false, notes: problems.slice(0, 3) };
  const d = difference(want.spec, got.spec), notes = [], bad = d.features.filter((f) => f.share > 1 - PASS), local = d.features.length ? d.features.reduce((s, f) => s + Math.max(0, 1 - f.share), 0) / d.features.length : 1;
  let score = 0.5 * Math.max(0, 1 - d.share) + 0.5 * local;
  for (const f of bad.slice(0, 5)) notes.push(`${f.name}이 ${Math.round(f.share * 100)}% 어긋납니다`);
  if (d.share > 1 - PASS && !bad.length) notes.push(`깎이면 안 될 곳이 깎였거나 바깥 치수가 다릅니다 (${Math.round(d.share * 100)}%)`);
  if (want.spec.material !== got.spec.material) { score *= 0.8; notes.push(`소재가 ${want.spec.material}이어야 하는데 ${got.spec.material}입니다`); }
  const pass = d.share <= 1 - PASS && !notes.length; return { score: Math.round((pass ? score : score * 0.45) * 1000) / 1000, pass, notes };
}
