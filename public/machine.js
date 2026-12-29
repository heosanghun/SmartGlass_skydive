import * as THREE from 'three';
import { OrbitControls } from '/three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from '/three/examples/jsm/environments/RoomEnvironment.js';
import { readProgram, toolTable, RAPID, CHANGE_S } from '/gcode.js';
import { Stock, heightsFromStl, workpieceFromStl, compare, turnedDesign } from '/cutsim.js';
import { makeMachine, makeTool, HOLDER } from '/machine-model.js';
import { MachineSound } from '/machine-sound.js';
import { live } from '/live.js';

const $ = (id) => document.getElementById(id), V = THREE.Vector3;
const METAL = { AL6061: [0xdfe4e8, 1, 0.27], AL7075: [0xd3d9de, 1, 0.29], S45C: [0xb9bfc4, 1, 0.3], SUS304: [0xd6d6d2, 1, 0.24], BRASS: [0xe6bf5c, 1, 0.26], POM: [0xf2f1ea, 0, 0.45] };
const CHIP = { AL6061: 0xe6eaee, AL7075: 0xdfe4e8, S45C: 0x8f8ba0, SUS304: 0xd0c3a0, BRASS: 0xf0c95a, POM: 0xffffff };
const SPEEDS = [1, 2, 5, 10, 20, 50];

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('view').prepend(renderer.domElement); renderer.domElement.setAttribute('role', 'img'); renderer.domElement.setAttribute('aria-label', '가상 머시닝센터 가공 화면');
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x202326); scene.fog = new THREE.Fog(0x202326, 1800, 4200);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture; scene.environmentRotation.set(Math.PI / 2, 0, 0); scene.environmentIntensity = 0.62;
const camera = new THREE.PerspectiveCamera(32, 1, 2, 9000); camera.up.set(0, 0, 1);
const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.autoRotateSpeed = 1.6; controls.maxDistance = 2600;
const sun = new THREE.DirectionalLight(0xfff4e2, 2.6), sunAt = new V(-170, -260, 420); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.6; scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight(0xbfd8ff, 0.7); fill.position.set(400, -300, 200); scene.add(fill);
new ResizeObserver(() => { const { clientWidth: w, clientHeight: h } = $('view'); renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); }).observe($('view'));
const sound = new MachineSound();

let job = null, prog = null, grid = null, m = null, tools = new Map(), meshes = new Map(), stockMesh = null, tex = null, design = null, look = null, shownKey = '', side = 1;
let index = 0, time = 0, playing = false, speed = 10, cam = 'part', follow = 1, pos = { x: 0, y: 0, z: 150 }, tween = null, shownLine = -1, shownOp = -2, load = 0, finished = false, coolantOn = true;

