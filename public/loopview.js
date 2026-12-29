// The learning loop as a moving picture on a wall screen: a generation leaves the engine, changes one lesson, is tried on the problems, and comes back kept or dropped.
// Everything shown is the record of /api/learn, played again one generation after another; while a generation is being tried, that one is shown.
import * as THREE from 'three';

const el = (tag, cls, ...inside) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...inside.filter((v) => v !== undefined && v !== null)); return e; };
const WORD = { kept: '채택', dropped: '버림', undone: '되돌림', stopped: '중단', trying: '시험 중' }, TONE = { kept: 'kept', dropped: 'dropped', undone: 'other', stopped: 'other', trying: 'trying' }, DID = { add: '', edit: ' 고침', remove: ' 빼기' };
const TINT = { kept: [0.4, 0.95, 0.76], dropped: [0.55, 0.6, 0.7], other: [1, 0.72, 0.36], trying: [0.62, 0.76, 1], base: [0.42, 0.6, 1] };
const points = (v) => (typeof v === 'number' ? `${Math.round(v * 100)}점` : '-');
/** The kinds of problem in the order in which they are tried. */
export const TESTS = [['train', 'speech', '음성 지시'], ['train', 'drawing', '도면 사진'], ['train', 'own', '승인받은 도면'], ['locked', 'speech', '음성 지시'], ['locked', 'drawing', '도면 사진']];

/** Score before and after a generation: { was, now }, as far as they were written down. */
export function change(g) { const m = /([\d.]+) → ([\d.]+)/.exec(g.why ?? ''); return m ? { was: Number(m[1]), now: Number(m[2]) } : { was: g.was?.train, now: g.train }; }
/** What a generation scored on each kind of problem; null for a kind it was never tried on. */
export function tried(g, cases) {
  return TESTS.map(([split, kind]) => { const s = cases.filter((c) => c.split === split && (c.own ? 'own' : c.kind) === kind && typeof g.solved?.[c.id] === 'number').map((c) => g.solved[c.id]); return s.length ? s.reduce((a, b) => a + b) / s.length : null; });
}
/** The lessons that were ever tried, by topic, the latest three of each. */
export function parameters(list, topics) {
  const rows = list.flatMap((g, n) => g.changes.filter((c) => c.op !== 'remove').map((c) => ({ n, g, c, topic: c.topic ?? topics[0] }))); return topics.map((name) => { const all = rows.filter((r) => r.topic === name); return { name, all, rows: all.slice(-3) }; }).filter((t) => t.all.length);
}

