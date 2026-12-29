import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mend, noteOf } from '../src/notes.js';
import { createApp } from '../src/server.js';
import { plate } from './fixtures.js';

test('a remark is kept word for word, and other requests are not mistaken for one', () => {
  assert.equal(noteOf('노하우 기록해 줘, S45C는 이송을 낮춰야 해'), 'S45C는 이송을 낮춰야 해'); assert.equal(mend('절삭균은 충분히'), '절삭유는 충분히'); assert.equal(noteOf('메모해 줘 3번 공구 교체'), '3번 공구 교체');
  assert.equal(noteOf('마지막 정삭은 절삭유를 충분히 쓴다고 기록해 줘'), '마지막 정삭은 절삭유를 충분히 쓴다'); assert.equal(noteOf('바이스는 약하게라고 노하우로 기록해 줘.'), '바이스는 약하게'); assert.equal(noteOf('포켓은 두 번 나눠 깎기 메모해 줘'), '포켓은 두 번 나눠 깎기');
  for (const s of ['노하우 기록', '노하우 기록해 줘', '메모할게', '노하우 남겨 줘']) assert.equal(noteOf(s), '', s);
  for (const s of ['노하우 보여 줘', '노하우 기록 보여 줘', '구멍을 8파이로 바꿔 줘', '이 도면 저장해 줘', '노하우 뭐 있어', '메모 지워 줘', '']) assert.equal(noteOf(s), null, s);
});
test('remarks are stored with the part, answer questions, can be corrected and removed, and survive a restart', async (t) => {
  const seen = [], dataDir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), start = async () => {
    const server = await createApp({ dataDir, examine: async () => ({ kind: 'machining', summary: '깎는 중', details: [], unclear: [] }), buildPart: async (_s, dir) => { await mkdir(dir, { recursive: true }); return {}; }, interpret: async (text, _c, _r, photo, _l, _t, notes) => { seen.push([notes?.map((n) => n.text), photo?.note.speech]); return text === '판' ? { action: 'design', reply: '판', spec: plate } : { action: 'question', reply: '네', spec: null }; } });
    await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => { server.closeAllConnections(); server.close(); }); const base = `http://localhost:${server.address().port}`;
    return { get: async (p) => (await fetch(base + p)).json(), text: async (p) => (await fetch(base + p)).text(), put: (p) => fetch(base + p, { method: 'PUT', body: 'x' }), post: async (p, b) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; } };
  };
  const a = await start(); await a.post('/api/command', { text: '판' });
  assert.match((await a.post('/api/command', { text: '노하우 기록' })).reply, /말씀하세요/); assert.match((await a.post('/api/command', { text: '위에서 보여 줘' })).reply, /기록했습니다/); // the next words are the remark, whatever they are
  assert.match((await a.post('/api/command', { text: '노하우 기록' })).reply, /말씀하세요/); assert.match((await a.post('/api/command', { text: '취소' })).reply, /취소/);
  await a.post('/api/command', { text: '이송을 낮춘다고 기록해 줘' }); let n = await a.get('/api/notes'); assert.deepEqual(n.map((v) => [v.text, v.rev]), [['위에서 보여 줘', 1], ['이송을 낮춘다', 1]]); assert.equal((await a.get('/api/state')).notes, 2); assert.equal(seen.length, 1);
  await a.post('/api/command', { text: 'S45C는 뭐를 조심해?' }); await a.post('/api/command', { text: '구멍을 옮겨 줘' }); assert.deepEqual(seen.slice(1).map((s) => s[0]?.length), [2, 0]);
  await a.put('/api/media/v1/look-1.jpg'); await a.put('/api/media/v1/original.mp4'); await a.post('/api/media', { id: 'v1', kind: 'video', at: new Date().toISOString() });
  assert.equal((await a.post('/api/media/v1/speech', { text: '여기는 천천히 넣어요. 절삭균 충분히' })).status, 200); assert.equal((await a.post('/api/media/none/speech', { text: 'x' })).status, 404); assert.equal((await a.post('/api/media/v1/speech', { text: '여기는 천천히 넣어요' })).status, 200);
  n = await a.get('/api/notes'); assert.equal(n.length, 3); assert.deepEqual([n[2].kind, n[2].media], ['video', 'v1']); for (let i = 0; i < 100 && (await a.get('/api/state')).looking; i++) await new Promise((r) => setTimeout(r, 10));
  await a.post('/api/command', { text: '방금 찍은 영상 설명해 줘' }); assert.equal(seen.at(-1)[1], '여기는 천천히 넣어요. 절삭유 충분히');
  assert.equal((await a.post('/api/notes', { id: n[1].id, text: '이송을 낮춥니다' })).status, 200); assert.equal((await a.post('/api/notes', { remove: n[0].id })).status, 200); assert.equal((await a.post('/api/notes', { remove: 'x' })).status, 404); assert.equal((await a.post('/api/notes', { text: ' ' })).status, 400);
  const b = await start(); assert.deepEqual((await b.get('/api/notes')).map((v) => v.text), ['이송을 낮춥니다', '여기는 천천히 넣어요. 절삭유 충분히']); assert.match(await b.text('/notes.txt'), /이송을 낮춥니다/);
});
test('the first change of a day keeps a copy of the state before it, and only fourteen copies stay', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), dir = path.join(dataDir, 'backup'); await mkdir(dir); await writeFile(path.join(dataDir, 'state.json'), JSON.stringify({ revisions: [], current: 0, approved: null, log: [], notes: [{ id: 'a', at: new Date().toISOString(), text: '먼저 있던 것', kind: 'typed' }] })); for (let i = 1; i <= 16; i++) await writeFile(path.join(dir, `state-2025-01-${String(i).padStart(2, '0')}.json`), '{}');
  const server = await createApp({ dataDir }); await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => { server.closeAllConnections(); server.close(); });
  for (const text of ['새 것', '또 새 것']) assert.equal((await fetch(`http://localhost:${server.address().port}/api/notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) })).status, 200);
  const files = (await readdir(dir)).sort(); assert.equal(files.length, 14); assert.deepEqual(JSON.parse(await readFile(path.join(dir, files.at(-1)), 'utf8')).notes.map((n) => n.text), ['먼저 있던 것']); assert.equal(files[0], 'state-2025-01-04.json');
});