// ---------- workpiece: one vertex per grid cell, moved by the height texture on the GPU ----------
const HEAD_V = 'uniform highp sampler2D hTex; uniform vec4 gridInfo; varying vec2 vCell; varying vec3 vP;\n';
const patchVertex = (s) => HEAD_V + s.replace('#include <begin_vertex>', 'vCell = position.xy; vec3 transformed = vec3(gridInfo.xy + position.xy * gridInfo.z, texelFetch(hTex, ivec2(position.xy + 0.5), 0).r); vP = transformed;');
function makeStock() {
  const { nx, ny } = grid, p = new Float32Array(nx * ny * 3), idx = new Uint32Array((nx - 1) * (ny - 1) * 6);
  for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++) { p[k++] = i; p[k++] = j; k++; }
  for (let j = 0, k = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) { const a = j * nx + i; idx[k++] = a; idx[k++] = a + 1; idx[k++] = a + nx + 1; idx[k++] = a; idx[k++] = a + nx + 1; idx[k++] = a + nx; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  const h = new THREE.DataTexture(grid.h, nx, ny, THREE.RedFormat, THREE.FloatType), mark = new THREE.DataTexture(grid.mark, nx, ny, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex = { h, mark }; h.needsUpdate = mark.needsUpdate = true;
  const [color, metalness, roughness] = METAL[job.material], mat = new THREE.MeshStandardMaterial({ color, metalness, roughness, side: THREE.DoubleSide });
  const uniforms = { hTex: { value: h }, markTex: { value: mark }, gridInfo: { value: new THREE.Vector4(grid.x0, grid.y0, grid.cell, job.stock.bottom) } };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms); s.vertexShader = patchVertex(s.vertexShader);
    s.fragmentShader = `uniform highp sampler2D hTex; uniform sampler2D markTex; uniform vec4 gridInfo; uniform mat3 normalMatrix; varying vec2 vCell; varying vec3 vP;
      float hAt(ivec2 c) { return texelFetch(hTex, clamp(c, ivec2(0), textureSize(hTex, 0) - 1), 0).r; }
      float grain(vec2 p) { return fract(sin(dot(floor(p), vec2(12.9898, 78.233))) * 43758.5453); }
      vec3 partNormal; float occ = 1.0; float isCut = 0.0;\n` + s.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        { float cell = gridInfo.z; ivec2 c = ivec2(floor(vCell)), lowC = c; float lo = 1e9, hi = -1e9;
          for (int k = 0; k < 4; k++) { ivec2 q = c + ivec2(k & 1, k >> 1); float h = hAt(q); if (h < lo) { lo = h; lowC = q; } hi = max(hi, h); }
          vec3 gn = normalize(cross(dFdx(vP), dFdy(vP))); bool wall = abs(gn.z) < 0.62 && hi - lo > 2.2 * cell;
          ivec2 n = ivec2(floor(vCell + 0.5)); vec4 mk = texelFetch(markTex, clamp(wall ? lowC : n, ivec2(0), textureSize(markTex, 0) - 1), 0);
          vec2 dir = (mk.xy * 255.0 - 128.0) / 127.0; isCut = step(0.5, mk.z);
          if (!wall && vP.z < gridInfo.w + 0.02) discard;
          if (wall) { vec2 d = length(dir) > 0.2 ? -normalize(dir) : normalize(gn.xy); partNormal = normalize(vec3(d, isCut * 0.05 * sin(vP.z * 9.0) + (1.0 - isCut) * 0.12 * (grain(vP.xz * 5.0 + vP.yy * 5.0) - 0.5))); }
          else { float a = hAt(n - ivec2(1, 0)), b = hAt(n + ivec2(1, 0)), e = hAt(n - ivec2(0, 1)), f = hAt(n + ivec2(0, 1)), z = hAt(n), lim = 2.2 * cell;
            float sx = abs(b - z) < lim && abs(z - a) < lim ? (b - a) / (2.0 * cell) : 0.0, sy = abs(f - z) < lim && abs(z - e) < lim ? (f - e) / (2.0 * cell) : 0.0;
            vec2 centre = vP.xy - dir * mk.w * 63.75; float w = 5.0 / max(1.0, mk.w * 63.75 / 5.0), feed = sin((centre.x + centre.y) * w);
            float seen = 1.0 - smoothstep(0.5, 1.6, max(fwidth(vP.x), fwidth(vP.y)) * w);
            vec2 tilt = isCut > 0.5 ? dir * (0.035 + 0.03 * feed * seen) : vec2(grain(vP.xy * 4.0), grain(vP.yx * 4.0 + 7.0)) * 0.16 - 0.08;
            partNormal = normalize(vec3(-sx, -sy, 1.0) + vec3(tilt, 0.0)); }
          float sum = 0.0; for (int k = 0; k < 18; k++) { float r = k < 6 ? 5.0 : k < 12 ? 14.0 : 32.0, t = float(k) * 1.0472 + r; float up = hAt(n + ivec2(vec2(cos(t), sin(t)) * r)) - vP.z; sum += clamp(up / (r * cell) - 0.05, 0.0, 1.4) / 1.4; }
          occ = 1.0 - 0.72 * sum / 18.0 * 1.5; occ = clamp(occ, 0.22, 1.0);
          diffuseColor.rgb *= mix(0.5, 1.0, isCut); }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.62, roughness, isCut);')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(normalMatrix * partNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <opaque_fragment>', 'outgoingLight *= occ;\n#include <opaque_fragment>');
  };
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  depth.onBeforeCompile = (s) => { Object.assign(s.uniforms, { hTex: uniforms.hTex, gridInfo: uniforms.gridInfo }); s.vertexShader = patchVertex(s.vertexShader); };
  stockMesh = new THREE.Mesh(g, mat); stockMesh.customDepthMaterial = depth; stockMesh.frustumCulled = false; stockMesh.receiveShadow = stockMesh.castShadow = true; m.table.add(stockMesh);
}
const surface = (x, y) => { const i = Math.round((x - grid.x0) / grid.cell), j = Math.round((y - grid.y0) / grid.cell); return i < 0 || j < 0 || i >= grid.nx || j >= grid.ny ? -Infinity : grid.h[j * grid.nx + i]; };

