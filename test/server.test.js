import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { gzipSync } from 'node:zlib';
import { plate } from './fixtures.js';

async function start(t, interpret, dataDir, remote, planner = { plan: async () => { throw new Error('계산하지 못했습니다'); }, planned: () => null }) {
  dataDir ??= await mkdtemp(path.join(os.tmpdir(), 'sky-'));
  const buildPart = async (_s, dir) => { await mkdir(dir, { recursive: true }); await writeFile(path.join(dir, 'part.step'), 'STEP'); return { size: [1, 1, 1], volume_cm3: 1, mass_g: 1, faces: 6 }; };
  const openStep = async (_f, dir, name) => ({ spec: { name, material: 'AL6061', base: { shape: 'box', length: 1, width: 1, height: 1 }, solids: [], sections: [], step: true }, report: await buildPart(null, dir) });
  const server = await createApp({ dataDir, interpret, buildPart, openStep, planner, remote });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  return { dataDir, base, port: server.address().port, state: async () => (await fetch(`${base}/api/state`)).json(),
    post: (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }) };
}
const design = async () => ({ action: 'design', reply: '만들었습니다', spec: plate });

test('design, approve, then a change cancels the approval; state survives restart', async (t) => {
  const a = await start(t, design);
  assert.equal((await (await a.post('/api/command', { text: '판' })).json()).rev, 1);
  assert.equal((await a.post('/api/approve', { rev: 1 })).status, 200);
  assert.match((await a.state()).approved.sha256, /^[0-9a-f]{64}$/);
  await a.post('/api/command', { text: '바꿔' });
  const s = await a.state();
  assert.equal(s.current, 2); assert.equal(s.approved, null);
  assert.equal((await a.post('/api/approve', { rev: 1 })).status, 409);
  const b = await start(t, design, a.dataDir);
  assert.equal((await b.state()).revisions.length, 2);
});
test('questions, refusals, bad specs and failures never create a drawing', async (t) => {
  const answers = [{ action: 'question', reply: '두께는?', spec: null }, { action: 'refuse', reply: '태블릿에서', spec: null },
    { action: 'design', reply: 'x', spec: { ...plate, base: { ...plate.base, length: 20 } } }, new Error('끊김')];
  const a = await start(t, async () => { const v = answers.shift(); if (v instanceof Error) throw v; return v; });
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push((await (await a.post('/api/command', { text: 'x' })).json()).action);
  assert.deepEqual(seen, ['question', 'refuse', 'invalid', 'error']);
  const s = await a.state(); assert.equal(s.revisions.length, 0); assert.equal(s.busy, null);
  assert.equal((await a.post('/api/approve', { rev: 0 })).status, 409);
});
test('looking at the part keeps the drawing and its approval', async (t) => {
  let answer = { action: 'view', view: 'spin', reply: '돌립니다', spec: null };
  const a = await start(t, async () => answer);
  assert.equal((await (await a.post('/api/command', { text: '돌려줘' })).json()).action, 'question'); // nothing to show yet
  answer = await design(); await a.post('/api/command', { text: '판' }); await a.post('/api/approve', { rev: 1 });
  answer = { action: 'view', view: 'spin', reply: '돌립니다', spec: null };
  assert.equal((await (await a.post('/api/command', { text: '돌려줘' })).json()).action, 'view');
  const s = await a.state();
  assert.deepEqual(s.look, { seq: 1, command: 'spin' }); assert.equal(s.current, 1); assert.equal(s.approved.rev, 1);
  answer = { ...answer, view: 'none' }; await a.post('/api/command', { text: 'x' });
  assert.equal((await a.state()).look.seq, 1);
});
test('the question just asked is passed on with the answer', async (t) => {
  const seen = [];
  const a = await start(t, async (text, _spec, recent) => { seen.push(recent); return { action: 'question', view: 'none', reply: '지름은?', spec: null }; });
  await a.post('/api/command', { text: '원형으로' }); await a.post('/api/command', { text: '팔십' });
  assert.deepEqual(seen, [[], [{ who: 'operator', text: '원형으로' }, { who: 'claude', text: '지름은?' }]]);
});
test('one command at a time', async (t) => {
  let go; const gate = new Promise((r) => (go = r));
  const a = await start(t, async () => { await gate; return design(); });
  const first = a.post('/api/command', { text: 'a' });
  while (!(await a.state()).busy) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await a.post('/api/command', { text: 'b' })).status, 409);
  assert.equal((await a.post('/api/approve', { rev: 0 })).status, 409);
  go(); assert.equal((await first).status, 200);
});
test('foreign hosts, cross-site forms, bad input and path tricks are blocked', async (t) => {
  const a = await start(t, design);
  const code = await new Promise((r) => request({ port: a.port, path: '/api/state', headers: { host: 'evil.example' } }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(code, 403);
  assert.equal((await fetch(`${a.base}/api/command`, { method: 'POST', body: '{"text":"x"}' })).status, 415);
  for (const b of [null, { text: '' }, { text: 5 }, { text: 'x'.repeat(1001) }]) assert.equal((await a.post('/api/command', b)).status, 400);
  for (const p of ['/parts/1/..%2fstate.json', '/three/package.json', '/package.json', '/state.json']) assert.equal((await fetch(a.base + p)).status, 404);
  for (const p of ['/', '/voice', '/tablet.js', '/voice.js', '/wake.js', '/style.css', '/machine', '/machine.js', '/machine-model.js', '/machine-sound.js', '/machine.css', '/gcode.js', '/cutsim.js', '/three/examples/jsm/environments/RoomEnvironment.js', '/three/build/three.module.js', '/three/build/three.core.js', '/three/examples/jsm/controls/OrbitControls.js', '/three/examples/jsm/loaders/STLLoader.js']) assert.equal((await fetch(a.base + p)).status, 200, p);
});

test('another PC gets in only by the owner\'s Tailscale name and account', async (t) => {
  const a = await start(t, design, undefined, { host: 'pc.example.ts.net', login: 'me@example.com' });
  const get = (headers) => new Promise((r) => request({ port: a.port, path: '/api/state', headers }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(await get({ host: 'pc.example.ts.net', 'tailscale-user-login': 'me@example.com' }), 200);
  assert.equal(await get({ host: 'pc.example.ts.net', 'tailscale-user-login': 'other@example.com' }), 403);
  assert.equal(await get({ host: 'pc.example.ts.net' }), 403);
  assert.equal(await get({ host: 'evil.example', 'tailscale-user-login': 'me@example.com' }), 403);
});

test('a spoken simulation request opens the machining view, and the sample drawing gives a G-code file', async (t) => {
  const a = await start(t, async (x) => ({ action: 'view', view: x === '예제' ? 'example' : 'simulate', reply: 'ok', spec: null }));
  assert.equal((await (await a.post('/api/command', { text: '예제' })).json()).rev, 1);
  assert.equal((await (await a.post('/api/example', {})).json()).rev, 1); assert.equal((await a.state()).revisions.length, 1); // pressing it again adds nothing
  const r = await (await a.post('/api/command', { text: '시뮬레이션' })).json();
  assert.match(r.reply, /가상 가공.*G코드 \d+줄/); assert.equal((await a.state()).look.command, 'simulate'); assert.equal((await a.state()).approved, null);
  assert.match(await (await fetch(`${a.base}/parts/1/program.nc`)).text(), /SIMULATION ONLY[\s\S]*M30/);
  assert.equal((await fetch(`${a.base}/api/program/9`)).status, 404);
});
test('a STEP file is shown as it is, and anything else is turned away', async (t) => {
  const asked = [], a = await start(t, async (_x, current, recent) => { asked.push({ current, recent }); return { action: 'question', reply: '원본이라 고칠 수 없습니다', spec: null }; });
  const put = (name, text) => fetch(`${a.base}/api/step?name=${encodeURIComponent(name)}`, { method: 'PUT', body: text });
  assert.equal((await put('x.stp', 'not a part')).status, 400); assert.equal((await a.state()).busy, null); assert.equal((await a.state()).revisions.length, 0);
  const r = await (await put('../밸브 <몸체>.STP', 'ISO-10303-21;\nHEADER;')).json(); assert.equal(r.rev, 1); assert.match(r.reply, /그대로 열었습니다.*가정/);
  const s = await a.state(); assert.equal(s.revisions[0].spec.name, '.. 밸브 몸체'); assert.equal(s.approved, null);
  assert.equal((await fetch(`${a.base}/parts/1/program.nc`)).status, 409);
  await a.post('/api/command', { text: '구멍을 키워 줘' }); assert.equal(asked[0].current, null); assert.match(asked[0].recent[0].text, /고칠 수 없다/); assert.equal((await a.state()).current, 1);
  assert.equal((await (await a.post('/api/command', { text: 'STP 예제 보여줘' })).json()).rev, 2); assert.equal((await (await a.post('/api/example', { which: 'nist-ctc-02' })).json()).rev, 2); assert.equal((await a.state()).revisions.length, 2);
});
test('the paths of a STEP part are worked out as soon as it is open, and asking too early is no mistake', async (t) => {
  let ready = false, go; const planned = [], done = new Promise((r) => { go = () => { ready = true; r(); }; }), p = (side) => ({ side, gcode: `(SIDE ${side})\nM30\n`, tools: [1, 2], lines: 2, seconds: 9000, rest: '구멍 3개', sides: ['1차 윗면', '2차 뒤집기', '3차 옆면'], warnings: [] });
  const a = await start(t, design, undefined, undefined, { plan: (dir, _s, _h, number) => { planned.push([path.basename(dir), number]); return done; }, planned: () => (ready ? 'ready' : 'working'), program: async (_d, side) => p(side), packed: async (_d, side) => gzipSync(JSON.stringify(p(side))), has: (_d, side) => side <= 3, given: async (_d, side) => gzipSync(Buffer.from([side, 7])) });
  await fetch(`${a.base}/api/step?name=x.stp`, { method: 'PUT', body: 'ISO-10303-21;\nHEADER;' }); assert.deepEqual(planned[0], ['r0001', 1]);
  const say = async (text) => (await a.post('/api/command', { text })).json(), early = await say('시뮬레이션'); assert.equal(early.action, 'view'); assert.match(early.reply, /계산하는 중/); assert.equal((await a.state()).look.command, 'simulate');
  const page = fetch(`${a.base}/api/program/1`), file = fetch(`${a.base}/parts/1/program-2.nc`); go(); assert.equal((await (await page).json()).side, 1); assert.match(await (await file).text(), /SIDE 2\)\r\n/); // both wait until the paths are there
  assert.match((await say('뒤집어서 깎아줘')).reply, /뒤집어.*G코드 2줄, 공구 2개.*3시간입니다\. 구멍 3개는 .*남습니다/);
  assert.match((await say('시뮬레이션 보여줘')).reply, /모두 3번 물려/); assert.match((await say('옆면 가공 보여줘')).reply, /세워.*3차 가공/); assert.equal((await a.state()).look.command, 'setup_3'); const no = await say('4차 가공 보여줘'); assert.equal(no.action, 'question'); assert.match(no.reply, /4차 가공이 없습니다/); assert.equal((await a.state()).look.command, null);
  assert.equal((await (await fetch(`${a.base}/api/program/1-3`)).json()).side, 3); assert.deepEqual([...new Uint8Array(await (await fetch(`${a.base}/api/program/1-3/stock`)).arrayBuffer())], [3, 7]); for (const u of ['/api/program/1-4', '/api/program/1-2/stock', '/api/program/1-3.nc', '/parts/1/program-3/stock']) assert.equal((await fetch(a.base + u)).status, 404, u);
});
