import test from 'node:test';
import assert from 'node:assert/strict';
import { Stock, heightsFromStl, workpieceFromStl } from '../public/cutsim.js';

/** Closed boxes as one binary STL, outward faces counter-clockwise. */
function stl(boxes) {
  const tri = boxes.flatMap(([x0, y0, z0, x1, y1, z1]) => {
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    return [[4, 5, 6, 7], [3, 2, 1, 0], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].flatMap(([a, b, c, d]) => [[v[a], v[b], v[c]], [v[a], v[c], v[d]]]);
  });
  const out = new DataView(new ArrayBuffer(84 + tri.length * 50)); out.setUint32(80, tri.length, true);
  tri.forEach((t, i) => t.flat().forEach((c, k) => out.setFloat32(96 + i * 50 + k * 4, c, true)));
  return out.buffer;
}
const stock = { shape: 'box', length: 40, width: 20, top: 0, bottom: -30, cx: 20, cy: 10 }, at = (g, x, y) => g.h[Math.round((y - g.y0) / g.cell) * g.nx + Math.round((x - g.x0) / g.cell)];
const end = { type: 'end', d: 10 };

test('a later setup starts from the shape the one before left', () => {
  const grid = new Stock(stock, 20_000); grid.startFrom(workpieceFromStl(stl([[0, 0, 0, 20, 20, 30], [20, 0, 0, 40, 20, 10]]), grid, 30, -30));
  assert.ok(Math.abs(at(grid, 10, 10)) < 1e-4); assert.ok(Math.abs(at(grid, 30, 10) + 20) < 1e-4);
  assert.equal(grid.cut(end, { x: 30, y: 10, z: 5 }, { x: 30, y: 10, z: -15 }), 0); // air above the low step
});
test('a plate cut through over a hollow opens it, and a cut that stops in the plate does not', () => {
  const grid = new Stock(stock, 20_000), piece = workpieceFromStl(stl([[0, 0, 20, 40, 20, 30], [0, 0, 0, 40, 20, 5]]), grid, 30, -30);
  grid.startFrom(piece); assert.equal(piece.hollows.length, 1);
  grid.cut(end, { x: 10, y: 10, z: 5 }, { x: 10, y: 10, z: -9 }); assert.ok(Math.abs(at(grid, 10, 10) + 9) < 1e-4);
  const v = grid.cut(end, { x: 30, y: 10, z: 5 }, { x: 30, y: 10, z: -12 });
  assert.ok(Math.abs(at(grid, 30, 10) + 25) < 1e-4); assert.ok(Math.abs(v / (Math.PI * 250) - 1) < 0.03, `${v}`); // only the 10 mm plate was there
  grid.reset(); assert.ok(Math.abs(at(grid, 30, 10)) < 1e-4);
});
test('walls exactly on the measuring lines leave no gap in a shape', () => {
  const grid = new Stock(stock, 3_200), h = heightsFromStl(stl([[0, 0, 0, 20, 20, 30], [20, 0, 0, 40, 20, 30]]), grid, 30, -30);
  for (let x = 1; x < 39; x++) assert.ok(Math.abs(h[Math.round((10 - grid.y0) / grid.cell) * grid.nx + Math.round((x - grid.x0) / grid.cell)]) < 1e-4);
});
test('going straight up where a slope ended touches nothing', () => {
  for (const type of ['ball', 'end']) {
    const grid = new Stock(stock, 80_000), tool = { type, d: 10 }, a = { x: 8, y: 10, z: 0 }, b = { x: 30, y: 10, z: -12 };
    assert.ok(grid.cut(tool, a, b) > 100); assert.ok(grid.cut(tool, b, { ...b, z: 5 }) < 1e-3, type);
  }
});
