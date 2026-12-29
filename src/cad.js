import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { heightsFromStl, Stock } from '../public/cutsim.js';
import { surface } from './learn/grade.js';
import { meshDiffers } from './solids.js';

const PYTHON = process.env.FREECAD_PYTHON ?? 'C:/Program Files/FreeCAD 1.1/bin/python.exe';
const SCRIPT = fileURLToPath(new URL('../cad/build_part.py', import.meta.url));

/** Share of the part's top and underside that does not lie where the dimensions put it. A solid modeller can fail, or mirror a shape, without saying so. */
export function misbuilt(spec, stl, cells = 30_000) {
  const s = surface(spec), H = s.H, bytes = stl.buffer.slice(stl.byteOffset, stl.byteOffset + stl.byteLength); let bad = 0, all = 0;
  for (const turned of [false, true]) {
    const g = new Stock({ shape: 'box', length: 2 * s.half[0], width: 2 * s.half[1], top: 0, bottom: -H }, cells), made = heightsFromStl(bytes, g, H, turned), want = new Float32Array(g.nx * g.ny);
    for (let k = 0; k < want.length; k++) { const x = g.x0 + (k % g.nx) * g.cell, y = g.y0 + Math.floor(k / g.nx) * g.cell; want[k] = !turned ? s.at(x, y) : s.at(-x, y) <= -H ? -H : -s.low(-x, y) - H; }
    for (let j = 1; j < g.ny - 1; j++) for (let i = 1; i < g.nx - 1; i++) { const k = j * g.nx + i; let lo = Infinity, hi = -Infinity; for (const a of [-g.nx, 0, g.nx]) for (const b of [-1, 0, 1]) { const v = want[k + a + b]; if (v < lo) lo = v; if (v > hi) hi = v; } all++; if (made[k] < lo - 0.1 || made[k] > hi + 0.1) bad++; } // right at an edge either height will do
  }
  return bad / all;
}
const run = (args, failed) => new Promise((resolve, reject) => {
  execFile(PYTHON, [SCRIPT, ...args], { timeout: 120_000, windowsHide: true }, (err, _out, stderr) => {
    if (!err) return resolve();
    const line = stderr.split('\n').find((l) => l.startsWith('BUILD_ERROR'));
    reject(new Error(err.killed ? `${failed}: 2분 안에 끝나지 않았습니다` : `${failed}: ${line?.slice(12).trim() ?? err.message.slice(0, 200)}`));
  });
});
/** Opens a finished 3D part from a STEP file: the shape is taken as it is, nothing is read from a drawing or guessed. */
export async function openStep(file, dir, name, material = 'AL6061') {
  if (!existsSync(PYTHON)) throw new Error(`FreeCAD를 찾을 수 없습니다: ${PYTHON}`);
  await mkdir(dir, { recursive: true });
  await run(['--step', file, dir, name, material], 'STP 파일을 열지 못했습니다');
  const read = async (n) => JSON.parse(await readFile(path.join(dir, n), 'utf8'));
  return { spec: await read('spec.json'), report: await read('report.json') };
}
/** Build STEP, STL, drawing and report for a spec that already passed validateSpec. */
export async function buildPart(spec, dir) {
  if (!existsSync(PYTHON)) throw new Error(`FreeCAD를 찾을 수 없습니다: ${PYTHON}`);
  await mkdir(dir, { recursive: true });
  const specPath = path.join(dir, 'spec.json');
  await writeFile(specPath, JSON.stringify(spec, null, 2));
  await run([specPath, dir], '부품을 만들지 못했습니다');
  const report = JSON.parse(await readFile(path.join(dir, 'report.json'), 'utf8'));
  const stl = await readFile(path.join(dir, 'part.stl'));
  if (spec.solids ? meshDiffers(spec, stl) > 0.004 : misbuilt(spec, stl) > 0.002) throw new Error('만들어진 입체가 치수와 맞지 않아 쓰지 않았습니다. 곡선이나 바닥 모양을 조금 바꿔 다시 말해 주세요.');
  return report;
}
