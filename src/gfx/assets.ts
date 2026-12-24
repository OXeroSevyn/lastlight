import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { fbm } from '../world/noise';
import { generateMaps, type Maps } from './procedural';
import { surface, toNodeMaterial } from './materials';

const BASE = `${import.meta.env.BASE_URL}assets/`;
/** `?offline` pretends that no downloaded asset exists, to test the generated versions. */
const OFFLINE = new URLSearchParams(location.search).has('offline');
export const missing: string[] = [];

export const TEXTURE_IDS = ['forrest_ground_01', 'forest_ground_04', 'rocky_trail', 'river_small_rocks', 'rock_face_04', 'rocky_terrain_02',
  'weathered_planks', 'old_planks_02', 'old_wood_floor', 'worn_corrugated_iron', 'rusty_metal_04', 'wood_planks_grey', 'mossy_rock', 'bark'] as const;
export type TextureId = (typeof TEXTURE_IDS)[number];

async function pixels(url: string, size: number): Promise<ImageData> {
  const res = await fetch(url);
  if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image')) throw new Error(`HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(size, size), g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, size, size);
  bmp.close();
  return g.getImageData(0, 0, size, size);
}

const maps = new Map<string, Maps>();
export const getMaps = (id: TextureId): Maps => maps.get(id)!;

async function loadMaps(id: TextureId, size: number): Promise<void> {
  const file = id === 'bark' ? ['fir_tree_01_trunk_a_diff', 'fir_tree_01_trunk_a_nor_gl', 'fir_tree_01_trunk_a_arm'] : [`${id}_diff`, `${id}_nor`, `${id}_arm`];
  try {
    if (OFFLINE) throw new Error('offline');
    const [diff, nor, arm] = await Promise.all(file.map((f) => pixels(`${BASE}textures/${f}.webp`, size)));
    maps.set(id, { diff, nor, arm });
  } catch {
    missing.push(id);
    maps.set(id, generateMaps(id, Math.min(size, 512)));
  }
}

const textures = new Map<string, THREE.Texture>();
export function mapTexture(id: TextureId, kind: keyof Maps): THREE.Texture {
  const key = id + kind;
  let t = textures.get(key);
  if (!t) {
    const img = getMaps(id)[kind];
    t = new THREE.DataTexture(new Uint8Array(img.data.buffer), img.width, img.height);
    t.colorSpace = kind === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    textures.set(key, t);
  }
  return t;
}

/** Colour with roughness in alpha, and normal XY with occlusion and height, one layer per ground type. */
export function groundArrays(ids: TextureId[]): { color: THREE.DataArrayTexture; detail: THREE.DataArrayTexture } {
  const size = Math.max(...ids.map((i) => getMaps(i).diff.width));
  const a = new Uint8Array(size * size * 4 * ids.length), b = new Uint8Array(a.length);
  ids.forEach((id, layer) => {
    const m = getMaps(id), s = m.diff.width, step = s / size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const k = (layer * size * size + y * size + x) * 4, i = (Math.floor(y * step) * s + Math.floor(x * step)) * 4;
      const lum = (m.diff.data[i] + m.diff.data[i + 1] + m.diff.data[i + 2]) / 3;
      a[k] = m.diff.data[i]; a[k + 1] = m.diff.data[i + 1]; a[k + 2] = m.diff.data[i + 2]; a[k + 3] = m.arm.data[i + 1];
      b[k] = m.nor.data[i]; b[k + 1] = m.nor.data[i + 1]; b[k + 2] = m.arm.data[i];
      b[k + 3] = Math.min(255, lum * 0.9 + m.arm.data[i] * 0.4);
    }
  });
  const tex = (d: Uint8Array<ArrayBuffer>, srgb: boolean) => {
    const t = new THREE.DataArrayTexture(d, size, size, ids.length);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
    return t;
  };
  return { color: tex(a, true), detail: tex(b, false) };
}

// ---------------------------------------------------------------- models

