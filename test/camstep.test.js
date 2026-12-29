import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stepPrograms, Shape } from '../src/camstep.js';
import { plan, planned, program } from '../src/stepcam.js';
import { buildPart, openStep } from '../src/cad.js';
import { readProgram, toolTable } from '../public/gcode.js';
import { Stock, compare, heightsFromStl, layDown, triangles } from '../public/cutsim.js';
import { plate } from './fixtures.js';

const none = { holes: [], pockets: [], cavities: [] }, solid = { op: 'add', shape: 'box', axis: 'z', from: 0, to: 0, u: 0, v: 0, length: 0, width: 0, radius: 0, diameter: 0, end_diameter: 0, outline: [], count: 1, pitch_diameter: 0, start_angle: 0, mirror: 'none', label: '' };
/** Runs the programs the way the screen does and looks at every point of the grid. */
function cut(stl, programs, cells) {
  let first; return programs.map((p) => {
    const prog = readProgram(p.gcode), tools = toolTable(p.tools, prog.moves), g = new Stock(p.stock, p.cells ?? cells); let rapid = 0; if (p.side === 2) g.turnOver({ first, height: p.height }); if (p.side > 2) g.give(Uint8Array.from(p.given).buffer);
    for (const m of prog.moves) if (m.kind !== 'change' && m.tool) { const v = g.cut(tools.get(m.tool), { x: m.x0, y: m.y0, z: m.z0 }, { x: m.x1, y: m.y1, z: m.z1 }); if (m.kind === 'rapid' && m.z1 <= m.z0) rapid += v; }
    const want = heightsFromStl(stl, g, p.height, p.turned, p.up), c = compare(g, want, p.height, p.cones, p), pts = layDown(triangles(stl), p.up), shape = new Shape(pts, Int32Array.from(pts.keys()).subarray(0, pts.length / 3), p.height, p.turned); let over = 0;
    for (let k = 0; k < g.h.length; k++) if (want[k] > -p.height + 0.01 && want[k] - g.h[k] > 0.02) { const x = g.x0 + (k % g.nx) * g.cell, y = g.y0 + Math.floor(k / g.nx) * g.cell; if (p.cones.some((q) => Math.hypot(x - q.x, y - q.y) < q.r + 0.03)) continue; over = Math.max(over, Math.min(...Array.from({ length: 8 }, (_, a) => shape.drop(x + 0.02 * Math.cos(a * 0.785), y + 0.02 * Math.sin(a * 0.785), 0))) - g.h[k]); }
    first = g; return { ...c, over, rapid, p };
  });
}
const bytes = async (dir) => { const b = await readFile(path.join(dir, 'part.stl')); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }, folder = () => mkdtemp(path.join(os.tmpdir(), 'cad-'));
const exact = (list) => { for (const r of list) assert.ok(r.over < 0.02 && r.overcut < 0.05 && r.leftover < 0.1 && r.rapid < 0.01, JSON.stringify({ over: r.over, overcut: r.overcut, leftover: r.leftover, rapid: r.rapid })); };

test('a STEP part is cut from its shape alone: nothing too deep, nothing left, no rapid move through material', async () => {
  const dir = await folder(), out = await folder(); await buildPart(plate, dir); const { spec, report } = await openStep(path.join(dir, 'part.step'), out, '판');
  assert.equal(report.holes.length, 8); assert.equal(planned(out), null); const job = plan(out, spec, report.holes, 12); assert.equal(planned(out), 'working'); assert.equal(plan(out, spec, report.holes, 12), job); await job; assert.equal(planned(out), 'ready');
  const both = [await program(out, 1), await program(out, 2)], r = cut(await bytes(out), both, 120_000); exact(r); assert.equal(both[0].file, 'O1012'); assert.equal(both[1].file, 'O5012'); assert.match(both[0].gcode, /SIMULATION ONLY/); assert.equal(both[0].lines, both[0].gcode.split('\n').length - 1); assert.ok(both[0].seconds > 60);
  assert.ok(both[0].tools.some((t) => t.type === 'drill' && t.d === 6.6)); assert.equal(both[0].rest, ''); // the four holes are drilled
});
test('a part is laid on its side when more of it can be reached that way, and then stood up for the hole in its side', async () => {
  const spec = { name: '옆', material: 'S45C', base: { shape: 'box', length: 60, width: 30, diameter: 0, height: 50 }, ...none, bottom: none, corners: { type: 'none', size: 0 }, sections: [], solids: [{ ...solid, length: 60, width: 30, to: 50 }, { ...solid, op: 'cut', axis: 'y', u: 0, v: 25, length: 36, width: 28, radius: 6, from: -20, to: 0 }, { ...solid, op: 'cut', axis: 'y', shape: 'cylinder', u: 0, v: 25, diameter: 8, from: -20, to: 20 }, { ...solid, op: 'cut', axis: 'x', shape: 'cylinder', u: 0, v: 5, diameter: 5, from: -40, to: 40 }] };
  const dir = await folder(), report = await buildPart(spec, dir), stl = await bytes(dir), all = stepPrograms(stl, spec, report.holes, { cells: 90_000 }); assert.equal(all[0].up, 'y'); assert.equal(all[0].height, 30); assert.match(all[0].gcode, /ITS Y AXIS POINTS UP/); assert.match(all[0].warnings.join(' '), /눕혀/);
  assert.ok(all.length > 2 && all.slice(2).every((p) => p.up === 'x'), all.map((p) => p.up).join()); assert.equal(all[0].sides[2], '3차 옆면'); assert.equal(all[2].file, 'O6001'); assert.match(all[2].gcode, /STAND THE PART UP - ITS [+-]X SIDE IS ON TOP[^]*SIMULATION ONLY/); assert.match(all[2].warnings.join(' '), /세워 물립니다/); assert.ok(all[2].tools.some((t) => t.type === 'drill' && t.d === 5));
  const r = cut(stl, all, 90_000); exact(r.slice(0, 2)); for (const v of r) assert.ok(v.over < 0.02 && v.overcut < 0.05 && v.rapid < 0.01, JSON.stringify({ side: v.p.side, over: v.over, overcut: v.overcut, rapid: v.rapid })); assert.equal(all[0].rest, ''); // nothing is left once every side has been cut
});
