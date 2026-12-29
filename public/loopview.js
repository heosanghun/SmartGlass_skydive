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
  vertexShader: `attribute vec2 p0,p1,p2,p3; attribute vec4 strand; attribute float bundle; uniform vec2 size; uniform float time; uniform vec3 run[N]; uniform vec3 tint[N]; varying float vT,vSide,vSeed,vLevel,vHead,vOpen; varying vec3 vTint;
  vec2 at(float t){float u=1.-t;return u*u*u*p0+3.*u*u*t*p1+3.*u*t*t*p2+t*t*t*p3;}
  void main(){float t=strand.x,seed=strand.z,o=strand.w; vec2 d=normalize(at(min(t+.01,1.))-at(max(t-.01,0.))+1e-4),n=vec2(-d.y,d.x); float open=sin(3.14159*t),far=clamp(distance(p0,p3)/150.,.35,1.); int b=int(bundle+.5);
    vec2 p=at(t)+n*(o*(.16+open)*11.*far+open*sin(t*6.+time*.6+seed*6.28)*4.*far*(.4+seed))+n*strand.y*(.65+run[b].x*.6+1.5*exp(-pow((t-run[b].z)*13.,2.))); vT=t; vSide=strand.y; vSeed=seed; vLevel=run[b].x*smoothstep(run[b].y+.03,run[b].y-.05,t); vOpen=run[b].x; vHead=run[b].z-t+(seed-.5)*.07; vTint=tint[b]; gl_Position=vec4(p.x/size.x*2.-1.,1.-p.y/size.y*2.,0.,1.);}`,
  fragmentShader: `precision highp float; uniform float time; varying float vT,vSide,vSeed,vLevel,vHead,vOpen; varying vec3 vTint;
  void main(){float q=fract(vT*.8-time*(.3+.22*vSeed)+vSeed*7.),pulse=exp(-pow((q-.5)*9.,2.)),edge=1.-vSide*vSide; float a=edge*(.13+vLevel*(.34+1.2*pulse))*smoothstep(0.,.03,vT)*smoothstep(1.,.97,vT),comet=vOpen*edge*(exp(-vHead*vHead*700.)*1.6+step(0.,vHead)*exp(-vHead*6.)*.7)*smoothstep(1.25,1.,vHead+vT); gl_FragColor=vec4(mix(vTint,vec3(1.),min(1.,vLevel*(.25+.6*pulse)+comet*.7))*(a+comet),a+comet);}`,
};
const SPARK = {
  vertexShader: `attribute vec4 spark; attribute vec3 seat; uniform vec2 size,orb; uniform float time,radius,dpr,punch,rings,hot[M],charge,spin,many; uniform vec4 shot[3]; varying float vA,vKind,vGlint; varying vec3 vC;
  void main(){float kind=spark.x,s=spark.y; vec2 p; float px; vKind=kind; vGlint=0.;
    if(kind<.5){float a=time*.16; vec3 q=vec3(seat.x*cos(a)+seat.z*sin(a),seat.y,-seat.x*sin(a)+seat.z*cos(a)); q*=1.+punch*.1*s-charge*.05*s; float wave=0.; float c=.94,k=.34; q=vec3(q.x,q.y*c-q.z*k,q.y*k+q.z*c); for(int i=0;i<3;i++){if(float(i)>=many)break; float way=acos(clamp(dot(normalize(q),vec3(shot[i].xy,0.)),-1.,1.)); wave+=exp(-pow((way-shot[i].z*3.4)*3.6,2.))*exp(-shot[i].z*1.1);} q*=1.+wave*.07*s;
      p=orb+q.xy*radius*.97; float rim=1.-abs(q.z),flash=pow(max(0.,sin(time*(.7+1.9*fract(s*17.3))+s*91.)),26.)*step(.72,fract(s*7.7)); vA=(.12+.6*pow(rim,3.)+.55*step(.9,s))*(.75+.25*sin(time*1.7+s*40.))*(1.+punch+charge*.9)+wave*1.3+flash; vC=mix(vec3(.45,.65,1.),vec3(.92,.97,1.),min(1.,s*.6+rim*.4+wave)); vC=mix(vC,fract(s*53.)<.16?vec3(1.,.82,.5):fract(s*53.)<.34?vec3(.45,1.,.9):vec3(1.),flash*.75); vGlint=clamp(flash+wave*step(.93,s),0.,1.); px=.9+1.5*s*s+vGlint*(3.+10.*pow(fract(s*31.),3.))+wave*.8;}
    else if(kind<1.5){float r=spark.z,on=step(r+.5,rings),a=seat.x+spin*(.10+.04*r)*(mod(r,2.)<.5?1.:-1.),tilt=.5+r*.8; vec2 e=vec2(cos(a),sin(a)*.34)*(1.2+r*.05); p=orb+vec2(e.x*cos(tilt)-e.y*sin(tilt),e.x*sin(tilt)+e.y*cos(tilt))*radius; vA=on*step(.985,length(p-orb)/radius)*(.5+charge*.5+punch*.4)*pow(.5+.5*sin(a*1.+r*2.1),3.); vC=vec3(.36,.95,.74); px=1.3;}
    else if(kind<2.5){int i=int(spark.z+.5); p=seat.xy; vA=hot[i]; vC=vec3(.8,.9,1.); px=17.;}
    else if(kind<3.5){int i=int(spark.z+.5); vec4 h=shot[i]; float age=h.z-s*.12,life=.55+1.25*spark.w*spark.w,on=step(0.,age)*step(age,life),k=age/life,base=atan(h.y,h.x),wide=(seat.x-.5)*(.5+1.5*seat.y),a=base+wide*(.55+.9*fract(h.w*3.7)); // embers thrown out where the light leaves: fast at first, then drifting
      vec2 from=vec2(cos(base+wide*.35),sin(base+wide*.35)),go=vec2(cos(a),sin(a)); float far=(.25+1.5*spark.w)*(1.-exp(-3.2*max(age,0.))); vec2 side=vec2(-go.y,go.x); p=orb+radius*(from*1.01+go*far+side*sin(age*7.+s*40.)*.05*age+vec2(0.,.16*age*age)); float cool=smoothstep(.0,.4,k); vA=on*(1.-k)*(1.-k)*1.7*(.6+.4*sin(age*46.+s*60.)); vC=mix(vec3(1.),s<.45?vec3(1.,.66,.26):s<.7?vec3(.42,1.,.86):vec3(.45,.68,1.),cool); vGlint=on*step(.8,s)*(1.-k); px=1.5+2.2*seat.z+vGlint*7.;}
    else {float k=fract(s+charge),near=1.+(1.-k)*(.5+.7*seat.y),a=seat.x*6.2832+(1.-k)*1.9; p=orb+vec2(cos(a),sin(a))*near*radius; vA=smoothstep(0.,.2,charge)*step(.001,charge)*sqrt(k)*1.3; vC=mix(vec3(.4,.65,1.),vec3(1.),k); px=1.6+2.*seat.z;} // light drawn in before it goes out
    gl_PointSize=px*dpr*1.6; gl_Position=vec4(p.x/size.x*2.-1.,1.-p.y/size.y*2.,0.,1.);}`,
  fragmentShader: `precision highp float; varying float vA,vKind,vGlint; varying vec3 vC; void main(){vec2 q=(gl_PointCoord-.5)*2.; float d=length(q),soft=exp(-d*d*4.5)-.011; if(vGlint>.02){float cross=exp(-abs(q.x)*26.)*exp(-abs(q.y)*3.2)+exp(-abs(q.y)*26.)*exp(-abs(q.x)*3.2); soft=mix(soft,exp(-d*d*60.)*1.4+cross*(1.-smoothstep(.6,1.,d)),vGlint);} float a=min(1.5,vA)*soft; if(a<.004)discard; gl_FragColor=vec4(vC*a,min(1.,a));}`,
};
/** The engine itself: a glowing shell with currents in it, instrument rings around it, and what happens where light leaves: flash, flare, waves over the shell. Lengths count in radii. */
const ORB = {
  vertexShader: `uniform vec2 size,orb; uniform float radius; varying vec2 vP; void main(){vP=position.xy*WIDE; vec2 p=orb+vP*radius; gl_Position=vec4(p.x/size.x*2.-1.,1.-p.y/size.y*2.,0.,1.);}`,
  fragmentShader: `precision highp float; uniform float time,punch,charge,spin,many,style,echo,px; uniform vec4 shot[3]; uniform vec3 echoC; varying vec2 vP;
  float hash(vec3 p){p=fract(p*.3183+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
  float noise(vec3 x){vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
  float hex(vec2 p){p*=vec2(1.,1.1547); p.y+=mod(floor(p.x),2.)*.5; p=abs(fract(p)-.5); return abs(max(p.x*1.5+p.y,p.y*2.)-1.);}
  float line(float d,float w){return smoothstep(w+px,w-px*.2,abs(d));}
  void main(){vec2 p=vP; float r=length(p),e=r-1.,a=atan(p.y,p.x),turn=a/6.28318; if(r>WIDE*.995)discard; vec2 u=p/max(r,1e-4); vec3 c=vec3(0.);
    float power=charge*.8+punch,rim=exp(-e*e*1500.)*.85,skin=exp(-abs(e)*(e>0.?6.5:8.))*.8*smoothstep(1.7,1.2,r); c+=vec3(.62,.8,1.)*rim*(1.+power*.35)+vec3(.2,.4,1.)*(skin*(1.+power*.9)+(1.-smoothstep(.55,1.02,r))*.1+smoothstep(.1,1.,r)*step(r,1.)*.16+.05*step(r,1.));
    float lit=0.,burst=0.; for(int i=0;i<3;i++){if(float(i)>=many)break; float age=shot[i].z; if(age>3.)continue; vec2 d=shot[i].xy,q=p-d; float m=max(0.,dot(u,d)),f=exp(-age*2.6),snap=exp(-age*9.);
      c+=mix(vec3(.35,.6,1.),vec3(1.),snap*.7+.2)*pow(m,14.)*exp(-abs(e)*(4.+age*5.))*f*1.5; // the shell glows where the light left
      c+=vec3(1.)*exp(-dot(q,q)*(34.+age*40.))*f*1.6+vec3(.45,.7,1.)*exp(-dot(q,q)*5.)*f*.55; // flash
      c+=vec3(.5,.76,1.)*exp(-abs(q.y)*(46.+90.*age))*exp(-abs(q.x)*(1.1+age))*f*1.15; // the wide flare of a film lens
      vec2 w=vec2(q.x*.5+q.y*.866,q.x*.866-q.y*.5),z=vec2(q.x*.5-q.y*.866,q.x*.866+q.y*.5); c+=vec3(.8,.9,1.)*(exp(-abs(w.x)*60.)*exp(-abs(w.y)*4.)+exp(-abs(z.x)*60.)*exp(-abs(z.y)*4.))*snap*.8;
      float go=1.-exp(-age*1.9),fade=exp(-age*2.1); vec3 off=vec3(-.012,0.,.012)*(style>2.5?2.6:.6); vec3 ring=exp(-pow((vec3(r)-1.-go*1.5-off)*(26.-8.*go),vec3(2.))); c+=ring*vec3(.7,.85,1.)*fade*(.18+.62*m); if(style<.5||style>2.5)c+=exp(-pow((r-1.-go*.8)*34.,2.))*vec3(.4,1.,.85)*fade*.4; // waves running out, the colours slightly apart
      if(r<1.){float way=acos(clamp(dot(p,d),-1.,1.)),wave=exp(-pow((way-age*3.4)*3.2,2.))*exp(-age*1.1); lit+=wave; burst+=f;}
    }
    if(r<1.02){float z=sqrt(max(0.,1.-r*r)),t=time*.16; vec3 s=vec3(p.x*cos(t)+z*sin(t),p.y,-p.x*sin(t)+z*cos(t)); float n=noise(s*3.1+vec3(0.,time*.22,0.))+.5*noise(s*6.7-vec3(time*.3,0.,0.)),vein=pow(max(0.,1.-abs(n-.75)*3.4),7.),edge=.18+.82*pow(1.-z,1.4); // currents inside the shell
      c+=mix(vec3(.18,.42,1.),vec3(.8,.93,1.),vein*.6)*vein*edge*(.32+power*.7+lit*1.5+(style>.5&&style<1.5?burst*1.1:0.));
      if(style>1.5&&style<2.5&&lit>.01)c+=vec3(.42,.9,1.)*smoothstep(.16,.02,hex(p/(.55+.45*z)*6.5))*lit*.85; // the shield shows its cells as the wave passes
      c+=vec3(.3,.55,1.)*lit*.2;
    } else {float n=noise(vec3(u*3.6,r*2.6-time*.7)); c+=vec3(.22,.46,1.)*exp(-e*4.2)*n*n*(.34+power*1.1)*smoothstep(1.9,1.1,r);} // corona
    float bright=.1+charge*.6+punch*.35; if(r>1.1&&r<1.62){ // instrument rings
      float g1=fract(turn*3.+spin*.05),g2=fract(turn*2.-spin*.034+.2),tick=abs(fract(turn*90.+spin*.12)-.5),big=abs(fract(turn*15.+spin*.02)-.5);
      c+=vec3(.42,.72,1.)*bright*(line(r-1.17,.006)*smoothstep(.0,.02,g1)*smoothstep(.72,.70,g1)+line(r-1.225,.017)*smoothstep(.12,.0,tick-.14)*step(.35,g2)*.65+line(r-1.31,.004)*step(g2,.62)+line(r-1.345,.013)*smoothstep(.02,.0,big-.03)*.8);
      float sweep=fract(turn-spin*.09); c+=vec3(.45,1.,.85)*line(r-1.31,.009)*pow(sweep,14.)*(.35+charge); }
    if(echo<2.4){float in_=clamp(echo/.5,0.,1.),out_=max(0.,echo-.5),R=echo<.5?1.+(1.-in_*in_)*1.2:1.+(1.-exp(-out_*1.8))*1.6; c+=echoC*exp(-pow((r-R)*22.,2.))*(echo<.5?in_*.7:exp(-out_*2.4)*1.1)+echoC*exp(-abs(e)*7.)*exp(-pow((echo-.55)*4.,2.))*.9;} // what comes home, and its answer
    c*=smoothstep(WIDE,WIDE*.62,r); c+=(hash(vec3(gl_FragCoord.xy,time))-.5)*.012*step(.02,c.b); gl_FragColor=vec4(c,clamp(max(max(c.r,max(c.g,c.b))*.9,(1.-smoothstep(.94,1.,r))*.8),0.,1.));}`,
};
const LINKS = 48, ENDS = 40, CHARGE = 0.75, WIDE = 2.7; // seconds in which the engine gathers light; how far its light reaches, in radii