type Shape = 'box' | 'cyl' | 'rock' | 'log' | 'grass' | 'fern' | 'lantern';
/** Used when a model is missing: [shape, width, height, depth, material]. */
const STAND_INS: Record<string, [Shape, number, number, number, TextureId]> = {
  Lantern_01: ['lantern', 0.12, 0.29, 0.1, 'rusty_metal_04'], barrel_stove: ['cyl', 0.59, 0.86, 0.59, 'rusty_metal_04'],
  vintage_radio_transceiver: ['box', 0.42, 0.24, 0.3, 'rusty_metal_04'], portable_generator: ['box', 0.82, 0.58, 0.56, 'rusty_metal_04'],
  metal_jerrycan: ['box', 0.35, 0.46, 0.17, 'rusty_metal_04'], power_box_01: ['box', 0.35, 0.5, 0.1, 'rusty_metal_04'],
  utility_box_02: ['box', 0.92, 1.12, 0.43, 'rusty_metal_04'], old_military_crate: ['box', 0.8, 0.3, 0.45, 'old_planks_02'],
  wooden_crate_02: ['box', 0.53, 0.46, 1.17, 'old_planks_02'], barrel_03: ['cyl', 0.63, 0.93, 0.63, 'rusty_metal_04'],
  WoodenTable_01: ['box', 1.8, 0.55, 0.66, 'old_planks_02'], painted_wooden_chair_02: ['box', 0.45, 0.5, 0.45, 'wood_planks_grey'],
  wooden_bookshelf_worn: ['box', 1.37, 2.06, 0.4, 'wood_planks_grey'], old_bed_frame: ['box', 0.9, 0.5, 2, 'rusty_metal_04'],
  metal_toolbox: ['box', 0.4, 0.22, 0.27, 'rusty_metal_04'], modified_thermos: ['cyl', 0.1, 0.31, 0.1, 'rusty_metal_04'],
  wooden_axe: ['box', 0.05, 0.63, 0.05, 'old_planks_02'], stone_fire_pit: ['rock', 1.45, 0.3, 1.43, 'rock_face_04'],
  rock_moss_set_01: ['rock', 2.2, 1.4, 2.8, 'mossy_rock'], rock_moss_set_02: ['rock', 1.8, 0.9, 1.3, 'mossy_rock'],
  tree_stump_01: ['cyl', 0.8, 0.45, 0.8, 'bark'],
  dead_tree_trunk: ['log', 3, 0.28, 0.28, 'bark'], dead_tree_trunk_02: ['log', 4, 0.5, 0.5, 'bark'],
  fern_02: ['fern', 0.9, 0.4, 0.9, 'rocky_terrain_02'], dry_branches_medium_01: ['log', 1.1, 0.06, 0.06, 'bark'],
  grass_medium_02: ['grass', 0.25, 0.3, 0.25, 'forrest_ground_01'],
};
export const MODEL_IDS = [...Object.keys(STAND_INS), 'norfolk_pine', 'ginkgo'];
export const hasModel = (id: string): boolean => models.has(id) && !missing.includes(id);

function blades(n: number, w: number, h: number, wide: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = i * 2.39996, r = Math.sqrt(i / n) * w * 0.5, hh = h * (0.55 + ((i * 7919) % 97) / 215), lean = 0.35 + ((i * 31) % 17) / 40;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, dx = Math.cos(a) * hh * lean, dz = Math.sin(a) * hh * lean, sx = -Math.sin(a) * wide, sz = Math.cos(a) * wide;
    const b = pos.length / 3;
    pos.push(x - sx, 0, z - sz, x + sx, 0, z + sz, x + dx * 0.35 - sx * 0.8, hh * 0.6, z + dz * 0.35 - sz * 0.8, x + dx * 0.35 + sx * 0.8, hh * 0.6, z + dz * 0.35 + sz * 0.8, x + dx, hh, z + dz);
    for (let k = 0; k < 5; k++) { nor.push(Math.cos(a) * 0.4, 0.8, Math.sin(a) * 0.4); uv.push(k % 2, k / 4); }
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function standIn(id: string): THREE.Object3D {
  const [shape, w, h, d, tex] = STAND_INS[id];
  const root = new THREE.Group();
  root.name = id;
  let g: THREE.BufferGeometry;
  let mat: THREE.Material = surface(tex, { scale: 0.8 });
  if (shape === 'box') { g = new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.08); g.translate(0, h / 2, 0); }
  else if (shape === 'cyl') { g = new THREE.CylinderGeometry(w / 2, w / 2, h, 32, 6); g.translate(0, h / 2, 0); }
  else if (shape === 'log') { g = new THREE.CylinderGeometry(h / 2, h / 2.6, w, 14, 8); g.rotateZ(Math.PI / 2); g.translate(0, h / 2, 0); }
  else if (shape === 'lantern') {
    g = new THREE.LatheGeometry([[0, 0], [0.055, 0], [0.055, 0.05], [0.03, 0.07], [0.045, 0.12], [0.03, 0.2], [0.036, 0.22], [0, 0.26]].map(([x, y]) => new THREE.Vector2(x, y)), 24);
  } else if (shape === 'rock') {
    g = new THREE.IcosahedronGeometry(0.5, 16);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + fbm(x * 2.5 + z, y * 2.5 - z, 4, 5) * 0.55;
      p.setXYZ(i, x * k * w, y * k * h + h * 0.25, z * k * d);
    }
    g.computeVertexNormals();
  } else {
    g = shape === 'grass' ? blades(26, w, h, 0.004) : blades(16, w * 0.35, h, 0.035);
    const m = new THREE.MeshStandardNodeMaterial({ color: id === 'grass_medium_02' ? 0x6b6238 : 0x3f5a22, roughness: 0.8, side: THREE.DoubleSide });
    mat = m;
  }
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = id;
  root.add(mesh);
  return root;
}

