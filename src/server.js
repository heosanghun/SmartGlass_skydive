import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { createServer } from 'node:http';
import { readdir, readFile, rm, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { readProgram } from '../public/gcode.js';
import { buildPart as realBuild, openStep as realOpen } from './cad.js';
import { makeProgram } from './cam.js';
import { interpret as realInterpret } from './interpret.js';
import { createLearner } from './learn/loop.js';
import { examine as realExamine, hasOriginal, lookFiles, MEDIA_PATH, receive } from './media.js';
import { mend, noteOf, notesText, wantsNotes } from './notes.js';
import { quick } from './quick.js';
import { readTwice } from './read.js';
import { validateSpec, VIEWS } from './spec.js';
import * as realPlanner from './stepcam.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.json': 'application/json', '.stl': 'model/stl', '.step': 'application/step' };
const CSP = "default-src 'self'; script-src 'self' 'sha256-IMPORTMAP'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";
const PAGES = { '/': 'tablet.html', '/machine': 'machine.html', '/voice': 'voice.html', '/app': 'app.html', '/learn': 'learn.html', '/notes': 'notes.html' };
const EXAMPLES = { 'milling-7': '밀링기능사 시험 7번 도면을 열었습니다. 도면에 없는 소재는 S45C로 정했습니다.', 'housing-296': '기어박스 하우징 296번 도면을 열었습니다. 도면에 없는 소재는 AL6061로 정했습니다. 나사는 드릴 구멍으로, 주물의 작은 R3 모서리는 각진 채로 그렸습니다.' };
const HOUSING = /^(?:자|음|어|네|그럼|이제|다시)*(?:기어박스|하우징|주물|감속기)(?:하우징)?(?:296번?)?(?:예제|샘플)?(?:도면|부품)?(?:을|를|좀)*(?:보여|열어|불러와?|띄워)(?:줘요?|주세요|봐|줄래)?$/;
const STEP_EXAMPLE = { id: 'nist-ctc-02', name: 'NIST CTC-02 주물 하우징' }, STEP_MAX = 100e6;
const STEP_WORDS = /^(?:자|음|어|네|그럼|이제|다시)*(?:STP|STEP|스텝|에스티피|원본3D)(?:파일)?(?:예제|샘플)(?:파일|도면|부품)?(?:을|를|좀)*(?:보여|열어|불러와?|띄워)(?:줘요?|주세요|봐|줄래)?$/i;
const spell = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 120 ? `${m}분` : `${Math.round(m / 60)}시간`; };
const ABOUT_PHOTO = /사진|영상|동영상|찍은|찍었|촬영|이\s?도면|보이는|이거|이것|이대로/, PHOTO_MS = 60 * 60_000;
/** "이 도면 만들어 줘" and nothing else: then a drawing that was read ahead is the whole answer. "이거 만들어 줘" may mean the part on the screen, so it does not count. */
const MAKE = /^(?=.*(?:[이그]도면|사진|찍은))(?:자|음|어|네|좋아|그럼|이제|클로드야?)*(?:방금|지금)?(?:내가|제가)?(?:찍은|보낸)?[이그]?(?:도면|사진|거|것)(?:속|에있는|에나온)?(?:도면|부품)?(?:그?대로|[이과]랑?똑같이|으로|로|을|를)?(?:똑같이|그대로)?(?:3d|쓰리디|입체)?(?:모델)?(?:으로|로|을|를)?좀?(?:만들어|그려|모델링해)(?:줘요?|주세요|주십시오|봐|보자)?$/i;
export const onlyMake = (text) => MAKE.test(text.replace(/[\s.,!?~"']/g, ''));

export async function createApp({ dataDir = path.join(ROOT, 'data'), interpret = realInterpret, buildPart = realBuild, openStep = realOpen, examine = realExamine, planner = realPlanner, remote = null, learning = false } = {}) {
  await mkdir(dataDir, { recursive: true });
  const statePath = path.join(dataDir, 'state.json');
  let state = { revisions: [], current: 0, approved: null, log: [] };
  try { state = JSON.parse(await readFile(statePath, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const r of state.revisions) r.spec.cavities ??= []; // drawings saved before free-form pockets existed
  state.media ??= []; state.notes ??= [];
  const mediaDir = path.join(dataDir, 'media'), looking = new Set(), reading = new Map(); let queue = Promise.resolve();
  let busy = null, look = { seq: 0, command: null }; // look: the last voice request about the tablet picture, not saved
  const listeners = new Set(); let learner = null, used = 0; // used: when somebody last worked with the system; learning waits for a quiet moment
  const revDir = (rev) => path.join(dataDir, `r${String(rev).padStart(4, '0')}`);
  const view = () => ({ ...state, log: state.log.slice(-40), media: state.media.slice(-12), notes: state.notes.length, looking: looking.size, reading: reading.size, busy, look, learn: learner?.brief() ?? null });
  const publish = () => { const msg = `data: ${JSON.stringify(view())}\n\n`; for (const r of listeners) r.write(msg); };
  /** The first change of a day keeps a copy of how things stood: drawings, conversation and know-how of the last 14 working days. */
  let copied = '';
  async function backUp() {
    const day = new Date().toLocaleDateString('sv'), dir = path.join(dataDir, 'backup'), file = path.join(dir, `state-${day}.json`); if (copied === day) return; copied = day;
    try { const now = await readFile(statePath); await mkdir(dir, { recursive: true }); await writeFile(file, now, { flag: 'wx' }); for (const f of (await readdir(dir)).filter((n) => /^state-[\d-]+\.json$/.test(n)).sort().slice(0, -14)) await rm(path.join(dir, f)); } catch (e) { if (!['ENOENT', 'EEXIST'].includes(e.code)) console.error('backup:', e.message); }
  }
  let saving = Promise.resolve(); // one write at a time: photos and instructions finish independently
  const save = () => (saving = saving.catch(() => {}).then(async () => { await backUp(); await writeFile(`${statePath}.tmp`, JSON.stringify(state)); await rename(`${statePath}.tmp`, statePath); }));
  const say = (who, text, kind = 'info') => { state.log.push({ at: new Date().toISOString(), who, text, kind }); state.log = state.log.slice(-200); };
  const finish = async () => { busy = null; await save(); publish(); };

  const opened = (rev, instruction, spec, report) => { state.revisions.push({ rev, at: new Date().toISOString(), instruction, spec, report }); state.current = rev; state.approved = null; return rev; };
  /** Shows a STEP file as it is. */
  async function stepFile(file, name) {
    busy = '원본 3D 파일을 여는 중'; publish();
    try {
      const rev = (state.revisions.at(-1)?.rev ?? 0) + 1, { spec, report } = await openStep(file, revDir(rev), name); opened(rev, 'STP 파일', spec, report); prepare(rev);
      const reply = `${name} 원본 3D를 그대로 열었습니다. 크기는 ${report.size.map((v) => +v.toFixed(1)).join(' × ')}mm입니다. 소재는 파일에 없어 AL6061로 가정했습니다.`; say('system', reply, 'design'); return { ok: true, action: 'design', reply, rev };
    } catch (e) { say('system', e.message, 'error'); return { ok: false, action: 'error', reply: e.message }; } finally { await finish(); }
  }
  async function receiveStep(req, name) {
    if (busy) return [409, { error: '앞선 지시를 처리하는 중입니다' }];
    name = name.replace(/\.(stp|step)$/i, '').replace(/[^\p{L}\p{N} ._()-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'STP 파일'; busy = 'STP 파일을 받는 중'; publish();
    const file = path.join(dataDir, `incoming-${process.hrtime.bigint()}.step`); let size = 0, head = '';
    try {
      await pipeline(req, new Transform({ transform(c, _e, done) { size += c.length; if (head.length < 200) head += c.toString('latin1').slice(0, 200); done(size > STEP_MAX ? new Error('파일이 너무 큽니다. 100MB까지 열 수 있습니다') : null, c); } }), createWriteStream(file));
      if (!/^\s*(?:\xEF\xBB\xBF)?ISO-10303-21/.test(head)) throw new Error('STP 파일이 아닙니다'); // the first words of every STEP file
    } catch (e) { await rm(file, { force: true }); await finish(); return [400, { error: /[가-힣]/.test(e.message) ? e.message : '파일을 다 받지 못했습니다' }]; }
    try { const r = await stepFile(file, name); return r.ok ? [200, r] : [422, { error: r.reply }]; } finally { await rm(file, { force: true }); }
  }

  async function build(spec, instruction, asked = null) { // asked: what the model saw, kept so that an approval can become an exercise
    busy = '3D 모델을 만드는 중'; publish();
    const rev = (state.revisions.at(-1)?.rev ?? 0) + 1, report = await buildPart(spec, revDir(rev));
    state.revisions.push({ rev, at: new Date().toISOString(), instruction, spec, report, ...(asked && { asked }) });
    state.current = rev; state.approved = null; if (spec.solids) prepare(rev); // any change needs a new approval
    return rev;
  }
  /** A part that is only known by its shape (a STEP file, a hollow part) has its paths worked out beside the server as soon as it is there: that takes up to two minutes. */
  const pathsOf = (r) => planner.plan(revDir(r.rev), r.spec, r.report.holes ?? [], r.rev), prepare = (rev) => { pathsOf(state.revisions.find((r) => r.rev === rev)).catch((e) => console.error('paths:', e.message)); };
  const program = (r, side = 1) => makeProgram(r.spec, { number: r.rev, side });
  async function example(which = 'milling-7') {
    if (which === STEP_EXAMPLE.id) { const shown = state.revisions.find((r) => r.rev === state.current); if (!(shown?.spec.step && shown.spec.name === STEP_EXAMPLE.name)) return await stepFile(path.join(ROOT, `examples/${which}.stp`), STEP_EXAMPLE.name); const reply = '이 3D 파일이 이미 열려 있습니다.'; say('system', reply, 'view'); await finish(); return { ok: true, action: 'view', reply, rev: shown.rev }; }
    try {
      const spec = JSON.parse(await readFile(path.join(ROOT, `examples/${EXAMPLES[which] ? which : 'milling-7'}.json`), 'utf8')), shown = state.revisions.find((r) => r.rev === state.current);
      if (shown && isDeepStrictEqual(shown.spec, spec)) { const reply = '예제 도면이 이미 열려 있습니다.'; say('system', reply, 'view'); return { ok: true, action: 'view', reply, rev: shown.rev }; } // keeps the approval
      const rev = await build(spec, '예제 도면'), reply = EXAMPLES[which] ?? EXAMPLES['milling-7'];
      say('system', reply, 'design'); return { ok: true, action: 'design', reply, rev };
    } catch (e) { say('system', e.message, 'error'); return { ok: false, action: 'error', reply: e.message }; } finally { await finish(); }
  }

  // A photographed drawing is read while nobody is waiting: that takes a minute or more, the instruction usually comes a little later.
  const earlierPath = (id) => path.join(mediaDir, id, 'read.json');
  const earlierOf = async (id) => { try { return JSON.parse(await readFile(earlierPath(id), 'utf8')); } catch { return null; } };
  function readAhead(entry) {
    const { id, kind, note, at } = entry;
    if (kind !== 'photo' || note.kind !== 'drawing' || looking.size || Date.now() - Date.parse(at) > PHOTO_MS) return; // looking: a newer photo is waiting, and only the newest is ever asked about
    reading.set(id, (async () => {
      try {
        const read = await readTwice(interpret, { note, files: await lookFiles(mediaDir, id), patient: true }, learner?.lessons() ?? []); if (!read) return; // the drawing is read again when it is asked for
        await writeFile(earlierPath(id), JSON.stringify(read));
        entry.ready = read.action === 'question' ? `도면을 미리 읽어 보니 확인할 것이 있습니다. ${read.reply}` : `${read.body ? `속이 빈 부품이라 입체를 쌓아 만들었습니다.${read.compared ? ' 만든 모양을 도면과 견주어 다른 곳을 찾지 못했습니다.' : read.doubt ? ` ${read.doubt}` : ''} 치수는 꼭 확인해 주세요.` : read.rough ? '도면을 두 번 읽어 치수는 서로 같았지만, 외곽선 일부가 사진과 조금 어긋납니다. 꼭 확인해 주세요.' : read.agreed ? '도면을 두 번 읽어 치수가 서로 같은 것을 확인했습니다.' : '도면 치수를 한 번만 읽었습니다. 꼭 확인해 주세요.'} "이 도면 만들어 줘"라고 하시면 바로 만듭니다.`;
        if (!busy) { say('claude', entry.ready, 'photo'); photoAsked = read.action === 'question'; } // the next words may be the answer; if somebody is waiting already, the answer itself says it
      } catch (e) { console.error('read ahead:', e.message); } finally { reading.delete(id); await save(); publish(); }
    })().catch(console.error));
  }

  /** Moves the picture on every screen. The part and its approval stay as they are. */
  async function show(command, reply) {
    const shown = state.revisions.find((r) => r.rev === state.current);
    if (!shown) { reply = '아직 볼 도면이 없습니다. 만들 부품을 먼저 말해 주세요.'; say('claude', reply, 'question'); return { ok: true, action: 'question', reply }; }
    look = { seq: look.seq + 1, command };
    if (['simulate', 'gcode', 'turn_over'].includes(command) || command.startsWith('setup_')) {
      const side = command === 'turn_over' ? 2 : +(/^setup_(\d)$/.exec(command)?.[1] ?? 1); let p, r; const none = () => { reply = '이 부품은 ' + (side === 3 ? '옆면 가공이 없습니다. 1차와 2차로 끝납니다.' : side + '차 가공이 없습니다.'); say('claude', reply, 'question'); look = { seq: look.seq + 1, command: null }; return { ok: true, action: 'question', reply }; };
      if (side > 2 && !shown.spec.solids) return none(); if (!shown.spec.solids) { p = program(shown, side); const q = readProgram(p.gcode); r = { lines: q.lines.length - 1, seconds: q.seconds }; } else if (planner.planned(revDir(shown.rev)) === 'ready') { if (side > 2 && !planner.has(revDir(shown.rev), side)) return none(); r = p = await planner.program(revDir(shown.rev), side); } else prepare(shown.rev);
      reply = !p ? '부품 모양에서 공구가 지나갈 길을 계산하는 중입니다. 큰 부품은 1~2분 걸립니다. 끝나면 가공이 바로 시작됩니다.' : `${side > 2 ? `부품을 세워 물리고 옆면을 깎습니다. ${side}차 가공입니다.` : side === 2 ? '부품을 뒤집어 바닥을 깎습니다.' : `가상 가공을 시작합니다.${p.sides?.length > 2 ? ` 모두 ${p.sides.length}번 물려 깎습니다. 1차는` : ''}`} G코드 ${r.lines}줄, 공구 ${p.tools.length}개, 기계 시간으로 약 ${spell(r.seconds)}입니다.${p.rest ? ` ${p.rest}는 모두 끝내도 깎지 못하고 남습니다.` : ''}`;
    }
    say('claude', reply, 'view'); return { ok: true, action: 'view', reply };
  }

  /** Keeps what somebody said about the work, with the part on the screen. */
  function keep(text, kind, media = null) {
    const r = state.revisions.find((v) => v.rev === state.current); state.notes.push({ id: `n${Date.now().toString(36)}${(state.notes.length % 1000).toString(36)}`, at: new Date().toISOString(), text: text.slice(0, 4000), kind, rev: r?.rev ?? null, part: r?.spec.name ?? null, media }); state.notes = state.notes.slice(-2000);
  }
  async function changeNotes({ id, text, remove }) {
    if (typeof remove === 'string') { const n = state.notes.length; state.notes = state.notes.filter((v) => v.id !== remove); if (state.notes.length === n) return [404, { error: '없는 기록입니다' }]; }
    else {
      const t = typeof text === 'string' ? text.trim() : ''; if (!t || t.length > 4000) return [400, { error: '내용이 비었거나 너무 깁니다' }];
      if (id === undefined) keep(t, 'typed'); else { const n = state.notes.find((v) => v.id === id); if (!n) return [404, { error: '없는 기록입니다' }]; n.text = t; }
    }
    await save(); publish(); return [200, { ok: true }];
  }
  let noting = 0; // until then the next words are the remark itself
  function noted(text) {
    const waiting = Date.now() < noting; noting = 0; let t = noteOf(text), reply; if (waiting && !t) { if (/^\s*(?:취소|아니야?|됐어)/.test(text)) reply = '기록을 취소했습니다.'; else t = text; }
    if (t === null && !reply) return null; const media = state.media.at(-1), fresh = media && Date.now() - Date.parse(media.at) < 10 * 60_000 ? media.id : null;
    if (t === '') { noting = Date.now() + 60_000; reply = '말씀하세요. 다음 말을 그대로 기록합니다.'; } else if (!reply) { t = mend(t); keep(t, 'spoken', fresh); reply = `노하우로 기록했습니다. ${t}`; }
    say('operator', text); say('claude', reply, 'note'); return { ok: true, action: 'note', reply };
  }

  let photoAsked = false; // the last answer was a question about the photo: the reply to it ("7이요") needs the picture too
  async function command(text) {
    const kept = noted(text); if (kept) { await finish(); return kept; }
    if (HOUSING.test(text.replace(/[\s.,!?~"']/g, ''))) { say('operator', text); return await example('housing-296'); }
    if (STEP_WORDS.test(text.replace(/[\s.,!?~"']/g, ''))) { say('operator', text); return await example(STEP_EXAMPLE.id); }
    const plain = quick(text); if (plain) { say('operator', text); try { return await show(plain.view, plain.reply); } catch (e) { say('system', e.message, 'error'); return { ok: false, action: 'error', reply: e.message }; } finally { await finish(); } }
    if (looking.size && (onlyMake(text) || /사진|영상|찍은|찍었|촬영/.test(text))) { busy = '방금 찍은 사진을 먼저 보는 중'; publish(); await queue; } // otherwise the photo before it would be used
    const recent = state.log.slice(-4).map(({ who, text }) => ({ who, text })), asIs = state.revisions.find((r) => r.rev === state.current)?.spec.step; if (asIs) recent.unshift({ who: 'system', text: '화면의 부품은 원본 3D 파일이라 치수를 고칠 수 없다. 고치라는 지시에는 action question으로 그 사실을 알린다. 새 부품은 만들 수 있다.' }); // so a short answer to a question makes sense
    busy = '클로드가 지시를 해석하는 중'; say('operator', text); publish();
    try {
      const shown = state.revisions.find((r) => r.rev === state.current), current = asIs ? null : shown?.spec ?? null;
      const last = state.media.findLast((m) => m.note), fresh = last && Date.now() - Date.parse(last.at) < PHOTO_MS;
      const photo = fresh ? { note: last.speech ? { ...last.note, speech: last.speech } : last.note, files: photoAsked || ABOUT_PHOTO.test(text) ? await lookFiles(mediaDir, last.id) : [] } : null;
      const only = Boolean(photo?.files.length) && onlyMake(text); if (only && reading.has(last.id)) { busy = photo.note?.body ? '속이 빈 부품이라 오래 걸립니다. 도면을 읽는 중' : '도면의 치수를 읽는 중'; publish(); await reading.get(last.id); }
      if (photo?.files.length) photo.earlier = await earlierOf(last.id);
      const before = photo?.earlier; let answer = only && (before?.agreed || !before?.told) ? before : null; // told: answers given after the last reading, which it does not contain yet
      if (!answer && photo?.files.length && last.note.kind === 'drawing' && !before?.agreed) { // until two readings have agreed, no part is made from one alone
        busy = photo.note?.body ? '속이 빈 부품이라 오래 걸립니다. 도면을 읽는 중' : '도면의 치수를 두 번 읽는 중'; publish(); answer = await readTwice(interpret, photo, learner?.lessons() ?? [], only ? {} : { text, current, recent }); if (!answer) throw new Error('도면을 읽지 못했습니다. 도면이 화면에 꽉 차게 가까이에서 다시 찍어 주세요.');
        const told = [...(before?.told ?? []), ...(photoAsked && !only ? [text] : [])], made = answer.action === 'design' || answer.action === 'question';
        if (made && (only || (before && photoAsked))) await writeFile(earlierPath(last.id), JSON.stringify({ ...(only || answer.action === 'question' ? answer : before), ...(told.length && { told }) })); // a part made from an answer may hold other wishes too: it does not become the reading of the drawing
      }
      answer ??= await interpret(text, current, recent, photo, learner?.lessons() ?? [], undefined, wantsNotes(text) ? state.notes.slice(-60) : []); photoAsked = Boolean(photo?.files.length) && answer.action === 'question';
      if (answer.action === 'view' && answer.view === 'example') return await example();
      if (answer.action === 'view' && VIEWS.includes(answer.view)) return await show(answer.view, answer.reply);
      if (answer.action !== 'design') { say('claude', answer.reply, answer.action); return { ok: true, action: answer.action, reply: answer.reply }; }
      const problems = validateSpec(answer.spec);
      if (problems.length) {
        const reply = `만들 수 없는 치수입니다. ${problems.slice(0, 3).join(', ')}`;
        say('system', reply, 'error'); return { ok: false, action: 'invalid', reply };
      }
      const alone = !recent.some((m, i) => i === recent.length - 1 && m.who === 'claude' && /\?\s*$/.test(m.text)); // an answer to a question means nothing without the question
      const rev = await build(answer.spec, text, alone ? { current, photo: photo?.files.length ? last.id : null } : null);
      say('claude', answer.reply, 'design');
      return { ok: true, action: 'design', reply: answer.reply, rev };
    } catch (e) {
      say('system', e.message, 'error'); return { ok: false, action: 'error', reply: e.message };
    } finally { await finish(); }
  }

  // Photos are looked at one after another, beside the voice commands: a photo never blocks an instruction.
  async function addMedia({ id, kind, at }) {
    if (typeof id !== 'string' || !MEDIA_PATH.test(`/api/media/${id}/look-1.jpg`) || !['photo', 'video'].includes(kind) || !Number.isFinite(Date.parse(at))) return [400, { error: '잘못된 요청입니다' }];
    if (looking.has(id) || state.media.some((m) => m.id === id && m.note)) return [200, { ok: true, known: true }];
    const original = await hasOriginal(mediaDir, id, kind), files = await lookFiles(mediaDir, id); if (!original || !files.length) return [409, { error: '사진이 아직 다 오지 않았습니다' }];
    const entry = { id, kind, at: new Date(at).toISOString(), original, looks: files.length, note: null, error: null };
    state.media = [...state.media.filter((m) => m.id !== id), entry].slice(-200); looking.add(id); await save(); publish();
    queue = queue.then(async () => {
      try { entry.note = await examine(files, { kind, original: path.join(mediaDir, id, original) }); entry.looks = (await lookFiles(mediaDir, id)).length; say('claude', `${kind === 'video' ? '영상' : '사진'}을 봤습니다. ${entry.note.summary}`, 'photo'); }
      catch (e) { entry.error = e.message; say('system', `사진을 보지 못했습니다. ${e.message}`, 'error'); }
      looking.delete(id); if (entry.note) readAhead(entry); await save(); publish();
    }).catch(console.error);
    return [200, { ok: true }];
  }

  for (const m of state.media.filter((v) => !v.note && !v.error)) addMedia(m).catch(console.error); // the server stopped while looking at these

  /** What was said in a video, written down by the tablet. text null: it could not be. */
  async function addSpeech(id, { text }) {
    const m = state.media.find((v) => v.id === id && v.kind === 'video'); if (!m) return [404, { error: '없는 영상입니다' }]; if (m.speech !== undefined) return [200, { ok: true, known: true }];
    if (text !== null && typeof text !== 'string') return [400, { error: '잘못된 요청입니다' }];
    m.speech = text === null ? null : mend(text.trim()).slice(0, 4000); if (m.speech) { keep(m.speech, 'video', id); say('claude', `영상 속 말을 노하우에 적었습니다. ${m.speech.slice(0, 80)}${m.speech.length > 80 ? '…' : ''}`, 'note'); }
    await save(); publish(); return [200, { ok: true }];
  }

  async function approve(rev) {
    if (rev !== state.current || !state.revisions.length) return [409, { error: '화면의 도면이 최신이 아닙니다. 다시 확인해 주세요.' }];
    const sha256 = createHash('sha256').update(await readFile(path.join(revDir(rev), 'part.step'))).digest('hex');
    state.approved = { rev, at: new Date().toISOString(), sha256 };
    say('operator', `${rev}번 도면을 승인했습니다`, 'approve'); await save(); publish();
    const r = state.revisions.find((v) => v.rev === rev); if (learner && r?.asked && !r.spec.solids) await learner.remember({ id: `r${rev}`, instruction: r.instruction, current: r.asked.current, spec: r.spec, photos: r.asked.photo ? (await lookFiles(mediaDir, r.asked.photo)).slice(0, 4) : [] }).catch(console.error);
    return [200, { ok: true }];
  }

  const json = (res, code, body) => { res.writeHead(code, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  async function sendFile(res, file, extra = {}) {
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', ...extra });
      res.end(body);
    } catch { json(res, 404, { error: 'not found' }); }
  }
  async function body(req) {
    let s = '';
    for await (const c of req) { s += c; if (s.length > 10_000) throw new Error('too large'); }
    const v = JSON.parse(s);
    if (!v || typeof v !== 'object') throw new Error('not an object');
    return v;
  }

  const server = createServer(async (req, res) => {
    // Only this computer and devices joined by "adb reverse" use the name localhost.
    // Another PC arrives through "tailscale serve", which adds the verified account to every request; only the owner's account may pass.
    const host = req.headers.host ?? '', local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
    if (!local && !(remote?.host && remote.login && host === remote.host && req.headers['tailscale-user-login'] === remote.login)) return json(res, 403, { error: 'forbidden' });
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      const upload = MEDIA_PATH.exec(pathname);
      if (req.method === 'PUT' && pathname === '/api/step') return json(res, ...(await receiveStep(req, new URL(req.url, 'http://localhost').searchParams.get('name') ?? '')));
      if (req.method === 'PUT') return upload ? json(res, ...(await receive(mediaDir, upload[1], upload[2], req))) : json(res, 404, { error: 'not found' });
      if (req.method === 'POST') {
        if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return json(res, 415, { error: 'json only' });
        let input;
        try { input = await body(req); } catch { return json(res, 400, { error: '잘못된 요청입니다' }); }
        const spoken = /^\/api\/media\/([A-Za-z0-9][A-Za-z0-9_-]{0,79})\/speech$/.exec(pathname); if (spoken) return json(res, ...(await addSpeech(spoken[1], input)));
        if (pathname === '/api/notes') return json(res, ...(await changeNotes(input)));
        if (pathname === '/api/media') return json(res, ...(await addMedia(input)));
        if (pathname === '/api/learn' && learner) { if (typeof input.on === 'boolean') await learner.turn(input.on); if (typeof input.forget === 'string') await learner.forget(input.forget); return json(res, 200, { ok: true }); }
        if (pathname === '/api/result' && learner) { const r = state.revisions.some((v) => v.rev === input.rev) ? await learner.result(input) : null; return r ? json(res, 200, r) : json(res, 400, { error: '도면 번호나 치수를 다시 확인해 주세요' }); }
        if (busy) return json(res, 409, { error: '앞선 지시를 처리하는 중입니다' });
        if (pathname === '/api/command') {
          used = Date.now();
          const text = typeof input.text === 'string' ? input.text.trim() : '';
          if (!text || text.length > 1000) return json(res, 400, { error: '지시 내용이 비었거나 너무 깁니다' });
          return json(res, 200, await command(text));
        }
        if (pathname === '/api/example') return json(res, 200, await example(input.which));
        if (pathname === '/api/approve') return json(res, ...(await approve(input.rev)));
        if (pathname === '/api/select') {
          if (!state.revisions.some((r) => r.rev === input.rev)) return json(res, 404, { error: '없는 도면입니다' });
          if (state.current !== input.rev) { state.current = input.rev; state.approved = null; await save(); publish(); }
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'not found' });
      }
      if (req.method !== 'GET') return json(res, 405, { error: 'method' });
      if (pathname === '/api/state') return json(res, 200, view());
      if (pathname === '/api/notes') return json(res, 200, state.notes);
      if (pathname === '/notes.txt') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="notes.txt"', 'cache-control': 'no-store' }); return res.end(`\uFEFF${notesText(state.notes)}`); }
      if (pathname === '/api/learn') return learner ? json(res, 200, learner.view()) : json(res, 404, { error: 'not found' });
      if (pathname === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(`data: ${JSON.stringify(view())}\n\n`);
        listeners.add(res); req.on('close', () => listeners.delete(res));
        return;
      }
      if (upload?.[2].startsWith('look')) return sendFile(res, path.join(mediaDir, upload[1], upload[2]));
      const wanted = /^\/(?:api\/program\/(\d{1,6})|parts\/(\d{1,6})\/program)(?:-([2-6]))?(\/stock|\.nc)?$/.exec(pathname);
      if (wanted && (wanted[1] ? wanted[4] !== '.nc' : wanted[4] === '.nc')) {
        const r = state.revisions.find((v) => v.rev === Number(wanted[1] ?? wanted[2])); if (!r) return json(res, 404, { error: '없는 도면입니다' });
        const side = Number(wanted[3] ?? 1), left = wanted[4] === '/stock', none = () => json(res, 404, { error: '이 부품에는 없는 가공입니다' }); if (!r.spec.solids && (side > 2 || left)) return none();
        if (r.spec.solids) { try { await pathsOf(r); } catch (e) { return json(res, 409, { error: e.message }); } if (side > 2 ? !planner.has(revDir(r.rev), side) : left) return none(); if (wanted[1]) { res.writeHead(200, { 'content-type': left ? 'application/octet-stream' : 'application/json; charset=utf-8', 'content-encoding': 'gzip', 'cache-control': 'no-store' }); return res.end(await planner[left ? 'given' : 'packed'](revDir(r.rev), side)); } }
        const p = r.spec.solids ? await planner.program(revDir(r.rev), side) : program(r, side); if (wanted[1]) return json(res, 200, p);
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); return res.end(p.gcode.replace(/\n/g, '\r\n'));
      }
      const part = /^\/parts\/(\d{1,6})\/(part\.stl|part\.step|drawing\.svg)$/.exec(pathname);
      if (part) return sendFile(res, path.join(revDir(Number(part[1])), part[2]));
      const vendor = /^\/three\/(build\/three\.(?:module|core)\.js|examples\/jsm\/(?:controls\/OrbitControls|loaders\/STLLoader|environments\/RoomEnvironment)\.js)$/.exec(pathname);
      if (vendor) return sendFile(res, path.join(ROOT, 'node_modules/three', vendor[1]));
      if (PAGES[pathname]) {
        const html = await readFile(path.join(ROOT, 'public', PAGES[pathname]), 'utf8');
        const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
        return sendFile(res, path.join(ROOT, 'public', PAGES[pathname]), { 'content-security-policy': CSP.replace('IMPORTMAP', createHash('sha256').update(map).digest('base64')) });
      }
      const asset = /^\/((?:tablet|voice|app|live|wake|learn|loopview|notes|gcode|cutsim|floor|callouts|machine(?:-model|-sound)?)\.js|(?:style|machine)\.css|(?:icons|logo)\.svg)$/.exec(pathname);
      if (asset) return sendFile(res, path.join(ROOT, 'public', asset[1]));
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      console.error(e);
      if (!res.headersSent) json(res, 500, { error: '서버 오류' }); else res.end();
    }
  });
  const ping = setInterval(() => { for (const r of listeners) r.write('event: beat\ndata: 1\n\n'); }, 20_000);
  server.on('close', () => { clearInterval(ping); learner?.stop(); });
  if (learning) { learner = await createLearner({ dir: path.join(dataDir, 'learn'), changed: publish, free: async () => { while (busy || looking.size || reading.size || Date.now() - used < 45_000) await new Promise((r) => setTimeout(r, 1000)); } }); learner.forever(); }
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8787);
  let remote = null; // { host, login } written by remote.ps1
  try { remote = JSON.parse((await readFile(path.join(ROOT, 'data/remote.json'), 'utf8')).replace(/^\uFEFF/, '')); } catch (e) { if (e.code !== 'ENOENT') console.error('data/remote.json을 읽지 못해 원격 화면을 끕니다.', e.message); }
  (await createApp({ remote, learning: process.env.LEARN !== 'off' })).listen(port, '127.0.0.1', () => console.log(`SmartGlass Skydive: http://localhost:${port} (태블릿)  http://localhost:${port}/voice (음성)`));
}