const RIBBON = {
  vertexShader: `attribute vec2 p0,p1,p2,p3; attribute vec4 strand; attribute float bundle; uniform vec2 size; uniform float time; uniform float level[N]; uniform vec3 tint[N]; varying float vT,vSide,vSeed,vLevel; varying vec3 vTint;
  vec2 at(float t){float u=1.-t;return u*u*u*p0+3.*u*u*t*p1+3.*u*t*t*p2+t*t*t*p3;}
  void main(){float t=strand.x,seed=strand.z,o=strand.w; vec2 d=normalize(at(min(t+.01,1.))-at(max(t-.01,0.))+1e-4),n=vec2(-d.y,d.x); float open=sin(3.14159*t),far=clamp(distance(p0,p3)/150.,.35,1.); int b=int(bundle+.5);
    vec2 p=at(t)+n*(o*(.16+open)*11.*far+open*sin(t*6.+time*.6+seed*6.28)*4.*far*(.4+seed))+n*strand.y*(.65+level[b]*.6); vT=t; vSide=strand.y; vSeed=seed; vLevel=level[b]; vTint=tint[b]; gl_Position=vec4(p.x/size.x*2.-1.,1.-p.y/size.y*2.,0.,1.);}`,
  fragmentShader: `precision highp float; uniform float time; varying float vT,vSide,vSeed,vLevel; varying vec3 vTint;
  void main(){float q=fract(vT*.8-time*(.3+.22*vSeed)+vSeed*7.),pulse=exp(-pow((q-.5)*9.,2.)),edge=1.-vSide*vSide; float a=edge*(.13+vLevel*(.34+1.2*pulse))*smoothstep(0.,.03,vT)*smoothstep(1.,.97,vT); gl_FragColor=vec4(mix(vTint,vec3(1.),vLevel*(.25+.6*pulse))*a,a);}`,
};
const SPARK = {
  vertexShader: `attribute vec4 spark; attribute vec3 seat; uniform vec2 size,orb; uniform float time,radius,dpr,punch,rings,hot[M]; varying float vA,vKind,vPunch; varying vec3 vC;
  void main(){float kind=spark.x,s=spark.y; vec2 p; float px; vKind=kind; vPunch=punch;
    if(kind<.5){float a=time*.16; vec3 q=vec3(seat.x*cos(a)+seat.z*sin(a),seat.y,-seat.x*sin(a)+seat.z*cos(a)); q*=1.+punch*.1*s; float c=.94,k=.34; q=vec3(q.x,q.y*c-q.z*k,q.y*k+q.z*c); p=orb+q.xy*radius*.97; float rim=1.-abs(q.z); vA=(.12+.6*pow(rim,3.)+.55*step(.9,s))*(.75+.25*sin(time*1.7+s*40.))*(1.+punch); vC=mix(vec3(.45,.65,1.),vec3(.92,.97,1.),s*.6+rim*.4); px=.9+1.5*s*s;}
    else if(kind<1.5){float r=spark.z,on=step(r+.5,rings),a=seat.x+time*(.10+.04*r)*(mod(r,2.)<.5?1.:-1.),tilt=.5+r*.8; vec2 e=vec2(cos(a),sin(a)*.34)*(1.2+r*.05); p=orb+vec2(e.x*cos(tilt)-e.y*sin(tilt),e.x*sin(tilt)+e.y*cos(tilt))*radius; vA=on*step(.985,length(p-orb)/radius)*.5*pow(.5+.5*sin(a*1.+r*2.1),3.); vC=vec3(.36,.95,.74); px=1.3;}
    else if(kind<2.5){int i=int(spark.z+.5); p=seat.xy; vA=hot[i]; vC=vec3(.8,.9,1.); px=17.;}
    else {p=orb; vA=1.; vC=vec3(0.); px=radius*3.4/1.6;}
    gl_PointSize=px*dpr*1.6; gl_Position=vec4(p.x/size.x*2.-1.,1.-p.y/size.y*2.,0.,1.);}`,
  fragmentShader: `precision highp float; varying float vA,vKind,vPunch; varying vec3 vC; void main(){float d=length(gl_PointCoord-.5)*2.; if(vKind>2.5){float r=d*1.7,e=r-1.,rim=exp(-e*e*1500.)*.85,skin=exp(-abs(e)*(e>0.?6.5:8.))*.8*smoothstep(1.7,1.2,r),core=(1.-smoothstep(.0,1.02,r))*.1; vec3 c=vec3(.62,.8,1.)*rim+vec3(.2,.4,1.)*(skin*(1.+vPunch*1.2)+core); gl_FragColor=vec4(c,max(c.b*.9,(1.-smoothstep(.94,1.,r))*.8)); return;} float a=vA*(exp(-d*d*4.5)-.011); if(a<.004)discard; gl_FragColor=vec4(vC*a,a);}`,
};
const LINKS = 48, ENDS = 40;

