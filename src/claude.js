import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const MODEL = process.env.CLAUDE_MODEL ?? 'sonnet';
/** Reading a drawing and finding the cause of a mistake need the stronger model: it got 8 of 8 new practice drawings right; the quick one got 1 of 5 right on an earlier set. */
export const CAREFUL = process.env.CLAUDE_DRAWING_MODEL ?? process.env.CLAUDE_MODEL ?? 'opus';
let cwd;
/** Ask Claude Code for a structured reply, optionally about pictures (JPEG files). It runs without tools, so it can only answer, not act. */
export async function ask({ system, schema, text, images = [], timeout = 90_000, model = MODEL, effort }) {
  cwd ??= mkdtempSync(path.join(os.tmpdir(), 'skydive-')); // empty folder: no project context leaks in
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CLAUDECODE' && k !== 'CLAUDE_CODE_ENTRYPOINT'));
  const pictures = await Promise.all(images.map(async (f) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: (await readFile(f)).toString('base64') } })));
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', model, ...(effort ? ['--effort', effort] : []), '--tools', '', '--strict-mcp-config', '--setting-sources', '',
    '--no-session-persistence', '--disable-slash-commands', '--system-prompt', system, '--json-schema', JSON.stringify(schema)];
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.CLAUDE_BIN ?? 'claude', args, { cwd, env, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('클로드 응답이 너무 오래 걸립니다')); }, timeout);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`클로드 코드를 실행하지 못했습니다: ${e.message}`)); });
    child.stdin.on('error', () => {}); // it may exit before reading everything; "close" reports that
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      try {
        const last = out.trim().split('\n').findLast((l) => l.includes('"type":"result"')); if (!last) throw new Error(err.slice(0, 200) || `빈 응답 (${signal ?? code})`);
        const r = JSON.parse(last);
        if (r.is_error || !r.structured_output) throw new Error(String(r.result ?? '형식에 맞는 답이 없습니다').slice(0, 200));
        resolve(r.structured_output);
      } catch (e) { reject(new Error(`클로드 응답 오류: ${e.message}`)); }
    });
    child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [...pictures, { type: 'text', text }] } })}\n`);
  });
}
