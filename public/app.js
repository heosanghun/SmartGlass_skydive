// The strip under the picture: what the glasses photographed and what Claude read in it. Speech lives in voice.js.
const $ = (id) => document.getElementById(id);
let media = [], at = -1, newest = null;
const picture = (m, n = 1) => `/api/media/${m.id}/look-${n}.jpg`;

function show() {
  const m = media[at]; if (!m) return;
  $('large').src = picture(m); $('when').textContent = `${m.kind === 'video' ? '영상' : '사진'}, ${new Date(m.at).toLocaleString('ko-KR')}`;
  $('summary').textContent = m.note?.summary ?? m.error ?? '클로드가 보는 중입니다';
  $('details').replaceChildren(...(m.note?.details ?? []).map((t) => { const li = document.createElement('li'); li.textContent = t; return li; }));
  $('unclear').textContent = [m.note?.unclear.length ? `읽지 못한 것: ${m.note.unclear.join(' ')}` : '', m.ready].filter(Boolean).join(' ');
  $('older').disabled = at === 0; $('newer').disabled = at === media.length - 1;
}
new EventSource('/events').onmessage = (e) => {
  const first = newest === null, state = JSON.parse(e.data); media = state.media; const last = media.at(-1), key = last ? `${last.id}${last.ready ? 3 : last.note ? 1 : last.error ? 2 : 0}` : '';
  $('photo').hidden = !last; if (last && $('thumb').dataset.id !== last.id) { $('thumb').src = picture(last); $('thumb').dataset.id = last.id; }
  $('photo').classList.toggle('looking', !!last && !last.note && !last.error);
  if (!first && key !== newest && last && !(last.ready && state.busy)) $('answer').textContent = last.ready ? last.ready : last.note ? `${last.note.summary}${last.note.kind === 'drawing' ? ' "이 도면으로 만들어 줘"라고 하시면 3D로 만듭니다.' : ''}` : last.error ?? '글라스 사진이 왔습니다. 클로드가 보는 중입니다.';
  newest = key; if ($('viewer').open) { at = Math.min(at, media.length - 1); show(); }
};
$('learn').onclick = () => { const on = $('learn').getAttribute('aria-pressed') !== 'true'; $('learn').setAttribute('aria-pressed', on); $('learn').textContent = on ? '도면 보기' : '자기개선 보기'; $('screen').src = on ? '/learn' : '/'; };
$('photo').onclick = () => { at = media.length - 1; show(); $('viewer').showModal(); };
$('older').onclick = () => { at--; show(); }; $('newer').onclick = () => { at++; show(); }; $('close').onclick = () => $('viewer').close();
