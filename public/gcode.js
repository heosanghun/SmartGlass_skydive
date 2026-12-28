// Reads the program the way a control does and returns every machine movement with its time. Used by the simulator and the tests.
export const RAPID = 24000, HOME_Z = 150, CHANGE_S = 5; // mm/min, mm, s

/** Tools by their T number (magazine numbers may have gaps); every tool the program cuts with must be described. */
export function toolTable(tools, moves) {
  const byNumber = new Map(tools.map((t) => [t.n, t])); if (byNumber.size !== tools.length) throw new Error('같은 공구 번호가 두 번 있습니다');
  for (const m of moves) if (m.tool && !byNumber.has(m.tool)) throw new Error(`${m.line + 1}행: T${m.tool} 공구 정보가 없습니다`);
  return byNumber;
}

export function readProgram(text) {
  const moves = [], lines = text.split(/\r?\n/);
  const p = { x: 0, y: 0, z: HOME_Z }; let g = 0, rel = false, f = 0, s = 0, t = 0, next = 0, on = false, coolant = false, cycle = null, initial = 0, time = 0;
  const push = (kind, line, to, sec) => {
    moves.push({ kind, line, x0: p.x, y0: p.y, z0: p.z, x1: to.x, y1: to.y, z1: to.z, start: time, dur: sec, f: kind === 'rapid' ? RAPID : f, s: on ? s : 0, tool: t, coolant });
    time += sec; Object.assign(p, to);
  };
  const go = (kind, line, to) => {
    const q = { ...p, ...to }, d = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    if (d < 1e-9) return;
    if (kind === 'cut' && !(f > 0)) throw new Error(`${line + 1}행: 이송 속도(F)가 없습니다`);
    if (kind === 'cut' && !on) throw new Error(`${line + 1}행: 주축이 멈춘 채 절삭합니다`);
    push(kind, line, q, (d / (kind === 'rapid' ? RAPID : f)) * 60);
  };
  function arc(line, w, ccw) {
    const cx = p.x + (w.I ?? 0), cy = p.y + (w.J ?? 0), r = Math.hypot(p.x - cx, p.y - cy), q = { x: w.X ?? p.x, y: w.Y ?? p.y, z: w.Z ?? p.z };
    if (Math.abs(Math.hypot(q.x - cx, q.y - cy) - r) > 0.01) throw new Error(`${line + 1}행: 원호의 끝점이 맞지 않습니다`);
    const a0 = Math.atan2(p.y - cy, p.x - cx); let sweep = Math.atan2(q.y - cy, q.x - cx) - a0;
    if (ccw) { while (sweep <= 1e-7) sweep += 2 * Math.PI; } else while (sweep >= -1e-7) sweep -= 2 * Math.PI;
    const n = Math.max(2, Math.ceil(Math.abs(sweep) / Math.min(0.35, 2 * Math.acos(Math.max(0, 1 - 0.01 / Math.max(r, 0.011)))))), z0 = p.z;
    for (let i = 1; i <= n; i++) go('cut', line, i === n ? q : { x: cx + r * Math.cos(a0 + (sweep * i) / n), y: cy + r * Math.sin(a0 + (sweep * i) / n), z: z0 + ((q.z - z0) * i) / n });
  }
  function drill(line, w) {
    Object.assign(cycle, Object.fromEntries(['Z', 'R', 'Q'].filter((k) => k in w).map((k) => [k, w[k]])));
    go('rapid', line, { x: w.X ?? p.x, y: w.Y ?? p.y }); go('rapid', line, { z: cycle.R });
    let z = cycle.R; const step = cycle.g === 83 && cycle.Q > 0 ? cycle.Q : Infinity;
    while (z > cycle.Z + 1e-9) {
      if (z < cycle.R) go('rapid', line, { z: Math.min(cycle.R, z + 0.5) });
      z = Math.max(cycle.Z, z - step); go('cut', line, { z }); go('rapid', line, { z: cycle.R });
    }
    if (cycle.back === 98) go('rapid', line, { z: Math.max(initial, cycle.R) });
  }
  let back = 98;
  for (let i = 0; i < lines.length; i++) {
    const body = lines[i].replace(/\([^)]*\)/g, '').trim(); if (!body || body === '%') continue;
    const w = {}, gs = [], ms = [];
    for (const [, k, v] of body.matchAll(/([A-Z])\s*(-?\d*\.?\d*)/g)) { const n = Number(v); if (v === '' || !Number.isFinite(n)) throw new Error(`${i + 1}행: 읽을 수 없는 코드 ${body}`); if (k === 'G') gs.push(n); else if (k === 'M') ms.push(n); else w[k] = n; }
    if ('F' in w) f = w.F; if ('S' in w) s = w.S; if ('T' in w) next = w.T;
    let home = false;
    for (const c of gs) {
      if (c <= 3) { g = c; cycle = null; } else if (c === 90) rel = false; else if (c === 91) rel = true; else if (c === 28) home = true;
      else if (c === 80) cycle = null; else if (c === 98 || c === 99) back = c;
      else if (c === 81 || c === 83) { cycle = { g: c }; initial = p.z; }
      else if (![17, 21, 40, 43, 49, 54, 94].includes(c)) throw new Error(`${i + 1}행: 지원하지 않는 G${c}`);
    }
    for (const m of ms) {
      if (m === 6) { if (on) throw new Error(`${i + 1}행: 주축이 도는 채 공구를 바꿉니다`); t = next; push('change', i, { ...p }, CHANGE_S); }
      else if (m === 3) on = true; else if (m === 5) on = false; else if (m === 8) coolant = true; else if (m === 9) coolant = false;
      else if (m !== 30) throw new Error(`${i + 1}행: 지원하지 않는 M${m}`);
    }
    if (home) { if ('Z' in w) go('rapid', i, { z: HOME_Z }); continue; }
    if (rel) continue;
    if (cycle) { cycle.back = back; if ('X' in w || 'Y' in w) drill(i, w); continue; }
    if (gs.includes(43)) { go('rapid', i, { z: w.Z }); continue; }
    if (!('X' in w || 'Y' in w || 'Z' in w || 'I' in w || 'J' in w)) continue;
    if (g >= 2) arc(i, w, g === 3); else go(g ? 'cut' : 'rapid', i, Object.fromEntries([['x', w.X], ['y', w.Y], ['z', w.Z]].filter(([, v]) => v !== undefined)));
  }
  return { moves, lines, seconds: time };
}
