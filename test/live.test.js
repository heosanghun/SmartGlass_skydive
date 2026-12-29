import test from 'node:test';
import assert from 'node:assert/strict';
import { live, RETRY_MS, SILENT_MS } from '../public/live.js';

test('the screen reconnects after an error page, after silence, and when it is shown again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const made = [], got = []; let lost = 0, shown; const page = { visibilityState: 'visible', addEventListener: (_n, f) => { shown = f; } };
  class Source { constructor() { this.on = {}; made.push(this); } addEventListener(n, f) { this.on[n] = f; } close() { this.closed = true; } }
  live((s) => got.push(s.n), () => lost++, { Source, page });
  made[0].onmessage({ data: '{"n":1}' }); made[0].onerror(); assert.equal(lost, 1); assert.ok(made[0].closed); t.mock.timers.tick(RETRY_MS); assert.equal(made.length, 2);
  made[1].onerror(); t.mock.timers.tick(RETRY_MS); made[2].onmessage({ data: '{"n":2}' }); assert.deepEqual(got, [1, 2]); // it does not give up
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(SILENT_MS - 1); made[2].on.beat(); } assert.equal(made.length, 3); // beats keep it open
  t.mock.timers.tick(SILENT_MS); t.mock.timers.tick(RETRY_MS); assert.equal(made.length, 4); assert.ok(made[2].closed);
  shown(); assert.equal(made.length, 5); assert.ok(made[3].closed); t.mock.timers.tick(RETRY_MS); assert.equal(made.length, 5); // never two at once
});
