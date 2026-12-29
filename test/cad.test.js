import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildPart, misbuilt, openStep } from '../src/cad.js';
import { plate, flange } from './fixtures.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} != ${b}`);
const cyl = (d, h) => (Math.PI / 4) * d * d * h;
const rounded = (l, w, r) => l * w - (4 - Math.PI) * r * r;

test('box plate: volume matches hand calculation', { concurrency: true }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cad-'));
  const r = await buildPart(plate, dir);
  assert.deepEqual(r.size, [100, 60, 15]);
  near(r.volume_cm3, (rounded(100, 60, 5) * 15 - rounded(40, 24, 4) * 8 - 4 * (cyl(11, 6) + cyl(6.6, 9))) / 1000);
  near(r.mass_g / 10, (r.volume_cm3 * 2.7) / 10);
  assert.match(await readFile(path.join(dir, 'part.step'), 'latin1'), /^ISO-10303-21/);
  assert.match(await readFile(path.join(dir, 'drawing.svg'), 'utf8'), /평면도.*정면도.*우측면도/);
});

test('cylinder: blind hole stays blind', { concurrency: true }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cad-'));
  const r = await buildPart(flange, dir);
  const chamfer = Math.PI * 2 * 2 * (40 - 2 / 3); // ring of triangular section, 2x2 mm
  near(r.volume_cm3, (cyl(80, 20) - cyl(25, 20) - cyl(8, 12) - chamfer) / 1000);
});

test('a solid that is not what the dimensions say is noticed, also when only a ramp winds the wrong way', { concurrency: true }, async () => {
  const ring = (r) => [[r, 0], [0, r], [-r, 0], [0, -r]].map(([x, y]) => ({ x, y, bulge: Math.tan(Math.PI / 8) })), none = { holes: [], pockets: [], cavities: [] };
  const ramp = (size) => ({ ...none, name: '나선', material: 'AL6061', base: { shape: 'box', length: 80, width: 60, diameter: 0, height: 25 }, cavities: [{ depth: 4, outline: ring(26), islands: [ring(8)], floor: { type: 'spiral', x: 0, y: 0, angle: size > 0 ? 90 : 0, size, end_depth: 14 } }], bottom: none, corners: { type: 'none', size: 0 } });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cad-')); await buildPart(ramp(270), dir); const stl = await readFile(path.join(dir, 'part.stl'));
  assert.ok(misbuilt(ramp(270), stl) < 0.002); assert.ok(misbuilt(ramp(-270), stl) > 0.1); assert.ok(misbuilt({ ...ramp(270), holes: [{ x: 35, y: 25, diameter: 5, depth: 0, cbore_diameter: 0, cbore_depth: 0 }] }, stl) > 0.002);
});

test('a STEP file keeps its shape, is laid in the middle, and its bores are counted', { concurrency: true }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cad-')), r = await buildPart(plate, dir), out = await mkdtemp(path.join(os.tmpdir(), 'cad-')), o = await openStep(path.join(dir, 'part.step'), out, '판');
  assert.deepEqual(o.report.size, r.size); near(o.report.volume_cm3, r.volume_cm3); assert.deepEqual(o.report.bores, [{ diameter: 11, count: 4 }, { diameter: 6.6, count: 4 }]); assert.equal(o.spec.step, true); // the rounded pocket corners are not bores
  await assert.rejects(openStep(path.join(dir, 'spec.json'), out, 'x'), /열지 못했습니다/);
});

test('the NIST example opens as published: 680 x 860 x 400 mm', { concurrency: true }, async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'cad-')), { report } = await openStep(new URL('../examples/nist-ctc-02.stp', import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/, ''), out, 'NIST');
  assert.deepEqual(report.size, [680, 860, 400]); assert.equal(report.bores.find((b) => b.diameter === 8.38).count, 32); assert.match(await readFile(path.join(out, 'drawing.svg'), 'utf8'), /단면 A-A.*단면 B-B/);
});