// ---------- chips and coolant ----------
const CHIPS = 1400, DROPS = 420, tmp = new THREE.Object3D(); let chips, drops, chipNext = 0;
function makeParticles() {
  const strip = new THREE.TorusGeometry(1, 0.34, 4, 9, 4.4); strip.scale(1, 1, 1.9);
  const c = new THREE.InstancedMesh(strip, new THREE.MeshStandardMaterial({ color: CHIP[job.material], metalness: job.material === 'POM' ? 0 : 0.95, roughness: 0.32, side: THREE.DoubleSide }), CHIPS);
  c.castShadow = true; c.frustumCulled = false; tmp.scale.setScalar(0); tmp.updateMatrix(); for (let i = 0; i < CHIPS; i++) c.setMatrixAt(i, tmp.matrix); m.table.add(c);
  chips = { mesh: c, list: Array.from({ length: CHIPS }, () => ({ on: false, p: new V(), v: new V(), r: new V(), w: new V(), s: 1 })) };
  const d = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 5), new THREE.MeshStandardMaterial({ color: 0xdff1f5, metalness: 0, roughness: 0.08, transparent: true, opacity: 0.5, depthWrite: false }), DROPS);
  d.frustumCulled = false; d.visible = false; m.root.add(d); drops = { mesh: d, list: Array.from({ length: DROPS }, () => ({ p: new V(0, 0, -1e4), v: new V(), life: 0 })) };
}
function throwChips(volume, tool) {
  const n = Math.min(9, volume > 0 ? Math.ceil(Math.sqrt(volume) * 0.55) : 0), R = tool.d / 2;
  for (let i = 0; i < n; i++) {
    const c = chips.list[chipNext]; chipNext = (chipNext + 1) % CHIPS; const a = Math.random() * 6.283, q = 90 + Math.random() * 260;
    c.on = true; c.p.set(pos.x + Math.cos(a) * R, pos.y + Math.sin(a) * R, pos.z + (tool.type === 'drill' ? Math.max(1, -pos.z) + 1 : 1 + Math.random() * 2)); c.v.set(-Math.sin(a) * q + Math.cos(a) * 60, Math.cos(a) * q + Math.sin(a) * 60, 90 + Math.random() * 260);
    c.r.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); c.w.set(Math.random() * 30 - 15, Math.random() * 30 - 15, 0); c.s = Math.min(1.3, 0.35 + tool.d * 0.03) * (0.6 + Math.random() * 0.8);
  }
}
function moveChips(dt) {
  const [tw, td] = m.tableSize, { length: L, width: W, bottom } = job.stock, jaw = job.vise?.top ?? -(job.height + 1.5); let any = false;
  chips.list.forEach((c, i) => {
    if (!c.on) return; any = true; c.v.z -= 2400 * dt; c.v.multiplyScalar(1 - 0.9 * dt); c.p.addScaledVector(c.v, dt); c.r.addScaledVector(c.w, dt);
    const x = c.p.x - (job.stock.cx ?? 0), y = c.p.y - (job.stock.cy ?? 0); let floor = Math.abs(x) < tw / 2 && Math.abs(y) < td / 2 ? m.tableTop : m.tableTop - 320, top = surface(c.p.x, c.p.y), wash = false;
    if (top > bottom + 0.5) { floor = top; wash = true; } else if (Math.abs(x) < Math.max(55, L * 0.46) && Math.abs(y) < W / 2 + 48) { floor = Math.abs(y) > W / 2 ? jaw : bottom - 12; }
    if (c.p.z <= floor + 0.5) { c.p.z = floor + 0.5; if (wash || (floor === jaw && Math.random() < 0.8)) { const l = Math.hypot(x, y) || 1; c.v.set((x / l) * (120 + Math.random() * 160), (y / l) * (120 + Math.random() * 160), 130 + Math.random() * 120); } else c.on = false; }
    tmp.position.copy(c.p); tmp.rotation.set(c.r.x, c.r.y, c.r.z); tmp.scale.setScalar(c.s); tmp.updateMatrix(); chips.mesh.setMatrixAt(i, tmp.matrix);
  });
  if (any) chips.mesh.instanceMatrix.needsUpdate = true;
}
const nose = new V(), aim = new V();
function moveCoolant(dt, on, tool) {
  drops.mesh.visible = coolantOn && (on || drops.list.some((d) => d.life > 0)); if (!drops.mesh.visible) return;
  drops.list.forEach((d, i) => {
    if (d.life <= 0 && on) {
      nose.copy(m.nozzles[i % m.nozzles.length]); nose.z += m.head.position.z; aim.set((Math.random() - 0.5) * tool.d * 0.6, (Math.random() - 0.5) * tool.d * 0.6, pos.z + 1);
      d.p.copy(nose); d.v.copy(aim).sub(nose); const len = d.v.length(); d.v.multiplyScalar(1500 / len); d.fly = len / 1500; d.life = d.fly + 0.16 + Math.random() * 0.22; d.age = Math.random() * d.fly; d.p.addScaledVector(d.v, d.age); d.life -= d.age; d.splash = false;
    }
    if (d.life <= 0) { tmp.scale.setScalar(0); } else {
      d.life -= dt; d.age += dt;
      if (!d.splash && d.age >= d.fly) { const a = Math.random() * 6.283, q = 60 + Math.random() * 260; d.splash = true; d.v.set(Math.cos(a) * q, Math.sin(a) * q, 40 + Math.random() * 190); d.p.set(Math.cos(a) * tool.d * 0.4, Math.sin(a) * tool.d * 0.4, pos.z + 1); }
      if (d.splash) d.v.z -= 1500 * dt; d.p.addScaledVector(d.v, dt); tmp.position.copy(d.p); tmp.lookAt(d.p.x + d.v.x, d.p.y + d.v.y, d.p.z + d.v.z); const w = d.splash ? 0.38 : 0.7; tmp.scale.set(w, w, d.splash ? 1.3 : 8);
    }
    tmp.updateMatrix(); drops.mesh.setMatrixAt(i, tmp.matrix);
  });
  drops.mesh.instanceMatrix.needsUpdate = true;
}

