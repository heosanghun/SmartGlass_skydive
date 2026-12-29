import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { check, ruled } from './fit.js';

const beside = (workerData) => new Promise((resolve) => {
  const w = new Worker(new URL(import.meta.url), { workerData }), done = (v) => { clearTimeout(timer); resolve(v); w.terminate(); }, timer = setTimeout(() => done(null), 90_000);
  w.once('message', done); w.once('error', (e) => { console.error('measure:', e.message); done(null); });
});
/** check() and ruled() of fit.js beside the server: they take some seconds of pure calculation. Null when that fails: then the drawing is read as if there were no plan view. */
export const measure = (spec, file, to, how) => beside({ spec, file, to, how });
export const rule = (file, size, near, to) => beside({ file, size, near, to });
if (!isMainThread && workerData?.size) parentPort.postMessage(await ruled(workerData.file, workerData.size, workerData.near, workerData.to));
if (!isMainThread && workerData?.spec) parentPort.postMessage(await check(workerData.spec, workerData.file, workerData.to, workerData.how));
