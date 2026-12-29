import test from 'node:test';
import assert from 'node:assert/strict';
import { differences, readTwice } from '../src/read.js';
import { flange, plate } from './fixtures.js';

const changed = (spec, f) => { const s = structuredClone(spec); f(s); return s; }, what = (a, b) => differences(a, b).map((d) => d.what);
test('the same part is the same, however it is written down', () => {
  assert.deepEqual(differences(plate, changed(plate, (s) => { s.name = '다른 이름'; s.holes.reverse(); })), []);
  assert.deepEqual(differences(flange, changed(flange, (s) => { s.holes[0].depth = 20; })), []); // as deep as the part = through
  const square = [[-20, -12], [20, -12], [20, 12], [-20, 12]].map(([x, y]) => ({ x, y, bulge: 0 })), bare = changed(plate, (s) => { s.pockets[0].corner_radius = 0; });
  assert.deepEqual(differences(bare, changed(bare, (s) => { s.pockets = []; s.cavities = [{ depth: 8, outline: square, islands: [] }]; })), []); // a pocket for one reader, a free outline for the other
});
test('every kind of difference is found and named', () => {
  for (const [f, name] of [[(s) => { s.material = 'S45C'; }, '소재'], [(s) => { s.base.width = 62; }, '바깥 크기'], [(s) => { s.base.height = 16; }, '전체 두께'], [(s) => { s.corners.size = 4; }, '모서리'], [(s) => { s.pockets[0].x = 0.5; }, '포켓 위치'], [(s) => { s.pockets[0].width = 25; }, '포켓 크기'],
    [(s) => { s.pockets[0].depth = 9; }, '포켓 깊이'], [(s) => { s.pockets[0].corner_radius = 5; }, '포켓 모서리'], [(s) => { s.holes[2].x = -39; }, '구멍 위치'], [(s) => { s.holes[1].diameter = 7; }, '구멍 지름'], [(s) => { s.holes[1].depth = 5; }, '구멍 깊이'], [(s) => { s.holes[1].cbore_depth = 5; }, '자리파기'], [(s) => { s.holes.pop(); }, '구멍 개수']]) assert.deepEqual(what(plate, changed(plate, f)), [name]);
  const cave = changed(plate, (s) => { s.pockets = []; s.cavities = [{ depth: 5, outline: [[-20, -12], [20, -12], [20, 12]].map(([x, y]) => ({ x, y, bulge: 0 })), islands: [] }]; }); assert.deepEqual(what(cave, changed(cave, (s) => { s.cavities[0].outline[2].y = 16; })), ['윤곽 포켓의 모양이나 깊이']);
});
test('a missing size found by one reader is asked about; two failures leave nothing', async () => {
  let n = 0; const photo = { note: { details: [], unclear: [] }, files: ['x'] }, design = { action: 'design', view: 'none', reply: '판', spec: plate }, question = { action: 'question', view: 'none', reply: '두께가 얼마인가요?', spec: null };
  assert.equal((await readTwice(async () => (n++ ? question : design), photo, [])).reply, '두께가 얼마인가요?');
  const round = (y) => ({ ...design, spec: changed(plate, (s) => { s.pockets = []; s.cavities = [{ depth: 5, outline: [[-20, -12], [20, -12], [20, y]].map(([x, v]) => ({ x, y: v, bulge: 0 })), islands: [] }]; }) }); n = 0; assert.match((await readTwice(async () => round(n++ ? 16 : 12), photo, [])).reply, /깊이가 서로 다릅니다.*다시 찍어 주시겠어요\?$/);
  let asked = 0; const same = async () => { asked++; return round(12); }, first = await readTwice(same, photo, []); assert.equal(first.action, 'question'); assert.match(first.reply, /바깥 테두리가 맨 윗면이고 안쪽을 5mm 깊이로/); // both agree, but not on their word alone
  const yes = await readTwice(same, { ...photo, earlier: { ...first, told: [] } }, [], { text: '네 맞아요' }); assert.equal(yes.action, 'design'); assert.equal(asked, 2); assert.equal((await readTwice(same, { ...photo, earlier: first }, [], { text: '아니야 테두리가 5mm 낮아' })).action, 'design'); assert.equal(asked, 4);
  assert.equal(await readTwice(async () => { throw new Error('끊김'); }, photo, []), null); assert.equal(await readTwice(async () => ({ ...design, spec: changed(plate, (s) => { s.base.height = 0; }) }), photo, []), null);
});
