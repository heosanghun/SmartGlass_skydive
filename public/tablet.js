import { MachineSound } from '/machine-sound.js';
import * as THREE from 'three';
import { OrbitControls } from '/three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from '/three/examples/jsm/loaders/STLLoader.js';
import { RoomEnvironment } from '/three/examples/jsm/environments/RoomEnvironment.js';
import { Callouts, features } from '/callouts.js';
import { live } from '/live.js';

const $ = (id) => document.getElementById(id);
const METAL = { AL6061: [0xdfe4e8, 0.95, 0.36], AL7075: [0xd3d9de, 0.95, 0.38], S45C: [0xb4bbc1, 0.95, 0.4], SUS304: [0xdadad6, 0.95, 0.3], BRASS: [0xe6bf5c, 0.95, 0.34], POM: [0xf2f1ea, 0, 0.5] };
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.92;
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
$('stage').prepend(renderer.domElement);
renderer.domElement.setAttribute('role', 'img');
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentRotation.set(Math.PI / 2, 0, 0); scene.environmentIntensity = 0.7;
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20000);
camera.up.set(0, 0, 1);
const key = new THREE.DirectionalLight(0xffffff, 0.9);
camera.add(key); key.position.set(1.4, 1.2, 0.6); scene.add(camera);
const controls = new OrbitControls(camera, renderer.domElement);
let free = { left: 0, top: 0, right: 1, bottom: 1 };
const at = new THREE.Vector3(), project = ([x, y, z]) => { at.set(x, y, z - tall / 2).project(camera); const { clientWidth: w, clientHeight: h } = $('stage'); return [((at.x + 1) / 2) * w, ((1 - at.y) / 2) * h]; };
const callouts = new Callouts($('lines'), $('labels'), (i) => point(i));
const draw = () => { renderer.render(scene, camera); if (group) callouts.draw(camera.position, project, free); };
// The bench: a 10 mm grid that fades out, and the shade under the part.
const bench = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { size: { value: 1 }, halfs: { value: new THREE.Vector2(1, 1) }, disc: { value: 0 } },
  vertexShader: 'uniform float size; varying vec2 p; void main() { p = position.xy * size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy * size, 0.0, 1.0); }',
  fragmentShader: `uniform float size, disc; uniform vec2 halfs; varying vec2 p;
    float rule(float step) { vec2 g = abs(fract(p / step - 0.5) - 0.5) * step / fwidth(p); return 1.0 - min(min(g.x, g.y), 1.0); }
    void main() { float r = length(p) / size * 2.0, fade = 1.0 - smoothstep(0.25, 1.0, r), line = (rule(10.0) * 0.10 + rule(50.0) * 0.14) * fade;
      vec2 q = abs(p) - halfs; float d = mix(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0), length(p) - halfs.x, disc), shade = 0.62 * exp(-max(d, 0.0) / (size * 0.022));
      gl_FragColor = vec4(vec3(line / max(line + shade, 0.001)), line + shade); }` })); bench.renderOrder = -1;
controls.addEventListener('change', draw);

