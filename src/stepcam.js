import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gunzipSync, gzipSync } from 'node:zlib';
import { readProgram } from '../public/gcode.js';
import { stepPrograms } from './camstep.js';

// Working out the paths of a part from its shape takes up to two minutes. It is done once, beside the server, and kept next to the part. The number changes when the way of planning does.
const WAY = 2, file = (dir, side) => path.join(dir, `program-${WAY}-${side}.json.gz`), stock = (dir, side) => path.join(dir, `stock-${WAY}-${side}.bin.gz`), running = new Map();

/** The programs of a part that is known only by its shape. The first is written last: when it is there, all are. */
export const planned = (dir) => (existsSync(file(dir, 1)) ? 'ready' : running.has(dir) ? 'working' : null);
export function plan(dir, spec, holes, number) {
  if (existsSync(file(dir, 1))) return Promise.resolve(); if (running.has(dir)) return running.get(dir);
  const job = new Promise((resolve, reject) => { const w = new Worker(new URL(import.meta.url), { workerData: { dir, spec, holes, number }, resourceLimits: { maxOldGenerationSizeMb: 3000 } }); w.once('message', (m) => (m ? reject(new Error(m)) : resolve())); w.once('error', reject); w.once('exit', () => reject(new Error('경로 계산이 도중에 멈췄습니다'))); }).finally(() => running.delete(dir));
  running.set(dir, job); return job;
}
export const packed = (dir, side) => readFile(file(dir, side));
/** The workpiece as the clampings before this one leave it, for Stock.give(). Only for the sides (3 and up). */
export const given = (dir, side) => readFile(stock(dir, side));
export const has = (dir, side) => existsSync(file(dir, side));
export const program = async (dir, side) => JSON.parse(gunzipSync(await packed(dir, side)));

if (!isMainThread && workerData?.dir) {
  const { dir, spec, holes, number } = workerData;
  try {
    const b = readFileSync(path.join(dir, 'part.stl')), programs = stepPrograms(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), spec, holes, { number });
    for (const p of programs) { const { lines, seconds } = readProgram(p.gcode); Object.assign(p, { lines: lines.length - 1, seconds }); }
    for (const { given, ...p } of programs.reverse()) { if (given) writeFileSync(stock(dir, p.side), gzipSync(given)); writeFileSync(`${file(dir, p.side)}.tmp`, gzipSync(JSON.stringify(p))); renameSync(`${file(dir, p.side)}.tmp`, file(dir, p.side)); }
    parentPort.postMessage(null);
  } catch (e) { console.error('step program:', e); parentPort.postMessage('이 모양에서는 깎는 길을 계산하지 못했습니다'); }
}
