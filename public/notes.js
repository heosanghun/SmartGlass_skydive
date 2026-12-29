// The remarks people have recorded: read, correct, remove.
import { live } from '/live.js';
const $ = (id) => document.getElementById(id), el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined && text !== null) e.textContent = text; if (cls) e.className = cls; return e; };
const FROM = { spoken: '말로 기록', typed: '글로 기록', video: '영상 속 말' }; let notes = [], count = -1, editing = null;
const post = async (body) => { const r = await fetch('/api/notes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null); if (!r?.ok) { $('count').textContent = (await r?.json().catch(() => null))?.error ?? '노트북에 연결되지 않았습니다. 다시 눌러 주세요.'; return false; } return true; };
const button = (text, run, cls = 'quiet') => { const b = el('button', text, cls); b.type = 'button'; b.onclick = () => run(b); return b; };

function card(n) {
  const li = el('li'), body = el('div'), keys = el('div', null, 'rowed');
  if (n.media) { const i = el('img'); i.src = `/api/media/${n.media}/look-1.jpg`; i.alt = '기록할 때 글라스로 찍은 장면'; i.loading = 'lazy'; i.onerror = () => i.remove(); li.append(i); }
  if (editing === n.id) { const t = el('textarea', n.text); t.value = n.text; t.rows = 3; t.setAttribute('aria-label', '기록 고치기'); body.append(t); keys.append(button('저장', async () => { if (await post({ id: n.id, text: t.value })) { editing = null; load(); } }, 'go'), button('그만두기', () => { editing = null; draw(); })); }
  else { body.append(el('p', n.text)); keys.append(button('고치기', () => { editing = n.id; draw(); $('list').querySelector('textarea').focus(); }), button('지우기', async (b) => { if (b.dataset.sure) { if (await post({ remove: n.id })) load(); } else { b.dataset.sure = 'yes'; b.textContent = '정말 지우기'; b.classList.add('bad'); setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = '지우기'; b.classList.remove('bad'); } }, 4000); } })); }
  body.append(el('p', [new Date(n.at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }), FROM[n.kind], n.part && `${n.part} (${n.rev}번 도면)`].filter(Boolean).join(', '), 'note')); li.append(body, keys); return li;
}
function draw() {
  const words = $('find').value.trim().toLowerCase().split(/\s+/).filter(Boolean), hits = notes.filter((n) => words.every((w) => `${n.text} ${n.part ?? ''}`.toLowerCase().includes(w))).reverse();
  $('count').textContent = !notes.length ? '아직 기록이 없습니다.' : words.length ? `${notes.length}개 가운데 ${hits.length}개` : `${notes.length}개`; $('list').replaceChildren(...hits.map(card));
}
async function load() { const r = await fetch('/api/notes').catch(() => null); if (r?.ok) { notes = await r.json(); if (!editing) draw(); } }
$('add').onsubmit = async (e) => { e.preventDefault(); const t = $('text').value.trim(); if (t && (await post({ text: t }))) { $('text').value = ''; load(); } };
$('find').oninput = draw; $('save').hidden = window.parent !== window; // the tablet app saves only programs
live((s) => { if (s.notes !== count) { count = s.notes; load(); } });
