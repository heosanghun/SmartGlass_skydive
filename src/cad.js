import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PYTHON = process.env.FREECAD_PYTHON ?? 'C:/Program Files/FreeCAD 1.1/bin/python.exe';
const SCRIPT = fileURLToPath(new URL('../cad/build_part.py', import.meta.url));

/** Build STEP, STL, drawing and report for a spec that already passed validateSpec. */
export async function buildPart(spec, dir) {
  if (!existsSync(PYTHON)) throw new Error(`FreeCAD를 찾을 수 없습니다: ${PYTHON}`);
  await mkdir(dir, { recursive: true });
  const specPath = path.join(dir, 'spec.json');
  await writeFile(specPath, JSON.stringify(spec, null, 2));
  await new Promise((resolve, reject) => {
    execFile(PYTHON, [SCRIPT, specPath, dir], { timeout: 60_000, windowsHide: true }, (err, _out, stderr) => {
      if (!err) return resolve();
      const line = stderr.split('\n').find((l) => l.startsWith('BUILD_ERROR'));
      reject(new Error(err.killed ? '부품 생성이 60초 안에 끝나지 않았습니다' : `부품을 만들지 못했습니다: ${line?.slice(12).trim() ?? err.message.slice(0, 200)}`));
    });
  });
  return JSON.parse(await readFile(path.join(dir, 'report.json'), 'utf8'));
}
