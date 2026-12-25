// Downloads CC0 assets from Poly Haven, compresses them and writes public/assets.
// The game runs without them: anything missing is generated in code instead.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, meshopt, textureCompress, flatten, join } from '@gltf-transform/functions';
import { barkTile, cutPlants, PLANTS } from './cutout.mjs';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';

const UA = { 'User-Agent': 'last-light-station-game' };
const ROOT = path.resolve(import.meta.dirname, '..');
const CACHE = path.join(ROOT, '.asset-cache');
const OUT = path.join(ROOT, 'public', 'assets');

// Surface materials: [id, output size]
const TEXTURES = [
  ['forrest_ground_01', 1024], ['forest_ground_04', 1024], ['rocky_trail', 1024],
  ['rock_face_04', 1024], ['river_small_rocks', 1024], ['rocky_terrain_02', 1024],
  ['weathered_planks', 1024], ['old_planks_02', 1024], ['old_wood_floor', 1024],
  ['worn_corrugated_iron', 1024], ['rusty_metal_04', 1024], ['wood_planks_grey', 1024],
  ['mossy_rock', 1024],
];

// Models: [id, share of triangles to keep, texture size, how far the shape may drift]
const MODELS = [
  ['Lantern_01', 0.45, 1024], ['barrel_stove', 1, 512], ['vintage_radio_transceiver', 0.25, 768, 0.05],
  ['portable_generator', 0.6, 768], ['metal_jerrycan', 0.4, 768], ['power_box_01', 0.5, 768],
  ['utility_box_02', 1, 768], ['old_military_crate', 0.7, 512], ['wooden_crate_02', 1, 768],
  ['barrel_03', 1, 512], ['WoodenTable_01', 1, 1024], ['painted_wooden_chair_02', 1, 512],
  ['wooden_bookshelf_worn', 0.5, 512], ['old_bed_frame', 0.25, 512], ['metal_toolbox', 0.6, 512],
  ['modified_thermos', 0.6, 512], ['wooden_axe', 1, 512], ['stone_fire_pit', 1, 768],
  ['rock_moss_set_01', 0.16, 768], ['rock_moss_set_02', 0.16, 768],
  ['tree_stump_01', 0.05, 512, 0.1], ['dead_tree_trunk', 0.02, 512, 0.1], ['dead_tree_trunk_02', 0.018, 512, 0.1],
  ['fern_02', 1, 1024], ['dry_branches_medium_01', 0.25, 512],
  ['grass_medium_02', 1, 768],
];

// Single maps used to build the conifers
const MAPS = [
  ['fir_tree_01', 'twig_diff', 'jpg', '1k'], ['fir_tree_01', 'twig_alpha', 'png', '1k'],
  ['fir_tree_01', 'trunk_a_diff', 'jpg', '1k'], ['fir_tree_01', 'trunk_a_nor_gl', 'jpg', '1k'],
  ['fir_tree_01', 'trunk_a_arm', 'jpg', '1k'],
];

