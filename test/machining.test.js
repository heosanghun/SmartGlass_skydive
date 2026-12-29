import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { makeProgram } from '../src/cam.js';
import { buildPart } from '../src/cad.js';
import { validateSpec } from '../src/spec.js';
import { readProgram, toolTable } from '../public/gcode.js';
import { Stock, heightsFromStl, compare } from '../public/cutsim.js';
import { plate, flange } from './fixtures.js';

const exam = JSON.parse(await readFile(new URL('../examples/milling-7.json', import.meta.url), 'utf8'));
for (const [name, spec] of Object.entries({ exam, plate, flange })) {
  test(`${name}: the G-code cuts exactly the FreeCAD part and never rapids through material`, async () => {
    assert.deepEqual(validateSpec(spec), []);
    const p = makeProgram(spec, { number: 1 }), prog = readProgram(p.gcode), grid = new Stock(p.stock, 120_000), tools = toolTable(p.tools, prog.moves); let rapid = 0;
    for (const m of prog.moves) if (m.kind !== 'change' && m.tool) { const v = grid.cut(tools.get(m.tool), { x: m.x0, y: m.y0, z: m.z0 }, { x: m.x1, y: m.y1, z: m.z1 }); if (m.kind === 'rapid') rapid += v; }
    assert.ok(rapid < 0.01, `rapid removed ${rapid} mm3`);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')); await buildPart(spec, dir);
    const stl = await readFile(path.join(dir, 'part.stl')), c = compare(grid, heightsFromStl(stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength), grid, p.height), p.height, p.cones);
    assert.ok(c.overcut < 0.05 && c.leftover < 0.05, JSON.stringify(c));
  });
}
test('tools are found by their magazine number, and a missing one is named', () => {
  const { moves } = readProgram('G90 G54\nT1 M6\nS900 M3\nG0 X0. Y0.\nM5\nT7 M6\nS900 M3\nG0 X5.\nM5\nM30');
  assert.equal(toolTable([{ n: 1, d: 50 }, { n: 7, d: 8 }], moves).get(7).d, 8);
  assert.throws(() => toolTable([{ n: 1 }, { n: 5 }], moves), /T7/); assert.throws(() => toolTable([{ n: 1 }, { n: 1 }, { n: 7 }], moves), /두 번/);
});
test('a program zeroed on the part corner cuts the same as one zeroed on its middle', () => {
  const run = (cx, cy) => {
    const grid = new Stock({ shape: 'box', length: 94, width: 54, top: 1, bottom: -38, cx, cy }, 60_000), prog = readProgram(`G94 G90 G54\nT1 M6\nS3000 M3\nG0 X${cx - 60}. Y${cy}.\nZ-2.\nG1 X${cx + 60}. F500\nG0 Z20.\nM5\nM30`);
    for (const m of prog.moves) if (m.tool && m.kind !== 'change') grid.cut({ type: 'end', d: 12 }, { x: m.x0, y: m.y0, z: m.z0 }, { x: m.x1, y: m.y1, z: m.z1 });
    return grid;
  };
  const a = run(0, 0), b = run(45, 25); assert.ok(a.removed > 3000); assert.ok(Math.abs(a.removed - b.removed) < 1); assert.deepEqual(a.h, b.h);
});
test('a program that would cut without feed or spindle is refused', () => {
  assert.throws(() => readProgram('%\nO1\nG90 G54\nT1 M6\nG0 X0. Y0.\nG1 X10.\n%'));
});
test('the comparison notices a wrong cut', async () => {
  const p = makeProgram(plate, { number: 1 }), grid = new Stock(p.stock, 60_000), target = new Float32Array(grid.h.length).fill(0);
  grid.h.fill(0); grid.cut({ type: 'end', d: 10 }, { x: 0, y: 0, z: 5 }, { x: 0, y: 0, z: -2 });
  assert.ok(Math.abs(compare(grid, target, p.height).overcut - 2) < 1e-3);
});
for (const [name, spec] of Object.entries({ exam, plate, flange })) {
  test(`${name}: turned over, the second program leaves exactly the finished part`, async () => {
    const run = (p, grid) => { const prog = readProgram(p.gcode), tools = toolTable(p.tools, prog.moves); let rapid = 0; for (const m of prog.moves) if (m.kind !== 'change' && m.tool) { const v = grid.cut(tools.get(m.tool), { x: m.x0, y: m.y0, z: m.z0 }, { x: m.x1, y: m.y1, z: m.z1 }); if (m.kind === 'rapid') rapid += v; } assert.ok(rapid < 0.01, `rapid ${rapid}`); return grid; };
    const p = makeProgram(spec), q = makeProgram(spec, { side: 2 }), first = run(p, new Stock(p.stock, 120_000)), grid = new Stock(q.stock, 120_000); assert.equal(grid.nx, first.nx);
    grid.turnOver({ first, height: p.height }); run(q, grid);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')); await buildPart(spec, dir); const stl = await readFile(path.join(dir, 'part.stl')), design = heightsFromStl(stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength), grid, p.height, true);
    const c = compare(grid, design, p.height, q.cones, q); assert.ok(c.overcut < 0.05 && c.leftover < 0.05, JSON.stringify(c));
    const slab = (p.stock.length * p.stock.width * 8 * (spec.base.shape === 'box' ? 1 : Math.PI / 4)); assert.ok(grid.removed > slab * 0.9 && grid.removed < slab * 1.01, `${grid.removed} of ${slab}`);
    const again = Float32Array.from(grid.h); grid.reset(); assert.equal(Math.max(...grid.h.subarray(0, 60_000)), 8); run(q, grid); assert.deepEqual(grid.h, again);
  });
}

