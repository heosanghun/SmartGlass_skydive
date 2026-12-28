import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';

async function start(t, examine, interpret = async () => ({ action: 'question', view: 'none', reply: '네', spec: null }), dataDir) {
  dataDir ??= await mkdtemp(path.join(os.tmpdir(), 'sky-'));
  const server = await createApp({ dataDir, examine, interpret }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`, state = async () => (await fetch(`${base}/api/state`)).json();
  return { base, dataDir, state, put: (p, body) => fetch(base + p, { method: 'PUT', body }),
    post: (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }),
    settled: async () => { for (let i = 0; i < 100; i++) { const s = await state(); if (!s.looking) return s; await new Promise((r) => setTimeout(r, 10)); } throw new Error('still looking'); } };
}
const note = { kind: 'drawing', summary: '도면입니다', details: ['가로 70'], unclear: [] }, now = () => new Date().toISOString();

test('a photo is stored, looked at once, and passed on with an instruction about it', async (t) => {
  const looks = [], heard = [];
  const a = await start(t, async (files, m) => { looks.push([files.length, m.kind]); return note; }, async (text, _c, _r, photo) => { heard.push([photo?.note.summary, photo?.files.length]); return { action: 'question', view: 'none', reply: '네', spec: null }; });
  assert.equal((await a.post('/api/media', { id: 'img-1', kind: 'photo', at: now() })).status, 409); // nothing uploaded yet
  assert.equal((await a.put('/api/media/img-1/look-1.jpg', 'small')).status, 200); assert.equal((await a.put('/api/media/img-1/original.jpg', 'whole')).status, 200);
  await a.post('/api/media', { id: 'img-1', kind: 'photo', at: now() }); await a.settled();
  assert.equal((await (await a.post('/api/media', { id: 'img-1', kind: 'photo', at: now() })).json()).known, true);
  assert.deepEqual(looks, [[1, 'photo']]);
  assert.equal(await readFile(path.join(a.dataDir, 'media/img-1/original.jpg'), 'utf8'), 'whole'); assert.equal(await (await fetch(`${a.base}/api/media/img-1/look-1.jpg`)).text(), 'small');
  await a.post('/api/command', { text: '이 도면대로 만들어 줘' }); await a.post('/api/command', { text: '두께 10' });
  assert.deepEqual(heard, [['도면입니다', 1], ['도면입니다', 0]]);
});
test('a slow photo does not hold up instructions, and a failed one is reported', async (t) => {
  let fail; const a = await start(t, () => new Promise((_, no) => { fail = no; }));
  await a.put('/api/media/v1/look-1.jpg', 'x'); await a.put('/api/media/v1/original.mp4', 'x'); await a.post('/api/media', { id: 'v1', kind: 'video', at: now() });
  assert.equal((await a.post('/api/command', { text: '판' })).status, 200);
  fail(new Error('끊김')); const s = await a.settled(); assert.equal(s.media[0].error, '끊김'); assert.match(s.log.at(-1).text, /보지 못했습니다/);
});
test('only expected names are written, and only this computer or the owner may send', async (t) => {
  const a = await start(t, async () => note);
  for (const p of ['/api/media/..%2f..%2fx/look-1.jpg', '/api/media/x/state.json', '/api/media/x/look-9.jpg', '/api/state']) assert.equal((await a.put(p, 'x')).status, 404, p);
  assert.equal((await a.put('/api/media/x/look-1.jpg', 'x'.repeat(4_000_001))).status, 413); assert.equal((await a.put('/api/media/x/look-1.jpg', '')).status, 400);
  assert.equal((await a.post('/api/media', { id: '../x', kind: 'photo', at: now() })).status, 400);
  assert.equal((await fetch(`${a.base}/app`)).status, 200);
});