// ---------- running the program ----------
const at = (v, t) => { const k = v.dur > 0 ? Math.min(1, Math.max(0, (t - v.start) / v.dur)) : 1; return { x: v.x0 + (v.x1 - v.x0) * k, y: v.y0 + (v.y1 - v.y0) * k, z: v.z0 + (v.z1 - v.z0) * k }; };
function advance(to, budget = Infinity) { // cuts everything between the current time and `to`
  const t0 = performance.now(), { moves } = prog; let volume = 0;
  while (index < moves.length) {
    const v = moves[index], end = v.start + v.dur, t = Math.min(end, to), next = at(v, t);
    if (v.kind !== 'change' && v.tool) volume += grid.cut(tools.get(v.tool), pos, next);
    pos = next; time = Math.max(time, t);
    if (end > to) break; index++;
    if (performance.now() - t0 > budget) break;
  }
  if (volume > 0) { tex.h.needsUpdate = tex.mark.needsUpdate = true; }
  return volume;
}
function seek(t) {
  const end = Math.min(prog.seconds, Math.max(0, t));
  if (end < time) { grid.reset(); index = 0; time = 0; pos = { x: 0, y: 0, z: 150 }; finished = false; $('result').hidden = true; chips.list.forEach((c) => { c.on = false; }); tmp.scale.setScalar(0); tmp.updateMatrix(); for (let i = 0; i < CHIPS; i++) chips.mesh.setMatrixAt(i, tmp.matrix); chips.mesh.instanceMatrix.needsUpdate = true; tex.h.needsUpdate = tex.mark.needsUpdate = true; }
  advance(end); time = end; if (end >= prog.seconds) finish();
}
const playLabel = (text) => { $('play').querySelector('span').textContent = text; $('playicon').setAttribute('href', `/icons.svg#${text === '멈춤' ? 'pause' : 'play'}`); };
function setPlaying(on) { if (on && finished) seek(0); playing = on; playLabel(on ? '멈춤' : '가공 시작'); if (on) controls.autoRotate = false; }
function setSpeed(v) { speed = v; $('speed').textContent = `${v}배속`; }
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, mm = (v) => (v < 0.005 ? '0.00' : v.toFixed(2));
function finish() {
  if (finished) return; finished = true; playing = false; playLabel('다시 가공');
  const box = $('result'), h = document.createElement('h2'), p = document.createElement('p'), q = document.createElement('p'); h.textContent = source.guild ? '가공 완료' : side === 2 ? '2차 가공 완료' : '1차 가공 완료';
  if (design) {
    const c = compare(grid, design, job.height, job.cones), ok = c.overcut < 0.05 && c.leftover < 0.05;
    if (goal) [p.className, p.textContent] = againstGoal(c.overcut); else {
      p.className = ok ? 'good' : 'bad'; p.textContent = ok ? `원래 도면과 일치합니다. 더 깎인 곳 ${mm(c.overcut)}mm, 덜 깎인 곳 ${mm(c.leftover)}mm` : `원래 도면과 다른 곳이 ${(c.badShare * 100).toFixed(2)}% 있습니다. 더 깎인 깊이 최대 ${mm(c.overcut)}mm, 남은 높이 최대 ${mm(c.leftover)}mm`; }
  } else p.textContent = '도면과 비교하지 못했습니다.';
  q.className = 'note'; q.textContent = `기계 시간으로 ${clock(prog.seconds)}, 공구 ${job.tools.length}개, 깎아낸 양 ${(grid.removed / 1000).toFixed(1)}cm³. 측정 간격 ${grid.cell.toFixed(2)}mm의 화면 계산값입니다.`;
  box.replaceChildren(h, p, q, ...afterwards()); box.hidden = false; view('part'); controls.autoRotate = true;
}

// ---------- camera ----------
const middle = (z) => new V(job.stock.cx ?? 0, job.stock.cy ?? 0, z);
const size = () => Math.max(60, Math.hypot(job.stock.length, job.stock.width, job.height));
function flyTo(target, offset) { tween = { t: 0, a: camera.position.clone(), b: target.clone().add(offset), ta: controls.target.clone(), tb: target.clone() }; }
function view(name) {
  cam = name; const s = size(), k = 1 / Math.min(1, camera.aspect * 0.8);
  document.querySelectorAll('[data-cam]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.cam === name));
  if (name === 'part') flyTo(middle(-job.height / 2), new V(-0.95, -1.75, 1.45).multiplyScalar(s * k));
  else if (name === 'tool') flyTo(middle(0), new V(-0.5, -0.95, 0.85).multiplyScalar(Math.max(75, s * 0.95) * k));
  else flyTo(new V(0, 60, 20), new V(-620, -1330, 520).multiplyScalar(m.scale * Math.max(1, k * 0.9)));
}
const SIDES = { front: [0, -1, 0.12], back: [0, 1, 0.5], left: [-1, 0, 0.12], right: [1, 0, 0.12], top: [0, -0.01, 1], bottom: [0, -1, 0.1] };
function command(c) {
  if (c.startsWith('sound_')) { if (c === 'sound_up' || c === 'sound_down') sound.change(c === 'sound_up' ? 1 : -1); return void hear(c !== 'sound_off' && (c !== 'sound_down' || !!sound.on)); }
  if (c === 'turn_over' || (c === 'simulate' && side === 2)) return turnTo(c === 'turn_over' ? 2 : 1);
  if (c === 'drawing') return location.assign('/#drawing'); if (c === 'model') return location.assign('/'); if (!job) return;
  if (c === 'simulate' || c === 'restart') { seek(0); setPlaying(true); } else if (c === 'gcode') { view('part'); if (!playing && !finished) setPlaying(true); } else if (c === 'pause') setPlaying(false); else if (c === 'resume') setPlaying(true);
  else if (c === 'stop') { controls.autoRotate = false; setPlaying(false); } else if (c === 'spin') controls.autoRotate = true;
  else if (c === 'faster' || c === 'slower') bump(c === 'faster' ? 1 : -1); else if (c === 'finish') seek(prog.seconds);
  else if (c === 'zoom_in' || c === 'zoom_out') flyTo(controls.target, camera.position.clone().sub(controls.target).multiplyScalar(c === 'zoom_in' ? 0.65 : 1.5));
  else if (c === 'iso') view('part'); else if (SIDES[c]) { cam = 'part'; flyTo(middle(-job.height / 2), new V(...SIDES[c]).multiplyScalar(size() * 2.1)); }
}
const bump = (d) => setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, SPEEDS.indexOf(speed) + d))]);

