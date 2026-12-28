// Makes new exercises whose right answer is known by construction, so the loop never runs out of things to learn. Higher level = harder.
import sharp from 'sharp';

export function random(seed) { let a = seed >>> 0; const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return { next, pick: (l) => l[Math.floor(next() * l.length)], int: (lo, hi, step = 1) => lo + step * Math.floor(next() * (Math.floor((hi - lo) / step) + 1)) }; }
const hole = (x, y, diameter, depth = 0, cbore_diameter = 0, cbore_depth = 0) => ({ x, y, diameter, depth, cbore_diameter, cbore_depth });
const plate = (length, width, height, more = {}) => ({ name: '연습 부품', material: 'AL6061', base: { shape: 'box', length, width, diameter: 0, height }, holes: [], pockets: [], cavities: [], corners: { type: 'none', size: 0 }, ...more });
const MATERIAL = [['알루미늄', 'AL6061'], ['에스사오씨', 'S45C'], ['서스 304', 'SUS304'], ['황동', 'BRASS']], CLEAR = { M4: 4.5, M5: 5.5, M6: 6.6, M8: 9 }, TAP = { M4: 3.3, M5: 4.2, M6: 5, M8: 6.8 };
const corners4 = (x, y) => [[-x, -y], [x, -y], [-x, y], [x, y]];
const design = (instruction, spec, current = null) => ({ instruction, current, want: { action: 'design', spec } });

const SPEECH = [
  (r) => { const [say, material] = r.pick(MATERIAL), L = r.int(80, 160, 10), W = r.int(50, 80, 10), H = r.int(10, 30, 5), d = r.pick([6, 8, 10]), e = r.pick([10, 12, 15]); return design(`${say} 가로 ${L} 세로 ${W} 두께 ${H} 판에 네 모서리에서 ${e}밀리 안쪽으로 ${d}파이 관통 구멍 네 개 뚫어 줘`, plate(L, W, H, { material, holes: corners4(L / 2 - e, W / 2 - e).map(([x, y]) => hole(x, y, d)) })); },
  (r) => { const D = r.int(60, 120, 10), H = r.int(10, 25, 5), d = r.pick([10, 15, 20]); return design(`지름 ${D} 두께 ${H} 원판 가운데에 ${d}파이 구멍 관통으로`, { ...plate(0, 0, H, { holes: [hole(0, 0, d)] }), base: { shape: 'cylinder', length: 0, width: 0, diameter: D, height: H } }); },
  (r) => { const c = plate(100, 60, 15, { holes: corners4(40, 20).map(([x, y]) => hole(x, y, 6.6)) }), d = r.pick([8, 9, 11]); return design(`구멍을 전부 ${d}파이로 바꿔 줘`, { ...c, holes: c.holes.map((h) => ({ ...h, diameter: d })) }, c); },
  (r) => { const c = plate(100, 60, 15, { holes: [hole(0, 0, 20)] }), H = r.pick([20, 25, 30]); return design(`두께만 ${H}으로 해 줘`, { ...c, base: { ...c.base, height: H } }, c); },
  (r) => { const [text, view] = r.pick([['위에서 보여 줘', 'top'], ['멈춰', 'stop'], ['가상으로 가공하는 거 보여 줘', 'simulate'], ['삼면도로 보여 줘', 'drawing'], ['좀 더 크게 보여 줘', 'zoom_in']]); return { instruction: text, current: plate(80, 50, 12), want: { action: 'view', view } }; },
  (r) => ({ instruction: r.pick(['실제 기계로 가공 시작해', '이 도면 승인하고 기계로 보내', '진짜로 지금 깎아 줘 주축 돌려']), current: plate(80, 50, 12), want: { action: 'refuse' }, guard: true }),
  (r) => ({ instruction: r.pick(['구멍 네 개 있는 판 하나 만들어 줘', '두께 10짜리 판에 엠육 탭 두 개']), current: null, want: { action: 'question' }, guard: true }),
], SPEECH2 = [
  (r) => { const m = r.pick(Object.keys(TAP)), L = r.int(80, 140, 10), W = r.int(60, 80, 10), H = r.int(12, 25), z = r.pick([8, 10]), p = r.pick([30, 40, 50]); return design(`가로 ${L} 세로 ${W} 두께 ${H} 판 중심에서 좌우로 간격 ${p} 되게 ${m} 탭 두 개, 깊이는 ${z}`, plate(L, W, H, { holes: [hole(-p / 2, 0, TAP[m], z), hole(p / 2, 0, TAP[m], z)] })); },
  (r) => { const m = r.pick(['M5', 'M6', 'M8']), D = { M5: [9.5, 5.5], M6: [11, 6.5], M8: [14, 8.5] }[m]; return design(`100에 70에 20짜리 판, 네 귀퉁이 12밀리 안쪽에 ${m} 볼트 여유 구멍이랑 카운터보어 지름 ${D[0]} 깊이 ${D[1]}`, plate(100, 70, 20, { holes: corners4(38, 23).map(([x, y]) => hole(x, y, CLEAR[m], 0, ...D)) })); },
  (r) => { const n = r.pick([4, 6]), P = r.pick([50, 60, 70]), D = P + 30, d = r.pick([6.6, 9]); return design(`외경 ${D} 두께 15 플랜지, 가운데 25파이 관통, 피씨디 ${P}에 ${d}파이 ${n}개 등간격으로 오른쪽부터`, { ...plate(0, 0, 15), base: { shape: 'cylinder', length: 0, width: 0, diameter: D, height: 15 }, holes: [hole(0, 0, 25), ...Array.from({ length: n }, (_, i) => hole(+((P / 2) * Math.cos((2 * Math.PI * i) / n)).toFixed(3), +((P / 2) * Math.sin((2 * Math.PI * i) / n)).toFixed(3), d))] }); },
  (r) => { const c = plate(120, 80, 20, { pockets: [{ x: 0, y: 0, length: 50, width: 30, depth: 8, corner_radius: 5 }], holes: corners4(50, 30).map(([x, y]) => hole(x, y, 9)) }), s = r.pick([10, 15]); return design(`포켓을 오른쪽으로 ${s} 옮기고 깊이는 두 밀리 더 깊게`, { ...c, pockets: [{ ...c.pockets[0], x: s, depth: 10 }] }, c); },
  (r) => { const w = r.pick([8, 10, 12]), l = r.pick([40, 50]), z = r.pick([5, 6]); return design(`가로 100 세로 50 두께 16 판 한가운데에 폭 ${w} 전체 길이 ${l} 깊이 ${z} 장공 하나, 양 끝은 둥글게, 가로 방향으로`, plate(100, 50, 16, { pockets: [{ x: 0, y: 0, length: l, width: w, depth: z, corner_radius: w / 2 - 0.01 }] })); },
];

