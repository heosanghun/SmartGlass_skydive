// Shows what the learning loop is doing, what it has kept and why.
const $ = (id) => document.getElementById(id), el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined && text !== null) e.textContent = text; if (cls) e.className = cls; return e; };
const points = (v) => (v === null || v === undefined ? '-' : `${Math.round(v * 100)}점`), STATUS = { start: '시작', kept: '채택', dropped: '버림', undone: '되돌림', stopped: '중단', trying: '시험 중' }, KIND = { inside: '안쪽', outside: '바깥', depth: '깊이', position: '위치' };
const post = async (path, body) => (await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const row = (...cells) => { const tr = el('tr'); for (const c of cells) { const td = el('td'); if (c instanceof Node) td.append(c); else td.textContent = c; tr.append(td); } return tr; };

function chart(v) {
  const kept = v.variants.filter((g) => ['kept', 'undone'].includes(g.status) && g.was), rows = []; if (kept.length) rows.push({ id: '처음', train: kept[0].was.train, locked: kept[0].was.locked }); for (const g of kept) rows.push({ id: g.id, train: g.train, locked: g.locked });
  if (!rows.length) { $('chart').replaceChildren(el('p', '아직 채택된 세대가 없습니다. 첫 교훈이 채택되면 여기에 그려집니다.', 'note')); return; }
  const W = 900, H = 260, l = 44, r = 120, t = 16, b = 30, all = rows.flatMap((d) => [d.train, d.locked]), lo = Math.max(0, Math.floor((Math.min(...all) - 0.05) * 10) / 10), x = (i) => l + (rows.length > 1 ? (i * (W - l - r)) / (rows.length - 1) : 0), y = (s) => t + ((1 - s) / (1 - lo)) * (H - t - b);
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), put = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, q] of Object.entries(attrs)) e.setAttribute(k, q); if (text) e.textContent = text; svg.append(e); return e; };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `세대별 점수. 마지막 세대: 연습 ${points(rows.at(-1).train)}, 처음 보는 문제 ${points(rows.at(-1).locked)}`);
  for (let s = lo; s <= 1.001; s += (1 - lo) / 4) { put('path', { d: `M${l} ${y(s)}H${W - r}`, class: 'grid' }); put('text', { x: l - 8, y: y(s) + 4, 'text-anchor': 'end' }, Math.round(s * 100)); }
  const every = Math.ceil(rows.length / 10); rows.forEach((d, i) => { if (i % every === 0 || i === rows.length - 1) put('text', { x: x(i), y: H - 8, 'text-anchor': 'middle' }, d.id); });
  const ends = [['train', '연습', 'one'], ['locked', '처음 보는 문제', 'two']].map(([k, name, cls]) => { put('path', { d: rows.map((d, i) => `${i ? 'L' : 'M'}${x(i)} ${y(d[k])}`).join(''), class: `line ${cls}` }); rows.forEach((d, i) => put('circle', { cx: x(i), cy: y(d[k]), r: 5, class: `dot ${cls}` })); return { name, at: y(rows.at(-1)[k]), score: rows.at(-1)[k] }; }).sort((a, q) => a.at - q.at);
  if (ends[1].at - ends[0].at < 18) { const m = (ends[0].at + ends[1].at) / 2; ends[0].at = m - 9; ends[1].at = m + 9; } for (const e of ends) put('text', { x: x(rows.length - 1) + 14, y: e.at + 4, class: 'name' }, `${e.name} ${Math.round(e.score * 100)}`);
  const cross = put('path', { class: 'cross', visibility: 'hidden' }), tip = el('div', null, 'tip'); tip.hidden = true;
  svg.onpointermove = (e) => { const box = svg.getBoundingClientRect(), px = ((e.clientX - box.left) / box.width) * W, i = rows.length > 1 ? Math.max(0, Math.min(rows.length - 1, Math.round(((px - l) / (W - l - r)) * (rows.length - 1)))) : 0, d = rows[i]; cross.setAttribute('d', `M${x(i)} ${t}V${H - b}`); cross.setAttribute('visibility', 'visible'); tip.hidden = false; tip.textContent = `${d.id}: 연습 ${points(d.train)}, 처음 보는 문제 ${points(d.locked)}`; tip.style.left = `${(x(i) / W) * 100}%`; };
  svg.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  const key = el('p', null, 'key'); key.append(el('span', '연습문제', 'one'), el('span', '처음 보는 문제(학습에 쓰지 않음)', 'two')); $('chart').replaceChildren(key, svg, tip);
}
function show(v) {
  $('doing').textContent = v.doing ?? (v.on ? v.resting ?? '다음 세대를 기다리는 중' : '학습이 꺼져 있습니다'); $('doing').className = v.doing ? 'busy' : ''; $('on').setAttribute('aria-pressed', v.on); $('on').querySelector('span').textContent = v.on ? '학습 켜짐, 누르면 멈춤' : '학습 켜기';
  $('facts').replaceChildren(...[['음성 연습', points(v.skill.speech)], ['도면 연습', points(v.skill.drawing)], ['처음 보는 문제', points(v.skill.locked)], ['지금 세대', v.active], ['오늘 쓴 횟수', `${v.used} / ${v.cap}`]].map(([k, q]) => { const d = el('div'); d.append(el('span', k), el('strong', q)); return d; }));
  $('lessons').replaceChildren(...v.lessons.map((l) => { const li = el('li', `${l.text} `), b = el('button', '지우기'); b.onclick = async () => { b.disabled = true; await post('/api/learn', { forget: l.id }); load(); }; li.append(b); return li; })); if (!v.lessons.length) $('lessons').replaceChildren(el('li', '아직 없습니다', 'note'));
  $('cases').replaceChildren(...v.cases.map((c) => { const d = el('div', c.text ?? '학습에 쓰지 않는 잠금 문제'); d.append(el('span', [c.kind === 'drawing' ? '도면' : '음성', c.own ? '확인받은 작업' : `${c.level}단계`, ...c.notes].join(', '), 'note')); return row(d, points(c.score)); }));
  $('variants').replaceChildren(...[...v.variants].reverse().slice(0, 30).map((g) => { const d = el('div', g.why); if (g.cause) d.append(el('span', `까닭: ${g.cause}`, 'note')); for (const c of g.changes ?? []) d.append(el('span', `${{ add: '더함', edit: '고침', remove: '뺌' }[c.op]}: ${c.text || c.id}`, 'note')); return row(g.id, g.parent ?? '-', STATUS[g.status] ?? g.status, d); }));
  $('faults').textContent = `새 부품 ${v.checked}개를 만들어 가상으로 깎아 봤습니다. ${v.faults.length ? `결함: ${v.faults.map((f) => f.notes[0]).join(' / ')}. 프로그램 수정이 필요합니다.` : '충돌이나 잘못 깎인 곳이 없습니다.'}`;
  $('advice').replaceChildren(...v.advice.map((a) => el('li', a))); $('results').hidden = !v.results.length; $('results').tBodies[0].replaceChildren(...v.results.map((r) => row(`${r.rev}번`, KIND[r.kind], r.nominal, r.measured, r.off > 0 ? `+${r.off}` : r.off, r.ok ? '합격' : '벗어남'))); chart(v);
}
let last = ''; const load = async () => { try { const t = await (await fetch('/api/learn')).text(); if (t !== last) { last = t; show(JSON.parse(t)); } } catch { $('doing').textContent = '노트북에 연결되지 않았습니다'; } };
$('on').onclick = async () => { await post('/api/learn', { on: $('on').getAttribute('aria-pressed') !== 'true' }); load(); };
$('result').onsubmit = async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)), r = await post('/api/result', { ...f, rev: Number(f.rev) }); $('said').textContent = r.error ?? (r.ok ? `기록했습니다. 차이 ${r.off}mm, 합격입니다.` : `기록했습니다. 차이 ${r.off}mm, 허용 오차를 벗어났습니다.`); $('said').className = r.error || !r.ok ? 'error' : ''; load(); };
load(); setInterval(load, 4000);
