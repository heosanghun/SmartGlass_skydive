// Lays the outline of a part over the photographed plan view and measures how well the lines meet. It only measures: no model has a say in it.
import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { surface } from './learn/grade.js';
import { edges } from './region.js';
import { inWords, numbered, trace } from './trace.js';

const GOOD = 0.88; // share of a line that must have ink under it
const NEAR = 0.15; // mm to either side of an edge, to see whether there is a step
/** Points on every line that can be seen from above, in stretches: [{ name, points: [[x, y]] }] */
export function planLines(spec) {
  const { base: b, corners: c, holes, pockets, cavities } = spec, part = surface(spec), hx = b.length / 2, hy = b.width / 2, k = Math.tan(Math.PI / 8), out = [], gap = Math.max(...part.half) / 60;
  const seen = (x, y, nx, ny) => { const p = part.at(x + nx * NEAR, y + ny * NEAR), q = part.at(x - nx * NEAR, y - ny * NEAR); return Math.abs(p - q) > 0.05; };
  const add = (name, path) => edges(path).forEach((e, i) => {
    const long = e.r === undefined ? Math.hypot(e.dx, e.dy) : Math.abs(e.sweep) * e.r, n = Math.max(2, Math.ceil(long / gap)); let run = [];
    const end = () => { if (run.length > 1) out.push({ name, edge: i, points: run }); run = []; };
    for (let s = 0; s < n; s++) { const t = (s + 0.5) / n; let x, y, nx, ny; if (e.r === undefined) { x = e.p.x + e.dx * t; y = e.p.y + e.dy * t; nx = -e.dy / (long || 1); ny = e.dx / (long || 1); } else { const a = e.a0 + e.sweep * t; nx = Math.cos(a); ny = Math.sin(a); x = e.cx + e.r * nx; y = e.cy + e.r * ny; } if (seen(x, y, nx, ny)) run.push([x, y]); else end(); }
    end();
  });
  const box = (x, y, w, h, r, bulge) => (r > 0 ? [[-w + r, -h], [w - r, -h, 1], [w, -h + r], [w, h - r, 1], [w - r, h], [-w + r, h, 1], [-w, h - r], [-w, -h + r, 1]] : [[-w, -h], [w, -h], [w, h], [-w, h]]).map(([u, v, q]) => ({ x: x + u, y: y + v, bulge: q ? bulge : 0 }));
  const disc = (x, y, r) => [0, 1, 2, 3].map((i) => ({ x: x + r * Math.cos((i * Math.PI) / 2), y: y + r * Math.sin((i * Math.PI) / 2), bulge: k }));
  add('바깥', b.shape === 'box' ? box(0, 0, hx, hy, c.type === 'none' ? 0 : c.size, c.type === 'fillet' ? k : 0) : disc(0, 0, b.diameter / 2));
  holes.forEach((h, i) => { add(`${i + 1}번 구멍`, disc(h.x, h.y, h.diameter / 2)); if (h.cbore_diameter) add(`${i + 1}번 구멍 자리파기`, disc(h.x, h.y, h.cbore_diameter / 2)); });
  pockets.forEach((p, i) => add(`${i + 1}번 포켓`, box(p.x, p.y, p.length / 2, p.width / 2, p.corner_radius, k)));
  cavities.forEach((v, i) => { add(`${i + 1}번 윤곽 포켓`, v.outline); v.islands.forEach((s, j) => add(`${i + 1}번 윤곽 포켓의 섬 ${j + 1}`, s)); });
  return out;
}

