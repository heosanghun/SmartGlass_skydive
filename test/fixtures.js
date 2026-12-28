export const plate = {
  name: '브래킷', material: 'AL6061',
  base: { shape: 'box', length: 100, width: 60, diameter: 0, height: 15 },
  holes: [[-40, -20], [40, -20], [-40, 20], [40, 20]].map(([x, y]) => ({ x, y, diameter: 6.6, depth: 0, cbore_diameter: 11, cbore_depth: 6 })),
  pockets: [{ x: 0, y: 0, length: 40, width: 24, depth: 8, corner_radius: 4 }],
  cavities: [], corners: { type: 'fillet', size: 5 },
};
export const flange = {
  name: '플랜지', material: 'S45C',
  base: { shape: 'cylinder', length: 0, width: 0, diameter: 80, height: 20 },
  holes: [{ x: 0, y: 0, diameter: 25, depth: 0, cbore_diameter: 0, cbore_depth: 0 }, { x: 28, y: 0, diameter: 8, depth: 12, cbore_diameter: 0, cbore_depth: 0 }],
  pockets: [], cavities: [], corners: { type: 'chamfer', size: 2 },
};
