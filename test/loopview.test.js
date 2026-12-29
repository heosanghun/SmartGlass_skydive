import test from 'node:test';
import assert from 'node:assert/strict';
import { change, parameters, tried } from '../public/loopview.js';

const cases = [{ id: 'a', kind: 'speech', split: 'train' }, { id: 'b', kind: 'speech', split: 'train' }, { id: 'c', kind: 'drawing', split: 'train', own: true }, { id: 'd', kind: 'drawing', split: 'locked' }];
test('the moving picture shows only the problems a generation was really tried on', () => {
  assert.deepEqual(tried({ solved: { a: 1, b: 0.5, d: 1 } }, cases), [0.75, null, null, null, 1]); assert.deepEqual(tried({}, cases), [null, null, null, null, null]);
});
test('scores before and after come from what was written down', () => {
  assert.deepEqual(change({ why: '작은 시험에서 나아지지 않았습니다 (0.614 → 0.6)', train: 0.6 }), { was: 0.614, now: 0.6 }); assert.deepEqual(change({ why: '되돌렸습니다' }), { was: undefined, now: undefined });
});
test('lessons stand under their topic, the latest three of each', () => {
  const list = [1, 2, 3, 4].map((n) => ({ id: `g${n}`, changes: [{ op: 'add', id: `k${n}`, text: 't', title: 'x', topic: '구멍' }] })), [t] = parameters(list, ['치수 읽기', '구멍']); assert.equal(t.name, '구멍'); assert.equal(t.all.length, 4); assert.deepEqual(t.rows.map((r) => r.c.id), ['k2', 'k3', 'k4']);
});
