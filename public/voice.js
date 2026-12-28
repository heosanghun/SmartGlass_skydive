import { afterCall, loudness, unfinished } from '/wake.js';
const $ = (id) => document.getElementById(id);
// In the tablet app "Skydive" is the app itself: it listens through the glasses microphone and answers through the glasses.
const app = window.Skydive ?? null; let turn = 0, current = null, spoken = null;
class AppRecognition { start() { current = this; app.listen(++turn); } stop() { app.stop(); } abort() { app.abort(); } }
window.skydiveEvent = (id, type, value) => {
  if (type === 'spoken') return spoken?.();
  if (type === 'mic') { if ($('mic')) $('mic').textContent = value; return; }
  const r = current; if (!r || id !== turn) return;
  if (type === 'start') r.onstart?.(); else if (type === 'speech') r.onspeechstart?.(); else if (type === 'text') r.onresult?.({ results: [[{ transcript: value }]] }); else if (type === 'error') r.onerror?.({ error: value });
  else if (type === 'end') { current = null; r.onend?.(); }
};
const Recognition = app ? AppRecognition : window.SpeechRecognition ?? window.webkitSpeechRecognition;
const TALK_MS = 60_000; // after an instruction or a bare "클로드", the conversation stays open and needs no name
let listening = null, sending = false, speaking = false, always = false, openUntil = 0, retry = 0, lock = null, touched = 0, begun = ''; // begun: the first half of a sentence cut at a pause
let sound = localStorage.getItem('sound') !== 'off', free = localStorage.getItem('free') === 'on'; // free: no name needed at all

function speak(text) {
  return new Promise((done) => {
    if (!(app || window.speechSynthesis) || !sound) return done();
    if (!app) speechSynthesis.cancel();
    const finish = () => { clearTimeout(timer); speaking = false; spoken = null; done(); };
    const timer = setTimeout(finish, 3000 + text.length * 250); // some phones never report the end
    speaking = true; if (app) { spoken = finish; app.speak(text); return; }
    const u = new SpeechSynthesisUtterance(text); u.lang = 'ko-KR'; u.onend = u.onerror = finish; speechSynthesis.speak(u);
  });
}
async function setLoudness(text, change) {
  $('heard').textContent = text;
  if (change === 'on' || change === 'off') { sound = change === 'on'; localStorage.setItem('sound', change); showSound(); $('answer').textContent = sound ? '답변 소리를 켰습니다.' : '답변 소리를 껐습니다.'; }
  else { const percent = app.louder(change === 'up'); $('answer').textContent = `답변 소리를 ${change === 'up' ? '키웠' : '줄였'}습니다. ${percent}퍼센트입니다.`; }
  sending = true; await speak($('answer').textContent); sending = false; openUntil = Date.now() + TALK_MS; hint();
}
async function send(text) {
  if (sending || !text) return;
  const change = app?.louder && loudness(text); if (change) return setLoudness(text, change);
  sending = true; $('talk').disabled = true; $('heard').textContent = text; $('answer').textContent = '클로드가 작업하는 중';
  try {
    const res = await fetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    const out = await res.json();
    $('answer').textContent = out.reply ?? out.error;
  } catch { $('answer').textContent = '노트북에 연결되지 않았습니다. 다시 말해 주세요.'; }
  await speak($('answer').textContent); // do not listen to our own voice
  sending = false; $('talk').disabled = false;
  openUntil = Date.now() + TALK_MS; hint();
}

