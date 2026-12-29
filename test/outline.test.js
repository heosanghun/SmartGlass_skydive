import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findOutlines } from '../src/outline.js';

// A step with a rounded end, and a dimension line that crosses it. Lines as trace() measures them: ends, and a place with the direction across.
const line = (a, b, strong = 10) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]); return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, nx: (b[1] - a[1]) / d, ny: -(b[0] - a[0]) / d, length: d, whole: false, ends: [b, a].sort((p, q) => p[0] - q[0] || p[1] - q[1]), strong }; };
const shapes = () => {
  const all = [line([-20, 10], [10, 10]), line([-20, -10], [10, -10]), line([-20, -9.5], [-20, 9.5]), { x: 10, y: 0, r: 10, length: 10 * Math.PI, whole: false, ends: [[10, -10], [10, 10]], strong: 10 }, line([0, -10], [0, 10], 7), { x: 10, y: 0, r: 4, length: 8 * Math.PI, whole: true, ends: [[14, 0], [14, 0]], strong: 10 }];
  for (const s of all) if (!s.r) { const v = (p) => (p[1] - s.y) * s.nx - (p[0] - s.x) * s.ny; s.ends.sort((p, q) => v(p) - v(q)); } return all;
};
const plan = async () => { const file = path.join(await mkdtemp(path.join(os.tmpdir(), 'sky-')), 'plan.jpg'); await writeFile(`${file}.json`, JSON.stringify({ half: [40, 30], strong: 10, shapes: shapes() })); return file; };

test('the chosen lines are joined into outlines; a line both looks forgot is found by calculation', async () => {
  const file = await plan(); let asked = 0; const r = await findOutlines(file, 'a', 'b', async () => { asked++; return { part: [1, 2, 4, 6] }; });
  assert.equal(asked, 2); assert.equal(r.whole, true); assert.deepEqual([...r.chosen].sort(), [1, 2, 3, 4, 6]);
  const { measured } = JSON.parse(await readFile(`${file}.json`, 'utf8')); assert.equal(measured.lines, undefined); assert.equal(measured.outlines.length, 2); assert.match(measured.outlines.join('\n'), /closed: .*\(10, -10\) bulge 1\.0000 \[R10\] \(10, 10\)|closed: .*\(10, 10\) bulge -1\.0000 \[R10\] \(10, -10\)/);
});
test('when outlines stay open the reader also gets the single lines', async () => {
  const file = await plan(); let asked = 0; const r = await findOutlines(file, 'a', 'b', async () => { asked++; if (asked === 3) throw new Error('slow'); return { part: [4] }; });
  const { measured } = JSON.parse(await readFile(`${file}.json`, 'utf8')); assert.ok(r); assert.equal(Boolean(measured.lines), !r.whole); assert.ok(asked <= 3);
});
