// Reads the height of the upper side from a section view: straightens it, tells material from air by the hatching and measures where the material ends at the top. It only calculates: no model has a say in it.
import sharp from 'sharp';
import { surface } from './learn/grade.js';

/** Lines as 0 (paper) to 1 (black), whatever the light on the picture. */
async function clean(input) {
  const { data, info: { width: w, height: h } } = await sharp(input).greyscale().raw().toBuffer({ resolveWithObject: true }), s = Math.max(6, Math.round(Math.max(w, h) / 40)), bw = Math.ceil(w / s), bh = Math.ceil(h / s), paper = Buffer.alloc(bw * bh);
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) { const v = []; for (let y = j * s; y < Math.min(h, j * s + s); y += 2) for (let x = i * s; x < Math.min(w, i * s + s); x += 2) v.push(data[y * w + x]); v.sort((a, b) => a - b); paper[j * bw + i] = v[Math.floor(v.length * 0.85)]; }
  const white = await sharp(paper, { raw: { width: bw, height: bh, channels: 1 } }).blur(2).resize(w, h, { fit: 'fill', kernel: 'cubic' }).greyscale().raw().toBuffer(), d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = Math.max(0, 1 - data[i] / Math.max(30, white[i])); return { d, w, h };
}
/** Slopes of the nearly horizontal and the nearly vertical lines inside a box: where the lines, added up along the slope, make the sharpest peaks. */
function slopes({ d, w }, [x0, x1, y0, y1]) {
  return [0, 1].map((way) => { let best = -1, slope = 0; for (let a = -10; a <= 10; a += 0.25) { const t = Math.tan((a * Math.PI) / 180), n = w + d.length / w, p = new Float64Array(2 * n); for (let y = y0; y < y1; y += way ? 3 : 1) for (let x = x0; x < x1; x += way ? 1 : 3) { const v = d[y * w + x]; if (v > 0.12) { const q = (way ? x + y * t : y + x * t) + n / 2, i = Math.floor(q); p[i] += v * (i + 1 - q); p[i + 1] += v * (q - i); } } let s = 0; for (let i = 1; i < p.length; i++) s += (p[i] + p[i - 1]) ** 3; if (s > best) { best = s; slope = t; } } return slope; });
}
/** The picture sheared so that those lines stand upright. */
function upright({ d, w, h }, [a, b]) {
  const e = new Float32Array(w * h), D = 1 - a * b, cx = w / 2, cy = h / 2; for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) { const x = (u - cx - b * (v - cy)) / D + cx, y = (v - cy - a * (u - cx)) / D + cy, i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= w - 1 || j >= h - 1) continue; const f = x - i, g = y - j, k = j * w + i; e[v * w + u] = (d[k] * (1 - f) + d[k + 1] * f) * (1 - g) + (d[k + w] * (1 - f) + d[k + w + 1] * f) * g; }
  return e;
}
const LINE = 3.2, REACH = 3; // mm: the shortest edge that divides, and how far apart the strokes of a hatching may be
/** Fields between horizontal and vertical lines, and which of them are hatched. k: pixels per mm, roughly. */
function fields(e, w, h, k, faint) {
  const ink = [...e].filter((v) => v > 0.05).sort((p, q) => p - q), limit = Math.max(faint ? 0.05 : 0.1, (ink[Math.floor(ink.length * 0.9)] ?? 0.3) * (faint ? 0.2 : 0.4)), dark = Uint8Array.from(e, (v) => (v > limit ? 1 : 0)), bar = new Uint8Array(w * h), least = LINE * k, gap = Math.max(2, 0.35 * k);
  const run = (n, on, put) => { let from = -1, last = -1; for (let i = 0; i <= n; i++) { if (i < n && on(i)) { if (from < 0) from = i; last = i; } else if (from >= 0 && (i - last > gap || i === n)) { if (last - from >= least) for (let q = from; q <= last; q++) put(q); from = -1; } } };
  for (let y = 1; y < h - 1; y++) run(w, (x) => dark[y * w + x] || dark[(y - 1) * w + x] || dark[(y + 1) * w + x], (x) => { bar[y * w + x] = 1; }); for (let x = 1; x < w - 1; x++) run(h, (y) => dark[y * w + x] || dark[y * w + x - 1] || dark[y * w + x + 1], (y) => { bar[y * w + x] = 1; });
  const weak = Math.max(0.01, (limit * 1.6) / k) ** 2, lean = new Int8Array(w * h); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const j = y * w + x, gx = e[j + 1] - e[j - 1], gy = e[j + w] - e[j - w], m = gx * gx + gy * gy; if (m > weak && e[j] > 0.3 * limit) { const s = (2 * gx * gy) / m; if (Math.abs(s) > 0.75) lean[j] = Math.sign(s); } }
  const label = new Int32Array(w * h).fill(-1), all = []; for (let i = 0; i < label.length; i++) {
    if (label[i] >= 0 || bar[i]) continue; const f = { n: 0, up: 0, down: 0, edge: false, x0: w, x1: -1, y0: h, y1: -1, points: [i] }; label[i] = all.length;
    for (let p = 0; p < f.points.length; p++) { const j = f.points[p], x = j % w, y = (j - x) / w; f.n++; f.x0 = Math.min(f.x0, x); f.x1 = Math.max(f.x1, x); f.y0 = Math.min(f.y0, y); f.y1 = Math.max(f.y1, y); if (!x || !y || x === w - 1 || y === h - 1) f.edge = true; if (lean[j] > 0) f.up++; else if (lean[j] < 0) f.down++; for (const q of [x ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w]) if (q >= 0 && q < label.length && !bar[q] && label[q] < 0) { label[q] = all.length; f.points.push(q); } }
    all.push(f);
  }
  const good = all.filter((f) => !f.edge && f.n > 5 * k * k && f.x1 - f.x0 > 1.2 * k), main = good.filter((f) => f.n > 30 * k * k).sort((a, b) => Math.abs(b.up - b.down) - Math.abs(a.up - a.down))[0]; if (!main) return null; const sign = main.up > main.down ? 1 : -1, reach = Math.round(REACH * k), box = [w, -1, h, -1];
  for (const f of good) { // strokes everywhere, not just one leader line
    if ((sign > 0 ? f.up : f.down) < 2 * (sign > 0 ? f.down : f.up)) continue; let near = 0; for (const j of f.points) { const x = j % w; let hit = false; for (let q = -Math.min(reach, x); q <= Math.min(reach, w - 1 - x); q++) if (lean[j + q] === sign && label[j + q] === label[j]) { hit = true; break; } if (hit) near++; }
    if (near / f.n < (f.n < 30 * k * k ? 0.6 : 0.7)) continue; f.solid = true; box[0] = Math.min(box[0], f.x0); box[1] = Math.max(box[1], f.x1); box[2] = Math.min(box[2], f.y0); box[3] = Math.max(box[3], f.y1);
  }
  return box[1] < 0 ? null : { box, solid: Uint8Array.from(label, (l) => (l >= 0 && all[l].solid ? 1 : 0)), bar };
}
/** Measures a section of a block: length across and height up, in mm. file: a picture of the section with little around it. { top, off, w, h, ... }: top[i] = how far the material ends below the highest point, every STEP mm from the left, null where there is none; null when the hatching does not make a block of these proportions. */
export const STEP = 0.5;
export async function measureSection(file, length, height) { const c = await clean(file); return measured(c, length, height, false) ?? measured(c, length, height, true); } // faint lines the second time
function measured(c, length, height, faint) {
  const { w, h } = c; let best = null, area = [0, w, 0, h];
  for (const round of [0, 1]) { // the second time the slopes come from the section alone
    const lean = slopes(c, area), e = upright(c, lean), found = []; for (const q of round ? [w / (best.k * length)] : [1.15, 1.4, 1.7, 2.1, 2.6, 3.3]) for (let k = w / length / q, i = 0; i < 3; i++) { const f = fields(e, w, h, k, faint); if (!f) break; const kx = (f.box[1] - f.box[0] + 3) / length, ky = (f.box[3] - f.box[2] + 3) / height; if (Math.abs(Math.log(kx / k)) > 0.4) break; found.push({ ...f, k: kx, ky, e, w, h, off: Math.abs(Math.log(ky / kx)) }); if (Math.abs(kx / k - 1) < 0.02) break; k = kx; }
    const next = found.sort((a, b) => a.off - b.off)[0]; if (next && (!best || next.off <= best.off + 0.01)) best = next; if (!best) return null; const m = Math.round(3 * best.k), [x0, x1, y0, y1] = best.box; area = [Math.max(0, x0 - m), Math.min(w, x1 + m), Math.max(0, y0 - m), Math.min(h, y1 + m)];
  }
  if (best.off > 0.1) return null; const top = []; for (let x = STEP / 2; x < length; x += STEP) { const u = Math.min(w - 1, Math.max(0, Math.round(best.box[0] - 1.5 + x * best.k))); let y = best.box[2]; while (y <= best.box[3] && !best.solid[y * w + u]) y++; top.push(y > best.box[3] ? null : Math.max(0, (y - best.box[2] - 1) / best.ky)); }
  return { ...best, top };
}
/** The measured line as stretches of one height: [{ from, to, depth }], from the left end; depth null = no material (a through hole). */
export function stretches(top) {
  const out = []; top.forEach((v, i) => { const l = out.at(-1), same = l && (v === null ? l.depth === null : l.depth !== null && Math.abs(v - l.depth) < 0.8); if (same) { l.all.push(v); l.to = (i + 1) * STEP; } else out.push({ depth: v, all: [v], from: i * STEP, to: (i + 1) * STEP }); });
  return out.filter((s) => s.to - s.from >= 1).map(({ from, to, depth, all }) => ({ from, to, depth: depth === null ? null : Math.round(all.sort((a, b) => a - b)[all.length >> 1] * 2) / 2 }));
}
/** How well a part agrees with the measured line: the share of its length where the height is the same, for the cut through the part where that is best. at: where this cut lies. flip: reads the drawing the wrong way round, what is high as low, for comparison. */
export function agreement(spec, top, across = 'x', flip = false) {
  const { at, half, H } = surface(spec), n = top.length, other = across === 'x' ? half[1] : half[0], first = Math.min(...spec.cavities.map((c) => c.depth)), z = (s, t) => { const v = -at(...(across === 'x' ? [s, t] : [t, s])); return v > H - 0.01 ? null : flip && v < 0.01 ? first : flip && Math.abs(v - first) < 0.01 ? 0 : v; };
  const same = (a, b) => (a === null || b === null ? a === b : Math.abs(a - b) < 1.2); let best = { share: 0 };
  for (let t = -other + 1.01; t < other - 1; t += 1) for (const turn of [1, -1]) { const line = Array.from({ length: n }, (_, i) => z(turn * ((i + 0.5) * STEP - (n * STEP) / 2), t)); let hit = 0, all = 0; for (let i = 0; i < n; i++) { if ([i - 2, i + 2].some((j) => j < 0 || j >= n || !same(line[i], line[j]))) continue; all++; if (same(line[i], top[i])) hit++; } if (all > n * 0.4 && hit / all > best.share) best = { share: hit / all, at: t, turn }; }
  return best;
}
/** What the sections of a drawing say about a part that was read from it: { settled, share, words } or null when none of them can be measured. settled: the heights are as drawn, and the other way round they would not be. words: the measured heights for a reader. find: section() of measure.js. */
export async function heightsOf(spec, files, find) {
  const { base } = spec, sizes = base.shape === 'box' ? [['x', base.length], ...(Math.abs(base.width / base.length - 1) > 0.02 ? [['y', base.width]] : [])] : [['x', base.diameter]];
  const each = (await Promise.all(files.map(async (f) => (await Promise.all(sizes.map(async ([across, length]) => { const m = await find(f, length, base.height); if (!m) return []; const ways = base.shape === 'box' && sizes.length === 1 ? ['x', 'y'] : [across]; return ways.map((a) => ({ share: agreement(spec, m.top, a).share, not: agreement(spec, m.top, a, true).share, top: m.top, across: a, length })); }))).flat().sort((a, b) => b.share - a.share)[0]))).filter(Boolean); if (!each.length) return null;
  const least = each.sort((a, b) => b.share - a.share).at(-1), found = least.share < 0.8 ? least : each[0]; // one section has to agree well and none may contradict: a stroke across a pocket can look like hatching
  const words = `along ${found.across === 'x' ? 'X' : 'X or Y'}, from the left end: ${stretches(found.top).map(({ from, to, depth }) => `${mm(from - found.length / 2)}..${mm(to - found.length / 2)} ${depth === null ? 'open all the way through' : depth < 0.6 ? 'at the top' : `${depth} below the top`}`).join('; ')}`;
  return { settled: found.share >= 0.9 && found.share - found.not >= 0.1, share: found.share, words };
}
const mm = (v) => `${Number(v.toFixed(1))}`;
