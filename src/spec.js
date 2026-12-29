import { curved, deepest } from '../public/floor.js';
import { sectionsSchema, solidsSchema, validateSolids } from './solids.js';

// The only thing a voice command can change: a bounded list of dimensions (mm).
const num = (min, max) => ({ type: 'number', minimum: min, maximum: max });
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const path = { type: 'array', minItems: 3, maxItems: 60, items: obj({ x: num(-1000, 1000), y: num(-1000, 1000), bulge: num(-100, 100) }) }; // closed; bulge as in DXF
const list = (properties) => ({ type: 'array', maxItems: 60, items: obj(properties) });

const features = {
  holes: list({ x: num(-500, 500), y: num(-500, 500), diameter: num(0.5, 500), depth: num(0, 500), cbore_diameter: num(0, 500), cbore_depth: num(0, 500) }),
  pockets: list({ x: num(-500, 500), y: num(-500, 500), length: num(0.5, 1000), width: num(0.5, 1000), depth: num(0.1, 500), corner_radius: num(0, 200) }),
  cavities: { type: 'array', maxItems: 10, items: obj({ depth: num(0, 500), outline: path, islands: { type: 'array', maxItems: 20, items: path },
    floor: obj({ type: { type: 'string', enum: ['flat', 'slope', 'spiral', 'bowl', 'dome', 'trough', 'ridge'] }, x: num(-1000, 1000), y: num(-1000, 1000), angle: num(-360, 360), size: num(-2000, 2000), end_depth: num(0, 500) }) }) },
};
const LATER = new Set(['bottom', 'floor']); // parts saved before these existed do not have them

export const MATERIALS = ['AL6061', 'AL7075', 'S45C', 'SUS304', 'BRASS', 'POM'];

export const specSchema = obj({
  name: { type: 'string', minLength: 1, maxLength: 60 },
  material: { type: 'string', enum: MATERIALS },
  base: obj({
    shape: { type: 'string', enum: ['box', 'cylinder'] },
    length: num(0, 1000), width: num(0, 1000), diameter: num(0, 1000), height: num(0.5, 500),
  }),
  ...features,
  bottom: obj(features), // cut from the underside, in the same X and Y as seen from above
  corners: obj({ type: { type: 'string', enum: ['none', 'fillet', 'chamfer'] }, size: num(0, 200) }),
});

/** A part built of solids has the same fields, so every screen can show it, and the solids besides. */
const wholeSchema = obj({ ...specSchema.properties, solids: solidsSchema, sections: sectionsSchema });

// What a voice command may do to the tablet picture. It never touches the part or its approval.
export const VIEWS = ['spin', 'stop', 'front', 'back', 'left', 'right', 'top', 'bottom', 'iso', 'zoom_in', 'zoom_out', 'model', 'drawing',
  'simulate', 'gcode', 'pause', 'resume', 'restart', 'faster', 'slower', 'finish', 'example', 'turn_over', 'setup_3', 'setup_4', 'setup_5', 'setup_6', 'learn', 'notes', 'sound_up', 'sound_down', 'sound_on', 'sound_off'];

export const replySchema = obj({
  action: { type: 'string', enum: ['design', 'view', 'question', 'refuse'] },
  view: { type: 'string', enum: ['none', ...VIEWS] },
  reply: { type: 'string', maxLength: 400 },
  spec: { anyOf: [specSchema, { type: 'null' }] },
});

function check(schema, value, path, errors) {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return errors.push(`${path}: 객체가 아닙니다`);
    for (const key of Object.keys(value)) if (!(key in schema.properties)) errors.push(`${path}.${key}: 알 수 없는 항목`);
    for (const [key, sub] of Object.entries(schema.properties)) if (value[key] !== undefined || !LATER.has(key)) check(sub, value[key], `${path}.${key}`, errors);
  } else if (schema.type === 'array') {
    if (!Array.isArray(value)) return errors.push(`${path}: 목록이 아닙니다`);
    if (value.length < (schema.minItems ?? 0)) errors.push(`${path}: 최소 ${schema.minItems}개`);
    if (value.length > schema.maxItems) errors.push(`${path}: 최대 ${schema.maxItems}개`);
    value.forEach((v, i) => check(schema.items, v, `${path}[${i}]`, errors));
  } else if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value))) errors.push(`${path}: 숫자가 아닙니다`);
    else if (value < schema.minimum || value > schema.maximum) errors.push(`${path}: ${schema.minimum}~${schema.maximum}mm 범위를 벗어남 (${value})`);
  } else if (schema.type === 'string') {
    if (typeof value !== 'string' || (schema.enum && !schema.enum.includes(value)) || (schema.minLength && !value.trim()) || value.length > (schema.maxLength ?? 1e4)) errors.push(`${path}: 값이 올바르지 않습니다`);
  }
}

/** Small slips that have only one sensible reading: a pocket with fully round ends is given a radius just under half its width. */
export function tidy(spec) {
  for (const p of [...(spec?.pockets ?? []), ...(spec?.bottom?.pockets ?? [])]) { const most = Math.min(p.length, p.width) / 2; if (p.corner_radius >= most && p.corner_radius <= most + 0.5) p.corner_radius = Math.round((most - 0.01) * 1000) / 1000; }
  return spec;
}

