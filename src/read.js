import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { difference } from './learn/grade.js';
import { measure as realMeasure } from './measure.js';
import { validateSpec } from './spec.js';

// A clear drawing is still misread now and then, and never in a way the reader notices. Two independent readings seldom slip in the same place.
const NEAR = 0.05, OUTLINE = '윤곽 포켓의 모양이나 깊이', mm = (v) => `${Number(v.toFixed(2))}`;
const place = ({ x, y }) => { const w = [Math.abs(x) > NEAR && `${x > 0 ? '오른쪽' : '왼쪽'}으로 ${mm(Math.abs(x))}`, Math.abs(y) > NEAR && `${y > 0 ? '위' : '아래'}로 ${mm(Math.abs(y))}`].filter(Boolean); return w.length ? `가운데에서 ${w.join(', ')}` : '한가운데'; };
const depth = (h, H) => (!h.depth || h.depth >= H ? '관통' : mm(h.depth));
/** Every feature of a with the nearest one of b that is still free. */
function pairs(a, b) {
  const left = [...b], all = a.flatMap((p) => b.map((q) => [Math.hypot(p.x - q.x, p.y - q.y), p, q])).sort((s, t) => s[0] - t[0]), used = new Set(), out = [];
  for (const [, p, q] of all) if (!used.has(p) && left.includes(q)) { used.add(p); left.splice(left.indexOf(q), 1); out.push([p, q]); }
  return out;
}

/** Where two readings of one drawing differ, in words, each place once: [{ what, first, second }]. Empty when they mean the same part. */
export function differences(a, b) {
  const out = [], put = (what, first, second) => { if (first !== second && !out.some((d) => d.what === what)) out.push({ what, first, second }); }, A = a.base, B = b.base;
  const size = (p) => (p.shape === 'box' ? `${mm(p.length)}×${mm(p.width)}` : `지름 ${mm(p.diameter)}`);
  put('소재', a.material, b.material); put('바깥 크기', size(A), size(B)); put('전체 두께', mm(A.height), mm(B.height));
  put('모서리', a.corners.type === 'none' ? '없음' : `${a.corners.type === 'fillet' ? 'R' : 'C'}${mm(a.corners.size)}`, b.corners.type === 'none' ? '없음' : `${b.corners.type === 'fillet' ? 'R' : 'C'}${mm(b.corners.size)}`);
  const NONE = { holes: [], pockets: [], cavities: [] };
  for (const [w, p, q] of [['', a, b], ['밑면 ', a.bottom ?? NONE, b.bottom ?? NONE]]) side(w, p, q);
  if (out.length) return out.every((d) => d.what.endsWith('개수')) && difference(a, b).share < 0.01 ? [] : out; // a slot may be a pocket for one reader and a free outline for the other: then the shape decides
  if ([a, b].some((s) => s.cavities.length || s.bottom?.cavities.length)) { const share = difference(a, b).share; if (share > 0.01) put(OUTLINE, '첫 번째', '두 번째'); }
  return out;
  function side(where, a, b) {
    const count = (s) => [s.holes.length, s.pockets.length, s.cavities.length];
    if (String(count(a)) !== String(count(b))) {
      ['구멍', '포켓', '윤곽 포켓'].forEach((n, i) => put(`${where}${n} 개수`, `${count(a)[i]}개`, `${count(b)[i]}개`)); return;
    }
    const near = (p, q) => Math.abs(p.x - q.x) <= NEAR && Math.abs(p.y - q.y) <= NEAR;
    for (const [p, q] of pairs(a.pockets, b.pockets)) {
      if (!near(p, q)) put(`${where}포켓 위치`, place(p), place(q));
      put(`${where}포켓 크기`, `${mm(p.length)}×${mm(p.width)}`, `${mm(q.length)}×${mm(q.width)}`); put(`${where}포켓 깊이`, mm(p.depth), mm(q.depth)); put(`${where}포켓 모서리`, `R${mm(p.corner_radius)}`, `R${mm(q.corner_radius)}`);
    }
    for (const [p, q] of pairs(a.holes, b.holes)) {
      if (!near(p, q)) put(`${where}구멍 위치`, place(p), place(q));
      const bore = (h) => (h.cbore_diameter ? `지름 ${mm(h.cbore_diameter)} 깊이 ${mm(h.cbore_depth)}` : '없음');
      put(`${where}구멍 지름`, mm(p.diameter), mm(q.diameter)); put(`${where}구멍 깊이`, depth(p, A.height), depth(q, B.height)); put(`${where}자리파기`, bore(p), bore(q));
    }
  }
}

