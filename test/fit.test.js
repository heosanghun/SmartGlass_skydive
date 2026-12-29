import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { check } from '../src/fit.js';
import { exercise } from '../src/learn/practice.js';
import { measure, rule } from '../src/measure.js';
import { readTwice } from '../src/read.js';

const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), plan = path.join(dir, 'plan.jpg'), changed = (s, f) => { const c = structuredClone(s); f(c); return c; };
const { picture, want } = await exercise(6, 3, 'drawing'), look = await sharp(picture).metadata(); // a tilted, unevenly lit practice drawing: the plan view is its upper part
await sharp(picture).extract({ left: 0, top: 0, width: look.width, height: Math.round(look.height * 0.72) }).jpeg().toFile(plan); const files = [path.join(dir, 'look-1.jpg')]; await copyFile(plan, files[0]);

test('the right part meets the lines of the photographed plan view, and a slip of a millimetre does not', async () => {
  const tries = [want.spec, changed(want.spec, (s) => { s.holes[0].x += 1; }), changed(want.spec, (s) => { s.pockets[0].length += 2; })], [right, hole, pocket] = await Promise.all(tries.map((s, i) => measure(s, plan, path.join(dir, `check-${i}.jpg`))));
  assert.equal(right.ok, true, JSON.stringify(right)); assert.equal(hole.ok, false); assert.match(hole.bad[0].line, /1번 구멍/); assert.equal(pocket.ok, false); assert.ok(pocket.bad.every((b) => /포켓/.test(b.line)), JSON.stringify(pocket)); assert.ok((await sharp(path.join(dir, 'check-1.jpg')).metadata()).width > 900);
});
test('a part that is wrong nearly everywhere is still found by its outer edge, so that it can be corrected', async () => {
  const poor = changed(want.spec, (s) => { s.holes.forEach((h) => { h.x += 17; h.y /= 2; }); s.pockets.forEach((p) => { p.x -= 9; p.length += 11; }); }), r = await measure(poor, plan, path.join(dir, 'poor.jpg'), { bare: true });
  assert.equal(r.found, true, JSON.stringify(r)); assert.equal(r.ok, false); assert.ok(r.bad.length > 4);
});
test('the plan view gets rulers as soon as the outer size is known, and later checks start from there', async () => {
  const own = path.join(dir, 'own.jpg'), to = path.join(dir, 'ruled.jpg'), near = { from: [0.27, 0.36], to: [0.7, 0.78], off: 0.09 }, { length, width } = want.spec.base; await copyFile(plan, own);
  assert.equal(await rule(own, { length: length * 1.3, width }, near, to), false); assert.equal(await rule(own, { length, width }, { ...near, from: [0.1, 0.1], to: [0.5, 0.5] }, to), false);
  assert.equal(await rule(own, { length, width }, near, to), true); assert.ok((await sharp(to).metadata()).width > 900);
  assert.equal((await measure(want.spec, own, path.join(dir, 'again.jpg'))).ok, true); assert.equal((await measure(changed(want.spec, (s) => { s.holes[0].x += 1; }), own, path.join(dir, 'again.jpg'))).ok, false);
});
test('a picture that shows something else says nothing about the part', async () => {
  const other = path.join(dir, 'other.jpg'); await sharp({ create: { width: 900, height: 700, channels: 3, background: '#fff' } }).composite([{ input: Buffer.from('<svg width="900" height="700"><path d="M100 100L700 600M300 650L800 80" stroke="#000" stroke-width="3"/></svg>') }]).jpeg().toFile(other);
  assert.equal((await check(want.spec, other)).found, false);
});
test('a reader corrects its part until it meets the lines, and the picture decides between two readings', async () => {
  const design = (spec) => ({ action: 'design', view: 'none', reply: '판', spec }), wrong = changed(want.spec, (s) => { s.holes[0].x += 1; }), photo = { note: { details: [], unclear: [] }, files }, seen = [];
  const judge = async (s) => { const ok = s.holes[0].x === want.spec.holes[0].x; return { found: true, ok, score: ok ? 1 : 0.97, bad: ok ? [] : [{ line: '1번 구멍' }] }; };
  const learns = await readTwice(async (_t, _c, _r, p) => { seen.push(p); return design(p.check ? want.spec : wrong); }, photo, [], { measure: judge });
  assert.equal(learns.agreed, true); assert.deepEqual(learns.spec, want.spec); const second = seen.filter((p) => p.check); assert.equal(second.length, 2); assert.equal(second[0].check.bad[0].line, '1번 구멍'); assert.deepEqual(second[0].earlier.spec, wrong); assert.match(second[0].picture, /check-[ab]-0\.jpg$/);
  let n = 0; const stubborn = await readTwice(async (_t, _c, _r, p) => design(p.note.details.length ? want.spec : (n++, wrong)), { ...photo, note: { details: ['x'], unclear: [] } }, [], { measure: judge });
  assert.equal(stubborn.measured, true); assert.deepEqual(stubborn.spec, want.spec); assert.equal(n, 4, 'three corrections, then it stops');
  const deep = await readTwice(async (_t, _c, _r, p) => design(p.note.details.length ? want.spec : changed(wrong, (s) => { s.pockets[0].depth += 1; })), { ...photo, note: { details: ['x'], unclear: [] } }, [], { measure: judge }); assert.equal(deep.action, 'question', 'a plan view cannot settle a depth');
});
test('the reader who asks can measure for itself, and still asks for what the plan view does not show', async () => {
  const design = { action: 'design', view: 'none', reply: '판', spec: want.spec }, asks = { action: 'question', view: 'none', reply: '반지름이 얼마인가요?', spec: null }, photo = { note: { details: ['x'], unclear: [] }, files }, seen = [], judge = async (_s, _p, _t, how) => { seen.push(how); return { found: true, ok: true, score: 1, bad: [] }; };
  const run = (after) => readTwice(async (_t, _c, _r, p) => { if (p.check?.rulers) { assert.equal(p.earlier.action, 'question'); assert.match(p.picture, /ruler\.jpg$/); assert.ok(!JSON.stringify(p.earlier).includes('holes'), 'the other part is not shown'); return after; } return p.note.details.length ? asks : design; }, photo, [], { measure: judge });
  const settled = await run(design); assert.equal(settled.agreed, true); assert.deepEqual(settled.spec, want.spec); assert.ok(seen.some((h) => h?.bare));
  assert.equal((await run(asks)).action, 'question'); assert.equal((await run({ ...design, spec: changed(want.spec, (s) => { s.base.height += 3; }) })).action, 'question', 'they must still agree');
});
