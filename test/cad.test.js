import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildPart } from '../src/cad.js';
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
