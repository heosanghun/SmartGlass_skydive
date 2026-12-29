import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

/** The sheet of a part that was built in dir, as a JPEG that a model can look at. Returns the file. */
export async function picture(dir, width = 2000) {
  const svg = (await readFile(path.join(dir, 'drawing.svg'), 'utf8')).replaceAll('currentColor', '#111').replace('<svg ', `<svg width="${width}" `), file = path.join(dir, 'sheet.jpg');
  await sharp(Buffer.from(svg)).flatten({ background: '#fff' }).jpeg({ quality: 90 }).toFile(file); return file;
}