let group = null, size = 100, tall = 0, placed = false, shown = 0, state = null, wants = 0, looked = null;
function resize() {
  const { clientWidth: w, clientHeight: h } = $('stage');
  const was = group && away(1), s = $('stage').getBoundingClientRect(), r = $('free').getBoundingClientRect(); free = { left: r.left - s.left, right: r.right - s.left, top: r.top - s.top, bottom: r.bottom - s.top - 64 };
  const cx = (free.left + free.right) / 2, cy = (free.top + free.bottom) / 2, css = $('stage').style; css.setProperty('--cx', `${cx}px`); css.setProperty('--cy', `${cy}px`); css.setProperty('--fl', `${free.left}px`); css.setProperty('--ft', `${free.top}px`); css.setProperty('--fw', `${r.width}px`); css.setProperty('--fh', `${r.height}px`);
  renderer.setSize(w, h); camera.aspect = w / h; camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h); if (group && !placed) fit(); else { if (group) zoom(away(1) / was); draw(); } // the part stands in the middle of what the panels leave free
}
new ResizeObserver(resize).observe($('stage')); new ResizeObserver(resize).observe($('free'));
const away = (k) => (size * $('stage').clientHeight * k) / (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(120, Math.min(free.right - free.left, (free.bottom - free.top) * 1.05))); // how far to stand for the part to fill that space
function fit() {
  if (!group) return;
  const d = away(1.2);
  controls.target.set(0, 0, 0); camera.position.set(0.5, -0.76, 0.66).setLength(d); placed = true; controls.update(); draw();
}
const SIDES = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, -0.001, 1], bottom: [0, -0.001, -1] };
function from(side) {
  if (!group) return;
  const d = away(1.25);
  controls.target.set(0, 0, 0); camera.position.set(...SIDES[side].map((v) => v * d)); controls.update(); draw();
}
function zoom(k) { camera.position.sub(controls.target).multiplyScalar(k).add(controls.target); controls.update(); draw(); }
function spin(on) {
  controls.autoRotate = on; controls.autoRotateSpeed = 4; $('spin').setAttribute('aria-pressed', on);
  renderer.setAnimationLoop(on ? (() => { let last = performance.now(); return (t) => { controls.update(Math.max(0, t - last) / 1000); last = t; }; })() : null);
}
function look(command) {
  if (command.startsWith('sound_')) { if (command === 'sound_up' || command === 'sound_down') new MachineSound().change(command === 'sound_up' ? 1 : -1); return; } // heard the next time the machine runs
  if (command === 'learn' || command === 'notes') return location.assign(`/${command}`);
  if (command === 'turn_over' || command.startsWith('setup_')) return location.assign(`/machine#${command === 'turn_over' ? 2 : command.at(-1)}`);
  if (['simulate', 'gcode', 'resume', 'restart', 'finish'].includes(command)) return location.assign('/machine');
  if (command === 'drawing') { spin(false); return mode(true); }
  mode(false);
  if (command === 'zoom_in') return zoom(0.7);
  if (command === 'zoom_out') return zoom(1.4);
  if (command === 'model') return;
  spin(command === 'spin');
  if (command === 'iso') fit(); else if (SIDES[command]) from(command);
}
function clear() {
  if (!group) return;
  scene.remove(bench); group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
  scene.remove(group); group = null;
}

async function load(r) {
  wants = r.rev;
  try {
    const [geometry, svg] = await Promise.all([
      new STLLoader().loadAsync(`/parts/${r.rev}/part.stl`),
      fetch(`/parts/${r.rev}/drawing.svg`).then((x) => { if (!x.ok) throw new Error('drawing'); return x.text(); }),
    ]);
    if (wants !== r.rev) return geometry.dispose(); // a newer drawing arrived meanwhile
    clear();
    geometry.translate(0, 0, -r.report.size[2] / 2);
    group = new THREE.Group();
    group.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: METAL[r.spec.material][0], metalness: METAL[r.spec.material][1], roughness: METAL[r.spec.material][2], polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), new THREE.LineBasicMaterial({ color: 0x0b0e11 }));
    lines.visible = $('edges').getAttribute('aria-pressed') === 'true'; lines.name = 'edges'; group.add(lines);
    scene.add(group); size = Math.hypot(...r.report.size); tall = r.report.size[2]; shown = r.rev;
    bench.position.z = -tall / 2 - 0.05; Object.assign(bench.material.uniforms.size, { value: size * 6 }); bench.material.uniforms.halfs.value.set(r.report.size[0] / 2, r.report.size[1] / 2); bench.material.uniforms.disc.value = r.spec.base.shape === 'cylinder' ? 1 : 0; scene.add(bench); callouts.set(r.spec, r.report.size);
    $('drawing').replaceChildren(document.importNode(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, true));
    renderer.domElement.setAttribute('aria-label', `${r.spec.name} 3D 모델, ${r.report.size.join(' x ')} mm`);
    fit(); status();
  } catch { shown = 0; tell('error', '도면을 불러오지 못했습니다. 화면을 새로 고쳐 주세요.'); $('approve').disabled = true; }
}

