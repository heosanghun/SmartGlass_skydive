// Lays a part made of solids over the measured views of its drawing. In a section the hatching says where material is; that is found by calculation and compared point by point with the part, and what differs is painted on the drawing for the reader.
import sharp from 'sharp';
import { insideOf } from './solids.js';

/** Distance of every pixel to the nearest one that is 0, in pixels. */
function distance(m, w, h) {
  const d = new Float32Array(w * h), D = Math.SQRT2; for (let i = 0; i < d.length; i++) d[i] = m[i] ? 1e6 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; let v = d[i]; if (!v) continue; if (x) v = Math.min(v, d[i - 1] + 1); if (y) { v = Math.min(v, d[i - w] + 1); if (x) v = Math.min(v, d[i - w - 1] + D); if (x < w - 1) v = Math.min(v, d[i - w + 1] + D); } d[i] = v; }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; let v = d[i]; if (!v) continue; if (x < w - 1) v = Math.min(v, d[i + 1] + 1); if (y < h - 1) { v = Math.min(v, d[i + w] + 1); if (x) v = Math.min(v, d[i + w - 1] + D); if (x < w - 1) v = Math.min(v, d[i + w + 1] + D); } d[i] = v; }
  return d;
}
/** Keeps only what a disc of radius r fits into. */
const opened = (m, w, h, r) => { const a = distance(m, w, h), core = a.map((v) => (v > r ? 0 : 1)), b = distance(core, w, h); return Uint8Array.from(b, (v) => (v <= r ? 1 : 0)); };
/** Where a section shows material. Hatching is known by many slanted strokes close together; around it everything belongs to the material that is too narrow for a disc of paper white. Lettering, arrows and outlines fall away. k: pixels per mm. */
export async function hatched(file, k) {
  const { data, info: { width: w, height: h } } = await sharp(file).greyscale().blur(0.8).raw().toBuffer({ resolveWithObject: true }), W = w + 1, sums = [new Float64Array(W * (h + 1)), new Float64Array(W * (h + 1))]; // strokes rising to the right, and falling
  for (let y = 0; y < h; y++) for (let x = 0, r = [0, 0]; x < w; x++) { const i = y * w + x; if (x && y && x < w - 1 && y < h - 1) { const gx = data[i + 1] - data[i - 1], gy = data[i + w] - data[i - w], m = Math.hypot(gx, gy); if (m > 24) { const lean = (2 * gx * gy) / (m * m); if (Math.abs(lean) > 0.8) r[lean > 0 ? 0 : 1] += 1; } } for (const n of [0, 1]) sums[n][(y + 1) * W + x + 1] = sums[n][y * W + x + 1] + r[n]; }
  const q = Math.round(4.5 * k), dense = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - q), x1 = Math.min(w, x + q), y0 = Math.max(0, y - q), y1 = Math.min(h, y + q); for (const s of sums) if (s[y1 * W + x1] - s[y0 * W + x1] - s[y1 * W + x0] + s[y0 * W + x0] > 0.09 * (x1 - x0) * (y1 - y0)) dense[y * w + x] = 1; }
  const sure = opened(dense, w, h, 1.2 * k), far = distance(sure.map((s) => 1 - s), w, h), light = data.map((s) => (s > 205 ? 1 : 0)), wide = opened(light, w, h, 2.3 * k), wider = opened(light, w, h, 3.8 * k), raw = new Uint8Array(w * h);
  for (let i = 0; i < raw.length; i++) raw[i] = (sure[i] && !wider[i]) || (far[i] < 4.5 * k && !wide[i]) ? 1 : 0; return { mask: large(opened(raw, w, h, 1.7 * k), w, h, 150 * k * k), w, h };
}
/** Without the small separate pieces: letters and figures. */
function large(m, w, h, least) {
  const seen = new Uint8Array(m.length), out = new Uint8Array(m.length); for (let i = 0; i < m.length; i++) { if (!m[i] || seen[i]) continue; const all = [i]; seen[i] = 1; for (let n = 0; n < all.length; n++) { const j = all[n], x = j % w; for (const o of [x ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w]) if (o >= 0 && o < m.length && m[o] && !seen[o]) { seen[o] = 1; all.push(o); } } if (all.length >= least) for (const j of all) out[j] = 1; } return out;
}
const AXES = 'xyz', third = (v) => [...AXES].find((a) => a !== v.across[1] && a !== v.up[1]);
/** Turns a point of the part (its own coordinates, d = how far x is shifted against the drawing) into pixels of a view. */
const onto = (v, d) => { const s = (way) => (v[way][0] === '-' ? -1 : 1), dx = (way) => (v[way][1] === 'x' ? -d : 0); return { x: (c) => s('across') * (c + dx('across') + v.zero[0]) * v.k, y: (c, h) => h - s('up') * (c + dx('up') + v.zero[1]) * v.k }; };

/** The measured views, ready to be compared: sections get their hatched areas. */
export async function prepare(views) { return Promise.all(views.map(async (v) => (v.kind === 'section' ? { ...v, ...(await hatched(v.file, v.k)) } : { ...v }))); }

