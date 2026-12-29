import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { features } from '../public/callouts.js';
import { changeBody, readBody } from '../src/body.js';
import { buildPart } from '../src/cad.js';
import { interpret } from '../src/interpret.js';
import { readTwice } from '../src/read.js';
import { centred, insideOf, meshDiffers, overlap } from '../src/solids.js';
import { areas, judge, paint, prepare, sectionsOf } from '../src/compare.js';
import { findLines } from '../src/lines.js';
import { against, align, placed, scaleOf, zeros } from '../src/views.js';
import { validateSpec } from '../src/spec.js';

const housing = JSON.parse(await readFile(new URL('../examples/housing-296.json', import.meta.url), 'utf8'));
const none = { from: 0, to: 0, u: 0, v: 0, length: 0, width: 0, radius: 0, diameter: 0, end_diameter: 0, outline: [], count: 1, pitch_diameter: 0, start_angle: 0, mirror: 'none', label: '' }, solid = (op, shape, axis, from, to, more) => ({ op, shape, axis, ...none, from, to, ...more });
const part = (length, width, height, solids, sections = []) => ({ name: '시험', material: 'AL6061', base: { shape: 'box', length, width, diameter: 0, height }, holes: [], pockets: [], cavities: [], bottom: { holes: [], pockets: [], cavities: [] }, corners: { type: 'none', size: 0 }, solids, sections });
const given = (s) => ({ name: s.name, material: s.material, size: { length: s.base.length, width: s.base.width, height: s.base.height }, solids: s.solids, sections: s.sections });

