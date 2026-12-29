// Everything you see that is not the workpiece: the machining centre, the vise or chuck, holders and cutting tools. Millimetres, Z up.
import * as THREE from 'three';
const std = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
export const MAT = {
  paint: std(0xe4e7e8, 0.05, 0.45), dark: std(0x33393e, 0.2, 0.55), accent: std(0xd8a02e, 0.1, 0.5), iron: std(0x8b9297, 0.85, 0.42), steel: std(0xc9ced2, 1, 0.24),
  black: std(0x24282b, 0.7, 0.38), carbide: std(0x9aa1a8, 1, 0.22), gold: std(0xd9a83c, 1, 0.3), rubber: std(0x15181a, 0, 0.8), wall: std(0xaab2b7, 0.35, 0.5, { side: THREE.DoubleSide }), hose: std(0xe07b28, 0.1, 0.5),
};
export function box(w, d, h, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; return m; }
export function cyl(r0, r1, h, mat, z = 0, seg = 40) { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, h, seg).rotateX(Math.PI / 2), mat); m.position.z = z + h / 2; m.castShadow = m.receiveShadow = true; return m; } // standing on z

// A twisted, fluted body. scale(z) shapes the tip; depth is how deep the flutes are cut.
function fluted(R, length, flutes, depth, helix, scale) {
  const N = 72, tip = Math.min(R * 1.2, length), rows = [0]; for (let i = 1; i <= 10; i++) rows.push((tip * i) / 10); const n = Math.max(8, Math.ceil((length - tip) / Math.max(1, R * 0.35))); for (let i = 1; i <= n; i++) rows.push(tip + ((length - tip) * i) / n);
  const pos = [], idx = [];
  rows.forEach((z) => {
    const s = scale(z), twist = (z * Math.tan(helix)) / R;
    for (let k = 0; k < N; k++) { const u = ((k / N) * flutes) % 1, a = (k / N) * 2 * Math.PI + twist, r = R * s * (u < 0.36 ? 1 - 0.05 * u : 1 - depth * Math.sin(((u - 0.36) / 0.64) * Math.PI) ** 0.7); pos.push(r * Math.cos(a), r * Math.sin(a), z); }
  });
  for (let j = 0; j < rows.length - 1; j++) for (let k = 0; k < N; k++) { const a = j * N + k, b = j * N + ((k + 1) % N); idx.push(a, b, b + N, a, b + N, a + N); }
  const c = pos.length / 3; pos.push(0, 0, 0); for (let k = 0; k < N; k++) idx.push(c, (k + 1) % N, k);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
export const HOLDER = 74; // tool projection starts this far below the spindle nose
export function makeTool(t) {
  const g = new THREE.Group(), R = t.d / 2, L = t.stick, spin = new THREE.Group(); g.add(spin);
  const body = (geometry, mat = MAT.carbide) => { const m = new THREE.Mesh(geometry, mat); m.castShadow = true; spin.add(m); };
  if (t.type === 'face') {
    spin.add(cyl(R * 0.93, R * 0.8, 20, MAT.black, 3)); spin.add(cyl(R * 0.62, R * 0.5, Math.max(1, L - 23), MAT.black, 23));
    for (let i = 0; i < t.flutes; i++) { const a = (i / t.flutes) * 2 * Math.PI, h = new THREE.Group(); h.rotation.z = a; const p = box(4, 9, 11, MAT.gold, R - 2.2, 0, 5.5); p.rotation.y = 0.06; h.add(p, box(9, 9, 9, MAT.steel, R - 7, 5, 9)); spin.add(h); }
  } else {
    const F = Math.min(L * 0.85, Math.max(3.2 * t.d, 10)), flat = 1;
    if (t.type === 'end') body(fluted(R, F, t.flutes, 0.36, 0.56, () => flat));
    else if (t.type === 'ball') body(fluted(R, F, 2, 0.3, 0.5, (z) => (z < R ? Math.max(0.03, Math.sqrt(Math.max(0, R * R - (R - z) ** 2)) / R) : 1)));
    else { const cone = t.type === 'drill' ? R / Math.tan((59 * Math.PI) / 180) : R; body(fluted(R, t.type === 'drill' ? F : Math.max(1.6 * t.d, cone + 2), 2, t.type === 'drill' ? 0.42 : 0.3, t.type === 'drill' ? 0.5 : 0.1, (z) => Math.min(1, Math.max(0.03, z / cone))), t.type === 'drill' ? MAT.gold : MAT.carbide); }
    const from = t.type === 'spot' || t.type === 'chamfer' ? Math.max(1.6 * t.d, R + 2) : F; if (L > from) spin.add(cyl(R * 0.985, R * 0.985, L - from, MAT.steel, from));
  }
  const nut = Math.max(R * 1.15 + 4, 14);
  if (t.type !== 'face') { spin.add(cyl(nut * 0.86, nut, 5, MAT.black, L)); const n = cyl(nut, nut, 15, MAT.black, L + 5, 12); spin.add(n); }
  spin.add(cyl(20, 23, 26, MAT.steel, L + (t.type === 'face' ? 0 : 20)), cyl(31.5, 31.5, 8, MAT.steel, L + 46), cyl(27, 27, 5, MAT.dark, L + 54), cyl(31.5, 31.5, 9, MAT.steel, L + 59));
  const blur = new THREE.Mesh(new THREE.CylinderGeometry(R * 1.005, R * 1.005, Math.max(1, Math.min(L, 3 * t.d) - R), 32, 1, true).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xcfd6db, metalness: 0.9, roughness: 0.3, transparent: true, opacity: 0.22, depthWrite: false }));
  blur.position.z = (Math.min(L, 3 * t.d) + R) / 2; blur.visible = false; if (t.type !== 'face') g.add(blur);
  g.userData = { spin, blur }; return g;
}

