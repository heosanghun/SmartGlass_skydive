import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { features, place } from '../public/callouts.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const base = { shape: 'box', length: 100, width: 60, diameter: 0, height: 15 }, hole = (x, y, more = {}) => ({ x, y, diameter: 6.6, depth: 0, cbore_diameter: 0, cbore_depth: 0, ...more });

test('every hole, pocket and edge of a part is named where it is', () => {
  const f = features({ base, holes: [hole(40, 20), hole(-40, 20), hole(0, 0, { depth: 5 })], pockets: [{ x: 10, y: -5, length: 30, width: 20, depth: 8, corner_radius: 4 }], cavities: [], corners: { type: 'fillet', size: 5 } });
  assert.deepEqual(f.map((x) => `${x.title} ${x.text}`), ['구멍 2개 Ø6.6 관통', '구멍 Ø6.6 깊이 5', '포켓 30 × 20, 깊이 8, R4', '모서리 R5']);
  assert.deepEqual(f[0].points, [[40, 20, 15], [-40, 20, 15]]); assert.deepEqual(f[2].points, [[10, -5, 7]]); // the floor of the pocket
});
test('a contour pocket is pointed at on its floor, never on an island or outside the part', () => {
  const s = JSON.parse(read('../examples/milling-7.json')), [x, y, z] = features(s).find((f) => f.title === '윤곽 포켓').points[0];
  assert.equal(z, 17); assert.ok(Math.abs(x) < 34.5 && Math.abs(y) < 35); assert.ok(!(x > 0 && x < 12 && y > -15 && y < 9 && Math.abs(y) > 6) && Math.hypot(x, y) > 6, `${x}, ${y} is on the inner island`); assert.ok(!(x > 23.5 && y > -18 && y < 6), `${x}, ${y} is on the right island`);
});
test('labels never cover each other and stay between the edges', () => {
  const labels = [{ x: 50, w: 120 }, { x: 60, w: 150 }, { x: 590, w: 100 }, { x: 300, w: 200 }, { x: 310, w: 180 }], spots = place(labels, 10, 600);
  spots.forEach((s, i) => { assert.ok(s.x >= 10 && s.x + labels[i].w <= 600.001, `label ${i} at ${s.x}`); spots.forEach((q, k) => k > i && q.row === s.row && assert.ok(q.x >= s.x + labels[i].w || s.x >= q.x + labels[k].w, `${i} and ${k} overlap`)); });
  assert.ok(Math.max(...spots.map((s) => s.row)) >= 1); assert.deepEqual(place([], 0, 100), []);
});
test('every icon a page or script asks for is in the set, and every element a script looks up is in its page', () => {
  const icons = new Set([...read('../public/icons.svg').matchAll(/symbol id="(\w+)"/g)].map((m) => m[1]));
  for (const f of ['tablet', 'app', 'machine', 'learn', 'voice', 'notes']) {
    const html = read(`../public/${f}.html`), js = read(`../public/${f}.js`); for (const [, i] of (html + js).matchAll(/icons\.svg#(\w+)/g)) assert.ok(icons.has(i), `${f}: ${i}`);
    for (const [, id] of js.matchAll(/\$\('([\w]+)'\)/g)) { if (f === 'voice' && ['mic', 'level'].includes(id)) continue; assert.ok(html.includes(`id="${id}"`), `${f}.html has no ${id}`); }
  }
  for (const i of ['rotate', 'check', 'alert', 'fault', 'wait', 'pause', 'play']) assert.ok(icons.has(i));
});