/** Fills root with the picture and returns { show(v) }, to be called with every new record. */
export function loopView(root) {
  const still = matchMedia('(prefers-reduced-motion: reduce)'), canvas = el('canvas'), screen = el('div', 'screen'), heading = el('div', 'heading', el('h2', '', '재귀적 자기개선'), el('p', 'legend', el('span', 'kept', '채택'), el('span', 'dropped', '버림'), el('span', 'other', '되돌림, 중단'))), tiles = el('div', 'tiles'), core = el('div', 'core', el('strong', '', '개선 엔진'), el('span'));
  const cards = el('ul', 'cards'), rows = el('div', 'params'), tests = el('div', 'tests'), pill = el('div', 'pill'), side = el('div', 'side'), stop = el('button', 'stop', '멈춤'), foot = el('div', 'foot', el('span'), stop); canvas.setAttribute('aria-hidden', 'true'); screen.append(canvas, heading, tiles, core, cards, rows, tests, pill, side, foot); root.replaceChildren(screen);
  let data = null, list = [], topics = [], n = 0, phase = 'idle', at = 0, since = 0, links = [], ends = [], fired = false, fireAt = 0, shots = 0, held = false, seen = true, gl = null, clock = 0, picked = false, score = [], boxes = [], lines = [];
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
    const on = phase !== 'idle' && (phase !== 'propose' || fired), reached = (i) => score[i] !== null && (running() || done() || (phase === 'test' && i <= at)); for (const l of lines) l.e.classList.toggle('on', on && mine(l.c)); [...cards.children].forEach((e) => e.classList.toggle('on', lines.some((l) => l.card === e && l.e.classList.contains('on'))));
    boxes.forEach((e, i) => { e.classList.toggle('on', on && reached(i)); e.classList.toggle('full', on && reached(i) && score[i] > 0.97); e.lastChild.textContent = on && reached(i) ? points(score[i]) : `${e.dataset.many}개`; }); const word = done() && !running() ? g().status : 'trying'; pill.textContent = phase === 'idle' ? '다음 세대' : WORD[word]; pill.className = `pill ${phase === 'idle' ? '' : TONE[word]}`;
    if (!gl) return; const tint = TINT[done() && !running() ? TONE[g().status] : 'base']; for (const l of links) { l.want = l.kind === 'core' ? +l.to.classList.contains('on') : l.kind === 'card' ? +l.to.classList.contains('on') : l.kind === 'test' ? +(on && l.line.e.classList.contains('on') && reached(l.i)) : l.kind === 'pill' ? +done() : phase === 'back' ? (g().status === 'kept' ? 1 : 0.4) : 0; l.tint = l.kind === 'pill' || l.kind === 'home' ? tint : TINT.base; }
  }
  /** Lays the bundles between the parts as they stand on the page now. */
  function wire() {
    links = []; if (!gl) return; const box = screen.getBoundingClientRect(), W = box.width, H = box.height, r = (e) => { const q = e.getBoundingClientRect(); return { l: q.left - box.left, r: q.right - box.left, t: q.top - box.top, b: q.bottom - box.top, x: (q.left + q.right) / 2 - box.left, y: (q.top + q.bottom) / 2 - box.top }; }, o = r(core), tall = getComputedStyle(screen).getPropertyValue('--tall').trim() === '1', space = o.b - o.t - 56, c = { x: o.x, y: o.t + space / 2, R: Math.min(o.r - o.l, space) * (tall ? 0.36 : 0.37) };
    const flat = (p, q) => [p, [(p[0] + q[0]) / 2, p[1]], [(p[0] + q[0]) / 2, q[1]], q], down = (p, q) => [p, [p[0], (p[1] + q[1]) / 2], [q[0], (p[1] + q[1]) / 2], q], add = (l) => links.push({ level: 0, want: 0, open: 0, head: 9, tint: TINT.base, ...l }), list5 = [...cards.children]; ends = [];
    list5.forEach((e, i) => { const q = r(e), k = list5.length > 1 ? i / (list5.length - 1) : 0.5, a = tall ? Math.PI * (0.72 - 0.44 * k) : (k - 0.5) * 2.1, p = [c.x + Math.cos(a) * c.R, c.y + Math.sin(a) * c.R], to = tall ? [q.x, q.t] : [q.l, q.y]; ends.push([to, e]); add({ kind: 'core', to: e, dir: [Math.cos(a), Math.sin(a)], many: 13, p: tall ? down(p, to) : [p, [p[0] + (to[0] - p[0]) * 0.5, p[1] + Math.sin(a) * 26], [to[0] - (to[0] - p[0]) * 0.5, to[1]], to] }); });
    const b = r(pill), last = r(boxes.at(-1).firstChild); if (!tall) {
      for (const l of lines) { const q = r(l.e), k = r(l.card), to = [q.l + 4, q.y]; ends.push([to, l.e]); add({ kind: 'card', to: l.e, many: 7, p: flat([k.r, k.y], to) }); }
      const now = lines.filter((l) => mine(l.c)); for (const l of now.length ? now.slice(0, 3) : []) boxes.forEach((e, i) => { const q = r(e.firstChild), k = r(l.e), to = [q.l - 2, q.y]; if (l === now[0]) ends.push([to, e]); add({ kind: 'test', line: l, i, many: now.length > 1 ? 4 : 6, p: flat([k.r + 4, k.y], to) }); });
      add({ kind: 'pill', many: 9, p: [[last.x, last.b + 4], [last.x, b.y], [last.x - 10, b.y], [b.r, b.y]] }); add({ kind: 'home', many: 10, p: [[b.l, b.y], [b.l - (b.l - c.x) * 0.55, b.y + 34], [c.x, b.y + 20], [c.x, o.b + 2]] });
    } else add({ kind: 'pill', many: 9, p: down([last.x, last.b + 4], [b.x, b.t]) });
    links = links.slice(0, LINKS); ends = ends.slice(0, ENDS); gl.lay(links, ends.map((e) => e[0]), W, H, c, data.variants.filter((q) => q.status === 'kept').length);
  }
  function go(to, i = 0) { phase = to; at = i; since = clock; if (to === 'propose') { fired = false; fireAt = clock + CHARGE; } if (to === 'verdict' || (to === 'back' && gl)) gl && (gl.punch = to === 'back' ? 0.5 : 0); if (to === 'back' && gl && !still.matches) gl.home(clock, TINT[TONE[g().status]], g().status === 'kept' ? 1 : 0.45); if (to === 'test' && gl && !still.matches) { gl.home(clock - 0.5, TINT.base, 0.4); gl.punch = Math.max(gl.punch, 0.3); } paint(); }
  /** Light leaves the engine toward the lessons this generation changes; every time it looks a little different. */
  function fire() { fired = true; paint(); const out = links.filter((l) => l.kind === 'core' && l.want); for (const l of out) l.head = 0; if (out.length) gl?.shoot(clock, out.map((l) => l.dir), shots++ % 4); fireAt = running() ? clock + 4.2 : Infinity; }
  const LAST = { idle: 0.7, propose: 2.3, test: 0.6, verdict: 1.5, back: 1.9 };
  function step() {
    if (clock - since < LAST[phase]) return; if (running()) { if (phase === 'idle') go('propose'); return; } const ahead = (i) => { while (i < TESTS.length && score[i] === null) i++; return i < TESTS.length ? go('test', i) : go('verdict'); };
    if (phase === 'idle') go('propose'); else if (phase === 'propose') ahead(0); else if (phase === 'test') ahead(at + 1); else if (phase === 'verdict') go('back'); else if (!picked || clock - since > 6) { picked = false; const l = live(); n = l >= 0 ? l : (n + 1) % list.length; go('idle'); fill(); }
  }
  function choose(i) { n = i; picked = true; phase = 'idle'; fill(); if (still.matches || held) { go('back'); draw(0); } else go('propose'); }

  function draw(dt) { if (!gl) return; for (const l of links) { if (l.want && l.level < 0.03 && l.kind !== 'core') { l.head = 0; l.open = 0; } l.level += (l.want - l.level) * (dt ? Math.min(1, dt * 4) : 1); l.head += dt * (l.kind === 'core' ? 1.15 : 1.9); l.open = !dt || (l.want && l.level > 0.99) ? 1 : l.want ? Math.max(l.open, Math.min(1.1, l.head)) : l.level < 0.03 ? 0 : l.open; } gl.frame(clock, dt, phase === 'propose' && dt ? Math.max(0, 1 - (fireAt - clock) / CHARGE) : 0, links, ends.map(([, e]) => +e.classList.contains('on'))); }
  let was = 0, asked = false; const wake = () => { if (!asked && seen && !held && !document.hidden && !still.matches && list.length) { asked = true; was = 0; requestAnimationFrame(tick); } };
  function tick(t) { asked = false; if (!seen || held || document.hidden || still.matches) return; asked = true; requestAnimationFrame(tick); if (was && t - was < 22) return; const dt = was ? Math.min(0.1, (t - was) / 1000) : 0.016; was = t; clock += dt; step(); if (phase === 'propose' && clock >= fireAt) fire(); draw(dt); }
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
  const ribbon = new THREE.ShaderMaterial({ ...look, blendDst: THREE.OneFactor, vertexShader: RIBBON.vertexShader, fragmentShader: RIBBON.fragmentShader, defines: { N: LINKS }, uniforms: { size, time, run: { value: Array.from({ length: LINKS }, () => new THREE.Vector3()) }, tint: { value: Array.from({ length: LINKS }, () => new THREE.Vector3()) } } });
  const shared = { size, time, orb: { value: new THREE.Vector2() }, radius: { value: 1 }, punch: { value: 0 }, charge: { value: 0 }, spin: { value: 0 }, many: { value: 0 }, shot: { value: Array.from({ length: 3 }, () => new THREE.Vector4(1, 0, 9, 0)) } };
  const shell = new THREE.ShaderMaterial({ ...look, blendDst: THREE.OneMinusSrcAlphaFactor, vertexShader: ORB.vertexShader, fragmentShader: ORB.fragmentShader, defines: { WIDE: WIDE.toFixed(2) }, uniforms: { ...shared, style: { value: 0 }, echo: { value: 9 }, echoC: { value: new THREE.Vector3() }, px: { value: 0.01 } } });
  const spark = new THREE.ShaderMaterial({ ...look, blendDst: THREE.OneMinusSrcAlphaFactor, vertexShader: SPARK.vertexShader, fragmentShader: SPARK.fragmentShader, defines: { M: ENDS }, uniforms: { ...shared, dpr: { value: dpr }, rings: { value: 0 }, hot: { value: new Array(ENDS).fill(0) } } });
  const lines = new THREE.Mesh(new THREE.BufferGeometry(), ribbon), dots = new THREE.Points(new THREE.BufferGeometry(), spark); const orb = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shell); lines.frustumCulled = dots.frustumCulled = orb.frustumCulled = false; orb.renderOrder = 1; dots.renderOrder = 2; stage.add(lines, orb, dots); let began = -99, homed = -99;
  const ball = [], seats = [], rand = (i) => { const x = Math.sin(i * 127.1) * 43758.5; return x - Math.floor(x); }; for (let i = 0; i < 1500; i++) { const y = 1 - (2 * (i + 0.5)) / 1500, r = Math.sqrt(1 - y * y), a = i * 2.399963 + rand(i + 9) * 0.5; ball.push(0, rand(i), 0, 0); seats.push(r * Math.cos(a), y, r * Math.sin(a)); }
  for (let k = 0; k < 6; k++) for (let i = 0; i < 260; i++) { ball.push(1, 0, k, 0); seats.push((i / 260) * Math.PI * 2, 0, 0); }
  for (let i = 0; i < 540; i++) { ball.push(3, rand(i + 11), i % 3, rand(i + 777)); seats.push(rand(i + 3001), rand(i + 4001), rand(i + 5001)); } for (let i = 0; i < 260; i++) { ball.push(4, rand(i + 21), 0, 0); seats.push(rand(i + 6001), rand(i + 7001), rand(i + 8001)); } // embers, and the light drawn in
  const set = (g, name, list, n) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(list), n));
  return { punch: 0,
    shoot(t, ways, style) { began = t; shared.many.value = Math.min(3, ways.length); shell.uniforms.style.value = style; shared.shot.value.forEach((s, i) => { const [x, y] = ways[i % ways.length]; s.set(x, y, 0, rand(t + i)); }); this.punch = Math.max(this.punch, 0.8); },
    home(t, tint, much) { homed = t; shell.uniforms.echoC.value.fromArray(tint).multiplyScalar(much); },
    lay(links, ends, W, H, core, kept) {
      renderer.setSize(W, H, false); size.value.set(W, H); shared.orb.value.set(core.x, core.y); shared.radius.value = core.R; shell.uniforms.px.value = 1 / (core.R * dpr); spark.uniforms.rings.value = Math.min(6, kept);
      const p = [[], [], [], []], strand = [], bundle = [], index = [], S = 36; links.forEach((l, b) => { for (let k = 0; k < l.many; k++) { const o = l.many > 1 ? (k / (l.many - 1)) * 2 - 1 : 0, seed = rand(b * 31 + k + 5); for (let i = 0; i <= S; i++) for (const side of [-1, 1]) { const at = bundle.length; l.p.forEach((q, j) => p[j].push(q[0], q[1])); strand.push(i / S, side, seed, o); bundle.push(b); if (i < S && side === -1) index.push(at, at + 1, at + 2, at + 1, at + 3, at + 2); } } });
      lines.geometry.dispose(); const g = (lines.geometry = new THREE.BufferGeometry()); p.forEach((q, j) => set(g, `p${j}`, q, 2)); set(g, 'strand', strand, 4); set(g, 'bundle', bundle, 1); set(g, 'position', new Array(bundle.length * 3).fill(0), 3); g.setIndex(index);
      dots.geometry.dispose(); const d = (dots.geometry = new THREE.BufferGeometry()), s = [...ball], q = [...seats]; ends.forEach(([x, y], i) => { s.push(2, 0, i, 0); q.push(x, y, 0); }); set(d, 'spark', s, 4); set(d, 'seat', q, 3); set(d, 'position', q, 3);
    },
    frame(t, dt, charge, links, lit) { time.value = t; this.punch *= Math.exp(-dt * 1.8); shared.punch.value = this.punch; shared.charge.value = Math.min(1, charge); shared.spin.value += dt * (1 + charge * 9 + this.punch * 7); for (const s of shared.shot.value) s.z = t - began; shell.uniforms.echo.value = t - homed; const { run, tint } = ribbon.uniforms; for (let i = 0; i < LINKS; i++) { const l = links[i]; if (l) run.value[i].set(l.level, l.open, l.head); else run.value[i].set(0, 0, 9); tint.value[i].fromArray(links[i]?.tint ?? TINT.base); } const hot = spark.uniforms.hot.value; for (let i = 0; i < ENDS; i++) hot[i] += ((lit[i] ?? 0) - hot[i]) * (dt ? Math.min(1, dt * 5) : 1); renderer.render(stage, camera); } };
}