const TRIES = 3;
/** Lets a reader correct a part as long as its lines do not meet those of the plan view. Adds `fits`: true, false, or null when the picture cannot tell. */
async function corrected(ask, photo, first, plan, measure, tag) {
  let best = first && { ...first, fits: null }; if (!plan || best?.action !== 'design') return best;
  for (let i = 0, r = best, score = -1; i <= TRIES; i++) {
    const picture = path.join(path.dirname(plan), `check-${tag}-${i}.jpg`), m = await measure(r.spec, plan, picture); if (!m || (!m.found && !i)) return best;
    if (m.score > score) { score = m.score; best = { ...r, fits: m.ok }; } if (m.ok || i === TRIES) return best;
    const next = await ask({ ...photo, earlier: keep(r), check: { bad: m.bad.slice(0, 20) }, picture }); if (next?.action !== 'design') return best; r = next;
  }
}
/** What the plan view can decide between two readings: everything but depths, thickness and material. */
const depths = (s) => JSON.stringify([s.material, s.base.height, s.holes.map((h) => [h.depth, h.cbore_depth]).sort(), [...s.pockets, ...s.cavities].map((p) => p.depth).sort(), s.bottom ?? null]);

const good = (r) => r && (r.action !== 'design' || !validateSpec(r.spec).length) ? r : null;
const keep = ({ action, view, reply, spec, working }) => ({ action, view, reply, spec, working });
const plain = ({ working, readings, ...r }) => ({ ...r, ...(readings && { readings: readings.map(plain) }) }); // an earlier reading without its reasoning
/** Reads a photographed drawing twice, at the same time and without knowledge of each other. The answer is a part only when both agree; null when nothing could be read.
 *  The words are the plain request, or what the operator answered to a question about the drawing. */
export async function readTwice(interpret, { note, files, earlier, patient }, lessons, { text = '이 도면대로 만들어 줘', current = null, recent = [], measure = realMeasure } = {}) {
  const plan = [path.join(path.dirname(files[0] ?? ''), 'plan.jpg')].find((f) => existsSync(f));
  const measured = () => (plan && existsSync(`${plan}.json`) ? JSON.parse(readFileSync(`${plan}.json`, 'utf8')).measured : null); // known from the start, or since a first part met the outer edge
  const put = (photo) => interpret(text, current, recent, measured() ? { ...photo, note: { ...photo.note, measured: measured() } } : photo, lessons).then(good, (err) => { console.error('reading:', err.message); return null; });
  // What the first look noted and how an earlier reading reasoned can mislead: one reader does not get to see it.
  const ask = async (n, e, tag) => { const photo = { note: n, files, ...(patient && { patient }), ...(e && { earlier: e }) }; return corrected(put, photo, await put(photo), plan, measure, tag); };
  const notes = [note, { ...note, details: [], unclear: [] }]; let [a, b] = await Promise.all([ask(notes[0], earlier, 'a'), ask(notes[1], earlier && plain(earlier), 'b')]);
  // One asks and the other does not: the one who asks gets the straightened plan view with rulers, but not the other's part, and can measure what it could not read.
  const asks = [a, b].findIndex((r) => r?.action === 'question'), sure = [b, a][asks];
  if (plan && sure?.action === 'design') {
    const picture = path.join(path.dirname(plan), 'ruler.jpg'), m = await measure(sure.spec, plan, picture, { bare: true });
    if (m?.found) { const photo = { note: notes[asks], files, ...(patient && { patient }), earlier: keep([a, b][asks]) }, r = await put({ ...photo, check: { rulers: true }, picture }), done = r && (await corrected(put, photo, r, plan, measure, 'ab'[asks])); if (done) [a, b] = asks ? [a, done] : [done, b]; }
  }
  const other = [a, b].find((r) => r && !['design', 'question'].includes(r.action)); if (other) return keep(other); // not about making it after all
  if (!a && !b) return null;
  if (!a || !b) { const r = keep(a ?? b); return r.action === 'design' ? { ...r, reply: `${r.reply} 한 번만 읽은 결과이니 치수를 꼭 확인해 주세요.` } : r; }
  if (a.action === 'question' || b.action === 'question') return { ...keep(a.action === 'question' ? a : b), readings: [keep(a), keep(b)] }; // one of them misses something
  const found = differences(a.spec, b.spec); if (!found.length) return { ...keep(a), agreed: true };
  if (a.fits !== b.fits && (a.fits || b.fits) && depths(a.spec) === depths(b.spec)) return { ...keep(a.fits ? a : b), agreed: true, measured: true }; // the picture itself has decided
  const readings = [keep(a), keep(b)];
  if (found.every((d) => d.what === OUTLINE)) return { action: 'question', view: 'none', spec: null, reply: `도면을 두 번 읽었는데 ${OUTLINE}가 서로 다릅니다. 곡선은 잘못 읽기 쉬우니, 도면이 화면에 꽉 차게 가까이에서 다시 찍어 주시겠어요?`, readings }; // nobody can say a whole outline
  const shown = found.slice(0, 3).map((d) => (d.first === '첫 번째' ? `${d.what}가 서로 다릅니다` : `${d.what}: ${d.first} 또는 ${d.second}`)).join('. ');
  return { action: 'question', view: 'none', spec: null, reply: `도면을 두 번 읽었는데 결과가 다릅니다. ${shown}${found.length > 3 ? `. 이 밖에 ${found.length - 3}곳이 더 다릅니다` : ''}. 도면을 보고 맞는 치수를 말씀해 주시겠어요?`, readings };
}
