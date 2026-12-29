import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { check, ruled } from './fit.js';
import { findLines } from './lines.js';
import { measureSection } from './section.js';

const beside = (workerData) => new Promise((resolve) => {
  const w = new Worker(new URL(import.meta.url), { workerData }), done = (v) => { clearTimeout(timer); resolve(v); w.terminate(); }, timer = setTimeout(() => done(null), 90_000);
  w.once('message', done); w.once('error', (e) => { console.error('measure:', e.message); done(null); });
});
/** check() and ruled() of fit.js beside the server: they take some seconds of pure calculation. Null when that fails: then the drawing is read as if there were no plan view. */
export const measure = (spec, file, to, how) => beside({ spec, file, to, how });
export const rule = (file, size, to) => beside({ file, size, to });
/** findLines() of lines.js, the same way. */
export const viewLines = (view, to) => beside({ view, to });
/** measureSection() of section.js, the same way: { top } or null. */
export const section = (cut, length, height) => beside({ cut, length, height });
if (!isMainThread && workerData?.cut) { const m = await measureSection(workerData.cut, workerData.length, workerData.height); parentPort.postMessage(m && { top: m.top }); }
if (!isMainThread && workerData?.view) parentPort.postMessage(await findLines(workerData.view, workerData.to));
if (!isMainThread && workerData?.size) parentPort.postMessage(await ruled(workerData.file, workerData.size, workerData.to));
if (!isMainThread && workerData?.spec) parentPort.postMessage(await check(workerData.spec, workerData.file, workerData.to, workerData.how));