const models = new Map<string, THREE.Object3D>();
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

async function loadModel(id: string): Promise<void> {
  try {
    if (OFFLINE) throw new Error('offline');
    const url = `${BASE}models/${id}.glb`;
    const res = await fetch(url);
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('html')) throw new Error(`HTTP ${res.status}`);
    const gltf = await loader.parseAsync(await res.arrayBuffer(), `${BASE}models/`);
    const cache = new Map<THREE.Material, THREE.Material>();
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const src = m.material as THREE.MeshStandardMaterial;
      if (!cache.has(src)) cache.set(src, toNodeMaterial(src));
      m.material = cache.get(src)!;
      m.castShadow = m.receiveShadow = true;
    });
    gltf.scene.updateMatrixWorld(true);
    models.set(id, gltf.scene);
  } catch {
    missing.push(id);
    if (id in STAND_INS) {
      const s = standIn(id);
      s.traverse((o) => { o.castShadow = o.receiveShadow = true; });
      s.updateMatrixWorld(true);
      models.set(id, s);
    }
  }
}

/** A copy of a model, sharing its geometry and materials. */
export const model = (id: string): THREE.Object3D => models.get(id)!.clone(true);

/** One part of a model as a mesh whose geometry already includes its transform, centred at its base. */
export function parts(id: string, only?: RegExp): { geometry: THREE.BufferGeometry; material: THREE.Material; name: string }[] {
  const out: { geometry: THREE.BufferGeometry; material: THREE.Material; name: string }[] = [];
  models.get(id)!.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (only && !only.test(m.name) && !only.test(m.parent?.name ?? ''))) return;
    const g = new THREE.BufferGeometry();
    const matrix = m.matrixWorld;
    for (const key of ['position', 'normal', 'uv']) {
      const src = m.geometry.getAttribute(key);
      if (!src) continue;
      const arr = new Float32Array(src.count * src.itemSize);
      for (let i = 0; i < src.count; i++) for (let c = 0; c < src.itemSize; c++) arr[i * src.itemSize + c] = src.getComponent(i, c);
      g.setAttribute(key, new THREE.BufferAttribute(arr, src.itemSize));
    }
    if (m.geometry.index) g.setIndex(Array.from(m.geometry.index.array));
    else g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
    g.applyMatrix4(matrix);
    g.computeBoundingBox();
    const b = g.boundingBox!;
    g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    out.push({ geometry: g, material: m.material as THREE.Material, name: m.name || m.parent?.name || id });
  });
  return out;
}

export let twig: { diff: ImageData; alpha: ImageData } | null = null;

export async function loadAll(progress: (done: number, total: number) => void): Promise<void> {
  const jobs: (() => Promise<void>)[] = [
    ...TEXTURE_IDS.map((id) => () => loadMaps(id, 1024)),
    ...MODEL_IDS.map((id) => () => loadModel(id)),
    async () => {
      try {
        if (OFFLINE) throw new Error('offline');
        const [diff, alpha] = await Promise.all(['twig_diff', 'twig_alpha'].map((k) => pixels(`${BASE}textures/fir_tree_01_${k}.webp`, 1024)));
        twig = { diff, alpha };
      } catch { missing.push('fir_twig'); }
    },
  ];
  // Stand-in models use the surface maps, so textures come first
  let done = 0;
  const total = jobs.length;
  const run = async (list: (() => Promise<void>)[]) => {
    const queue = [...list];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let j = queue.shift(); j; j = queue.shift()) { await j(); progress(++done, total); }
    }));
  };
  await run(jobs.slice(0, TEXTURE_IDS.length));
  await run(jobs.slice(TEXTURE_IDS.length));
  if (missing.length) console.info(`Using generated versions of: ${missing.join(', ')}`);
}
