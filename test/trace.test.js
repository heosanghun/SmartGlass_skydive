import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { assemble, inWords, outlineInWords, trace } from '../src/trace.js';

test('lines, arcs and circles are measured to a fraction of a millimetre, thin dimension lines are lighter', async () => {
  const k = 12, W = 1100, H = 900, X = (x) => W / 2 + x * k, Y = (y) => H / 2 - y * k, line = (a, b, w = 3) => `<path d="M${X(a[0])} ${Y(a[1])}L${X(b[0])} ${Y(b[1])}" stroke-width="${w}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" fill="none" stroke="#333"><rect x="${X(-40)}" y="${Y(30)}" width="${80 * k}" height="${60 * k}" stroke-width="3"/><circle cx="${X(-20)}" cy="${Y(10)}" r="${6.4 * k}" stroke-width="3"/>${line([-40, -20], [25, -20])}${line([25, -20], [40, 14.28])}${line([10, 20], [10, 5])}${line([10, 5], [25, 5])}<path d="M${X(10)} ${Y(20)}A${15 * k} ${15 * k} 0 0 1 ${X(25)} ${Y(5)}" stroke-width="3"/>${line([-35, -10], [-5, -10], 1)}</svg>`;
  const { data, info } = await sharp({ create: { width: W, height: H, channels: 3, background: '#e8eef2' } }).composite([{ input: Buffer.from(svg) }]).blur(1.5).greyscale().raw().toBuffer({ resolveWithObject: true });
  const found = trace({ data, w: info.width, h: info.height, k, cx: W / 2, cy: H / 2 }, [40, 30]), near = (a, b, d = 0.15) => assert.ok(Math.abs(a - b) < d, `${a} is not ${b}`);
  const { shapes, strong } = found, hole = shapes.find((s) => s.whole); near(hole.x, -20); near(hole.y, 10); near(hole.r, 6.4); const arc = shapes.find((s) => s.r && !s.whole); near(arc.x, 10, 0.3); near(arc.y, 5, 0.3); near(arc.r, 15, 0.3); near(arc.length, 23.6, 1.5);
  const [round, joined] = assemble([hole, shapes.find((s) => !s.r && Math.abs(s.ends[0][1] + 20) < 0.2 && Math.abs(s.ends[1][1] + 20) < 0.2), shapes.find((s) => !s.r && Math.abs(s.nx) > 0.5 && Math.abs(s.ny) > 0.2)], [40, 30]); assert.equal(joined.closed, false); assert.equal(joined.whole, true); assert.ok(joined.points.some((p) => Math.hypot(p.x - 25, p.y + 20) < 0.2)); assert.match(outlineInWords(round), /^closed: .*bulge 0\.4142 \[R6\.4\]/);
  const flat = shapes.find((s) => !s.r && Math.abs(s.ends[0][1] + 20) < 0.2 && Math.abs(s.ends[1][1] + 20) < 0.2); near(flat.length, 65, 1.5); const tilted = shapes.find((s) => !s.r && Math.abs(s.nx) > 0.5 && Math.abs(s.ny) > 0.2); near(tilted.length, 37.4, 1.5); assert.ok(shapes.filter((s) => s.strong < 0.75 * strong).every((s) => Math.abs(s.ends[0][1] + 10) < 0.3)); assert.equal(shapes.length <= 8, true);
  const words = inWords(found); assert.match(words.join('\n'), /line.*meets #\d+ at \(25, -20\)/); assert.match(words.join('\n'), /circle centre \(-20, 10\) R6\.4, dark 1/); assert.match(words.join('\n'), /through \(20\.\d, 15\.\d\).*centre \(10, 5\) R15/);
});
