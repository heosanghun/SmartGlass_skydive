import * as THREE from 'three';
import { OrbitControls } from '/three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from '/three/examples/jsm/loaders/STLLoader.js';

const $ = (id) => document.getElementById(id);
const COLORS = { AL6061: 0xc3ccd3, AL7075: 0xb4bfc8, S45C: 0x8b949c, SUS304: 0xd2d6d8, BRASS: 0xd1a94f, POM: 0xf0efe8 };
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
$('stage').prepend(renderer.domElement);
renderer.domElement.setAttribute('role', 'img');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x12161a);
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 20000);
camera.up.set(0, 0, 1);
scene.add(new THREE.HemisphereLight(0xffffff, 0x3a434b, 1.6));
const key = new THREE.DirectionalLight(0xffffff, 2.2);
camera.add(key); key.position.set(0.6, 1, 0.8); scene.add(camera);
const controls = new OrbitControls(camera, renderer.domElement);
const draw = () => renderer.render(scene, camera);
controls.addEventListener('change', draw);

let group = null, size = 100, shown = 0, state = null, wants = 0, looked = null;
function resize() {
  const { clientWidth: w, clientHeight: h } = $('stage');
  renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); draw();
}
new ResizeObserver(resize).observe($('stage'));
function fit() {
  if (!group) return;
  const d = size * 2.1 / Math.min(1, camera.aspect);
  controls.target.set(0, 0, 0); camera.position.set(d * 0.55, -d * 0.75, d * 0.6); controls.update(); draw();
}
const SIDES = { front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, -0.001, 1], bottom: [0, -0.001, -1] };
function from(side) {
  if (!group) return;
  const d = size * 1.9 / Math.min(1, camera.aspect);
  controls.target.set(0, 0, 0); camera.position.set(...SIDES[side].map((v) => v * d)); controls.update(); draw();
}
function zoom(k) { camera.position.sub(controls.target).multiplyScalar(k).add(controls.target); controls.update(); draw(); }
function spin(on) {
  controls.autoRotate = on; controls.autoRotateSpeed = 4; $('spin').setAttribute('aria-pressed', on);
  renderer.setAnimationLoop(on ? (() => { let last = performance.now(); return (t) => { controls.update(Math.max(0, t - last) / 1000); last = t; }; })() : null);
}
function look(command) {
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
  group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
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
    group.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: COLORS[r.spec.material], metalness: 0.35, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), new THREE.LineBasicMaterial({ color: 0x0b0e11 }));
    lines.visible = $('edges').getAttribute('aria-pressed') === 'true'; lines.name = 'edges'; group.add(lines);
    scene.add(group); size = Math.hypot(...r.report.size); shown = r.rev;
    $('drawing').replaceChildren(document.importNode(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement, true));
    renderer.domElement.setAttribute('aria-label', `${r.spec.name} 3D 모델, ${r.report.size.join(' x ')} mm`);
    fit(); status();
  } catch { shown = 0; $('state').textContent = '도면을 불러오지 못했습니다. 화면을 새로 고쳐 주세요.'; $('state').className = 'error'; $('approve').disabled = true; }
}

const n = (v) => String(+v.toFixed(3));
function facts(r) {
  const { spec: s, report } = r, rows = [['소재', s.material]];
  rows.push(['크기', s.base.shape === 'box' ? report.size.map(n).join(' × ') : `Ø${n(s.base.diameter)} × ${n(s.base.height)}`]);
  const groups = new Map();
  for (const h of s.holes) {
    const k = `Ø${n(h.diameter)} ${h.depth ? `깊이 ${n(h.depth)}` : '관통'}${h.cbore_diameter ? `, 자리파기 Ø${n(h.cbore_diameter)}×${n(h.cbore_depth)}` : ''}`;
    groups.set(k, (groups.get(k) ?? 0) + 1);
  }
  for (const [k, c] of groups) rows.push([`구멍 ${c}개`, k]);
  for (const c of s.cavities ?? []) rows.push(['윤곽 포켓', `깊이 ${n(c.depth)}, 섬 ${c.islands.length}개`]);
  for (const p of s.pockets) rows.push(['포켓', `${n(p.length)} × ${n(p.width)}, 깊이 ${n(p.depth)}, R${n(p.corner_radius)}`]);
  if (s.corners.type !== 'none') rows.push(['모서리', `${s.corners.type === 'fillet' ? 'R' : 'C'}${n(s.corners.size)}`]);
  rows.push(['무게', report.mass_g >= 1000 ? `${(report.mass_g / 1000).toFixed(2)}kg` : `${report.mass_g}g`]);
  $('facts').replaceChildren(...rows.flatMap(([a, b]) => { const t = document.createElement('dt'), d = document.createElement('dd'); t.textContent = a; d.textContent = b; return [t, d]; }));
}