/** Thin dark lines of a picture: { w, h, near } with near = distance in pixels to the closest line pixel. */
export async function inkOf(file, long = 1100) {
  const base = sharp(file).greyscale().resize(long, long, { fit: 'inside' }), { data, info: { width: w, height: h } } = await base.raw().toBuffer({ resolveWithObject: true }), size = Math.max(4, long / 130);
  const soft = await sharp(data, { raw: { width: w, height: h, channels: 1 } }).blur(size).raw().toBuffer({ resolveWithObject: true }), step = soft.info.channels, ink = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) ink[i] = soft.data[i * step] - data[i] > 9 + 0.05 * soft.data[i * step] ? 1 : 0;
  // only the middle of each stroke counts, so that a thick line does not hide a small slip
  const thin = new Uint8Array(w * h); for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { const i = y * w + x, v = data[i]; if (ink[i] && [1, w, w + 1, w - 1].some((d) => v <= data[i - d] && v <= data[i + d] && v + 3 < Math.max(data[i - 2 * d], data[i - d]) && v + 3 < Math.max(data[i + 2 * d], data[i + d]))) thin[i] = 1; }
  return { w, h, ink: thin, near: distance(thin, w, h), grey: data };
}
function distance(ink, w, h) { // two passes, close enough to the true distance
  const d = new Float32Array(w * h).fill(1e4), D = Math.SQRT2; for (let i = 0; i < w * h; i++) if (ink[i]) d[i] = 0;
  const low = (i, j, v) => { if (d[j] + v < d[i]) d[i] = d[j] + v; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (x) low(i, i - 1, 1); if (y) { low(i, i - w, 1); if (x) low(i, i - w - 1, D); if (x < w - 1) low(i, i - w + 1, D); } }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (x < w - 1) low(i, i + 1, 1); if (y < h - 1) { low(i, i + w, 1); if (x) low(i, i + w - 1, D); if (x < w - 1) low(i, i + w + 1, D); } }
  return d;
}

