import { clamp, fbm, lerp, noise } from '../world/noise';

export type Maps = { diff: ImageData; nor: ImageData; arm: ImageData };
type RGB = [number, number, number];
interface Recipe { a: RGB; b: RGB; rough: [number, number]; metal?: number; kind: 'soil' | 'rock' | 'planks' | 'metal' | 'corrugated' | 'gravel'; bump: number }

const RECIPES: Record<string, Recipe> = {
  forrest_ground_01: { a: [58, 62, 34], b: [96, 88, 58], rough: [0.8, 1], kind: 'soil', bump: 2.2 },
  forest_ground_04: { a: [44, 35, 26], b: [84, 68, 50], rough: [0.8, 1], kind: 'soil', bump: 2.6 },
  rocky_trail: { a: [88, 78, 66], b: [132, 120, 104], rough: [0.75, 0.98], kind: 'gravel', bump: 2.4 },
  rock_face_04: { a: [58, 55, 52], b: [112, 106, 98], rough: [0.65, 0.95], kind: 'rock', bump: 4 },
  river_small_rocks: { a: [70, 66, 58], b: [126, 118, 104], rough: [0.5, 0.9], kind: 'gravel', bump: 3.4 },
  rocky_terrain_02: { a: [42, 52, 22], b: [72, 78, 38], rough: [0.85, 1], kind: 'soil', bump: 1.8 },
  weathered_planks: { a: [62, 54, 46], b: [102, 90, 78], rough: [0.7, 0.95], kind: 'planks', bump: 1.6 },
  old_planks_02: { a: [88, 72, 56], b: [128, 108, 84], rough: [0.65, 0.9], kind: 'planks', bump: 1.4 },
  old_wood_floor: { a: [58, 44, 34], b: [92, 72, 56], rough: [0.5, 0.8], kind: 'planks', bump: 1.1 },
  wood_planks_grey: { a: [92, 90, 86], b: [134, 130, 122], rough: [0.7, 0.95], kind: 'planks', bump: 1.4 },
  worn_corrugated_iron: { a: [96, 98, 98], b: [150, 146, 140], rough: [0.4, 0.75], metal: 0.8, kind: 'corrugated', bump: 5 },
  rusty_metal_04: { a: [70, 42, 30], b: [120, 116, 112], rough: [0.45, 0.9], metal: 0.6, kind: 'metal', bump: 1 },
  mossy_rock: { a: [54, 62, 40], b: [104, 102, 88], rough: [0.75, 1], kind: 'rock', bump: 3.6 },
  bark: { a: [46, 36, 30], b: [98, 82, 70], rough: [0.85, 1], kind: 'rock', bump: 4 },
};

function field(kind: Recipe['kind'], u: number, v: number, seed: number): number {
  const p = 8, n = (s: number, o = 5) => fbm(u * p * s, v * p * s, o, seed, p * s) * 0.5 + 0.5;
  switch (kind) {
    case 'soil': return clamp(n(1) * 0.6 + n(4, 3) * 0.4, 0, 1);
    case 'gravel': { const c = Math.abs(noise(u * 40, v * 40, seed, 40) - 0.5) * 2; return clamp(n(1) * 0.35 + (1 - c * c) * 0.5 + n(6, 2) * 0.15, 0, 1); }
    case 'rock': return clamp(Math.abs(n(1) - 0.5) * 1.5 + n(3) * 0.4, 0, 1);
    case 'planks': {
      const x = u * 8, f = x - Math.floor(x), gap = Math.min(f, 1 - f) < 0.018 ? 0 : 1;
      const grain = fbm(u * 96, v * 4 + Math.floor(x) * 3, 4, seed, 0) * 0.5 + 0.5;
      return gap * clamp(0.55 + (grain - 0.5) * 0.6 + (noise(Math.floor(x), 3, seed) - 0.5) * 0.2, 0, 1);
    }
    case 'corrugated': return clamp((Math.sin(u * Math.PI * 2 * 16) * 0.5 + 0.5) * 0.85 + n(4, 3) * 0.15, 0, 1);
    case 'metal': return clamp(n(1) * 0.7 + n(5, 3) * 0.3, 0, 1);
  }
}

/** Every map comes from one height field, so colour, bumps, roughness and shading agree. */
export function generateMaps(id: string, size = 256): Maps {
  const r = RECIPES[id] ?? RECIPES.rock_face_04;
  let seed = 7;
  for (const c of id) seed = (seed * 31 + c.charCodeAt(0)) | 0;
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = field(r.kind, x / size, y / size, seed & 1023);
  const make = () => new ImageData(size, size);
  const diff = make(), nor = make(), arm = make();
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, k = i * 4, v = h[i];
    const tint = noise((x / size) * 6, (y / size) * 6, seed & 511, 6) * 0.35 + v * 0.65;
    const ao = clamp(0.45 + v * 0.75, 0, 1);
    for (let c = 0; c < 3; c++) diff.data[k + c] = lerp(r.a[c], r.b[c], tint) * (0.75 + ao * 0.25);
    const dx = (at(x - 1, y) - at(x + 1, y)) * r.bump * (size / 256), dy = (at(x, y + 1) - at(x, y - 1)) * r.bump * (size / 256);
    const l = Math.hypot(dx, dy, 1);
    nor.data[k] = (dx / l * 0.5 + 0.5) * 255; nor.data[k + 1] = (dy / l * 0.5 + 0.5) * 255; nor.data[k + 2] = (1 / l * 0.5 + 0.5) * 255;
    arm.data[k] = ao * 255; arm.data[k + 1] = lerp(r.rough[1], r.rough[0], v) * 255; arm.data[k + 2] = (r.metal ?? 0) * 255;
    diff.data[k + 3] = nor.data[k + 3] = arm.data[k + 3] = 255;
  }
  return { diff, nor, arm };
}