// Features on the underside and floors that are not flat, against FreeCAD on both sides.
const none = { holes: [], pockets: [], cavities: [] }, block = { name: '시험', material: 'AL6061', base: { shape: 'box', length: 80, width: 60, diameter: 0, height: 25 }, ...none, bottom: none, corners: { type: 'none', size: 0 } };
const disc = (r) => [[r, 0], [0, r], [-r, 0], [0, -r]].map(([x, y]) => ({ x, y, bulge: Math.tan(Math.PI / 8) })), area = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, bulge: 0 })), floor = (type, x, y, angle, size, end_depth = 0) => ({ type, x, y, angle, size, end_depth });
const hole = (x, y, diameter, depth = 0, cbore_diameter = 0, cbore_depth = 0) => ({ x, y, diameter, depth, cbore_diameter, cbore_depth });
const shapes = {
  'both faces': { ...block, holes: [hole(-30, -20, 6.8, 12)], pockets: [{ x: 10, y: 0, length: 30, width: 20, depth: 8, corner_radius: 4 }], bottom: { holes: [hole(30, 20, 6.6, 0, 11, 6), hole(-30, 20, 8, 10)], pockets: [{ x: -5, y: -5, length: 24, width: 16, depth: 6, corner_radius: 3 }], cavities: [{ depth: 4, outline: area(28, -45, 60, -10), islands: [], floor: floor('flat', 0, 0, 0, 0) }] }, corners: { type: 'fillet', size: 5 } },
  'spiral above, slope below': { ...block, cavities: [{ depth: 4, outline: disc(26), islands: [disc(8)], floor: floor('spiral', 0, 0, 90, 270, 14) }], bottom: { ...none, cavities: [{ depth: 2, outline: area(-15, -20, 15, 20), islands: [], floor: floor('slope', -10, 0, 0, 20, 8) }] } },
  'bowl above, dome below': { ...block, cavities: [{ depth: 10, outline: disc(29), islands: [], floor: floor('bowl', 3, 0, 0, 30) }], bottom: { ...none, cavities: [{ depth: 2, outline: disc(20), islands: [], floor: floor('dome', 0, 4, 0, 40, 6) }] } },
};
for (const [name, spec] of Object.entries(shapes)) test(`${name}: both setups together leave the FreeCAD part`, async () => {
  assert.deepEqual(validateSpec(spec), []); const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')); await buildPart(spec, dir); const stl = await readFile(path.join(dir, 'part.stl')), bytes = stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength); let first = null;
  for (const side of [1, 2]) {
    const p = makeProgram(spec, { side }), prog = readProgram(p.gcode), grid = new Stock(p.stock, 60_000), tools = toolTable(p.tools, prog.moves), last = prog.moves.findLast((m) => m.tool)?.tool; if (first) grid.turnOver({ first, height: p.height }); let rapid = 0, before = null;
    for (const m of prog.moves) if (m.kind !== 'change' && m.tool) { if (m.tool === last && !before) before = Float32Array.from(grid.h); const v = grid.cut(tools.get(m.tool), { x: m.x0, y: m.y0, z: m.z0 }, { x: m.x1, y: m.y1, z: m.z1 }); if (m.kind === 'rapid') rapid += v; }
    const design = heightsFromStl(bytes, grid, p.height, side === 2), c = compare(grid, design, p.height, p.cones, p); assert.ok(rapid < 0.01, `side ${side}: rapid ${rapid}`); assert.ok(c.overcut < 0.05 && c.leftover < 0.06, `side ${side}: ${JSON.stringify(c)}`);
    const unfinished = compare({ nx: grid.nx, ny: grid.ny, x0: grid.x0, y0: grid.y0, cell: grid.cell, h: before }, design, p.height, p.cones, p); if (p.reach.some((t) => t.ball)) assert.ok(unfinished.leftover > 0.2, 'a floor that was only roughed is noticed'); first = grid;
  }
});