function status() {
  const el = $('state'), approved = state.approved?.rev === state.current && state.current > 0;
  el.className = state.busy ? 'busy' : approved ? 'ok' : '';
  el.textContent = state.busy ?? (approved ? `${state.current}번 도면 승인됨` : state.current ? `${state.current}번 도면, 승인 대기` : '지시를 기다리는 중');
  // approval needs the exact drawing on screen
  $('approve').disabled = !!state.busy || !state.current || approved || shown !== state.current;
  $('approve').textContent = approved ? '승인 완료' : '이 도면 승인';
}
const WHO = { operator: '작업자', claude: '클로드', system: '알림' };
function render(next) {
  state = next;
  if (looked !== null && state.look.seq !== looked && state.look.command) look(state.look.command); // not on first load
  looked = state.look.seq;
  const r = state.revisions.find((x) => x.rev === state.current), i = state.revisions.indexOf(r);
  $('empty').hidden = !!r; $('name').textContent = r ? r.spec.name : '도면 없음';
  if (r) { facts(r); if (shown !== r.rev && wants !== r.rev) load(r); }
  $('prev').disabled = !!state.busy || i <= 0; $('next').disabled = !!state.busy || i < 0 || i >= state.revisions.length - 1;
  $('log').replaceChildren(...state.log.map((m) => {
    const p = document.createElement('p'), who = document.createElement('span');
    who.className = 'who'; who.textContent = `${WHO[m.who]} ${new Date(m.at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`;
    p.className = m.kind; p.append(who, m.text); return p;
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
const events = new EventSource('/events');
events.onmessage = (e) => render(JSON.parse(e.data));
events.onerror = () => { $('state').textContent = '노트북과 연결이 끊겼습니다. 다시 연결하는 중'; $('state').className = 'error'; $('approve').disabled = true; };

const mode = (two) => { $('drawing').hidden = !two; renderer.domElement.style.visibility = two ? 'hidden' : ''; $('show2d').setAttribute('aria-pressed', two); $('show3d').setAttribute('aria-pressed', !two); };
$('show2d').onclick = () => mode(true); $('show3d').onclick = () => mode(false); if (location.hash === '#drawing') mode(true);
$('machine').onclick = () => state?.current && location.assign('/machine'); $('example').onclick = () => post('/api/example', {});
$('reset').onclick = () => { spin(false); fit(); };
$('spin').onclick = () => { mode(false); spin(!controls.autoRotate); };
$('edges').onclick = () => { const on = $('edges').getAttribute('aria-pressed') !== 'true'; $('edges').setAttribute('aria-pressed', on); const l = group?.getObjectByName('edges'); if (l) l.visible = on; draw(); };
$('approve').onclick = () => post('/api/approve', { rev: shown });
const step = (d) => { const i = state.revisions.findIndex((r) => r.rev === state.current); const r = state.revisions[i + d]; if (r) post('/api/select', { rev: r.rev }); };
$('prev').onclick = () => step(-1); $('next').onclick = () => step(1);
$('form').onsubmit = async (e) => { e.preventDefault(); const text = $('text').value.trim(); if (!text) return; $('text').value = ''; if (!(await post('/api/command', { text }))) $('text').value = text; };
