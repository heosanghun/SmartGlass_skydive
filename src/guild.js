// Milling programs of Cogni-OS Guild for the virtual machine: only read, only shown. Two ways in, the same files in both:
// a folder (data/guild/NAME/index.json, setup_N.json, setup_N_start|goal|part.stl) and Guild's own server on this computer.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { readProgram, toolTable } from '../public/gcode.js';
import { MATERIALS } from './spec.js';

const NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,79}$/u, FILE = /^setup_\d{1,2}(?:\.json|_(?:start|goal|part)\.stl)$/, HERE = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/;
const TYPES = ['face', 'end', 'ball', 'drill', 'spot', 'chamfer'], MAX = 40_000_000;
const num = (v, lo = -1e5, hi = 1e5) => typeof v === 'number' && v >= lo && v <= hi, text = (v, max = 300) => typeof v === 'string' && v.length <= max, list = (v, max, ok) => Array.isArray(v) && v.length <= max && v.every(ok);
export const GUILD_PATH = /^\/guild\/([^/]+)\/([^/]+)$/;

/** What is wrong with a job, or null. The screen trusts what passes here: it reads the numbers without looking again. */
export function jobProblem(j) {
  if (!j || typeof j !== 'object') return '작업이 아닙니다';
  const s = j.stock;
  if (!text(j.name) || !text(j.gcode, 5_000_000)) return '이름이나 프로그램이 없습니다';
  if (!s || s.shape !== 'box' || !num(s.length, 0.1) || !num(s.width, 0.1) || !num(s.top) || !num(s.bottom) || s.top <= s.bottom || !num(s.cx) || !num(s.cy) || typeof s.plain !== 'boolean') return '소재 크기가 잘못되었습니다';
  if (!num(j.height, 0.01) || !MATERIALS.includes(j.material)) return '높이나 소재가 잘못되었습니다';
  if (!list(j.tools, 99, (t) => t && Number.isInteger(t.n) && t.n > 0 && TYPES.includes(t.type) && num(t.d, 0.01, 500) && Number.isInteger(t.flutes) && num(t.flutes, 1, 20) && num(t.stick, 0.1, 1000) && text(t.name))) return '공구 정보가 잘못되었습니다';
  if (!list(j.ops, 500, (o) => o && text(o.name) && Number.isInteger(o.tool) && Number.isInteger(o.line) && o.line >= 0)) return '공정 목록이 잘못되었습니다';
  if (!list(j.warnings, 50, (w) => text(w, 500)) || !list(j.cones, 500, (c) => c && num(c.x) && num(c.y) && num(c.r, 0))) return '주의 사항이 잘못되었습니다';
  try { const p = readProgram(j.gcode); if (!(p.seconds > 0)) return '프로그램에 움직임이 없습니다'; toolTable(j.tools, p.moves); } catch (e) { return e.message; }
  return null;
}

const entry = (v, from) => (v && NAME.test(v.name) && list(v.setups, 99, (s) => s && Number.isInteger(s.n) && s.n > 0 && s.n < 100 && text(s.name)) && v.setups.length
  ? { name: v.name, from, setups: v.setups.map((s) => ({ n: s.n, name: s.name, status: s.status === 'ok' ? 'ok' : 'partial' })), left_out: (Array.isArray(v.left_out) ? v.left_out : []).filter((x) => x && Number.isInteger(x.n) && text(x.why, 500)).map(({ n, why }) => ({ n, why })) } : null);

export function createGuild({ dir, url = 'http://127.0.0.1:8097' } = {}) {
  if (url && !HERE.test(url)) throw new Error('GUILD_URL은 이 컴퓨터 안의 주소(http://127.0.0.1:포트)만 됩니다');
  const get = async (p, ms) => { const r = await fetch(url + p, { redirect: 'error', signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`Guild ${r.status}`); const b = Buffer.from(await r.arrayBuffer()); if (b.length > MAX) throw new Error('Guild 파일이 너무 큽니다'); return b; };
  async function folder() {
    const names = dir ? await readdir(dir, { withFileTypes: true }).catch(() => []) : [], out = [];
    for (const d of names) if (d.isDirectory() && NAME.test(d.name)) try { const v = entry(JSON.parse(await readFile(path.join(dir, d.name, 'index.json'), 'utf8')), 'folder'); if (v?.name === d.name) out.push(v); } catch { /* not packed completely */ }
    return out;
  }
  const served = async () => { try { return JSON.parse(await get('/jobs', 2000)).jobs.map((v) => entry(v, 'server')).filter(Boolean); } catch { return []; } }; // Guild is not running: nothing to report
  /** Every job, Guild's own server first where both have one of that name. */
  async function jobs() { const [a, b] = await Promise.all([url ? served() : [], folder()]); return [...a, ...b.filter((v) => !a.some((x) => x.name === v.name))].sort((x, y) => x.name.localeCompare(y.name, 'ko')); }
  /** One file of a job: a Buffer, or null when there is none. A job that the screen could not show is an error with the reason. */
  async function file(name, wanted) {
    if (!NAME.test(name) || !FILE.test(wanted)) return null;
    const from = (await jobs()).find((v) => v.name === name)?.from; if (!from) return null;
    let body; try { body = from === 'server' ? await get(`/jobs/${encodeURIComponent(name)}/${wanted}`, 20_000) : await readFile(path.join(dir, name, wanted)); } catch { return null; }
    if (wanted.endsWith('.json')) { let j = null; try { j = JSON.parse(body); } catch { /* said below */ } const problem = jobProblem(j); if (problem) throw Object.assign(new Error(`Guild 작업을 쓸 수 없습니다. ${problem}`), { job: true }); }
    return body;
  }
  return { jobs, file };
}
