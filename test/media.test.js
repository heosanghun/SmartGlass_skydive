import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { addRuler, enlarge, examine } from '../src/media.js';
import { exercise } from '../src/learn/practice.js';
import { createApp, onlyMake } from '../src/server.js';
import { plate } from './fixtures.js';

async function start(t, examine, interpret = async () => ({ action: 'question', view: 'none', reply: '네', spec: null }), dataDir) {
  dataDir ??= await mkdtemp(path.join(os.tmpdir(), 'sky-'));
  const server = await createApp({ dataDir, examine, interpret }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`, state = async () => (await fetch(`${base}/api/state`)).json();
  return { base, dataDir, state, put: (p, body) => fetch(base + p, { method: 'PUT', body }),
    post: (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }),
    settled: async () => { for (let i = 0; i < 100; i++) { const s = await state(); if (!s.looking && !s.reading) return s; await new Promise((r) => setTimeout(r, 10)); } throw new Error('still looking'); } };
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
  assert.deepEqual(heard.map((h) => h[1]), [1, 1, 1, 1, 1, 1, 0]); // two readings for every step until two agree; the first two are the readings ahead, which also answer "이 도면대로 만들어 줘"; the answer to a question about the photo gets the picture too
  assert.equal(heard[0][0], '도면입니다');
});
const send = async (a, id) => { await a.put(`/api/media/${id}/look-1.jpg`, 'x'); await a.put(`/api/media/${id}/original.jpg`, 'x'); await a.post('/api/media', { id, kind: 'photo', at: now() }); };
test('a photographed drawing is read before anybody asks, and the plain request then needs no model', async (t) => {
  const heard = []; const a = await start(t, async () => note, async (text, _c, _r, photo) => { heard.push([text, photo?.earlier?.working]); return { action: 'design', view: 'none', reply: '판입니다', spec: plate, working: '가로 70' }; });
  await send(a, 'd1'); const s = await a.settled(); assert.match(s.media[0].ready, /두 번 읽어 치수가 서로 같은/); assert.equal(s.revisions.length, 0); // read, but nothing is made without a request
  const made = await (await a.post('/api/command', { text: '이 도면 만들어 줘.' })).json(); assert.equal(made.reply, '판입니다'); assert.equal(heard.length, 2);
  assert.equal((await a.state()).approved, null); assert.equal((await a.state()).revisions[0].asked.photo, 'd1');
  await a.post('/api/command', { text: '이 도면대로 만들되 두께는 12로' }); assert.deepEqual(heard[2], ['이 도면대로 만들되 두께는 12로', '가로 70']); // anything more goes to the model, with the reading
});
test('when two readings of a drawing disagree, nothing is made and the operator is asked which is right', async (t) => {
  let n = 0; const other = structuredClone(plate); other.pockets[0].y = 8; const heard = [];
  const a = await start(t, async () => note, async (text, _c, _r, photo) => { heard.push([text, photo?.files.length, photo?.earlier?.readings?.length, photo?.note.details.length]); return { action: 'design', view: 'none', reply: '판입니다', spec: n++ === 1 ? other : plate, working: '' }; });
  await send(a, 'd1'); const s = await a.settled(); assert.match(s.log.at(-1).text, /포켓 위치: 한가운데 또는 가운데에서 위로 8\. 도면을 보고 맞는 치수를 말씀해 주시겠어요\?$/); assert.deepEqual(heard.map((h) => h[3]), [1, 0]); // the second reader does not see the first notes
  const made = await (await a.post('/api/command', { text: '이 도면 만들어 줘' })).json(); assert.equal(made.action, 'question'); assert.equal((await a.state()).revisions.length, 0); assert.equal(heard.length, 2);
  assert.equal((await (await a.post('/api/command', { text: '한가운데가 맞아' })).json()).action, 'design'); assert.deepEqual(heard.slice(2).map((h) => h.slice(0, 3)), [['한가운데가 맞아', 1, 2], ['한가운데가 맞아', 1, 2]]); // the answer goes on with the picture and both readings, again twice
});
test('an answer that is understood in two ways is asked about again, and what was said is not forgotten', async (t) => {
  const other = structuredClone(plate), heard = [], reply = []; other.base.height = 12; const q = { action: 'question', view: 'none', reply: '두께가 얼마인가요?', spec: null }, d = (spec) => ({ action: 'design', view: 'none', reply: '판입니다', spec, working: '비밀' });
  const a = await start(t, async () => note, async (text, _c, _r, photo) => { heard.push([text, photo?.earlier?.told, photo?.earlier?.working]); return reply.shift(); }), tell = async (text, ...r) => { reply.push(...r); return (await a.post('/api/command', { text })).json(); };
  reply.push({ ...q, working: '비밀' }, q); await send(a, 'd1'); await a.settled();
  assert.match((await tell('열다섯이나 열둘', d(plate), d(other))).reply, /전체 두께: 15 또는 12/); assert.equal((await a.state()).revisions.length, 0); assert.deepEqual(heard.slice(2).map((h) => h[2]), ['비밀', undefined]); // one reader does not see the earlier reasoning
  assert.equal((await tell('열다섯', d(plate), d(plate))).action, 'design'); assert.deepEqual(heard[4].slice(0, 2), ['열다섯', ['열다섯이나 열둘']]);
  assert.equal((await tell('이 도면 만들어 줘', d(plate), d(plate))).action, 'design'); assert.deepEqual(heard[6][1], ['열다섯이나 열둘', '열다섯']); // read again with both answers
  assert.equal((await tell('이 도면 만들어 줘')).action, 'design'); assert.equal(heard.length, 8); // now the reading is settled
  reply.push(q, q); await send(a, 'd2'); await a.settled(); assert.equal((await tell('됐어, 위에서 보여 줘', { action: 'view', view: 'top', reply: '위', spec: null }, q)).action, 'view'); // another wish is not held up by the question
  reply.push(q, q); await send(a, 'd3'); await a.settled(); assert.match((await tell('이 도면대로 두께 15로', { ...d(plate), spec: null }, { ...d(plate), spec: null })).reply, /읽지 못했습니다/); // nothing usable: said, not guessed
});
test('a request during the reading waits for it; a failed reading or another kind of photo changes nothing', async (t) => {
  let waiting = [], calls = 0, kind = 'drawing'; const design = { action: 'design', view: 'none', reply: '판입니다', spec: plate };
  const a = await start(t, async () => ({ ...note, kind }), () => { calls++; return new Promise((yes, no) => waiting.push((bad) => (bad ? no(new Error('끊김')) : yes(design)))); }), free = (...bad) => waiting.splice(0).forEach((f, i) => f(bad[i]));
  const until = async (f) => { for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 10)); } throw new Error('too long'); };
  await send(a, 'd1'); await until(() => calls === 2); const asked = a.post('/api/command', { text: '방금 찍은 도면 만들어 줘' }); await until(async () => (await a.state()).busy); free(); assert.equal((await (await asked).json()).reply, '판입니다'); assert.equal(calls, 2);
  await send(a, 'd2'); await until(() => calls === 4); free(true, true); let s = await a.settled(); assert.equal(s.media[1].ready, undefined); assert.doesNotMatch(s.log.at(-1).text, /끊김/);
  const again = a.post('/api/command', { text: '이 도면 만들어 줘' }); await until(() => calls === 6); free(false, true); assert.match((await (await again).json()).reply, /한 번만 읽은 결과/); // one reading failed: it says so
  kind = 'tool'; await send(a, 't1'); await a.settled(); assert.equal(calls, 6);
});
test('a request about a photo that is still being looked at does not use the photo before it', async (t) => {
  let free; const used = []; let n = 0;
  const a = await start(t, () => (n++ ? new Promise((r) => { free = () => r({ ...note, summary: '새 사진' }); }) : note), async (text, _c, _r, photo) => { used.push(photo.note.summary); return { action: 'question', view: 'none', reply: '두께가 얼마인가요?', spec: null }; });
  await send(a, 'd1'); await a.settled(); await send(a, 'd2'); const asked = a.post('/api/command', { text: '방금 찍은 사진 설명해 줘' }); await new Promise((r) => setTimeout(r, 50)); assert.equal(used.length, 2); free(); await asked; assert.ok(used.slice(2).every((v) => v === '새 사진'));
});
test('only the bare request counts as "make this drawing"', () => {
  for (const v of ['이 도면 만들어 줘', '이 도면으로 만들어 줘.', '방금 찍은 도면대로 만들어 주세요', '사진대로 그려 줘', '클로드, 이 도면 그대로 3D로 만들어 줘', '찍은 거 만들어 줘']) assert.ok(onlyMake(v), v);
  for (const v of ['이거 만들어 줘', '도면 그려 줘', '이 도면대로 만들되 두께는 12로 해 줘', '이 도면 만들지 마', '이 도면 돌려 줘', '이 도면 두께 5로 만들어 줘', '실제 기계로 이 도면 만들어 줘']) assert.ok(!onlyMake(v), v);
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
  assert.deepEqual(await examine([look1], { kind: 'photo', original }, async (q) => { if (q.schema.properties.numbers) return { numbers: '', width: 0, height: 0 }; asked.push(q.images.map((f) => path.basename(f))); if (q.schema.properties.views) return { views: [{ picture: 1, view: 'section', from: 'A1', to: 'D4' }, { picture: 1, view: 'plan', from: 'F6', to: 'K11' }] }; return reply(asked.length === 1 ? [{ from: 'C5', to: 'C5' }] : []); }), note);
  assert.deepEqual(asked, [['look-1.jpg', 'grid.jpg'], ['grid-2.jpg'], ['look-1.jpg', 'look-2.jpg', 'look-3.jpg', 'look-4.jpg']]);
  const plan = await sharp(path.join(dir, 'plan.jpg')).stats(); assert.ok(plan.channels[0].mean > 240 && plan.channels[1].mean < 60, 'the plan view is cut out of the middle of the enlarged part');
  const { data, info } = await sharp(path.join(dir, 'look-2.jpg')).raw().toBuffer({ resolveWithObject: true }), at = (x, y) => [...data.subarray((Math.round(y * info.height) * info.width + Math.round(x * info.width)) * info.channels).subarray(0, 3)];
  assert.ok(at(0.5, 0.5)[1] < 60 && at(0.25, 0.25)[1] < 60 && at(0.05, 0.05)[1] > 200, 'the red cell fills the middle'); assert.ok(info.width >= 1100);
  assert.equal((await enlarge(original, [{ from: 'L16', to: 'P16' }], dir)).length, 1); // past the edge of an upright photo: cut to what exists
});
test('a drawing is taken for a hollow part only when a second look finds work on its sides', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), file = path.join(dir, 'look-1.jpg'); await sharp({ create: { width: 400, height: 300, channels: 3, background: '#fff' } }).jpeg().toFile(file); const first = { kind: 'drawing', summary: 's', details: [], unclear: [], closer: [], body: true };
  for (const [side_work, body, want] of [[[{ what: 'a', view: 'b' }, { what: 'c', view: 'd' }], true, true], [[{ what: 'a', view: 'b' }], true, undefined], [[], false, undefined]]) assert.equal((await examine([file], { kind: 'photo' }, async (q) => (q.schema.properties.side_work ? { side_work, body } : first))).body, want);
});
test('a drawing gets a plan view with rulers only when two looks agree on the overall size', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'sky-')), { picture, want } = await exercise(6, 3, 'drawing'), { width, height } = await sharp(picture).metadata(), { length, width: across } = want.spec.base; await sharp(picture).extract({ left: 0, top: 0, width, height: Math.round(height * 0.72) }).jpeg().toFile(path.join(dir, 'plan.jpg'));
  const ends = (h) => ({ numbers: '', width: length, height: h }); let n = 0;
  assert.equal(await addRuler(dir, 'look-6.jpg', async () => ends(n++ ? across : across + 2)), null);
  const file = await addRuler(dir, 'look-6.jpg', async () => ends(across)); assert.equal(path.basename(file ?? 'none'), 'look-6.jpg'); assert.ok((await sharp(file).metadata()).width > 900);
});