const n = (v) => String(+v.toFixed(3));
let factsOf = 0;
const el = (tag, ...inside) => { const e = document.createElement(tag); e.append(...inside); return e; };
function facts(r) {
  const { spec: s, report } = r, box = s.base.shape === 'box'; factsOf = r.rev;
  $('outer').replaceChildren(...(box ? [['가로', report.size[0]], ['세로', report.size[1]], [s.solids ? '높이' : '두께', report.size[2]]] : [['지름', s.base.diameter], ['높이', s.base.height]]).map(([k, v]) => el('div', el('dt', k), el('dd', n(v)))));
  $('outer').classList.toggle('long', [...$('outer').querySelectorAll('dd')].reduce((t, d) => t + d.textContent.length, 0) > 12); // 304.8, 97.79 and 247.65 side by side
  const row = (tag, a, b) => el(tag, el('span', a), el('b', b));
  $('facts').replaceChildren(row('div', '소재', s.step ? `${s.material} (가정)` : s.material), ...(s.step ? [...bores(report.bores ?? []).map(([a, b]) => row('div', a, b)), row('div', '면', `${report.faces}개`)] : []), ...features(s).map((f, i) => { const b = row('button', f.title, f.text); b.setAttribute('aria-pressed', 'false'); b.onclick = () => point(i); return b; }), row('div', '무게', report.mass_g >= 1000 ? `${(report.mass_g / 1000).toFixed(2)}kg` : `${report.mass_g}g`));
}
/** The largest bores one by one, the others together: the buttons below must stay in sight. */
function bores(all) {
  const few = all.length > 5 ? all.slice(0, 4) : all, rest = all.slice(few.length);
  return [...few.map((b) => [`둥근 구멍 Ø${n(b.diameter)}`, `${b.count}개`]), ...(rest.length ? [[`구멍 Ø${n(rest[0].diameter)}~${n(rest.at(-1).diameter)}`, `${rest.reduce((s, b) => s + b.count, 0)}개`]] : [])];
}
/** Shows one feature in the list and on the part at once. */
function point(i) {
  const on = callouts.on === i ? -1 : i; callouts.mark(on); $('facts').querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', k === on));
  if (on >= 0 && $('drawing').hidden === false) mode(false); const below = Boolean(callouts.list[on]?.below); if (on >= 0 && below !== camera.position.z < 0) { if (below) from('bottom'); else fit(); } const side = on >= 0 && callouts.side(on, camera.position); if (side) from(side); draw(); // what is cut from the underside is seen from below
}

