import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeProgram } from '../src/cam.js';
import { buildPart } from '../src/cad.js';
import { validateSpec } from '../src/spec.js';
import { readProgram } from '../public/gcode.js';
import { Stock, heightsFromStl, compare } from '../public/cutsim.js';
import { plate, flange } from './fixtures.js';

const exam = JSON.parse(await readFile(new URL('../examples/milling-7.json', import.meta.url), 'utf8'));
for (const [name, spec] of Object.entries({ exam, plate, flange })) {
  test(`${name}: the G-code cuts exactly the FreeCAD part and never rapids through material`, async () => {
    assert.deepEqual(validateSpec(spec), []);
    const p = makeProgram(spec, { number: 1 }), prog = readProgram(p.gcode), grid = new Stock(p.stock, 120_000); let rapid = 0;
    for (const m of prog.moves) if (m.kind !== 'change' && m.tool) { const v = grid.cut(p.tools[m.tool - 1], { x: m.x0, y: m.y0, z: m.z0 }, { x: m.x1, y: m.y1, z: m.z1 }); if (m.kind === 'rapid') rapid += v; }
    assert.ok(rapid < 0.01, `rapid removed ${rapid} mm3`);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')); await buildPart(spec, dir);
    const stl = await readFile(path.join(dir, 'part.stl')), c = compare(grid, heightsFromStl(stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength), grid, p.height), p.height, p.cones);
    assert.ok(c.overcut < 0.05 && c.leftover < 0.05, JSON.stringify(c));
  });
}
test('a program that would cut without feed or spindle is refused', () => {
  assert.throws(() => readProgram('%\nO1\nG90 G54\nT1 M6\nG0 X0. Y0.\nG1 X10.\n%'));
});
test('the comparison notices a wrong cut', async () => {
  const p = makeProgram(plate, { number: 1 }), grid = new Stock(p.stock, 60_000), target = new Float32Array(grid.h.length).fill(0);
  grid.h.fill(0); grid.cut({ type: 'end', d: 10 }, { x: 0, y: 0, z: 5 }, { x: 0, y: 0, z: -2 });
  assert.ok(Math.abs(compare(grid, target, p.height).overcut - 2) < 1e-3);
});