export function makeMachine(job) {
  const { stock, height: H } = job, k = Math.max(1, Math.max(stock.length, stock.width) / 260), root = new THREE.Group(), table = new THREE.Group(), head = new THREE.Group(), fixed = new THREE.Group();
  root.add(table, head, fixed);
  const held = job.vise ?? stock, jawTop = job.vise?.top ?? -(H + 1.5), seat = stock.bottom, viseH = 62, top = seat - viseH;
  // table with T-slots
  const tw = 760 * k, td = 410 * k; table.add(box(tw, td, 46, MAT.iron, 0, 0, top - 23));
  for (let i = -2; i <= 2; i++) table.add(box(tw + 0.5, 15, 1, MAT.rubber, 0, i * 76 * k, top + 0.1), box(tw + 0.6, 26, 12, MAT.rubber, 0, i * 76 * k, top - 24));
  table.add(box(tw * 0.96, 190 * k, 80, MAT.paint, 0, 0, top - 86));
  if (stock.shape === 'box') {
    const jw = Math.max(110, held.length * 0.92), yd = held.width / 2, len = stock.width + 170;
    table.add(box(jw + 24, len, 40, MAT.dark, 0, -14, top + 20), box(jw - 26, len - 24, viseH - 41, MAT.iron, 0, -12, top + 40 + (viseH - 41) / 2));
    const jaw = (s) => { const h = jawTop - top - 42; table.add(box(jw, 40, h, MAT.iron, 0, s * (yd + 8 + 20), top + 42 + h / 2), box(jw, 8, h - 6, MAT.steel, 0, s * (yd + 4), top + 45 + h / 2)); for (const x of [-0.3, 0.3]) { const b = cyl(5, 5, 1.5, MAT.black); b.position.set(x * jw, s * (yd + 28), jawTop + 0.4); table.add(b); } };
    jaw(1); jaw(-1);
    const screw = cyl(11, 11, 62, MAT.steel); screw.rotation.x = Math.PI / 2; screw.position.set(0, -len / 2 - 32, top + 24); table.add(screw);
    for (const x of [-1, 1]) for (const y of [-1, 1]) table.add(box(34, 20, 12, MAT.steel, x * (jw / 2 + 22), y * (len / 2 - 38) - 14, top + 6));
    if (held.width > 24) for (const s of [-1, 1]) table.add(box(held.length * 0.94, 6, 14, MAT.steel, 0, s * (yd - 7), seat - 7));
  } else {
    const r = held.length / 2; table.add(cyl(r + 58, r + 58, viseH - 6, MAT.iron, top)); table.add(cyl(r + 52, r + 52, 3, MAT.steel, top + viseH - 6));
    for (let i = 0; i < 3; i++) { const j = new THREE.Group(); j.rotation.z = (i / 3) * 2 * Math.PI + Math.PI / 2; const h = jawTop - (seat - 4); j.add(box(46, 24, h, MAT.steel, r + 23, 0, seat - 4 + h / 2), box(24, 24, 8, MAT.dark, r + 38, 0, jawTop - 3)); table.add(j); }
  }
  for (const o of table.children) { o.position.x += stock.cx ?? 0; o.position.y += stock.cy ?? 0; } // the part sits in the middle of the table wherever the program zero is
  // spindle head: local z=0 is the spindle nose
  head.add(cyl(44, 52, 34, MAT.steel, 0), cyl(66, 66, 50, MAT.dark, 34), box(210, 300, 330, MAT.paint, 0, 70, 84 + 165), box(212, 6, 26, MAT.accent, 0, -82, 130), box(150, 190, 190, MAT.dark, 0, 60, 84 + 330 + 95));
  const nozzles = []; for (const a of [-2.5, -0.64]) { const x = Math.cos(a) * 58, y = Math.sin(a) * 58; for (let i = 0; i < 6; i++) { const s = new THREE.Mesh(new THREE.SphereGeometry(6.4 - i * 0.5, 14, 10), i % 2 ? MAT.hose : MAT.dark); s.position.set(x * (1 - i * 0.045), y * (1 - i * 0.045), 26 - i * 9); s.castShadow = true; head.add(s); } nozzles.push(new THREE.Vector3(x * 0.76, y * 0.76, -24)); }
  // column, guideways, enclosure
  const back = 245 * k + 80, floor = top - 330, wx = 640 * k; fixed.add(box(300, 210, 1250, MAT.paint, 0, back + 105, floor + 625));
  for (const s of [-1, 1]) fixed.add(box(34, 26, 1050, MAT.steel, s * 100, back - 12, floor + 640));
  for (let i = 0; i < 14; i++) fixed.add(box(160, 8 + (i % 2) * 5, 30, MAT.dark, 0, back - 6, floor + 210 + i * 32));
  fixed.add(box(2 * wx, 1100 * k, 20, MAT.dark, 0, -40, floor - 10), box(2 * wx, 6, 1300, MAT.wall, 0, back + 215, floor + 650), box(6, 1000 * k, 1300, MAT.wall, -wx, -60, floor + 650), box(6, 1000 * k, 1300, MAT.wall, wx, -60, floor + 650));
  for (const s of [-1, 1]) { const tray = box(wx * 0.8, 900 * k, 8, MAT.wall, s * wx * 0.6, -40, floor + 90); tray.rotation.y = s * 0.32; fixed.add(tray); }
  const lamp = box(420, 26, 16, new THREE.MeshBasicMaterial({ color: 0xffffff }), 0, back - 60, floor + 1180); lamp.castShadow = false; fixed.add(lamp);
  // tool magazine and change arm
  const homeNose = 300, drum = new THREE.Group(); drum.position.set(-330 * k, back - 90, homeNose + 60);
  drum.add(cyl(150, 150, 26, MAT.paint, 20)); drum.add(cyl(60, 60, 34, MAT.accent, 18));
  const direct = job.tools.every((t) => t.n >= 1 && t.n <= 16), pocket = (n) => Math.max(0, direct ? (n || 1) - 1 : job.tools.findIndex((t) => t.n === n)); // tool n waits in pocket n while the numbers fit the 16 drawn
  for (let i = 0; i < 16; i++) { const a = (i / 16) * 2 * Math.PI, t = job.tools.find((v) => pocket(v.n) === i), p = new THREE.Group(); p.position.set(Math.cos(a) * 124, Math.sin(a) * 124, 0); p.add(cyl(22, 22, 40, MAT.dark, 0)); if (t) p.add(cyl(18, 24, 24, MAT.steel, -24), cyl(Math.min(t.d / 2, 24), Math.min(t.d / 2, 24), t.stick, t.type === 'drill' ? MAT.gold : MAT.carbide, -24 - t.stick)); drum.add(p); }
  fixed.add(drum);
  const arm = new THREE.Group(); arm.position.set(-105, 0, homeNose - 12); arm.add(cyl(26, 26, 200, MAT.steel, 8), box(250, 34, 16, MAT.steel)); for (const s of [-1, 1]) { const c = new THREE.Mesh(new THREE.TorusGeometry(34, 7, 10, 24, Math.PI * 1.2), MAT.dark); c.position.x = s * 105; c.rotation.z = s > 0 ? Math.PI * 1.9 : Math.PI * 0.9; arm.add(c); }
  arm.rotation.z = Math.PI / 2; fixed.add(arm);
  return { root, table, head, fixed, pocket, drum, arm, nozzles, homeNose, tableTop: top, tableSize: [tw, td], scale: k, inside: [wx - 20, back - 260] }; // inside: beyond this the camera would look at the walls from behind
}