const ICON = { busy: 'rotate', ok: 'check', wait: 'alert', error: 'fault', '': 'wait' };
function tell(kind, text) { $('state').className = `state ${kind}`; $('stateicon').setAttribute('href', `/icons.svg#${ICON[kind]}`); $('state').lastElementChild.textContent = text; }
function status() {
  const approved = state.approved?.rev === state.current && state.current > 0;
  if (state.busy) tell('busy', state.busy); else if (approved) tell('ok', `${state.current}번 도면 승인됨`); else if (state.current) tell('wait', `${state.current}번 도면, 승인 대기`); else tell('', '지시를 기다리는 중');
  // approval needs the exact drawing on screen
  $('approve').disabled = !!state.busy || !state.current || approved || shown !== state.current;
  $('approve').textContent = approved ? '승인 완료' : '이 도면 승인'; $('approve').classList.toggle('done', approved);
}
const WHO = { operator: '작업자', claude: '클로드', system: '알림' }, KIND = { question: '질문', error: '오류', approve: '승인' };
function render(next) {
  state = next;
  if (looked !== null && state.look.seq !== looked && state.look.command) look(state.look.command); // not on first load
  looked = state.look.seq;
  const r = state.revisions.find((x) => x.rev === state.current), i = state.revisions.indexOf(r);
  $('empty').hidden = !!r; $('name').textContent = r ? r.spec.name : '도면 없음';
  $('rev').textContent = r ? `${r.rev}번 도면 / ${state.revisions.length}개` : ''; $('outer').hidden = $('facts').hidden = !r;
  if (r) { if (factsOf !== r.rev) facts(r); if (shown !== r.rev && wants !== r.rev) load(r); }
  $('prev').disabled = !!state.busy || i <= 0; $('next').disabled = !!state.busy || i < 0 || i >= state.revisions.length - 1;
  $('log').replaceChildren(...state.log.map((m) => {
    const p = document.createElement('p'), who = document.createElement('span');
    who.className = 'who'; who.textContent = `${WHO[m.who]}${KIND[m.kind] ? ` ${KIND[m.kind]}` : ''} ${new Date(m.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`;
    p.className = `${m.who} ${m.kind}`; p.append(who, m.text); return p;
  }));
  $('log').scrollTop = $('log').scrollHeight;
  status();
}
async function post(url, data) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    const out = await res.json(); if (!res.ok) throw new Error(out.error); return out;
  } catch (e) { $('note').textContent = e.message; $('note').className = 'note error'; return null; }
}
addEventListener('load', () => { const c = location.hash.slice(1); if (c && c !== 'drawing') setTimeout(() => { if (shown) look(c); }, 1200); history.replaceState(null, '', location.pathname); }); // sent here by voice from a page without the part
live(render, () => { tell('error', '노트북과 연결이 끊겼습니다. 다시 연결하는 중'); $('approve').disabled = true; });

const mode = (two) => { $('drawing').hidden = !two; renderer.domElement.style.visibility = $('lines').style.visibility = $('labels').style.visibility = two ? 'hidden' : ''; $('show2d').setAttribute('aria-pressed', two); $('show3d').setAttribute('aria-pressed', !two); };
$('show2d').onclick = () => mode(true); $('show3d').onclick = () => mode(false); if (location.hash === '#drawing') mode(true);
// A finished 3D file is sent as it is and shown a few seconds later.
$('openstep').onclick = () => $('stepfile').click();
$('stepfile').onchange = async () => {
  const file = $('stepfile').files[0]; $('stepfile').value = ''; if (!file) return;
  try { const res = await fetch(`/api/step?name=${encodeURIComponent(file.name)}`, { method: 'PUT', body: file }), out = await res.json(); if (!res.ok) throw new Error(out.error); } catch (e) { $('note').textContent = e.message; $('note').className = 'note error'; }
};
$('sizes').onclick = () => { callouts.shown = !callouts.shown; $('sizes').setAttribute('aria-pressed', callouts.shown); draw(); }; document.querySelectorAll('[data-example]').forEach((b) => { b.onclick = () => post('/api/example', { which: b.dataset.example }); });
$('reset').onclick = () => { spin(false); fit(); };
$('spin').onclick = () => { mode(false); spin(!controls.autoRotate); };
$('edges').onclick = () => { const on = $('edges').getAttribute('aria-pressed') !== 'true'; $('edges').setAttribute('aria-pressed', on); const l = group?.getObjectByName('edges'); if (l) l.visible = on; draw(); };
$('approve').onclick = () => post('/api/approve', { rev: shown });
const step = (d) => { const i = state.revisions.findIndex((r) => r.rev === state.current); const r = state.revisions[i + d]; if (r) post('/api/select', { rev: r.rev }); };
$('prev').onclick = () => step(-1); $('next').onclick = () => step(1);
$('form').onsubmit = async (e) => { e.preventDefault(); const text = $('text').value.trim(); if (!text) return; $('text').value = ''; if (!(await post('/api/command', { text }))) $('text').value = text; };
