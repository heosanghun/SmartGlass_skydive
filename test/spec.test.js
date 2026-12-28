import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSpec } from '../src/spec.js';
import { plate, flange } from './fixtures.js';

const change = (base, fn) => { const s = structuredClone(base); fn(s); return validateSpec(s).join(' / '); };

test('valid parts pass', () => { assert.deepEqual(validateSpec(plate), []); assert.deepEqual(validateSpec(flange), []); });
test('impossible parts are rejected', () => {
  assert.match(change(plate, (s) => { s.holes[0].x = -48; }), /소재 밖/);
  assert.match(change(plate, (s) => { s.holes[1].x = -35; }), /겹칩니다/);
  assert.match(change(plate, (s) => { s.holes[0].depth = 20; }), /두께보다/);
  assert.match(change(plate, (s) => { s.pockets[0].depth = 15; }), /두께 이상/);
  assert.match(change(plate, (s) => { s.pockets[0].corner_radius = 12; }), /코너 R/);
  assert.match(change(plate, (s) => { s.holes[0].cbore_depth = 15; }), /카운터보어가 구멍보다/);
  assert.match(change(plate, (s) => { s.base.length = 5000; }), /범위/);
  assert.match(change(flange, (s) => { s.holes[1].x = 38; }), /소재 밖/);
  assert.match(change(flange, (s) => { s.corners.size = 20; }), /모서리/);
});
test('malformed input never throws', () => {
  for (const v of [null, [], 'x', {}, { ...plate, holes: 'no' }, { ...plate, extra: 1 }, { ...plate, holes: [null] }, { ...plate, base: { ...plate.base, height: NaN } }]) assert.ok(validateSpec(v).length > 0);
});
test('a part that fails the checks gets one repair, with the reasons', async () => {
  const { interpret } = await import('../src/interpret.js'), bad = structuredClone(plate), asked = []; bad.holes[0].depth = 20;
  const answers = (...l) => async (q) => { asked.push(JSON.parse(q.text)); return structuredClone(l.shift()); }, design = (spec) => ({ action: 'design', view: 'none', reply: '', spec });
  const fixed = await interpret('판', null, [], null, [], answers(design(bad), design(plate))); assert.deepEqual(fixed.spec, plate); assert.equal(fixed.retried, true); assert.equal(asked.length, 2); assert.match(asked[1].rejected.problems[0], /두께보다/);
  asked.length = 0; const good = await interpret('판', null, [], null, [], answers(design(plate))); assert.equal(asked.length, 1); assert.equal(good.retried, undefined);
  const nearly = structuredClone(plate); nearly.pockets[0].corner_radius = Math.min(nearly.pockets[0].length, nearly.pockets[0].width) / 2; assert.equal((await interpret('판', null, [], null, [], answers(design(nearly)))).retried, undefined); // round ends
});
