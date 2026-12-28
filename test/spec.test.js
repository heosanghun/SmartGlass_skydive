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