// ---------- frame ----------
let last = performance.now(), noseZ = 300, spinAngle = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; controls.update(dt);
  if (tween) { tween.t = Math.min(1, tween.t + dt / 0.9); const e = tween.t * tween.t * (3 - 2 * tween.t); camera.position.lerpVectors(tween.a, tween.b, e); controls.target.lerpVectors(tween.ta, tween.tb, e); if (tween.t === 1) tween = null; }
  if (job) {
    let volume = 0; const cur = prog.moves[Math.min(index, prog.moves.length - 1)];
    if (playing) { const rate = cur.kind === 'change' ? Math.min(speed, CHANGE_S / 1.6) : cur.kind === 'rapid' ? Math.min(speed, 6) : speed; volume = advance(time + dt * rate, 12); if (index >= prog.moves.length) finish(); }
    const v = prog.moves[Math.min(index, prog.moves.length - 1)], change = v.kind === 'change' ? (time - v.start) / v.dur : -1;
    const shown = change >= 0 && change < 0.5 ? (prog.moves[index - 1]?.tool ?? 0) : v.tool, tool = tools.get(shown);
    meshes.forEach((g, n) => { g.visible = n === shown; });
    // spindle nose: tool length changes with every tool, and the change happens at one fixed height
    const tip = pos.z + (tool ? tool.stick + HOLDER : 140), k = change < 0 ? 0 : change < 0.2 ? change / 0.2 : change > 0.8 ? (1 - change) / 0.2 : 1; noseZ = tip + (m.homeNose - tip) * k;
    m.head.position.z = noseZ; if (tool) meshes.get(shown).position.z = -(tool.stick + HOLDER);
    if (change >= 0) { const s = (a, b) => Math.min(1, Math.max(0, (change - a) / (b - a))), e = (x) => x * x * (3 - 2 * x); m.arm.rotation.z = Math.PI / 2 - (Math.PI / 2) * e(s(0.18, 0.34)) - Math.PI * e(s(0.42, 0.6)) - (Math.PI / 2) * e(s(0.7, 0.84)); m.arm.position.z = m.homeNose - 12 - 60 * (e(s(0.34, 0.42)) - e(s(0.6, 0.68))); const from = m.pocket(prog.moves[index - 1]?.tool), to = m.pocket(v.tool); m.drum.rotation.z = -((from + (to - from) * e(s(0, 0.4))) / 16) * 2 * Math.PI; }
    const turning = v.s > 0 && playing; if (turning) spinAngle -= dt * 34; if (tool) { const u = meshes.get(shown).userData; u.spin.rotation.z = spinAngle; u.blur.visible = turning; }
    follow += ((cam === 'machine' ? 0 : 1) - follow) * Math.min(1, dt * 5);
    m.table.position.set(-pos.x, -pos.y, 0); m.root.position.set(pos.x * follow, pos.y * follow, 0);
    if (cam === 'tool' && !tween) { const d = new V(pos.x * 0.9, pos.y * 0.9, Math.max(-job.height, Math.min(8, pos.z))).sub(controls.target).multiplyScalar(Math.min(1, dt * 2.2)); controls.target.add(d); camera.position.add(d); }
    sun.position.copy(controls.target).add(sunAt); sun.target.position.copy(controls.target); const w = cam === 'machine' ? 620 * m.scale : size() * 1.5; if (sun.shadow.camera.right !== w) { Object.assign(sun.shadow.camera, { left: -w, right: w, top: w, bottom: -w, near: 10, far: 1800 }); sun.shadow.camera.updateProjectionMatrix(); }
    load += ((volume > 0 ? Math.min(1, volume / (dt * speed * 260 + 0.01)) : 0) - load) * Math.min(1, dt * 12);
    if (playing && volume > 0 && tool) throwChips(volume, tool); moveChips(dt); moveCoolant(dt, playing && v.coolant && v.s > 0 && change < 0, tool ?? { d: 10 });
    sound.set(turning ? v.s : 0, tool?.flutes ?? 2, load, change >= 0 && playing);
    panel(v, tool);
  }
  renderer.render(scene, camera);
}
function panel(v, tool) {
  $('dx').textContent = pos.x.toFixed(3); $('dy').textContent = pos.y.toFixed(3); $('dz').textContent = pos.z.toFixed(3);
  $('tool').textContent = tool ? `T${tool.n} ${tool.name}` : '-'; $('rpm').textContent = `${playing ? v.s : 0} rpm`; $('feed').textContent = finished ? '0 mm/min' : v.kind === 'rapid' ? `급속 ${RAPID} mm/min` : `${v.kind === 'cut' && playing ? v.f : 0} mm/min`;
  $('clock').textContent = `${clock(time)} / ${clock(prog.seconds)}`; if (document.activeElement !== $('seek') || playing) $('seek').value = Math.round((time / prog.seconds) * 1000);
  spans.forEach((s) => s.el.style.setProperty('--done', Math.min(1, Math.max(0, (time - s.from) / (s.to - s.from)))));
  const line = finished ? prog.lines.length - 3 : v.line; if (line === shownLine) return; shownLine = line;
  const rows = Math.max(3, Math.floor(($('code').clientHeight - 16) / 24)), from = Math.max(0, Math.min(prog.lines.length - rows, line - Math.floor(rows / 2)));
  $('code').replaceChildren(...prog.lines.slice(from, from + rows).map((t, i) => { const s = document.createElement('span'); s.textContent = t || ' '; if (from + i === line) s.className = 'now'; return s; }));
  let op = -1; job.ops.forEach((o, i) => { if (o.line <= line) op = i; }); if (finished) op = job.ops.length; if (op !== shownOp) { shownOp = op; [...$('ops').children].forEach((li, i) => { li.className = spans[i].el.className = i < op ? 'done' : i === op ? 'now' : ''; li.querySelector('use').setAttribute('href', `/icons.svg#${i < op ? 'check' : 'play'}`); if (i === op) $('ops').scrollTop = li.offsetTop - 40; }); }
}

