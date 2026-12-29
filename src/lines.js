import sharp from 'sharp';
import { numbered, ridges, shapes } from './trace.js';

const K = 4;
/** Enlarged pictures carry how much they were enlarged as their density, 1000 for the size of the original. */
export const zoomed = (grow) => ({ density: Math.round(1000 * grow) });
export async function zoomOf(file) { const { density } = await sharp(file).metadata(); return density > 500 ? density / 1000 : 1; }
/** Finds the lines and circles in one enlarged view and draws their numbers on it. Lengths in units of four pixels; across from the left, up from the bottom. */
export async function findLines(file, to) {
  const { data, info: { width: w, height: h } } = await sharp(file).greyscale().raw().toBuffer({ resolveWithObject: true }), all = ridges({ data, w, h, k: K, cx: 0, cy: h }), s = all.map((p) => p.s).sort((a, b) => a - b), dark = s[Math.floor(s.length * 0.95)] || 1;
  const found = shapes(all.filter((p) => p.s > 0.35 * dark), 75).filter((l) => (l.r ? l.r > 1.5 : l.length > 3)), svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="Arial" font-size="17">${numbered(found, (x) => x * K, (y) => h - y * K)}</svg>`;
  await sharp(file).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 90 }).toFile(to); return found.map(({ x, y, r, ends, whole, strong }) => ({ x, y, r, ends, whole, dark: strong / dark }));
}