function hint() {
  $('mode').hidden = !always; if (!always) return;
  const left = Math.ceil((openUntil - Date.now()) / 1000);
  $('mode').textContent = sending ? '잠시만 기다려 주세요' : free ? '듣고 있습니다. 바로 말씀하세요' : left > 0 ? `듣고 있습니다. 이름 없이 바로 말씀하세요 (${left}초)` : '듣고 있습니다. "클로드"로 시작해 주세요';
  $('mode').className = !sending && (free || left > 0) ? 'open' : '';
}
const label = () => {
  $('talk').setAttribute('aria-pressed', !!listening && !always); $('talk').hidden = always;
  $('talk').textContent = listening ? '듣는 중, 누르면 끝' : '눌러서 말하기';
  $('free').setAttribute('aria-pressed', free); $('free').textContent = free ? '이름 부르기: 필요 없음' : '이름 부르기: 필요함'; hint();
  $('always').setAttribute('aria-pressed', always); $('always').textContent = always ? '계속 듣는 중, 누르면 끝' : '계속 듣기 켜기';
};
function listen() {
  if (listening) return;
  touched = Date.now();
  const r = listening = new Recognition(), open = always, before = begun; begun = ''; let text = '', error = '', ended = false;
  if (before) setTimeout(() => { if (listening === r && !text) r.abort(); }, 2500); // nothing followed: take what was said
  r.finish = () => { ended = true; r.stop(); };
  r.lang = 'ko-KR'; r.interimResults = true;
  r.onstart = r.onspeechstart = () => { touched = Date.now(); };
  r.onresult = (e) => { retry = 0; touched = Date.now(); text = [...e.results].map((x) => x[0].transcript).join(''); $('heard').textContent = `${before} ${text}`.trim(); };
  r.onerror = (e) => { error = e.error; };
  r.onend = async () => {
    if (listening !== r) return; // the watchdog already replaced this one
    listening = null; label();
    text = text.trim(); const more = !!text; if (before) { text = `${before} ${text}`.trim(); if (error === 'aborted' || error === 'no-speech') error = ''; }
    if (error === 'not-allowed' || error === 'service-not-allowed') { setAlways(false); $('answer').textContent = '마이크 사용을 허용해 주세요.'; return; }
    if (open && !always) return; // switched off mid-sentence: drop what was overheard
    if (more && !ended && unfinished(text)) { begun = text; $('heard').textContent = `${text} …`; return listen(); }
    if (!always) {
      if (text) return send(text);
      if (error !== 'aborted') $('answer').textContent = { network: '음성 인식에 인터넷이 필요합니다.' }[error] ?? '말소리가 들리지 않았습니다.';
      return;
    }
    if (text) {
      const called = afterCall(text), command = called || (called === null && (free || Date.now() < openUntil) ? text : called);
      if (command) { openUntil = 0; await send(command); }
      else if (command === '') { $('heard').textContent = '클로드'; $('answer').textContent = '네, 말씀하세요.'; await speak('네'); openUntil = Date.now() + TALK_MS; }
      else $('answer').textContent = '지시로 쓰지 않았습니다. "클로드"를 붙여 다시 말해 주세요.';
    } else if (error && error !== 'no-speech') { retry++; if (error === 'network') $('answer').textContent = '음성 인식에 인터넷이 필요합니다. 다시 시도하는 중'; }
    setTimeout(resume, Math.min(150 * 2 ** retry, 10_000));
  };
  try { r.start(); } catch { listening = null; }
  label();
}
const resume = () => { if (always && !sending && !speaking) listen(); };
// Phones sometimes drop a recognition session without telling us: start again when nothing has happened for a while.
setInterval(() => {
  hint(); if (!always || sending || speaking) return;
  if (!listening) { if (Date.now() - touched > 12_000) listen(); } else if (Date.now() - touched > 20_000) { const old = listening; listening = null; try { old.abort(); } catch { /* already gone */ } listen(); }
}, 1000);
async function setAlways(on) {
  always = on; retry = 0; openUntil = 0;
  if (on) {
    $('heard').textContent = ''; $('answer').textContent = '예: 클로드, 구멍을 8파이로 바꿔줘';
    try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; }
    if (always) listen(); else lock?.release();
  } else { begun = ''; listening?.abort(); lock?.release(); lock = null; }
  label();
}
if (!Recognition) { $('talk').disabled = $('always').disabled = true; $('answer').textContent = '이 브라우저는 음성 인식을 지원하지 않습니다. 크롬으로 열거나 글로 지시해 주세요.'; }
$('talk').onclick = () => {
  if (listening) return listening.finish();
  app?.hush(); window.speechSynthesis?.cancel(); $('heard').textContent = ''; $('answer').textContent = ''; listen();
};
$('always').onclick = () => { $('answer').textContent = ''; if (app) localStorage.setItem('always', always ? 'off' : 'on'); setAlways(!always); };
// Chrome cannot listen in the background: say so by switching off when the page is hidden.
document.addEventListener('visibilitychange', () => { if (app) return setAlways(!document.hidden && localStorage.getItem('always') !== 'off'); if (document.hidden && always) { setAlways(false); $('answer').textContent = '화면을 벗어나 듣기를 멈췄습니다.'; } });
const showSound = () => { $('sound').setAttribute('aria-pressed', sound); $('sound').textContent = sound ? '답변 소리 켜짐' : '답변 소리 꺼짐'; };
$('free').onclick = () => { free = !free; localStorage.setItem('free', free ? 'on' : 'off'); label(); };
$('sound').onclick = () => { sound = !sound; localStorage.setItem('sound', sound ? 'on' : 'off'); if (!sound) { app?.hush(); window.speechSynthesis?.cancel(); } showSound(); };
$('form').onsubmit = (e) => { e.preventDefault(); const t = $('text').value.trim(); $('text').value = ''; send(t); };
showSound(); label(); if (app && localStorage.getItem('always') !== 'off') setAlways(true); // the app listens from the start