/** Where the four corners of a square of half size 1 lie in the picture -> the mapping of the plane (perspective included). */
function mapping(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q, dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3, det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det, h = (dx1 * sy - sx * dy1) / det, a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  return (u, v) => { const s = (u + 1) / 2, t = (v + 1) / 2, w = g * s + h * t + 1; return [(a * s + b * t + x0) / w, (d * s + e * t + y0) / w]; };
}
/** The best place for the part's lines in the picture. near: { from: [x, y], to: [x, y], off } in shares of the picture: where its top left and bottom right corner lie, and how far off that may be. Returns { score, corners, lines: [{ name, edge, share, points }] }; share: how much of a line has ink under it. many: try that many places and return all results, best first. */
export function fit(spec, picture, near = null, many = 0) {
  const { w, h, near: gaps } = picture, lines = planLines(spec), half = spec.base.shape === 'box' ? [spec.base.length / 2, spec.base.width / 2] : [spec.base.diameter / 2, spec.base.diameter / 2], all = lines.flatMap((l) => l.points.map(([x, y]) => [x / half[0], y / half[1]]));
  const at = ([x, y]) => { const i = Math.round(x), j = Math.round(y); return i < 0 || j < 0 || i >= w || j >= h ? 1e3 : gaps[j * w + i]; };
  const there = (q) => !near || [[q[3], near.from], [q[1], near.to]].every(([p, g]) => Math.abs(p[0] - g[0] * w) < near.off * w && Math.abs(p[1] - g[1] * h) < near.off * w);
  const score = (q, sigma, pts) => { const m = mapping(q); let s = 0; for (const p of pts) { const d = at(m(p[0], p[1])); if (d < 4 * sigma) s += Math.exp((-d * d) / (2 * sigma * sigma)); } return s / pts.length; };
  const place = (cx, cy, size, turn, skew = 1) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const x = u * half[0] * size, y = -v * half[1] * size * skew, c = Math.cos(turn), s = Math.sin(turn); return [cx + x * c - y * s, cy + x * s + y * c]; }); // v up, picture y down
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), fair = (q) => { const [a, b, c, d] = q.map((p, i) => len(p, q[(i + 1) % 4])), t = (a + c) / (b + d) / (half[0] / half[1]); const area = Math.abs(q.reduce((s, p, i) => s + p[0] * q[(i + 1) % 4][1] - p[1] * q[(i + 1) % 4][0], 0)) / 2; return area > 0.4 * (a + c) * (b + d) * 0.5 && Math.min(a, b, c, d) > 0.12 * Math.min(w, h) && Math.max(a, b, c, d) > 0.25 * Math.min(w, h) && a / c > 0.75 && c / a > 0.75 && b / d > 0.75 && d / b > 0.75 && t > 0.7 && t < 1.43; }; // a photographed rectangle, not a sliver
  const few = all.filter((_, i) => i % Math.ceil(all.length / 160) === 0), big = Math.max(...half), long = Math.min(w, h); let best = [];
  for (let size = (0.16 * long) / big; size < (0.52 * long) / big; size *= 1.05) for (let turn = -0.21; turn <= 0.22; turn += 0.035) { const s = 7; for (let cy = 0.2 * h; cy < 0.8 * h; cy += s * 1.5) for (let cx = 0.2 * w; cx < 0.8 * w; cx += s * 1.5) { const q = place(cx, cy, size, turn); if (there(q)) best.push([score(q, s, few), q]); } if (best.length > 4000) best = best.sort((a, b) => b[0] - a[0]).slice(0, many ? 800 : 60); }
  best.sort((a, b) => b[0] - a[0]); const starts = []; for (const b of best) { if (starts.length >= (many || 14)) break; if (!starts.some((s) => s[1].every((p, i) => Math.hypot(p[0] - b[1][i][0], p[1] - b[1][i][1]) < 14))) starts.push(b); }
  const polish = (q, sigma, steps, pts) => {
    let v = score(q, sigma, pts), moved = true; const moves = [[[0, 1, 2, 3], 1, 0], [[0, 1, 2, 3], 0, 1], ...[0, 1, 2, 3].flatMap((i) => [[[i], 1, 0], [[i], 0, 1]]), ...[[0, 1], [1, 2], [2, 3], [3, 0]].flatMap((l) => [[l, 1, 0], [l, 0, 1]])];
    for (const step of steps) for (moved = true; moved;) { moved = false; for (const [l, dx, dy] of moves) for (const s of [step, -step]) { const c = q.map((p, i) => (l.includes(i) ? [p[0] + dx * s, p[1] + dy * s] : p)), n = fair(c) ? score(c, sigma, pts) : 0; if (n > v + 1e-6) { q = c; v = n; moved = true; } } }
    return [v, q];
  };
  let done = starts.map(([, q]) => polish(q, 6, [8, 4, 2], few)).sort((a, b) => b[0] - a[0]).slice(0, many || 5).map(([, q]) => polish(q, 2.5, [4, 2, 1], all)).map(([, q]) => polish(q, 1.5, [1, 0.5], all)).sort((a, b) => b[0] - a[0]);
  const ok = 2, result = ([value, corners]) => { const m = mapping(corners); return { score: value, corners, map: ([x, y]) => m(x / half[0], y / half[1]), lines: lines.map((l) => ({ ...l, share: l.points.filter(([x, y]) => at(m(x / half[0], y / half[1])) <= ok).length / l.points.length })) }; };
  if (many) return done.map(result); return done.length ? result(done[0]) : { score: 0, corners: [], map: () => [0, 0], lines: [] };
}
export const scale = (half) => { const pad = Math.max(...half) * 0.28; return { pad, k: 1180 / (2 * Math.max(...half) + 2 * pad) }; }; // mm around the part, pixels per mm
/** The plan view straightened with the part's lines on it (green where there is ink, red where there is none) and rulers in mm around it. */
export async function rectified(file, picture, result, spec, to) {
  const half = spec.base.shape === 'box' ? [spec.base.length / 2, spec.base.width / 2] : [spec.base.diameter / 2, spec.base.diameter / 2], { pad, k } = scale(half), W = Math.round((2 * half[0] + 2 * pad) * k), H = Math.round((2 * half[1] + 2 * pad) * k), X = (x) => (x + half[0] + pad) * k, Y = (y) => (half[1] + pad - y) * k;
  const { data, info } = await sharp(file).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true }), out = Buffer.alloc(W * H * 3, 255), sx = info.width / picture.w, sy = info.height / picture.h;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const [px, py] = result.map([(i + 0.5) / k - half[0] - pad, half[1] + pad - (j + 0.5) / k]), u = px * sx - 0.5, v = py * sy - 0.5, a = Math.floor(u), b = Math.floor(v); if (a < 0 || b < 0 || a + 1 >= info.width || b + 1 >= info.height) continue; const fu = u - a, fv = v - b; for (let c = 0; c < 3; c++) { const q = (x, y) => data[(y * info.width + x) * info.channels + c]; out[(j * W + i) * 3 + c] = (q(a, b) * (1 - fu) + q(a + 1, b) * fu) * (1 - fv) + (q(a, b + 1) * (1 - fu) + q(a + 1, b + 1) * fu) * fv; } }
  const marks = []; for (const [h, along] of [[half[0], true], [half[1], false]]) for (let v = -Math.floor(h / 5) * 5; v <= h; v += 5) { const big = v % 10 === 0; marks.push(along ? `<path d="M${X(v)} ${H}v${big ? -16 : -9}M${X(v)} 0v${big ? 16 : 9}" stroke="#c0c" stroke-width="1.5"/>${big ? `<text x="${X(v)}" y="${H - 20}" text-anchor="middle">${v}</text><text x="${X(v)}" y="34" text-anchor="middle">${v}</text>` : ''}` : `<path d="M0 ${Y(v)}h${big ? 16 : 9}M${W} ${Y(v)}h${big ? -16 : -9}" stroke="#c0c" stroke-width="1.5"/>${big ? `<text x="20" y="${Y(v) + 6}">${v}</text><text x="${W - 20}" y="${Y(v) + 6}" text-anchor="end">${v}</text>` : ''}`); }
  const lines = result.lines.map((l) => `<path d="M${l.points.map(([x, y]) => `${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join('L')}" fill="none" stroke="${l.share >= GOOD ? '#00a000' : '#f00'}" stroke-width="${l.share >= GOOD ? 1.4 : 2.6}" stroke-opacity=".8"/>`);
  await sharp(out, { raw: { width: W, height: H, channels: 3 } }).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Arial" font-size="17" fill="#c0c">${lines.join('')}${marks.join('')}</svg>`) }]).jpeg({ quality: 90 }).toFile(to);
}
/** Keeps where the part lies in the picture, so that the next check need not search for it, and what can be measured there. */
async function remember(file, picture, { corners: q, map }, spec, to) {
  const { base: b } = spec, half = b.shape === 'box' ? [b.length / 2, b.width / 2] : [b.diameter / 2, b.diameter / 2], at = ([x, y]) => [x / picture.w, y / picture.h], { pad, k } = scale(half); await rectified(file, picture, { map, lines: [] }, spec, to);
  const { data, info } = await sharp(await readFile(to)).greyscale().raw().toBuffer({ resolveWithObject: true }), cx = (half[0] + pad) * k, cy = (half[1] + pad) * k, found = trace({ data, w: info.width, h: info.height, k, cx, cy }, half);
  const big = 1.33, W = Math.round(info.width * big), H = Math.round(info.height * big), svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${info.width} ${info.height}" font-family="Arial" font-size="17">${numbered(found.shapes, (x) => cx + x * k, (y) => cy - y * k)}</svg>`;
  await sharp(await sharp(await readFile(to)).resize(W, H).toBuffer()).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 92 }).toFile(`${file}.marked.jpg`);
  await writeFile(`${file}.json`, JSON.stringify({ from: at(q[3]), to: at(q[1]), off: 0.03, half, strong: found.strong, shapes: found.shapes.map(({ nodes, ...s }) => s), measured: { lines: inWords(found) } }));
}
/** Checks a part against the plan view. { ok, found, bad: [{ line, from, to, share }] }: found = its outer edge lies on lines of the picture, so that positions can be measured, however wrong the rest is. Writes the straightened picture to `to`; bare: with the outer edge only. */
export async function check(spec, file, to, { bare = false } = {}) {
  const picture = await inkOf(file), near = await readFile(`${file}.json`, 'utf8').then(JSON.parse).catch(() => null), result = fit(spec, picture, near), bad = result.lines.filter((l) => l.share < GOOD && l.points.length > 2), p = ([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  const found = result.score > 0.3 && result.lines.every((l) => l.name !== '바깥' || l.share >= GOOD); if (found && !near && to && spec.base.shape === 'box') await remember(file, picture, result, spec, to);
  if (to) await rectified(file, picture, bare ? { ...result, lines: result.lines.filter((l) => l.name === '바깥') } : result, spec, to);
  return { found, ok: result.score > 0.85 && !bad.length, score: Math.round(result.score * 1000) / 1000, bad: bad.map((l) => ({ line: l.name, from: p(l.points[0]), to: p(l.points.at(-1)), share: Math.round(l.share * 100) / 100 })) };
}
/** Whether the four sides of a rectangle are drawn about equally dark. */
function even({ w, h, grey }, { corners: q }) {
  const dark = q.map((a, i) => { const b = q[(i + 1) % 4]; let sum = 0; for (let k = 0; k < 120; k++) { const u = (k + 0.5) / 120, x = Math.round(a[0] + (b[0] - a[0]) * u), y = Math.round(a[1] + (b[1] - a[1]) * u); if (x < 9 || y < 9 || x >= w - 9 || y >= h - 9) continue; let line = 255, paper = 0; for (let e = -3; e <= 3; e++) for (let g = -3; g <= 3; g++) line = Math.min(line, grey[(y + e) * w + x + g]); for (const [e, g] of [[-8, -8], [8, 8], [-8, 8], [8, -8]]) paper = Math.max(paper, grey[(y + e) * w + x + g]); sum += paper - line; } return sum; });
  return Math.min(...dark) > 0.62 * Math.max(...dark);
}
/** The plan view straightened with rulers around it, before anything but the outer size (mm) of a square part is known. Returns whether its outer edge was found; only then the picture is written. */
export async function ruled(file, { length, width }, to) {
  const spec = { base: { shape: 'box', length, width, diameter: 0, height: 10 }, holes: [], pockets: [], cavities: [], corners: { type: 'none', size: 0 } }, picture = await inkOf(file), weakest = (r) => Math.min(...r.lines.map((l) => l.share)), all = fit(spec, picture, null, 60).filter((r) => r.lines.length === 4 && weakest(r) >= 0.85 && even(picture, r)).sort((a, b) => weakest(b) - weakest(a) || b.score - a.score);
  // A rectangle of dimension lines has a gap somewhere or is drawn thinner. One line of the part may still stand in for its edge when the corners are cut: then the larger rectangle is meant.
  if (!all.length || weakest(all[0]) < 0.93) return false; const area = ({ corners: q }) => Math.abs(q.reduce((s, p, i) => s + p[0] * q[(i + 1) % 4][1] - p[1] * q[(i + 1) % 4][0], 0)) / 2, around = (r) => r.corners.every(([x, y], i) => { const [u, v] = all[0].corners[i], left = i === 0 || i === 3, low = i < 2; return (left ? x < u + 5 : x > u - 5) && (low ? y > v - 5 : y < v + 5); });
  const result = all.filter(around).sort((a, b) => area(b) - area(a))[0], other = all.find((r) => !around(r) && weakest(r) > 0.93 && area(r) > area(result)); if (other) return false; await remember(file, picture, result, spec, to); await rectified(file, picture, result, spec, to); return true;
}
/** The photograph with the part's lines on it: green where there is ink, red where there is none. */
export async function overlay(file, picture, result, to) {
  const { w, h } = picture, path = (l) => 'M' + l.points.map((p) => result.map(p).map((v) => v.toFixed(1)).join(' ')).join('L'), svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${result.lines.map((l) => `<path d="${path(l)}" fill="none" stroke="${l.share >= GOOD ? '#0a0' : '#f00'}" stroke-width="1.6"/>`).join('')}</svg>`;
  await sharp(await sharp(file).resize(w, h, { fit: 'fill' }).toBuffer()).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 90 }).toFile(to);
}