let source = null, goal = null, guildJobs = [], current = null; // current: the drawing on the tablet
let spans = []; // every operation as a stretch of machine time
function schedule(ops) {
  const starts = ops.map((o, i) => (i ? prog.moves.find((v) => v.line >= o.line)?.start ?? prog.seconds : 0));
  spans = ops.map((o, i) => { const el = document.createElement('span'), fill = document.createElement('i'), b = document.createElement('b'), from = starts[i], to = Math.max(from + 0.001, starts[i + 1] ?? prog.seconds); b.textContent = `T${o.tool} ${o.name}`; el.style.flexGrow = to - from; el.style.flexBasis = 0; el.append(fill, b); return { el, from, to }; });
  $('plan').replaceChildren(...spans.map((s) => s.el));
  $('ops').replaceChildren(...ops.map((o, i) => { const li = document.createElement('li'), t = document.createElement('span'); li.innerHTML = '<svg class="i" aria-hidden="true"><use href="/icons.svg#play"/></svg>'; t.textContent = clock(spans[i].to - spans[i].from); li.append(`T${o.tool} ${o.name}`, t); return li; }));
}
/** Where a job comes from: a drawing of this screen, or one milling setup of Guild. goal: what the setup should leave, start: the workpiece it finds. */
const drawing = (r, side = 1) => { const end = side === 2 ? '-2' : ''; return { key: `r${r.rev}${end}`, rev: r.rev, side, name: r.spec.name, program: `/api/program/${r.rev}${end}`, part: `/parts/${r.rev}/part.stl`, download: `/parts/${r.rev}/program${end}.nc` }; };
const setup = (name, n) => { const at = `/guild/${encodeURIComponent(name)}/setup_${n}`; return { key: `g${n} ${name}`, guild: name, n, name: `${name} 세팅 ${n}`, program: `${at}.json`, part: `${at}_part.stl`, goal: `${at}_goal.stl`, start: `${at}_start.stl` }; };
const shape = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error('모양 파일을 받지 못했습니다'); return r.arrayBuffer(); };
/** What the first side leaves, worked out without showing it. */
async function firstSide(rev) {
  const p = await fetch(`/api/program/${rev}`).then((r) => r.json()), { moves } = readProgram(p.gcode), t = toolTable(p.tools, moves), g = new Stock(p.stock); let rest = performance.now();
  for (const v of moves) if (v.kind !== 'change' && v.tool) { g.cut(t.get(v.tool), { x: v.x0, y: v.y0, z: v.z0 }, { x: v.x1, y: v.y1, z: v.z1 }); if (performance.now() - rest > 40) { await new Promise((r) => setTimeout(r)); rest = performance.now(); } }
  return g;
}
let turn = 0; // the latest request to open a program: an older one still loading gives up
async function open(from) {
  const mine = ++turn, over = from.side === 2, first = over && side === 1 && finished && source?.rev === from.rev ? grid : null;
  shownKey = from.key; source = from; playing = false; document.querySelectorAll('[data-side]').forEach((b) => { b.setAttribute('aria-pressed', +b.dataset.side === from.side); b.parentElement.hidden = !from.rev; });
  $('empty').hidden = false; $('empty').textContent = over ? '1차 가공을 마친 부품을 뒤집는 중' : 'G코드를 만들고 기계를 준비하는 중'; pick();
  try {
    const res = await fetch(from.program), next = await res.json(); if (!res.ok) throw new Error(next.error);
    const [part, left, start] = await Promise.all([from.goal ? shape(from.part) : shape(from.part).catch(() => null), from.goal && shape(from.goal), from.start && !next.stock.plain && shape(from.start)]), done = over ? first ?? await firstSide(from.rev) : null; if (mine !== turn) return;
    if (m) { scene.remove(m.root); m.root.traverse((o) => { o.geometry?.dispose(); }); stockMesh.material.dispose(); tex.h.dispose(); tex.mark.dispose(); }
    job = null; side = from.side ?? 1; prog = readProgram(next.gcode); tools = toolTable(next.tools, prog.moves); grid = new Stock(next.stock); if (start) grid.startFrom(workpieceFromStl(start, grid, next.height, next.stock.bottom));
    design = part && heightsFromStl(part, grid, next.height); goal = left ? heightsFromStl(left, grid, next.height, next.stock.bottom) : null;
    if (done) { grid.turnOver({ first: done, height: next.height }); design &&= turnedDesign(design, grid, next.height); }
    m = makeMachine(next); scene.add(m.root); meshes = new Map(next.tools.map((t) => { const g = makeTool(t); m.head.add(g); return [t.n, g]; })); job = next; makeStock(); makeParticles();
    index = 0; time = 0; finished = false; shownLine = -1; shownOp = -2; pos = { x: 0, y: 0, z: 150 }; $('result').hidden = true; $('empty').hidden = true; $('name').textContent = from.name;
    schedule(next.ops); if (from.guild) next.warnings.push('화면의 바이스는 그림입니다. 실제 고정 방법은 Guild의 작업 지시서를 따릅니다.');
    $('warnings').replaceChildren(...next.warnings.map((w) => { const li = document.createElement('li'); li.textContent = w; return li; })); $('warnhead').hidden = !next.warnings.length; $('warnhead').querySelector('span').textContent = `확인할 점 ${next.warnings.length}개`;
    $('download').hidden = !from.download; if (from.download) { $('download').href = from.download; $('download').download = `${next.file}.nc`; } // a Guild program is taken from Guild, where its checks and its release are
    setSpeed(SPEEDS.find((s) => prog.seconds / s < 75) ?? 50); view('part'); camera.position.copy(tween.b); controls.target.copy(tween.tb); tween = null; setPlaying(true);
  } catch (e) { if (mine !== turn) return; job = null; $('empty').hidden = false; $('empty').textContent = `가공 시뮬레이션을 준비하지 못했습니다. ${e.message}`; }
}