const NONE = { holes: [], pockets: [], cavities: [] };
/** Returns a list of problems in Korean; an empty list means the part can be built. */
export function validateSpec(spec) {
  const errors = [];
  check(spec?.solids ? wholeSchema : specSchema, spec, 'spec', errors);
  if (errors.length) return errors;
  if (spec.solids) return validateSolids(spec);
  const { base, corners } = spec;
  const box = base.shape === 'box';
  if (box && (base.length < 0.5 || base.width < 0.5)) errors.push('가로와 세로 치수가 필요합니다');
  if (!box && base.diameter < 0.5) errors.push('지름 치수가 필요합니다');
  if (errors.length) return errors;

  const insideX = base.length / 2, insideY = base.width / 2, radius = base.diameter / 2, eps = 1e-6;
  const circleFits = (x, y, r) => box ? Math.abs(x) + r < insideX - eps && Math.abs(y) + r < insideY - eps : Math.hypot(x, y) + r < radius - eps;
  for (const [where, { holes, pockets, cavities }] of [['', spec], ['밑면 ', spec.bottom ?? NONE]]) {
  holes.forEach((h, i) => {
    const n = `${where}${i + 1}번 구멍`;
    if (!circleFits(h.x, h.y, Math.max(h.diameter, h.cbore_diameter) / 2)) errors.push(`${n}이 소재 밖으로 나갑니다`);
    if (h.depth > base.height) errors.push(`${n} 깊이가 두께보다 큽니다`);
    if ((h.cbore_diameter > 0) !== (h.cbore_depth > 0)) errors.push(`${n} 카운터보어는 지름과 깊이가 모두 필요합니다`);
    if (h.cbore_diameter > 0 && h.cbore_diameter <= h.diameter) errors.push(`${n} 카운터보어 지름은 구멍보다 커야 합니다`);
    if (h.cbore_depth >= (h.depth || base.height)) { if (h.cbore_depth > 0) errors.push(`${n} 카운터보어가 구멍보다 깊습니다`); }
    for (let j = 0; j < i; j++) {
      const o = holes[j];
      if (Math.hypot(h.x - o.x, h.y - o.y) < (Math.max(h.diameter, h.cbore_diameter) + Math.max(o.diameter, o.cbore_diameter)) / 2) errors.push(`${where}${j + 1}번과 ${i + 1}번 구멍이 겹칩니다`);
    }
  });
  pockets.forEach((p, i) => {
    const n = `${where}${i + 1}번 포켓`;
    const fits = box ? Math.abs(p.x) + p.length / 2 < insideX - eps && Math.abs(p.y) + p.width / 2 < insideY - eps
      : Math.hypot(Math.abs(p.x) + p.length / 2, Math.abs(p.y) + p.width / 2) < radius - eps;
    if (!fits) errors.push(`${n}이 소재 밖으로 나갑니다`);
    if (p.depth >= base.height) errors.push(`${n} 깊이가 두께 이상입니다`);
    if (p.corner_radius * 2 >= Math.min(p.length, p.width)) errors.push(`${n} 코너 R이 너무 큽니다`);
  });
  cavities.forEach((c, i) => {
    const n = `${where}${i + 1}번 윤곽 포켓`, f = c.floor;
    if (deepest(c) >= base.height) errors.push(`${n} 깊이가 두께 이상입니다`); if (deepest(c) < 0.1) errors.push(`${n} 깊이가 필요합니다`);
    if (!curved(c)) return; const hollow = f.type === 'bowl' || f.type === 'trough';
    if (f.type === 'spiral' ? Math.abs(f.size) < 5 || Math.abs(f.size) > 360 : f.size < 0.5) errors.push(`${n}의 바닥 ${f.type === 'spiral' ? '나선 각도는 5~360도여야' : f.type === 'slope' ? '경사 길이가 있어야' : '반지름이 있어야'} 합니다`);
    if (['slope', 'spiral'].includes(f.type) && f.end_depth === c.depth) errors.push(`${n}의 바닥은 시작 깊이와 끝 깊이가 같아 기울지 않습니다. depth는 가장 깊은 곳이 아니라 시작하는 곳의 깊이입니다`);
    if (hollow && c.depth > f.size) errors.push(`${n}이 바닥 반지름보다 깊습니다`); if ((f.type === 'dome' || f.type === 'ridge') && (f.end_depth <= c.depth || f.end_depth - c.depth > f.size)) errors.push(`${n}의 볼록한 바닥은 둘레가 꼭대기보다 깊어야 하고, 그 차이가 반지름을 넘을 수 없습니다`);
  });
  }
  if (corners.type !== 'none') {
    const limit = box ? Math.min(base.length, base.width) / 2 : Math.min(base.height, radius);
    if (corners.size <= 0) errors.push('모서리 가공 크기가 필요합니다');
    else if (corners.size >= limit) errors.push('모서리 가공이 소재보다 큽니다');
  }
  return errors;
}