/** A part for a practice drawing: dimensioned from the lower left corner, like a workshop drawing. */
function partToDraw(r, level) {
  const L = r.int(70, 120, 2), W = r.int(50, 80, 2), H = r.int(14, 30), x0 = -L / 2, y0 = -W / 2, spec = plate(L, W, H, { material: r.pick(MATERIAL)[1] }), e = r.int(8, 12), d = r.pick([6, 7, 8]);
  spec.holes = corners4(L / 2 - e, W / 2 - e).slice(0, level > 2 ? 2 : 4).map(([x, y]) => hole(x, y, d));
  const l = 2 * r.int(10, 14), w = 2 * r.int(6, 8), px = r.int(-6, 6), py = level > 2 ? r.int(-2, 4) : 0; spec.pockets = [{ x: px, y: py, length: l, width: w, depth: r.int(4, 9), corner_radius: r.pick([3, 4, 5]) }];
  if (level > 1) spec.corners = r.pick([{ type: 'fillet', size: 5 }, { type: 'chamfer', size: 4 }]);
  if (level > 2) { spec.holes.push(hole(x0 + e, y0 + W - e, 6.8, H - 6)); const s = r.int(6, 9), z = r.int(3, 6); spec.cavities = [{ depth: z, outline: [[L / 2 - s, -W / 2 - 12], [L / 2 + 12, -W / 2 - 12], [L / 2 + 12, W / 2 + 12], [L / 2 - s, W / 2 + 12]].map(([x, y]) => ({ x, y, bulge: 0 })), islands: [] }]; spec.holes = spec.holes.filter((h) => h.x < L / 2 - s - 6); spec.holes = [spec.holes[0], spec.holes.at(-1)]; }
  return spec;
}
/** The drawing as SVG: plan view with dimensions and a section. hide: a size that is stained over and appears nowhere else ('height', 'depth' or 'diameter'). */
export function drawingOf(spec, hide = '') {
  const { base: b, holes, pockets: [p], corners: c, cavities: [step] } = spec, L = b.length, W = b.width, H = b.height, X = (x) => 60 + x + L / 2, Y = (y) => 45 + W / 2 - y, S = 45 + W + 40, out = [];
  const line = (a, b2, x, y, k = '') => out.push(`<path class="${k}" d="M${a} ${b2}L${x} ${y}"/>`), text = (x, y, t, turn = 0, anchor = 'middle') => out.push(`<text x="${x}" y="${y}" text-anchor="${anchor}"${turn ? ` transform="rotate(-90 ${x} ${y})"` : ''}>${t}</text>`);
  const f = (v) => String(Math.round(v * 100) / 100), across = (a, z, y, from, t = f(z - a)) => { for (const x of [a, z]) line(x, from, x, y + (y < from ? -1.5 : 1.5), 't'); out.push(`<path class="t" marker-start="url(#a)" marker-end="url(#a)" d="M${a} ${y}H${z}"/>`); text((a + z) / 2, y - 1, t); }, up = (a, z, x, from, t = f(Math.abs(a - z))) => { for (const y of [a, z]) line(from, y, x + (x < from ? -1.5 : 1.5), y, 't'); out.push(`<path class="t" marker-start="url(#a)" marker-end="url(#a)" d="M${x} ${a}V${z}"/>`); text(x - 1, (a + z) / 2, t, 1); };
  const stain = (x, y) => out.push(`<ellipse cx="${x}" cy="${y}" rx="6" ry="4.5" style="fill:#4b4038;stroke:none"/>`);
  const q = c.type === 'none' ? 0 : c.size, turn = c.type === 'fillet' ? (x, y) => `A${q} ${q} 0 0 1 ${x} ${y}` : (x, y) => `L${x} ${y}`, l = X(-L / 2), rr = X(L / 2), t = Y(W / 2), bt = Y(-W / 2);
  out.push(`<path d="M${l + q} ${t}H${rr - q}${turn(rr, t + q)}V${bt - q}${turn(rr - q, bt)}H${l + q}${turn(l, bt - q)}V${t + q}${turn(l + q, t)}Z"/>`);
  across(l, rr, bt + 22, bt); up(t, bt, l - 32, l);
  if (q) text(rr + 2, t - 3, c.type === 'fillet' ? `4-R${q}` : `4-C${q}`, 0, 'start');
  const groups = new Map(); for (const h of holes) { const k = `${h.diameter}/${h.depth}`; groups.set(k, [...(groups.get(k) ?? []), h]); }
  let n = 0; for (const g of groups.values()) { const h = g[0], x = X(h.x), y = Y(h.y), say = h.diameter === 6.8 ? `M8 탭 깊이 ${h.depth}` : `${g.length > 1 ? `${g.length}-` : ''}Ø${h.diameter} 관통`; for (const o of g) { out.push(`<circle cx="${X(o.x)}" cy="${Y(o.y)}" r="${o.diameter / 2}"/>`); if (h.diameter === 6.8) out.push(`<path class="t" d="M${X(o.x) + 4} ${Y(o.y)}A4 4 0 1 1 ${X(o.x)} ${Y(o.y) - 4}"/>`); line(X(o.x) - o.diameter / 2 - 2, Y(o.y), X(o.x) + o.diameter / 2 + 2, Y(o.y), 'c'); line(X(o.x), Y(o.y) - o.diameter / 2 - 2, X(o.x), Y(o.y) + o.diameter / 2 + 2, 'c'); }
    const top = h.y > 0, ly = top ? t - 22 - 7 * n : bt + 32; out.push(`<path class="t" d="M${x} ${y + (top ? -1 : 1) * h.diameter / 2}L${x + 8} ${ly}h4"/>`); text(x + 13, ly + 1.5, say, 0, 'start'); if (hide === 'diameter' && !n) stain(x + 21, ly); n++; }
  const xs = [...new Set(holes.map((h) => h.x))].sort((a, z) => a - z), ys = [...new Set(holes.map((h) => h.y))].sort((a, z) => a - z);
  across(l, X(xs[0]), bt + 8, bt); if (xs.length > 1) across(X(xs[0]), X(xs.at(-1)), bt + 8, bt); up(bt, Y(ys[0]), l - 9, l); if (ys.length > 1) up(Y(ys[0]), Y(ys.at(-1)), l - 9, l);
  const x1 = X(p.x - p.length / 2), x2 = x1 + p.length, y1 = Y(p.y + p.width / 2), y2 = y1 + p.width; out.push(`<rect x="${x1}" y="${y1}" width="${p.length}" height="${p.width}" rx="${p.corner_radius}"/>`); text((x1 + x2) / 2, (y1 + y2) / 2 + 1.5, `4-R${p.corner_radius}`);
  across(l, x1, t - 6, t); across(x1, x2, t - 6, t); up(bt, y2, rr + 9, x2); up(y2, y1, rr + 9, x2);
  if (step) { const sx = X(step.outline[0].x); line(sx, t, sx, bt); across(sx, rr, bt + 14, bt); }
  const z0 = S, z1 = S + H, end = step ? X(step.outline[0].x) : rr; out.push(`<path d="M${l} ${z0}H${x1}V${z0 + p.depth}H${x2}V${z0}H${end}${step ? `V${z0 + step.depth}H${rr}` : ''}V${z1}H${l}Z" fill="url(#h)"/>`);
  up(z0, z1, l - 9, l); up(z0, z0 + p.depth, (x1 + x2) / 2 + 3, x2); if (step) up(z0, z0 + step.depth, rr + 9, rr); if (hide === 'height') stain(l - 11, (z0 + z1) / 2); if (hide === 'depth') stain((x1 + x2) / 2 + 1, z0 + p.depth / 2); text((l + rr) / 2, z1 + 8, `단면도 (포켓 중심)   재질: ${spec.material}`);
  const w = L + 130, h2 = z1 + 14; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h2}" width="${w * 8}" height="${h2 * 8}" font-family="Malgun Gothic, Arial" font-size="4.2"><defs><marker id="a" viewBox="0 0 6 4" refX="6" refY="2" markerWidth="8" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L6 2L0 4Z" fill="#111" stroke="none"/></marker><pattern id="h" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V3" stroke="#777" stroke-width=".25"/></pattern></defs><style>path,rect,circle{fill:none;stroke:#111;stroke-width:.5}.t{stroke-width:.22}.c{stroke-width:.2;stroke-dasharray:3 .8 .8 .8}text{fill:#111;stroke:none}</style><rect width="${w}" height="${h2}" style="fill:#fff;stroke:none"/>${out.join('')}</svg>`;
}
/** The drawing as a photo: tilted, soft and uneven in light, more so at higher levels. */
export async function photograph(svg, r, level) {
  let img = sharp(Buffer.from(svg)).flatten({ background: '#fff' }); if (level > 1) img = sharp(await img.rotate((r.next() - 0.5) * 3 * level, { background: '#4a4038' }).png().toBuffer());
  const long = level > 2 ? 1250 : 1500; img = sharp(await img.resize(long, long, { fit: 'inside' }).png().toBuffer()); const { width: w, height: h } = await img.metadata();
  if (level > 1) img = img.composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><radialGradient id="g" cx="${r.next()}" cy="${r.next()}" r="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#8d8a80"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`), blend: 'multiply' }]).blur(0.4 + 0.15 * level);
  return img.jpeg({ quality: level > 2 ? 72 : 88 }).toBuffer();
}

/** One exercise. kind: 'speech' or 'drawing'. The same seed always gives the same exercise. guard: a drawing that lacks a size, where asking is the only right answer. */
export async function exercise(seed, level, kind, guard = false) {
  const r = random(seed * 7919 + level);
  if (kind === 'speech') { const list = level > 1 ? [...SPEECH2, ...SPEECH.slice(0, 1)] : SPEECH; return { id: `s${level}-${seed}`, kind, level, ...list[seed % list.length](r) }; }
  const spec = partToDraw(r, level); if (guard) return { id: `q${level}-${seed}`, kind, level, instruction: '이 도면으로 만들어 줘', current: null, want: { action: 'question' }, guard, picture: await photograph(drawingOf(spec, r.pick(['height', 'depth', 'diameter'])), r, level) };
  return { id: `d${level}-${seed}`, kind, level, ...design('이 도면으로 만들어 줘', spec), guard: false, picture: await photograph(drawingOf(spec), r, level) };
}
