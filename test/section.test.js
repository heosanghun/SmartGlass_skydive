import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { agreement, heightsOf, measureSection, stretches } from '../src/section.js';
import { readTwice } from '../src/read.js';
import { plate } from './fixtures.js';

const changed = (spec, f) => { const s = structuredClone(spec); f(s); return s; };
const box = (x0, x1, y0, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, bulge: 0 }));
/** 80 x 60 x 20: a raised block 5 mm above a ledge all around, with a pocket 8 deep in it. */
const raised = changed(plate, (s) => { Object.assign(s.base, { length: 80, width: 60, height: 20 }); s.holes = []; s.pockets = []; s.corners = { type: 'none', size: 0 }; s.cavities = [{ depth: 5, outline: box(-50, 50, -40, 40), islands: [box(-30, 30, -20, 20)] }, { depth: 8, outline: box(-10, 15, -10, 10), islands: [] }]; });
/** Its section as a photographed drawing: tilted, grey, with a dimension beside it and a leader into the pocket. */
async function drawn(hatch = true) {
  const k = 14, p = [[0, 5], [10, 5], [10, 0], [30, 0], [30, 8], [55, 8], [55, 0], [70, 0], [70, 5], [80, 5], [80, 20], [0, 20]].map(([x, y]) => `${x * k},${y * k}`).join(' '), strokes = Array.from({ length: 40 }, (_, i) => `<path d="M${(i * 4 - 24) * k} ${22 * k}l${24 * k} ${-24 * k}"/>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="640"><rect width="1600" height="640" fill="#dfe6ee"/><g transform="translate(210 190) rotate(-3)" stroke="#444" fill="none"><clipPath id="c"><polygon points="${p}"/></clipPath>${hatch ? `<g clip-path="url(#c)" stroke-width="2">${strokes}</g>` : ''}<polygon points="${p}" stroke-width="4"/><path d="M${30 * k} 0H${55 * k}M${-4 * k} 0H${8 * k}M${-3 * k} ${-3 * k}V${9 * k}M${40 * k} ${6 * k}l${5 * k} ${-14 * k}h${9 * k}" stroke-width="2"/></g></svg>`;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), file = path.join(dir, 'section-1.jpg'); await sharp(Buffer.from(svg)).blur(1.2).jpeg().toFile(file); return { dir, file };
}

test('the hatching of a section tells what is high and what is low', async () => {
  const { file } = await drawn(), m = await measureSection(file, 80, 20); assert.ok(m); const got = stretches(m.top).filter((s) => s.to - s.from > 2);
  assert.deepEqual(got.map((s) => Math.round(s.depth)), [5, 0, 8, 0, 5]); got.forEach((s, i) => assert.ok(Math.abs(s.from - [0, 10, 30, 55, 70][i]) < 1.5, `${i}: ${s.from}`));
  assert.ok(agreement(raised, m.top).share > 0.95); assert.ok(agreement(raised, m.top, 'x', true).share < 0.8);
  assert.equal(await measureSection(file, 80, 40), null, 'other proportions: not this part'); assert.equal(await measureSection((await drawn(false)).file, 80, 20), null, 'no hatching, no answer');
});
test('a drawing whose section agrees needs no question about its heights, and one that does not is read again', async () => {
  const { dir, file } = await drawn(), top = (await measureSection(file, 80, 20)).top, find = async (_f, l) => (l === 80 ? { top } : null), wrong = changed(raised, (s) => { s.cavities = [{ depth: 5, outline: box(-30, 30, -20, 20), islands: [] }]; }), of = (spec) => ({ action: 'design', view: 'none', reply: '', spec }), photo = { note: { kind: 'drawing', details: [], unclear: [] }, files: [path.join(dir, 'look-1.jpg')] };
  const r = await readTwice(async () => of(raised), photo, [], { section: find }); assert.equal(r.action, 'design'); assert.equal(r.section, true);
  const seen = [], again = await readTwice(async (_t, _c, _r, p) => { seen.push(p.note.section); return of(p.note.section ? raised : wrong); }, photo, [], { section: find }); assert.equal(again.action, 'design'); assert.deepEqual(again.spec, raised); assert.equal(seen.length, 4); assert.match(seen[3], /5 below the top.*at the top.*8 below the top/);
  const never = await readTwice(async () => of(wrong), photo, [], { section: find }); assert.equal(never.action, 'question'); assert.equal(never.heights, true);
  const blind = await readTwice(async () => of(raised), photo, [], { section: async () => null }); assert.equal(blind.heights, true, 'not measurable: the operator is asked');
  let n = 0; const split = await readTwice(async () => of(n++ ? wrong : raised), photo, [], { section: find }); assert.equal(split.action, 'design'); assert.deepEqual(split.spec, raised);
  assert.equal(await heightsOf(raised, [file], async () => null), null);
});