/** Fills root with the picture and returns { show(v) }, to be called with every new record. */
export function loopView(root) {
  const still = matchMedia('(prefers-reduced-motion: reduce)'), canvas = el('canvas'), screen = el('div', 'screen'), heading = el('div', 'heading', el('h2', '', '재귀적 자기개선'), el('p', 'legend', el('span', 'kept', '채택'), el('span', 'dropped', '버림'), el('span', 'other', '되돌림, 중단'))), tiles = el('div', 'tiles'), core = el('div', 'core', el('strong', '', '개선 엔진'), el('span'));
  const cards = el('ul', 'cards'), rows = el('div', 'params'), tests = el('div', 'tests'), pill = el('div', 'pill'), side = el('div', 'side'), stop = el('button', 'stop', '멈춤'), foot = el('div', 'foot', el('span'), stop); canvas.setAttribute('aria-hidden', 'true'); screen.append(canvas, heading, tiles, core, cards, rows, tests, pill, side, foot); root.replaceChildren(screen);
  let data = null, list = [], topics = [], n = 0, phase = 'idle', at = 0, since = 0, links = [], ends = [], held = false, seen = true, gl = null, clock = 0, picked = false, score = [], boxes = [], lines = [];
  const g = () => list[n], live = () => (data.doing ? list.findIndex((q) => q.status === 'trying') : -1), running = () => n === live(), done = () => ['verdict', 'back'].includes(phase), nameOf = (c) => `${c?.title ?? c?.id ?? '교훈'}${DID[c?.op] ?? ''}`, delta = ({ was, now }) => (typeof was === 'number' && typeof now === 'number' ? `${now >= was ? '+' : '−'}${Math.abs(Math.round((now - was) * 100))}점` : null);
  const mine = (c) => g().changes.some((q) => q === c || (q.op === 'remove' && q.title && q.title === c.title));

  function build() { // everything that stays the same from one generation to the next
    topics = parameters(list, data.topics); const tile = (cls, name, value, more) => el('div', cls, el('span', '', name), el('strong', '', value), more && el('em', '', more)), kept = list.filter((q) => q.status === 'kept').length;
    tiles.replaceChildren(tile('wide', '배우는 일', '도면 읽기, 음성 지시'), tile('', '세대', data.active.replace('g', '')), tile('', '채택', String(kept)), tile('', '처음 보는 문제', points(data.skill.locked), '만점 = 100점')); core.lastChild.textContent = `${list.length}세대 시험, 채택 ${kept}번`;
    cards.replaceChildren(...topics.map((t) => { const bars = el('i', 'bars'); for (const r of t.all.slice(-8)) { const b = el('b', TONE[r.g.status]), v = change(r.g).now; b.style.height = `${typeof v === 'number' ? 4 + 14 * v : 4}px`; bars.append(b); } return el('li', '', el('strong', '', t.name), el('span', '', `교훈 ${t.all.length}개`), bars); }));
    lines = []; rows.replaceChildren(...topics.map((t) => { const ul = el('ul'); for (const r of t.rows) { const b = el('button', TONE[r.g.status], el('span', '', nameOf(r.c)), el('em', '', delta(change(r.g)) ?? WORD[r.g.status])); b.onclick = () => choose(r.n); b.title = r.c.text ?? ''; lines.push({ ...r, e: b, card: cards.children[topics.indexOf(t)] }); ul.append(el('li', '', b)); } return ul; }));
    boxes = []; const group = (split, name) => { const ul = el('ul'); TESTS.forEach(([s, kind, label], i) => { if (s !== split) return; const many = data.cases.filter((c) => c.split === split && (c.own ? 'own' : c.kind) === kind).length, li = el('li', '', el('i'), el('span', '', label), el('em', '', `${many}개`)); li.dataset.many = many; boxes[i] = li; ul.append(li); }); return [el('h3', '', name), ul]; }; tests.replaceChildren(...group('train', '연습 문제'), ...group('locked', '잠금 문제'));
    foot.firstChild.textContent = `${live() >= 0 ? '지금 시험하는 중' : '실제 학습 기록 재생'}, 오늘 ${data.used}/${data.cap}번 사용`;
  }
  function fill() { // what belongs to the generation that is on
    score = tried(g(), data.cases); const { was, now } = change(g()), c = g().changes[0], dot = (q) => el('i', TONE[q.status]), no = (q) => q.id.replace('g', ''), arrow = (q) => { const v = change(q); return typeof v.was === 'number' ? `${points(v.was)} → ${points(v.now)}` : WORD[q.status]; };
    const bars = el('div', 'scores'); TESTS.forEach(([split, , label], i) => { if (split !== 'train') return; const b = el('b'); b.style.width = `${100 * (score[i] ?? 0)}%`; bars.append(el('p', '', el('span', '', label), el('strong', '', score[i] === null ? '기록 없음' : points(score[i]))), el('i', '', b)); });
    const recent = el('ol'), from = Math.max(0, Math.min(n - 2, list.length - 5)); for (const q of list.slice(from, from + 5).reverse()) { const b = el('button', q === g() ? 'on' : '', el('span', '', no(q)), dot(q), el('strong', '', nameOf(q.changes[0])), el('em', '', arrow(q))); b.onclick = () => choose(list.indexOf(q)); recent.append(el('li', '', b)); }
    side.replaceChildren(el('div', 'nowtry', el('p', '', el('span', '', running() ? '지금 시험하는 변경' : '이 세대가 시험한 변경'), el('span', '', `${no(g())}세대`)), el('strong', '', nameOf(c)), el('b', '', typeof was === 'number' ? `${points(was)}  →  ${points(now)}` : running() ? '점수를 재는 중' : '점수 기록 없음'), g().changes.length > 1 ? el('span', '', `함께 바꾼 것: ${g().changes.slice(1).map(nameOf).join(', ')}`) : null), el('div', '', el('h3', '', '연습 문제 점수'), bars), el('div', '', el('p', '', el('span', '', '세대별 연습 점수'), el('strong', 'mint', points(data.skill.train))), curve()), el('div', '', el('h3', '', '최근 세대'), recent)); wire(); paint();
  }
  function curve() { // the kept line in steps, the dropped ones as dots beside it
    const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), put = (tag, a) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); s.append(e); }, all = list.map((q) => ({ q, now: change(q).now })), known = all.filter((d) => typeof d.now === 'number'); s.setAttribute('viewBox', '0 0 260 64'); s.setAttribute('aria-hidden', 'true'); if (!known.length) return s;
    const lo = Math.min(...known.map((d) => d.now)) - 0.04, hi = Math.max(...known.map((d) => d.now)) + 0.04, x = (i) => 8 + (244 * i) / Math.max(1, list.length - 1), y = (v) => 58 - (52 * (v - lo)) / (hi - lo); let d = '', last = null; all.forEach(({ q, now }, i) => { if (q.status !== 'kept' || typeof now !== 'number') return; d += last === null ? `M${x(i)} ${y(now)}` : `H${x(i)}V${y(now)}`; last = now; }); if (d) put('path', { d: `${d}H252`, class: 'step' }); all.forEach(({ q, now }, i) => { if (typeof now === 'number') put('circle', { cx: x(i), cy: y(now), r: i === n ? 4.5 : 3, class: `${TONE[q.status]}${i === n ? ' on' : ''}` }); }); return s;
  }
  function paint() { // what is lit in this phase
    const on = phase !== 'idle', reached = (i) => score[i] !== null && (running() || done() || (phase === 'test' && i <= at)); for (const l of lines) l.e.classList.toggle('on', on && mine(l.c)); [...cards.children].forEach((e) => e.classList.toggle('on', lines.some((l) => l.card === e && l.e.classList.contains('on'))));
    boxes.forEach((e, i) => { e.classList.toggle('on', on && reached(i)); e.classList.toggle('full', on && reached(i) && score[i] > 0.97); e.lastChild.textContent = on && reached(i) ? points(score[i]) : `${e.dataset.many}개`; }); const word = done() && !running() ? g().status : 'trying'; pill.textContent = phase === 'idle' ? '다음 세대' : WORD[word]; pill.className = `pill ${phase === 'idle' ? '' : TONE[word]}`;
    if (!gl) return; const tint = TINT[done() && !running() ? TONE[g().status] : 'base']; for (const l of links) { l.want = l.kind === 'core' ? +l.to.classList.contains('on') : l.kind === 'card' ? +l.to.classList.contains('on') : l.kind === 'test' ? +(on && l.line.e.classList.contains('on') && reached(l.i)) : l.kind === 'pill' ? +done() : phase === 'back' ? (g().status === 'kept' ? 1 : 0.4) : 0; l.tint = l.kind === 'pill' || l.kind === 'home' ? tint : TINT.base; }
  }
  /** Lays the bundles between the parts as they stand on the page now. */
  function wire() {
    links = []; if (!gl) return; const box = screen.getBoundingClientRect(), W = box.width, H = box.height, r = (e) => { const q = e.getBoundingClientRect(); return { l: q.left - box.left, r: q.right - box.left, t: q.top - box.top, b: q.bottom - box.top, x: (q.left + q.right) / 2 - box.left, y: (q.top + q.bottom) / 2 - box.top }; }, o = r(core), tall = getComputedStyle(screen).getPropertyValue('--tall').trim() === '1', space = o.b - o.t - 56, c = { x: o.x, y: o.t + space / 2, R: Math.min(o.r - o.l, space) * (tall ? 0.36 : 0.37) };
    const flat = (p, q) => [p, [(p[0] + q[0]) / 2, p[1]], [(p[0] + q[0]) / 2, q[1]], q], down = (p, q) => [p, [p[0], (p[1] + q[1]) / 2], [q[0], (p[1] + q[1]) / 2], q], add = (l) => links.push({ level: 0, want: 0, tint: TINT.base, ...l }), list5 = [...cards.children]; ends = [];
    list5.forEach((e, i) => { const q = r(e), k = list5.length > 1 ? i / (list5.length - 1) : 0.5, a = tall ? Math.PI * (0.72 - 0.44 * k) : (k - 0.5) * 2.1, p = [c.x + Math.cos(a) * c.R, c.y + Math.sin(a) * c.R], to = tall ? [q.x, q.t] : [q.l, q.y]; ends.push([to, e]); add({ kind: 'core', to: e, many: 13, p: tall ? down(p, to) : [p, [p[0] + (to[0] - p[0]) * 0.5, p[1] + Math.sin(a) * 26], [to[0] - (to[0] - p[0]) * 0.5, to[1]], to] }); });
    const b = r(pill), last = r(boxes.at(-1).firstChild); if (!tall) {
      for (const l of lines) { const q = r(l.e), k = r(l.card), to = [q.l + 4, q.y]; ends.push([to, l.e]); add({ kind: 'card', to: l.e, many: 7, p: flat([k.r, k.y], to) }); }
      const now = lines.filter((l) => mine(l.c)); for (const l of now.length ? now.slice(0, 3) : []) boxes.forEach((e, i) => { const q = r(e.firstChild), k = r(l.e), to = [q.l - 2, q.y]; if (l === now[0]) ends.push([to, e]); add({ kind: 'test', line: l, i, many: now.length > 1 ? 4 : 6, p: flat([k.r + 4, k.y], to) }); });
      add({ kind: 'pill', many: 9, p: [[last.x, last.b + 4], [last.x, b.y], [last.x - 10, b.y], [b.r, b.y]] }); add({ kind: 'home', many: 10, p: [[b.l, b.y], [b.l - (b.l - c.x) * 0.55, b.y + 34], [c.x, b.y + 20], [c.x, o.b + 2]] });
    } else add({ kind: 'pill', many: 9, p: down([last.x, last.b + 4], [b.x, b.t]) });
    links = links.slice(0, LINKS); ends = ends.slice(0, ENDS); gl.lay(links, ends.map((e) => e[0]), W, H, c, data.variants.filter((q) => q.status === 'kept').length);
  }
  function go(to, i = 0) { phase = to; at = i; since = clock; if (to === 'verdict' || (to === 'back' && gl)) gl && (gl.punch = to === 'back' ? 1 : 0); paint(); }
  const LAST = { idle: 0.7, propose: 1.2, test: 0.42, verdict: 1.5, back: 1.9 };
  function step() {
    if (clock - since < LAST[phase]) return; if (running()) { if (phase === 'idle') go('propose'); return; } const ahead = (i) => { while (i < TESTS.length && score[i] === null) i++; return i < TESTS.length ? go('test', i) : go('verdict'); };
    if (phase === 'idle') go('propose'); else if (phase === 'propose') ahead(0); else if (phase === 'test') ahead(at + 1); else if (phase === 'verdict') go('back'); else if (!picked || clock - since > 6) { picked = false; const l = live(); n = l >= 0 ? l : (n + 1) % list.length; go('idle'); fill(); }
  }
  function choose(i) { n = i; picked = true; phase = 'idle'; fill(); if (still.matches || held) { go('back'); draw(0); } else go('propose'); }

  function draw(dt) { if (!gl) return; for (const l of links) l.level += (l.want - l.level) * (dt ? Math.min(1, dt * 4) : 1); gl.frame(clock, dt, links, ends.map(([, e]) => +e.classList.contains('on'))); }
  let was = 0, asked = false; const wake = () => { if (!asked && seen && !held && !document.hidden && !still.matches && list.length) { asked = true; was = 0; requestAnimationFrame(tick); } };
  function tick(t) { asked = false; if (!seen || held || document.hidden || still.matches) return; asked = true; requestAnimationFrame(tick); if (was && t - was < 22) return; const dt = was ? Math.min(0.1, (t - was) / 1000) : 0.016; was = t; clock += dt; step(); draw(dt); }
  stop.onclick = () => { held = !held; stop.textContent = held ? '이어서' : '멈춤'; wake(); }; document.addEventListener('visibilitychange', wake); new IntersectionObserver(([e]) => { seen = e.isIntersecting; wake(); }).observe(root);
  const settle = () => { stop.hidden = still.matches; if (list.length && still.matches) { go('back'); draw(0); } wake(); }; still.addEventListener('change', settle); try { gl = scene(canvas); } catch (e) { console.warn('loop picture:', e.message); canvas.remove(); } new ResizeObserver(() => { if (list.length) { wire(); paint(); draw(0); } }).observe(screen);

  return { show(v) {
    const first = !data, old = g()?.id; data = v; list = v.variants.filter((q) => q.status !== 'start' && q.changes?.length).map((q) => (q.status === 'trying' && !v.doing ? { ...q, status: 'stopped' } : q)); root.hidden = !list.length; if (root.hidden) return;
    const l = live(), k = list.findIndex((q) => q.id === old); n = l >= 0 ? l : first ? 0 : Math.max(0, k); build(); fill(); if (first) settle(); wake();
  } };
}

