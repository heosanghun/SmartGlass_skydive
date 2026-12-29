import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createGuild, jobProblem } from '../src/guild.js';
import { createApp } from '../src/server.js';

const gcode = ['%', 'O1000 (TEST)', 'G21 G17 G40 G80 G90 G94 G54', '(OP 1 - FACE)', 'T7 M6', 'S3000 M3', 'G0 X-20. Y0.', 'G43 Z5. H7', 'G1 Z-1. F300', 'X60.', 'G0 Z50.', 'M5', 'M30', '%'].join('\n');
const job = { name: '판 세팅 1/2', gcode, ops: [{ name: '윗면', tool: 7, line: 3 }], stock: { shape: 'box', length: 40, width: 20, top: 0, bottom: -10, cx: 20, cy: 0, plain: true }, height: 9, material: 'S45C', cones: [], warnings: ['검토용입니다'],
  tools: [{ n: 7, type: 'end', d: 10, flutes: 4, rpm: 3000, feed: 300, name: '엔드밀 Ø10', stick: 30 }], guild: { gougeCells: 0, leftHeight: 0 } };
const index = (name) => ({ name, setups: [{ n: 1, name: `${name} 세팅 1/2`, status: 'ok' }], left_out: [{ n: 2, why: '선반 가공입니다' }] });
async function packed(...names) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'guild-'));
  for (const n of names) { await mkdir(path.join(dir, n)); await writeFile(path.join(dir, n, 'index.json'), JSON.stringify(index(n))); await writeFile(path.join(dir, n, 'setup_1.json'), JSON.stringify(job)); await writeFile(path.join(dir, n, 'setup_1_goal.stl'), 'STL'); }
  return dir;
}
const listen = async (t, server) => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => { server.closeAllConnections(); server.close(); }); return `http://127.0.0.1:${server.address().port}`; };

test('a job is taken only when the screen can show all of it', () => {
  assert.equal(jobProblem(job), null);
  const wrong = [null, { ...job, material: 'GOLD' }, { ...job, height: '9' }, { ...job, stock: { ...job.stock, top: -20 } }, { ...job, stock: { ...job.stock, cx: null } }, { ...job, tools: [{ ...job.tools[0], type: 'tap' }] }, { ...job, tools: [{ ...job.tools[0], d: 0 }] },
    { ...job, tools: [{ ...job.tools[0], n: 8 }] }, { ...job, gcode: gcode.replace('G94', 'G95') }, { ...job, gcode: '%' }, { ...job, ops: [{ name: 'x', tool: 7 }] }, { ...job, warnings: [1] }];
  for (const w of wrong) assert.equal(typeof jobProblem(w), 'string', JSON.stringify(w)?.slice(0, 80));
});

test('jobs come from the folder; half-packed ones and other names are not offered', async () => {
  const dir = await packed('브래킷', 'plate'); await mkdir(path.join(dir, 'half')); await mkdir(path.join(dir, 'other')); await writeFile(path.join(dir, 'other', 'index.json'), JSON.stringify(index('else')));
  const g = createGuild({ dir, url: null });
  assert.deepEqual((await g.jobs()).map((j) => [j.name, j.from, j.setups.length, j.left_out[0].why]), [['브래킷', 'folder', 1, '선반 가공입니다'], ['plate', 'folder', 1, '선반 가공입니다']]);
  assert.equal(JSON.parse(await g.file('브래킷', 'setup_1.json')).name, job.name);
  for (const [n, f] of [['..', 'setup_1.json'], ['plate', '../other/index.json'], ['plate', 'index.json'], ['plate', 'setup_9.json'], ['nothing', 'setup_1.json']]) assert.equal(await g.file(n, f), null);
  await writeFile(path.join(dir, 'plate', 'setup_1.json'), '{'); await assert.rejects(g.file('plate', 'setup_1.json'), /쓸 수 없습니다/);
});

test("Guild's own server is asked first, only on this computer, and nothing breaks while it is off", async (t) => {
  const seen = [], url = await listen(t, createServer((req, res) => { seen.push(`${req.method} ${req.url}`); res.end(req.url === '/jobs' ? JSON.stringify({ jobs: [index('plate')] }) : JSON.stringify({ ...job, name: 'from the server' })); }));
  const dir = await packed('plate', 'zz'), g = createGuild({ dir, url });
  assert.deepEqual((await g.jobs()).map((j) => [j.name, j.from]), [['plate', 'server'], ['zz', 'folder']]);
  assert.equal(JSON.parse(await g.file('plate', 'setup_1.json')).name, 'from the server');
  assert.ok(seen.every((s) => s.startsWith('GET /jobs')));
  assert.deepEqual((await createGuild({ dir, url: 'http://127.0.0.1:1' }).jobs()).map((j) => j.from), ['folder', 'folder']);
  for (const far of ['http://192.168.0.5:8097', 'https://example.com', 'http://127.0.0.1.example.com']) assert.throws(() => createGuild({ url: far }), /이 컴퓨터/);
});

test('the screen reads jobs through the server, and there is no way to change one', async (t) => {
  const guild = createGuild({ dir: await packed('브래킷'), url: null }), dataDir = await mkdtemp(path.join(os.tmpdir(), 'sky-'));
  const base = await listen(t, await createApp({ dataDir, guild })), at = `${base}/guild/${encodeURIComponent('브래킷')}`;
  assert.equal((await (await fetch(`${base}/api/guild`)).json()).jobs[0].name, '브래킷');
  assert.equal((await (await fetch(`${at}/setup_1.json`)).json()).gcode, gcode);
  assert.equal(await (await fetch(`${at}/setup_1_goal.stl`)).text(), 'STL');
  assert.equal((await fetch(`${at}/setup_1_part.stl`)).status, 404); assert.equal((await fetch(`${base}/guild/%E0%A4/setup_1.json`)).status, 404);
  assert.equal((await fetch(`${at}/setup_1.json`, { method: 'PUT', body: 'x' })).status, 404);
  assert.equal((await fetch(`${at}/setup_1.json`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404);
  assert.equal((await (await fetch(`${base}/machine`)).text()).includes('id="source"'), true);
  const none = await listen(t, await createApp({ dataDir: await mkdtemp(path.join(os.tmpdir(), 'sky-')) }));
  assert.deepEqual(await (await fetch(`${none}/api/guild`)).json(), { jobs: [] });
});