// ---------- which job: the drawing on the tablet, or a milling setup of Guild ----------
const asked = new URLSearchParams(location.search), nothing = () => { $('empty').hidden = false; $('empty').textContent = `가공할 도면이 없습니다. 도면 화면에서 부품을 먼저 만들어 주세요.${guildJobs.length ? ' 왼쪽 위에서 Guild 작업을 골라도 됩니다.' : ''}`; };
function choose(from) { history.replaceState(null, '', from.guild ? `/machine?${new URLSearchParams({ guild: from.guild, setup: from.n })}` : `/machine${from.side === 2 ? '#2' : ''}`); open(from); }
function pick() { // the list over the picture
  const option = (from, label) => { const o = document.createElement('option'); o.value = from.key; o.textContent = label; o.selected = from.key === shownKey; return o; };
  $('source').hidden = !guildJobs.length; if ($('source').hidden) return;
  const none = document.createElement('option'); none.textContent = '작업 고르기'; none.disabled = true; none.selected = !shownKey;
  $('source').replaceChildren(none, ...(current ? [option(drawing(current, source?.rev === current.rev ? source.side : 1), `도면: ${current.spec.name}`)] : []), ...guildJobs.map((j) => { const g = document.createElement('optgroup'); g.label = `Guild: ${j.name}`; g.append(...j.setups.map((s) => option(setup(j.name, s.n), `${j.name} 세팅 ${s.n}${s.status === 'ok' ? '' : ' (확인 필요)'}`)), ...j.left_out.map((s) => { const o = document.createElement('option'); o.disabled = true; o.textContent = s.why.includes('세팅') ? s.why : `세팅 ${s.n}: ${s.why}`; return o; })); return g; }));
}
async function listGuild() { try { const r = await fetch('/api/guild'); if (r.ok) guildJobs = (await r.json()).jobs; } catch { /* the list stays as it was */ } if (document.activeElement !== $('source')) pick(); if (look !== null && !current && !source) nothing(); }
/** The verdict on a Guild setup: cut into the finished part or not, and what stands above the shape this setup should leave. */
function againstGoal(overcut) {
  const { leftover, leftVolume } = compare(grid, goal, job.height, job.cones), g = job.guild ?? {}, left = `높이 최대 ${mm(leftover)}mm, 부피 ${leftVolume.toFixed(1)}mm³`;
  if (overcut >= 0.05) return ['bad', `부품을 최대 ${mm(overcut)}mm 더 깎았습니다. 남은 살은 ${left}입니다.`];
  if (leftover < 0.05) return ['good', '더 깎인 곳도 남은 곳도 없습니다. 이 세팅의 목표 모양과 일치합니다.'];
  const known = g.status === 'ok' && leftover <= g.leftHeight + 0.1; // Guild found the same and it is within what it allows for the whole part
  return [known ? 'good' : 'bad', `더 깎인 곳은 없습니다. 남은 살이 있습니다(${left}).${known ? ' Guild도 이만큼 남는 것을 알고 통과로 판정했습니다.' : ' 확인이 필요합니다.'}`];
}
/** Under the result: the other side of a drawing's part; for a Guild setup what Guild itself counted, and the way to the next setup. */
function afterwards() {
  if (!source.guild) { if (side === 2) return []; const b = document.createElement('button'); b.className = 'go'; b.textContent = '뒤집어서 바닥 깎기'; b.onclick = () => turnTo(2); return [b]; }
  const g = job.guild ?? {}, note = document.createElement('p'), after = guildJobs.find((j) => j.name === source.guild)?.setups.find((s) => s.n > source.n), out = [note]; note.className = 'note';
  note.textContent = Number.isFinite(g.leftHeight) && Number.isFinite(g.gougeCells) ? `Guild가 따로 계산한 값: 더 깎인 칸 ${g.gougeCells}개, 남은 살 높이 최대 ${mm(g.leftHeight)}mm${Number.isFinite(g.leftVolume) ? `, 부피 ${g.leftVolume.toFixed(1)}mm³` : ''}.` : 'Guild가 따로 계산한 값은 없습니다.';
  if (after) { const b = document.createElement('button'), next = setup(source.guild, after.n); b.className = 'go'; b.textContent = `세팅 ${after.n} 보기`; b.onclick = () => choose(next); out.push(b); }
  return out;
}
const turnTo = (n) => { if (source?.rev && current?.rev === source.rev) choose(drawing(current, n)); };
$('source').onchange = () => { const v = $('source').value; $('source').blur(); if (current && v.startsWith('r')) return choose(drawing(current)); for (const j of guildJobs) for (const s of j.setups) if (setup(j.name, s.n).key === v) return choose(setup(j.name, s.n)); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') listGuild(); });
if (asked.get('guild') && /^\d{1,2}$/.test(asked.get('setup') ?? '')) open(setup(asked.get('guild'), Number(asked.get('setup'))));
listGuild();
live((s) => {
  const r = s.revisions.find((x) => x.rev === s.current);
  const before = current?.rev, told = look !== null && s.look.seq !== look && s.look.command; current = r ?? null; if (before !== r?.rev) pick();
  const keep = source?.guild && !(look !== null && before !== r?.rev) && !['simulate', 'gcode', 'turn_over'].includes(told); // a Guild setup stays until a new drawing comes or somebody asks for the drawing's own program
  if (keep) { if (told) command(told); } else if (!r) nothing(); else if (source?.rev !== r.rev) choose(drawing(r, told === 'turn_over' || (look === null && location.hash === '#2') ? 2 : 1));
  else if (told) command(told);
  look = s.look.seq;
});
$('play').onclick = () => job && setPlaying(!playing); $('restart').onclick = () => job && command('restart'); $('skip').onclick = () => job && seek(prog.seconds); $('faster').onclick = () => bump(1); $('slower').onclick = () => bump(-1);
$('seek').oninput = () => { if (job) { setPlaying(false); const t = ($('seek').value / 1000) * prog.seconds; seek(t); if (!finished) playLabel('이어서'); } };
document.querySelectorAll('[data-side]').forEach((b) => { b.onclick = () => job && turnTo(+b.dataset.side); });
document.querySelectorAll('[data-cam]').forEach((b) => { b.onclick = () => job && view(b.dataset.cam); });
$('coolant').onclick = () => { coolantOn = !coolantOn; $('coolant').setAttribute('aria-pressed', coolantOn); };
const hear = async (on) => $('sound').setAttribute('aria-pressed', await sound.toggle(on));
$('sound').onclick = () => hear();
controls.addEventListener('start', () => { tween = null; controls.autoRotate = false; });
renderer.setAnimationLoop(frame);
window.sim = { state: () => ({ ready: !!job, side, time, total: prog?.seconds, index, playing, finished, pos, speed, cells: grid && grid.nx * grid.ny, result: $('result').textContent }), seek: (t) => seek(t), view, info: renderer.info }; // for tests