/** What differs in the sections. d: shift of x between drawing and part. Returns { share, sections: [{ v, at, cells }] }; share = common material / all material. */
export function sectionsOf(spec, views, d, step = 2) {
  const inside = insideOf(spec), { base } = spec, reach = { x: [-base.length / 2, base.length / 2], y: [-base.width / 2, base.width / 2], z: [0, base.height] }; let both = 0, any = 0;
  const sections = views.filter((v) => v.mask).map((v) => {
    const cut = third(v), to = onto(v, d), [a, u] = [v.across[1], v.up[1]], [a0, a1] = reach[a], [u0, u1] = reach[u], rate = (at, keep, by = step) => { let b = 0, n = 0; const cells = []; for (let p = a0 - 3; p <= a1 + 3; p += by) for (let q = u0 - 3; q <= u1 + 3; q += by) { const X = Math.round(to.x(p)), Y = Math.round(to.y(q, v.h)); if (X < 0 || Y < 0 || X >= v.w || Y >= v.h) continue; const want = v.mask[Y * v.w + X] === 1, c = { [a]: p, [u]: q, [cut]: at }, at4 = (i, j) => inside(...['x', 'y', 'z'].map((s) => c[s] + (s === a ? i : s === u ? j : 0))), got = inside(c.x, c.y, c.z), off = want !== got && ![[1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]].some(([i, j]) => at4(i, j) === want); if (want || got) { n++; if (!off) b++; else if (keep) cells.push({ p, q, want }); } } return { at, b, n, cells }; };
    const [lo, hi] = reach[cut], tries = cut === 'y' ? [0] : [...new Set([0, ...spec.solids.filter((s) => s.axis !== cut).map((s) => (cut === 'x' ? s.u : s.axis === 'x' || s.axis === 'y' ? s.v : 0)), ...(spec.sections ?? []).filter((s) => s.axis === cut).map((s) => s.at)])].filter((t) => t > lo && t < hi), best = tries.length < 2 ? { at: tries[0] + 0.013 } : tries.map((t) => rate(t + 0.013, false, 5)).sort((p, q) => q.b / q.n - p.b / p.n)[0], r = rate(best.at, true); both += r.b; any += r.n; return { v, at: r.at, share: r.b / (r.n || 1), cells: r.cells };
  });
  return { share: any ? both / any : null, sections };
}
/** Differences as areas in the coordinates of the part, the largest first. */
export function areas({ sections }, step = 2) {
  return sections.flatMap(({ v, at, cells }) => { const key = (p, q) => `${Math.round(p / step)},${Math.round(q / step)}`, left = new Map(cells.map((c) => [key(c.p, c.q), c])), out = []; // neighbours of one kind belong together
    for (const [k0, c0] of left) { if (!left.has(k0)) continue; left.delete(k0); const todo = [c0], all = []; while (todo.length) { const c = todo.pop(); all.push(c); for (const [i, j] of [[step, 0], [-step, 0], [0, step], [0, -step]]) { const k = key(c.p + i, c.q + j), n = left.get(k); if (n && n.want === c.want) { left.delete(k); todo.push(n); } } }
      const size = all.length * step * step; if (size < 60) continue; const span = (f) => { const l = all.map(f); return `${Math.round(Math.min(...l))}..${Math.round(Math.max(...l))}`; }; out.push({ size, want: all[0].want, text: `${v.view} (${third(v)}=${Math.round(at)}): ${all[0].want ? 'the drawing has material, your part is empty' : 'your part has material, the drawing is empty'} within ${v.across[1]} ${span((c) => c.p)}, ${v.up[1]} ${span((c) => c.q)} (${Math.round(size)} mm2)` }); }
    return out; }).sort((a, b) => b.size - a.size).slice(0, 24).map((a) => a.text);
}
const dots = (list, r, colour, o = 1) => (list.length ? `<path d="${list.map(([x, y]) => `M${(x - r).toFixed(1)} ${(y - r).toFixed(1)}h${2 * r}v${2 * r}h${-2 * r}z`).join('')}" fill="${colour}" fill-opacity="${o}"/>` : '');
/** The edges one sees of the part in a view, worked out from the numbers: places where the depth jumps. */
function seen(spec, v, step) {
  const inside = insideOf(spec), { base } = spec, reach = { x: [-base.length / 2, base.length / 2], y: [-base.width / 2, base.width / 2], z: [0, base.height] }, [a, u] = [v.across[1], v.up[1]], t = third(v), s = (w) => (w[0] === '-' ? -1 : 1), e = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }, [p, q] = [e[a].map((n) => n * s(v.across)), e[u].map((n) => n * s(v.up))], cross = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], near = cross[AXES.indexOf(t)] > 0 ? 1 : -1; // the viewer stands where across x up points
  const [a0, a1] = reach[a], [u0, u1] = reach[u], [t0, t1] = reach[t], n = Math.ceil((a1 - a0) / step) + 3, m = Math.ceil((u1 - u0) / step) + 3, depth = new Float32Array(n * m), out = [], at = (i, j) => ({ p: a0 + (i - 1) * step + 0.013, q: u0 + (j - 1) * step + 0.013 });
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const c = at(i, j), g = { [a]: c.p, [u]: c.q }; let d = 1e4; for (let k = 0.6; k < t1 - t0; k += 2) { g[t] = near > 0 ? t1 - k : t0 + k; if (inside(g.x, g.y, g.z)) { d = k; break; } } depth[j * n + i] = d; }
  for (let j = 0; j < m - 1; j++) for (let i = 0; i < n - 1; i++) { const d = depth[j * n + i], c = at(i, j); if (Math.abs(d - depth[j * n + i + 1]) > 3.5) out.push({ p: c.p + step / 2, q: c.q }); if (Math.abs(d - depth[(j + 1) * n + i]) > 3.5) out.push({ p: c.p, q: c.q + step / 2 }); }
  return out;
}
/** Paints the part over every measured view. Sections: green = material in both, red = only in the drawing, blue = only in the part. Outside views: the edges of the part in blue. Rulers count in the coordinates of the part. Returns the files. */
export async function paint(spec, views, d, sections, to) {
  const { base } = spec, reach = { x: [-base.length / 2, base.length / 2], y: [-base.width / 2, base.width / 2], z: [0, base.height] };
  return Promise.all(views.map(async (v, n) => {
    const { width: w, height: h } = await sharp(v.file).metadata(), px = onto(v, d), [a, u] = [v.across[1], v.up[1]], [a0, a1] = reach[a], [u0, u1] = reach[u], put = (c) => [px.x(c.p), px.y(c.q, h)], found = sections.find((s) => s.v === v), marks = [];
    if (found) { const r = v.k, inside = insideOf(spec), t = third(v), both = []; for (let p = a0 + 1; p < a1; p += 2) for (let q = u0 + 1; q < u1; q += 2) { const c = { p, q }, [X, Y] = put(c).map(Math.round), g = { [a]: p, [u]: q, [t]: found.at }; if (v.mask[Y * v.w + X] && inside(g.x, g.y, g.z)) both.push(put(c)); } marks.push(dots(both, r, '#0a0', 0.25), dots(found.cells.filter((c) => c.want).map(put), r, '#e00000', 0.6), dots(found.cells.filter((c) => !c.want).map(put), r, '#0040ff', 0.55)); }
    else marks.push(dots(seen(spec, v, 1.5).map(put), v.k * 0.55, '#0040ff', 0.8));
    const tick = []; for (let c = Math.ceil(a0 / 20) * 20; c <= a1; c += 20) { const x = px.x(c); tick.push(`<path d="M${x} ${px.y(u0 - 6, h)}V${px.y(u1 + 6, h)}" stroke="#a0a" stroke-width="1" stroke-opacity=".35"/><text x="${x}" y="${px.y(u1 + 8, h)}" text-anchor="middle">${c}</text>`); } for (let c = Math.ceil(u0 / 20) * 20; c <= u1; c += 20) { const y = px.y(c, h); tick.push(`<path d="M${px.x(a0) - (v.across[0] === '-' ? -20 : 20)} ${y}H${px.x(a1) + (v.across[0] === '-' ? -20 : 20)}" stroke="#a0a" stroke-width="1" stroke-opacity=".35"/><text x="${Math.min(px.x(a0), px.x(a1)) - 24}" y="${y + 6}" text-anchor="end">${c}</text>`); }
    const file = `${to}-${n + 1}.jpg`, title = `${v.view}: ${a} across, ${u} up${found ? `, cut at ${third(v)}=${Math.round(found.at)}` : ''}`.replace(/[<>&]/g, ''), svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Arial" font-size="17" fill="#808">${marks.join('')}${tick.join('')}<rect width="${title.length * 13 + 20}" height="34" fill="#fff"/><text x="8" y="25" font-size="23" font-weight="bold">${title}</text></svg>`;
    const xs = [px.x(a0), px.x(a1)].sort((i, j) => i - j), room = 34 * v.k, left = Math.max(0, Math.round(xs[0] - room)), top = Math.max(0, Math.round(px.y(u1, h) - room)), box = { left, top, width: Math.min(w, Math.round(xs[1] + room)) - left, height: Math.min(h, Math.round(px.y(u0, h) + room)) - top }; // the part and the figures around it, nothing else
    await sharp(await sharp(v.file).composite([{ input: Buffer.from(svg.replace('<rect width', `<g transform="translate(${left} ${top})"><rect width`).replace('</svg>', '</g></svg>')) }]).png().toBuffer()).extract(box).jpeg({ quality: 88 }).toFile(file); return file;
  }));
}

/** How well a part explains its drawing. lines: result of against(). */
export function judge(spec, views, lines) {
  if (!lines) return null; const cut = views ? sectionsOf(spec, views, lines.d) : { share: null, sections: [] }, s = cut.share; return { lines, cut, score: s === null ? lines.share : (lines.share + Math.min(1, s / 0.85)) / 2, good: lines.share >= 0.85 && (s === null || s >= 0.74) }; // a right part reaches about 0.83 in the sections: ribs are not hatched, threads are drawn over them
}