test('the housing example is what drawing 296 says', () => {
  assert.deepEqual(validateSpec(housing), []); const at = insideOf(housing), x = (v) => v - 124.5;
  assert.deepEqual([[x(53), 90, 185], [x(150), 0, 90], [x(150), 0, 10], [x(150), 48, 90], [x(-1), 0, 90], [x(-20), 0, 170], [x(287), 0, 26], [x(40), 0, 30], [x(213), 0, 185], [x(100), 85, 3], [x(145), 85, 3]].map((p) => at(...p)), [true, false, true, true, false, true, false, false, false, false, true]);
});
test('a part that does not add up is refused with the reason', () => {
  const s = structuredClone(housing); s.base.length = 350; assert.match(validateSpec(s).join(), /왼쪽 끝 X/); s.base.length = 343; s.holes = [{ x: 0, y: 0, diameter: 5, depth: 0, cbore_diameter: 0, cbore_depth: 0 }]; assert.match(validateSpec(s).join(), /비어 있어야/);
  assert.match(validateSpec(part(10, 10, 10, [solid('add', 'box', 'z', 0, 10, { length: 10, width: 10, count: 1.5 })])).join(), /count/);
});
test('a part given from its left end lands in the middle, with the same shape', () => {
  const s = part(80, 40, 30, [solid('add', 'box', 'z', 0, 30, { u: 40, v: 0, length: 80, width: 40 }), solid('cut', 'cylinder', 'z', 0, 30, { u: 10, v: 12, diameter: 6, mirror: 'y' }), solid('cut', 'cone', 'x', 0, 5, { u: 0, v: 15, diameter: 20, end_diameter: 10 }), solid('cut', 'cylinder', 'z', 20, 30, { u: 50, v: 0, diameter: 4, count: 3, pitch_diameter: 20, start_angle: 15 })]), c = centred(s);
  assert.deepEqual(validateSpec(c), []); const a = insideOf(s), b = insideOf(c); for (const p of [[10, 12, 5], [10, -12, 5], [1, 0, 6], [4.9, 0, 9], [59.6, 2.6, 25], [50, 0, 25], [40, 0, 2]]) assert.equal(a(...p), b(p[0] - 40, p[1], p[2]), String(p));
  const up = centred(part(20, 20, 10, [solid('add', 'box', 'z', 5, 15, { u: 0, v: 30, length: 20, width: 20 }), solid('cut', 'cylinder', 'y', 20, 26, { u: 4, v: 9, diameter: 4, mirror: 'x' })])); assert.deepEqual(validateSpec(up), []); assert.equal(insideOf(up)(-4, -7, 4), false); assert.equal(insideOf(up)(-4, 7, 4), true);
});
test('FreeCAD builds every kind of solid along every axis exactly where the numbers say', async () => {
  const L = [{ u: -6, v: 8, bulge: 0 }, { u: 6, v: 8, bulge: 0.5 }, { u: 0, v: 20, bulge: 0 }], s = part(100, 80, 60, [solid('add', 'box', 'z', 0, 60, { length: 100, width: 80, radius: 6 }), ...['x', 'y', 'z'].flatMap((axis, i) => { const e = [50, 40, 60][i], b = axis === 'z' ? 48 : e - 12; return [
    solid('cut', 'prism', axis, b, e, { outline: L.map((p) => ({ ...p, v: p.v + (axis === 'z' ? 0 : 20) })) }), solid('cut', 'cone', axis, b, e, { u: 22, v: axis === 'z' ? -20 : 15, diameter: 6, end_diameter: 14 }), solid('cut', 'cylinder', axis, b, e, { u: -20, v: axis === 'z' ? 0 : 30, diameter: 4, count: 3, pitch_diameter: 14, start_angle: 20 })]; }), solid('cut', 'cylinder', 'y', 30, 40, { u: 38, v: 45, diameter: 8, mirror: 'xy' })], [{ name: 'A-A', axis: 'x', at: 22, toward: '-' }, { name: 'B-B', axis: 'y', at: 0, toward: '+' }]);
  assert.deepEqual(validateSpec(s), []); const dir = await mkdtemp(path.join(os.tmpdir(), 'cad-')), r = await buildPart(s, dir); assert.deepEqual(r.size, [100, 80, 60]);
  const stl = await readFile(path.join(dir, 'part.stl')), moved = structuredClone(s); assert.ok(meshDiffers(s, stl, 2) < 0.002); moved.solids[5].u += 6; assert.ok(meshDiffers(moved, stl, 2) > 0.0005);
  assert.match(await readFile(path.join(dir, 'drawing.svg'), 'utf8'), /단면 A-A[\s\S]*단면 B-B/); assert.ok((await stat(path.join(dir, 'part.step'))).size > 1000);
});
test('two parts are compared by the space they fill', () => { const s = structuredClone(housing); assert.equal(overlap(housing, s, 6), 1); s.solids = s.solids.filter((q) => q.label !== '안쪽 공간 191×85×162'); assert.ok(overlap(housing, s, 6) < 0.75); });
test('a hollow drawing is read, built, laid beside the drawing and corrected', async () => {
  const wrong = structuredClone(housing), measured = [{ view: 'B-B', lines: ['#1 x=0'] }]; wrong.solids = wrong.solids.filter((q) => !q.label.startsWith('윗창')); const answers = [{ action: 'design', view: 'none', reply: '만들었습니다', working: '', spec: given(wrong) }, { action: 'design', view: 'none', reply: '', working: '', same: false, spec: given(housing) }, { action: 'design', view: 'none', reply: '', working: '', same: true, spec: null }], asked = [];
  const r = await readTwice(null, { files: ['a.jpg'], note: { kind: 'drawing', body: true } }, [], { readBody: (p, o) => readBody(p, { ...o, look: async (q) => { asked.push(q); return answers.shift(); }, draw: async () => ({ file: 'made.jpg' }), measure: async () => ({ measured, pictures: ['lines.jpg'] }) }) });
  assert.equal(r.compared, true); assert.equal(r.body, true); assert.deepEqual(r.spec, housing); assert.deepEqual(asked.map((q) => q.images), [['a.jpg', 'lines.jpg'], ['a.jpg', 'made.jpg'], ['a.jpg', 'made.jpg']]); assert.deepEqual(JSON.parse(asked[0].text).measured, measured);
  const once = await readBody({ files: ['a.jpg'], note: {} }, { look: async (q) => { if (q.images.length > 1) throw new Error('끊김'); return { action: 'design', view: 'none', reply: 'x', working: '', spec: given(housing) }; }, draw: async () => ({ file: 'made.jpg' }), measure: async () => null }); assert.equal(once.compared, false); assert.deepEqual(once.spec, housing);
});
test('a spoken change to a hollow part goes to the reader of solids, and the plain reader never sees one', async () => {
  let q; const think = async (x) => { q = x; return { action: 'view', view: 'top', reply: 'x', spec: null }; }; await interpret('윗창을 크게', housing, [], null, [], think); assert.ok(JSON.parse(q.text).current.solids); await changeBody('x', housing, [], think); assert.equal(q.schema.properties.spec.anyOf[0].properties.solids.type, 'array');
});
test('the lines of a view get their places from the sizes that agree', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), file = path.join(dir, 'v.png'), svg = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#fff"/><path d="M100 500H700V200H400V350H100Z" fill="none" stroke="#000" stroke-width="4"/><circle cx="550" cy="350" r="60" fill="none" stroke="#000" stroke-width="4"/></svg>'; await sharp(Buffer.from(svg)).png().toFile(file);
  const lines = await findLines(file, path.join(dir, 'n.jpg')), up = (px) => lines.findIndex((l) => !l.r && l.ends.every((e) => Math.abs(e[0] * 4 - px) < 3)) + 1, over = (px) => lines.findIndex((l) => !l.r && l.ends.every((e) => Math.abs(600 - e[1] * 4 - px) < 3)) + 1, ring = lines.findIndex((l) => l.r) + 1;
  const size = (value, direction, from_line, to_line) => ({ value, direction, from_line, to_line }), said = { name: 'B-B', kind: 'section', across: '+x', up: '+z', foreign: [], sizes: [size(300, 'across', up(100), up(700)), size(150, 'across', up(400), up(700)), size(150, 'up', over(500), over(200)), size(60, 'diameter', ring, ring), size(90, 'up', over(500), over(200))], across_known: [{ lines: [up(100)], at: 0, why: '' }], up_known: [{ lines: [over(500)], at: 0, why: '' }] };
  const scale = scaleOf([{ said, lines }]); assert.ok(Math.abs(scale - 0.5) < 0.005); const text = placed({ said, lines, scale }, zeros([{ said, lines, scale }])[0]).lines.join('\n'); assert.match(text, /x=150 for z 7[4-7]/); assert.match(text, /centre x=225 z=75 diameter (60|59\.9|60\.1)/); assert.equal(scaleOf([{ said: { ...said, sizes: said.sizes.slice(0, 2) }, lines }]), null);
});
test('features of a hollow part are named where they can be seen', () => {
  const list = features(housing), side = list.find((f) => f.title === '옆 구멍'), feet = list.find((f) => f.title === '바닥 구멍'); assert.equal(side.text, 'Ø64'); assert.deepEqual(side.faces, [[-1, 0, 0]]); assert.equal(feet.points.length, 6); assert.ok(list.length <= 10);
});
test('a view whose zero nobody knew is laid on the other views, and a wrong zero is put right', () => {
  assert.equal(align([5, 20, 47, 90], [[0, 15, 42, 85, 60]], 15).d, -5); const flat = (z) => ({ ends: [[0, z], [50, z]] }), side = (y) => ({ ends: [[y, 0], [y, 50]] }), zs = [0, 12, 50, 131, 177, 190], ys = [-100, -55, -20, 20, 55, 100], known = (n, at) => [{ lines: [n], at }];
  const view = (dy, dz, up_known) => ({ scale: 1, lines: [...zs.map((z) => flat(z + dz)), ...ys.map((y) => side(y + dy))], said: { name: 'v', kind: 'outside', across: '+y', up: '+z', foreign: [], across_known: [], up_known } }), views = [view(200, 30, known(1, 0)), view(150, 40, known(1, 0)), view(170, 70, []), view(120, 60, known(2, 0))];
  for (const [i, z] of zeros(views).entries()) { const said = placed(views[i], z).lines.join('\n'); assert.match(said, /z=190 for y -?\d/); assert.match(said, /y=-100 for z/); assert.match(said, /y=100 for z/); }
});
test('lines of the drawing that no face explains give a misread part away', () => {
  const measured = [{ view: 'left', across: '-y', up: '+z', lines: ['#1 y=52.5 for z 30..149', '#2 y=-52.5 for z 30..149', '#3 z=177.8 for y 54..97', '#4 z=90 for x 0..5'] }, { view: 'B-B', across: '+x', up: '+z', lines: ['#1 x=0 for z 1..46', '#2 x=296 for z 58..147', '#3 z=15.8 for x 89..276', '#4 x=87 for z 58..121', '#5 y=0 for x 0..200'] }];
  const good = against(housing, measured); assert.equal(good.share, 1); assert.deepEqual(good.missing, []); const wrong = structuredClone(housing); for (const q of wrong.solids) { if (q.from === 16) q.from = 50; if (q.to === 16) q.to = 50; } const bad = against(wrong, measured); assert.ok(bad.share < 0.8); assert.match(bad.missing[0], /B-B #3: z=15.8/);
});
test('the section of a drawing shows where a misread part is too full or too empty', async () => {
  const box = (op, from, to, more) => solid(op, 'box', 'z', from, to, more), right = part(100, 60, 50, [box('add', 0, 50, { length: 100, width: 60 }), box('cut', 10, 50, { length: 70, width: 40 })]), shallow = part(100, 60, 50, [box('add', 0, 50, { length: 100, width: 60 }), box('cut', 30, 50, { length: 70, width: 40 })]);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), file = path.join(dir, 'a.png'), k = 6, svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><defs><pattern id="h" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V14" stroke="#000" stroke-width="2"/></pattern></defs><rect width="900" height="600" fill="#fff"/><path d="M150 150H240V390H660V150H750V450H150Z" fill="url(#h)" stroke="#000" stroke-width="4"/></svg>`; await sharp(Buffer.from(svg)).png().toFile(file);
  const views = await prepare([{ view: 'A-A', kind: 'section', across: '+x', up: '+z', file, k, zero: [75, 25] }]), good = sectionsOf(right, views, 0), bad = sectionsOf(shallow, views, 0);
  assert.ok(good.share > 0.9, `right part ${good.share}`); assert.ok(bad.share < good.share - 0.2, `wrong part ${bad.share}`); assert.equal(areas(good).length, 0); assert.match(areas(bad)[0], /A-A \(y=0\): your part has material, the drawing is empty within x -3\d\.\.3\d, z 1\d\.\.(2\d|30)/);
  const lines = { d: 0, share: 1, missing: [] }; assert.equal(judge(right, views, lines).good, true); assert.equal(judge(shallow, views, lines).good, false); assert.equal(judge(right, views, null), null);
  const [painted] = await paint(shallow, views, 0, bad.sections, path.join(dir, 'over')), { data, info } = await sharp(painted).raw().toBuffer({ resolveWithObject: true }); let blue = 0; for (let i = 0; i < data.length; i += info.channels) if (data[i + 2] > 200 && data[i] < 160 && data[i + 1] < 180) blue++; assert.ok(blue / (info.width * info.height) > 0.05); // the filled pocket is painted
});
test('two long sizes in two views that agree exactly give the scale, a single one or a contradiction does not', () => {
  const line = (x) => ({ ends: [[x, 0], [x, 50]] }), view = (value, length) => ({ lines: [line(0), line(length)], said: { sizes: [{ value, direction: 'across', from_line: 1, to_line: 2 }] } });
  assert.ok(Math.abs(scaleOf([view(400, 64.76), view(860, 139.23), view(680, 85.8)]) - 0.1619) < 1e-4); assert.equal(scaleOf([view(400, 64.76), view(680, 85.8)]), null); assert.equal(scaleOf([view(400, 64.76), view(860, 139.23), view(680, 85.8), view(300, 37.86)]), null);
});