const exists = (f) => stat(f).then(() => true, () => false);
const info = async (id) => {
  const r = await fetch(`https://api.polyhaven.com/files/${id}`, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
  return r.json();
};

async function download(entry, file) {
  if (await exists(file)) return file;
  const r = await fetch(entry.url, { headers: UA });
  if (!r.ok) throw new Error(`${entry.url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (entry.md5 && createHash('md5').update(buf).digest('hex') !== entry.md5) throw new Error(`Checksum mismatch: ${entry.url}`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buf);
  return file;
}

const done = [];
const failed = [];
let bytes = 0;
const size = async (f) => { bytes += (await stat(f)).size; };

async function texture([id, px]) {
  const files = await info(id);
  const pick = (names) => names.map((n) => files[n]).find(Boolean);
  const wanted = { diff: pick(['Diffuse', 'diff', 'col_01', 'diffuse']), nor: pick(['nor_gl']), arm: pick(['arm', 'ARM']) };
  for (const [key, set] of Object.entries(wanted)) {
    if (!set) throw new Error(`${id}: no ${key} map`);
    const src = await download(set['1k'].jpg, path.join(CACHE, 'tex', `${id}_${key}.jpg`));
    const out = path.join(OUT, 'textures', `${id}_${key}.webp`);
    await mkdir(path.dirname(out), { recursive: true });
    await sharp(src).resize(px, px).webp({ quality: key === 'nor' ? 72 : 74 }).toFile(out);
    await size(out);
  }
}

async function map([id, key, ext, res]) {
  const files = await info(id);
  const src = await download(files[key][res][ext], path.join(CACHE, 'tex', `${id}_${key}.${ext}`));
  const out = path.join(OUT, 'textures', `${id}_${key}.webp`);
  await mkdir(path.dirname(out), { recursive: true });
  await sharp(key.startsWith('trunk') ? await barkTile(src, key.endsWith('diff')) : src).webp({ quality: key.endsWith('nor_gl') ? 88 : 80 }).toFile(out);
  await size(out);
}

await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

async function model([id, keep, px, error = 0.02]) {
  const files = await info(id);
  const g = files.gltf['1k'].gltf;
  const dir = path.join(CACHE, 'models', id);
  const main = await download(g, path.join(dir, `${id}.gltf`));
  for (const [rel, e] of Object.entries(g.include)) await download(e, path.join(dir, rel));
  const doc = await io.read(main);
  const steps = [dedup(), weld()];
  if (keep < 1) steps.push(simplify({ simplifier: MeshoptSimplifier, ratio: keep, error }));
  if (PLANTS.includes(id)) steps.push(cutPlants(id));
  steps.push(prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [px, px], quality: 74 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await doc.transform(...steps);
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
  const out = path.join(OUT, 'models', `${id}.glb`);
  await mkdir(path.dirname(out), { recursive: true });
  await io.write(out, doc);
  await size(out);
  return `${Math.round(tris)} triangles; nodes: ${doc.getRoot().listNodes().map((n) => n.getName()).slice(0, 12).join(', ')}`;
}

async function run(kind, list, fn) {
  const queue = [...list];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try {
        const note = await fn(item);
        done.push([item[0], kind]);
        console.log(`ok   ${kind} ${item[0]}${note ? `  ${note}` : ''}`);
      } catch (e) {
        failed.push(item[0]);
        console.warn(`skip ${kind} ${item[0]}: ${e.message}`);
      }
    }
  }));
}

try {
  await fetch('https://api.polyhaven.com/types', { headers: UA, signal: AbortSignal.timeout(5000) });
} catch {
  console.warn('Poly Haven cannot be reached. The game will use its generated materials and models.');
  process.exit(0);
}
await run('texture', TEXTURES, texture);
await run('map', MAPS, map);
await run('model', MODELS, model);

const ids = [...new Map(done).entries()].sort((a, b) => a[0].localeCompare(b[0]));
await writeFile(path.join(ROOT, 'CREDITS.md'), `# Credits\n\nArjun uses the MakeHuman Community hm08 mesh and rig, a polo by Namuhekam and cargo pants by Cortu Johnstone. The model metadata lists these assets as CC0.\n\nThe environment assets below come from [Poly Haven](https://polyhaven.com) and are CC0 (public domain).\nThey were resized, simplified and compressed for this game.\n\n| Asset | Kind | Licence |\n|---|---|---|\n${ids.map(([id, k]) => `| [${id}](https://polyhaven.com/a/${id}) | ${k} | CC0 |`).join('\n')}\n\nLibraries: three.js (MIT), Rapier (Apache-2.0). Typefaces: B612 and B612 Mono (SIL Open Font License 1.1).\n`);
console.log(`\n${done.length} assets, ${(bytes / 1e6).toFixed(1)} MB. Skipped: ${failed.join(', ') || 'none'}`);
