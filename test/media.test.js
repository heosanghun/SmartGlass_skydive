import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { enlarge, examine } from '../src/media.js';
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
  const looks = [], heard = []; let act = 'question';
  const a = await start(t, async (files, m) => { looks.push([files.length, m.kind]); return note; }, async (text, _c, _r, photo) => { heard.push([photo?.note.summary, photo?.files.length]); return { action: act, view: 'none', reply: '네', spec: null }; });
  assert.equal((await a.post('/api/media', { id: 'img-1', kind: 'photo', at: now() })).status, 409); // nothing uploaded yet
  assert.equal((await a.put('/api/media/img-1/look-1.jpg', 'small')).status, 200); assert.equal((await a.put('/api/media/img-1/original.jpg', 'whole')).status, 200);
  await a.post('/api/media', { id: 'img-1', kind: 'photo', at: now() }); await a.settled();
  assert.equal((await (await a.post('/api/media', { id: 'img-1', kind: 'photo', at: now() })).json()).known, true);
  assert.deepEqual(looks, [[1, 'photo']]);
  assert.equal(await readFile(path.join(a.dataDir, 'media/img-1/original.jpg'), 'utf8'), 'whole'); assert.equal(await (await fetch(`${a.base}/api/media/img-1/look-1.jpg`)).text(), 'small');
  await a.post('/api/command', { text: '이 도면대로 만들어 줘' }); await a.post('/api/command', { text: '두께 10' }); act = 'refuse'; await a.post('/api/command', { text: '7이요' }); await a.post('/api/command', { text: '두께 10' });
  assert.deepEqual(heard.map((h) => h[1]), [1, 1, 1, 0]); // the answer to a question about the photo gets the picture too
  assert.equal(heard[0][0], '도면입니다');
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
test('small print is cut out of the original at the named cells and looked at again', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), original = path.join(dir, 'original.jpg'), look1 = path.join(dir, 'look-1.jpg');
  const red = await sharp({ create: { width: 250, height: 250, channels: 3, background: '#f00' } }).png().toBuffer();
  await sharp({ create: { width: 3000, height: 4000, channels: 3, background: '#fff' } }).composite([{ input: red, left: 500, top: 1000 }]).jpeg().toFile(original); await sharp(original).resize(1176).jpeg().toFile(look1); // cell C5
  const asked = [], reply = (closer) => ({ ...note, closer });
  assert.deepEqual(await examine([look1], { kind: 'photo', original }, async (q) => { asked.push(q.images.map((f) => path.basename(f))); return reply(asked.length === 1 ? [{ from: 'C5', to: 'C5' }] : []); }), note);
  assert.deepEqual(asked, [['look-1.jpg', 'grid.jpg'], ['look-1.jpg', 'look-2.jpg']]);
  const { data, info } = await sharp(path.join(dir, 'look-2.jpg')).raw().toBuffer({ resolveWithObject: true }), at = (x, y) => [...data.subarray((Math.round(y * info.height) * info.width + Math.round(x * info.width)) * info.channels).subarray(0, 3)];
  assert.ok(at(0.5, 0.5)[1] < 60 && at(0.25, 0.25)[1] < 60 && at(0.05, 0.05)[1] > 200, 'the red cell fills the middle'); assert.ok(info.width >= 1100);
  assert.equal((await enlarge(original, [{ from: 'L16', to: 'P16' }], dir)).length, 1); // past the edge of an upright photo: cut to what exists
});
