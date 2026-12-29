// The floor of a free-form pocket when it is not flat: where it lies at (x, y), and how deep a cutter may go there. z = 0 is the face it is cut from, negative is into the part.
const RAD = Math.PI / 180, TAU = 2 * Math.PI, turnTo = (a) => ((a % TAU) + TAU) % TAU;
export const curved = (c) => Boolean(c.floor && c.floor.type !== 'flat');
export const deepest = (c) => (c.floor && ['slope', 'spiral', 'dome', 'ridge'].includes(c.floor.type) ? Math.max(c.depth, c.floor.end_depth) : c.depth);

/** Returns { at(x, y), drop(x, y, R, ball), steep }: the floor, the lowest a tool's tip may stand without touching it, and the steepest slope (rise over run). */
export function floorOf(c) {
  const f = c.floor ?? { type: 'flat' }, d = c.depth, e = f.end_depth, r = f.size, ux = Math.cos(f.angle * RAD), uy = Math.sin(f.angle * RAD);
  const under = (v, R, ball) => (ball ? R - Math.sqrt(Math.max(0, R * R - v * v)) : 0); // how much higher the cutter is v away from its middle
  if (f.type === 'flat') return { at: () => -d, drop: () => -d, steep: 0 };
  if (f.type === 'spiral') {
    const sweep = f.size * RAD, whole = Math.abs(sweep), side = Math.sign(sweep) || 1, a0 = f.angle * RAD, rest = TAU - whole;
    const along = (a) => { const t = turnTo((a - a0) * side); return t <= whole ? -d + ((d - e) * t) / whole : t < whole + rest / 2 ? -e : -d; };
    const at = (x, y) => along(Math.atan2(y - f.y, x - f.x)), rays = [a0, a0 + sweep, a0 + sweep + (side * rest) / 2];
    const drop = (x, y, R, ball) => {
      let z = at(x, y); for (let i = 1; i <= 8; i++) for (let k = 0; k < 32; k++) { const v = (R * i) / 8, a = (TAU * k) / 32; z = Math.max(z, at(x + v * Math.cos(a), y + v * Math.sin(a)) - under(v, R, ball)); }
      for (const a of rays) { const l = Math.max(0, (x - f.x) * Math.cos(a) + (y - f.y) * Math.sin(a)), v = Math.hypot(f.x + l * Math.cos(a) - x, f.y + l * Math.sin(a) - y); if (v < R) z = Math.max(z, Math.max(along(a - 1e-9), along(a + 1e-9)) - under(v, R, ball)); }
      return z;
    };
    return { at, drop, steep: Math.abs(d - e) / whole, turn: true }; // steep: per mm at 1 mm from the centre
  }
  // Every other floor depends on one distance only: how far along the slope, or how far from the centre or axis.
  const round = f.type === 'bowl' || f.type === 'dome', hollow = f.type === 'bowl' || f.type === 'trough';
  const sag = (s) => r - Math.sqrt(Math.max(0, r * r - s * s));
  const z = f.type === 'slope' ? (s) => -d + (d - e) * Math.min(1, Math.max(0, s / r)) : hollow ? (s) => (Math.abs(s) >= r ? 0 : Math.min(0, sag(s) - d)) : (s) => (Math.abs(s) >= r ? -e : Math.max(-e, -d - sag(s)));
  const dist = (x, y) => (f.type === 'slope' ? (x - f.x) * ux + (y - f.y) * uy : round ? Math.hypot(x - f.x, y - f.y) : (y - f.y) * ux - (x - f.x) * uy);
  const foot = hollow ? Math.sqrt(Math.max(0, r * r - Math.max(0, r - d) ** 2)) : Math.sqrt(Math.max(0, r * r - Math.max(0, r - (e - d)) ** 2)), kinks = f.type === 'slope' ? [0, r] : hollow ? [foot, -foot] : [0, foot, -foot];
  const drop = (x, y, R, ball) => { const s = dist(x, y); let top = z(s); for (let i = -20; i <= 20; i++) { const v = (R * i) / 20; top = Math.max(top, z(s + v) - under(v, R, ball)); } for (const k of kinks) if (Math.abs(k - s) < R) top = Math.max(top, z(k) - under(k - s, R, ball)); return top; };
  return { at: (x, y) => z(dist(x, y)), drop, steep: f.type === 'slope' ? Math.abs(d - e) / r : foot >= r * 0.999 ? 4 : Math.min(4, foot / Math.sqrt(r * r - foot * foot)) };
}
/** In words, for the screen. */
export function floorText(c) {
  const n = (v) => String(+v.toFixed(3)), f = c.floor; if (!curved(c)) return `깊이 ${n(c.depth)}`;
  return { slope: `경사 바닥, 깊이 ${n(c.depth)}→${n(f.end_depth)}`, spiral: `나선 바닥, 깊이 ${n(c.depth)}→${n(f.end_depth)}`, bowl: `오목한 구면 R${n(f.size)}, 깊이 ${n(c.depth)}`, dome: `볼록한 구면 R${n(f.size)}, 깊이 ${n(c.depth)}~${n(f.end_depth)}`, trough: `둥근 홈 바닥 R${n(f.size)}, 깊이 ${n(c.depth)}`, ridge: `볼록한 원통면 R${n(f.size)}, 깊이 ${n(c.depth)}~${n(f.end_depth)}` }[f.type];
}
/** The same features seen with the part turned over about Y: X changes sign. */
export function flip({ holes = [], pockets = [], cavities = [] } = {}) {
  const path = (p) => p.map((v) => ({ x: -v.x, y: v.y, bulge: -(v.bulge ?? 0) }));
  return { holes: holes.map((h) => ({ ...h, x: -h.x })), pockets: pockets.map((p) => ({ ...p, x: -p.x })), cavities: cavities.map((c) => ({ ...c, outline: path(c.outline), islands: c.islands.map(path), ...(c.floor && { floor: { ...c.floor, x: -c.floor.x, angle: 180 - c.floor.angle, size: c.floor.type === 'spiral' ? -c.floor.size : c.floor.size } }) })) };
}