function scene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' }), stage = new THREE.Scene(), camera = new THREE.Camera(), dpr = Math.min(devicePixelRatio, 1.6); renderer.setPixelRatio(dpr);
  const look = { transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, side: THREE.DoubleSide }, size = { value: new THREE.Vector2(1, 1) }, time = { value: 0 };
  const ribbon = new THREE.ShaderMaterial({ ...look, blendDst: THREE.OneFactor, vertexShader: RIBBON.vertexShader, fragmentShader: RIBBON.fragmentShader, defines: { N: LINKS }, uniforms: { size, time, level: { value: new Array(LINKS).fill(0) }, tint: { value: Array.from({ length: LINKS }, () => new THREE.Vector3()) } } });
  const spark = new THREE.ShaderMaterial({ ...look, blendDst: THREE.OneMinusSrcAlphaFactor, vertexShader: SPARK.vertexShader, fragmentShader: SPARK.fragmentShader, defines: { M: ENDS }, uniforms: { size, time, orb: { value: new THREE.Vector2() }, radius: { value: 1 }, dpr: { value: dpr }, punch: { value: 0 }, rings: { value: 0 }, hot: { value: new Array(ENDS).fill(0) } } });
  const lines = new THREE.Mesh(new THREE.BufferGeometry(), ribbon), dots = new THREE.Points(new THREE.BufferGeometry(), spark); lines.frustumCulled = dots.frustumCulled = false; dots.renderOrder = 1; stage.add(lines, dots);
  const ball = [3, 0, 0, 0], seats = [0, 0, 0], rand = (i) => { const x = Math.sin(i * 127.1) * 43758.5; return x - Math.floor(x); }; for (let i = 0; i < 1500; i++) { const y = 1 - (2 * (i + 0.5)) / 1500, r = Math.sqrt(1 - y * y), a = i * 2.399963 + rand(i + 9) * 0.5; ball.push(0, rand(i), 0, 0); seats.push(r * Math.cos(a), y, r * Math.sin(a)); } // first the glowing shell, then the stars inside it
  for (let k = 0; k < 6; k++) for (let i = 0; i < 260; i++) { ball.push(1, 0, k, 0); seats.push((i / 260) * Math.PI * 2, 0, 0); }
  const set = (g, name, list, n) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(list), n));
  return { punch: 0,
    lay(links, ends, W, H, core, kept) {
      renderer.setSize(W, H, false); size.value.set(W, H); spark.uniforms.orb.value.set(core.x, core.y); spark.uniforms.radius.value = core.R; spark.uniforms.rings.value = Math.min(6, kept);
      const p = [[], [], [], []], strand = [], bundle = [], index = [], S = 36; links.forEach((l, b) => { for (let k = 0; k < l.many; k++) { const o = l.many > 1 ? (k / (l.many - 1)) * 2 - 1 : 0, seed = rand(b * 31 + k + 5); for (let i = 0; i <= S; i++) for (const side of [-1, 1]) { const at = bundle.length; l.p.forEach((q, j) => p[j].push(q[0], q[1])); strand.push(i / S, side, seed, o); bundle.push(b); if (i < S && side === -1) index.push(at, at + 1, at + 2, at + 1, at + 3, at + 2); } } });
      lines.geometry.dispose(); const g = (lines.geometry = new THREE.BufferGeometry()); p.forEach((q, j) => set(g, `p${j}`, q, 2)); set(g, 'strand', strand, 4); set(g, 'bundle', bundle, 1); set(g, 'position', new Array(bundle.length * 3).fill(0), 3); g.setIndex(index);
      dots.geometry.dispose(); const d = (dots.geometry = new THREE.BufferGeometry()), s = [...ball], q = [...seats]; ends.forEach(([x, y], i) => { s.push(2, 0, i, 0); q.push(x, y, 0); }); set(d, 'spark', s, 4); set(d, 'seat', q, 3); set(d, 'position', q, 3);
    },
    frame(t, dt, links, lit) { time.value = t; this.punch *= Math.exp(-dt * 1.8); spark.uniforms.punch.value = this.punch; const { level, tint } = ribbon.uniforms; for (let i = 0; i < LINKS; i++) { level.value[i] = links[i]?.level ?? 0; tint.value[i].fromArray(links[i]?.tint ?? TINT.base); } const hot = spark.uniforms.hot.value; for (let i = 0; i < ENDS; i++) hot[i] += ((lit[i] ?? 0) - hot[i]) * (dt ? Math.min(1, dt * 5) : 1); renderer.render(stage, camera); } };
}
