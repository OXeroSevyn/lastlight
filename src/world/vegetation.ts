import * as THREE from 'three/webgpu';
import { T, type N } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { applyWet, DRY } from '../gfx/materials';
import { LOOK, PALETTE, PLANT, rgb } from '../gfx/cel';
import { parts } from '../gfx/assets';
import { canopyRange, bakeBillboards, billboardGeometry, billboardMaterial, firGeometry, leafMaterial, loadedTreeIds, SPECIES, treeLOD, type TreeModelId, woodMaterial } from './fir';
import { clamp, fbm, lerp, rng, smooth } from './noise';
import { shore, PIER, BRIDGE, clearing, forest, height, PLAY, rockiness, slope, streamDistance, trailDistance } from './layout';
import { placed, PointField, Scatter, STRIDE, tint, turnedNormal } from './scatter';
import { meadowPoints, meadowBlades, meadowMaterial } from './meadow';
import { canopyShade } from './terrain';

export interface TreeBody { x: number; y: number; z: number; r: number; h: number }
export interface RockBody { geometry: THREE.BufferGeometry; x: number; y: number; z: number; s: number; yaw: number; lean: number; phase: number }

interface Layer { field: PointField; scatter: Scatter; from: number; to: number; keep: number; detail: boolean; culled: boolean }

const LOD0 = 32, LOD1 = 80;

export class Vegetation {
  readonly group = new THREE.Group();
  readonly trees: TreeBody[] = [];
  readonly rocks: RockBody[] = [];
  readonly shade: { x: number; z: number; r: number; k: number }[] = [];
  /** Share of grass and small plants drawn, from the quality setting. */
  density = 1;
  private readonly layers: Layer[] = [];
  private treeLayers = 0;
  private lastX = 1e9;
  private lastZ = 1e9;
  private lastYaw = 1e9;
  private readonly rand = rng(2024);

  /** Decides where everything stands. Needs no graphics. */
  private readonly treePoints: number[][] = SPECIES.map(() => []);
  private readonly modelPoints: Record<TreeModelId, number[]> = { norfolk_pine: [], ginkgo: [] };
  private readonly modelTiles: Record<TreeModelId, number[]> = { norfolk_pine: [], ginkgo: [] };

  constructor() {
    this.plantTrees();
  }

  private push(list: number[], x: number, z: number, s: number, o: { yaw?: number; tint?: number; lean?: number; sink?: number; y?: number } = {}): void {
    const r = this.rand;
    list.push(x, (o.y ?? height(x, z)) - (o.sink ?? 0), z, s, o.yaw ?? r() * Math.PI * 2, o.tint ?? r(), r() * 6.28, o.lean ?? (r() - 0.5) * 0.05);
  }

  private plantTrees(): void {
    const r = this.rand, taken = new Map<string, [number, number][]>();
    const free = (x: number, z: number, gap: number) => {
      const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [a, b] of taken.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(a - x, b - z) < gap) return false;
      const k = `${cx},${cz}`;
      if (!taken.has(k)) taken.set(k, []);
      taken.get(k)!.push([x, z]);
      return true;
    };
    // Walkable area and the thick wall of trees around it
    for (let i = 0; i < 82000; i++) {
      const x = (r() * 2 - 1) * (PLAY+28), z = (r() * 2 - 1) * (PLAY+28), f = forest(x, z), edge = Math.max(Math.abs(x), Math.abs(z)) > PLAY;
      if (r() > f * (edge ? 0.34 : 0.13)) continue;
      const roll = r(), sp = roll < 0.36 ? 0 : roll < 0.68 ? 1 : roll < 0.95 ? 2 : 3;
      if (!free(x, z, sp === 2 ? 1.7 : 2.9)) continue;
      const ridge = rockiness(x, z), s = lerp(0.78, 1.2, r()) * (1 - ridge * 0.35);
      const ids = loadedTreeIds();
      if (ids.length) {
        // Plant ginkgos abundantly (~55%) alongside Norfolk Island pines when both are available.
        const id: TreeModelId = ids.length === 2 ? (r() < 0.55 ? 'ginkgo' : 'norfolk_pine') : ids[0];
        const hScale = s * (SPECIES[sp].h / 18);
        this.push(this.modelPoints[id], x, z, hScale, { sink: 0.05 + slope(x, z) * 0.6, lean: (r() - 0.5) * 0.06 });
        this.modelTiles[id].push(sp & 1);
        const size = (id === 'ginkgo' ? 0.16 : 0.35) * hScale;
        if (!edge || Math.max(Math.abs(x), Math.abs(z)) < PLAY + 4) this.trees.push({ x, y: height(x, z), z, r: size * 1.15 + 0.05, h: 18 * hScale });
        this.shade.push({ x, z, r: (id === 'ginkgo' ? 2.8 : 4.0) * hScale * 1.55 + 0.6, k: sp === 3 ? 0.2 : 0.42 });
        this.shade.push({ x, z, r: 1.15 + size * 2, k: 0.6 });
      } else {
        this.push(this.treePoints[sp], x, z, s, { sink: 0.05 + slope(x, z) * 0.6, lean: (r() - 0.5) * 0.06 });
        const size = SPECIES[sp].trunk * s;
        if (!edge || Math.max(Math.abs(x), Math.abs(z)) < PLAY + 4) this.trees.push({ x, y: height(x, z), z, r: size * 1.15 + 0.05, h: SPECIES[sp].h * s });
        this.shade.push({ x, z, r: SPECIES[sp].radius * s * 1.55 + 0.6, k: sp === 3 ? 0.2 : 0.42 });
        this.shade.push({ x, z, r: 1.15 + size * 2, k: 0.6 });
      }
    }
    // Forest beyond the walkable area, only ever seen as billboards
    for (let i = 0; i < 60000; i++) {
      const a = r() * Math.PI * 2, d = PLAY+28 + Math.pow(r(), 1.25) * 640, x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (Math.max(Math.abs(x), Math.abs(z)) < PLAY+28) continue;
      const y = height(x, z);
      if (y > 250 + fbm(x / 60, z / 60, 2, 5) * 50 || slope(x, z) > 0.32) continue;
      if (fbm(x / 70, z / 70, 3, 44) < -0.3 || r() > 0.24 * (1 - d / 1100)) continue;
      const sp = r() < 0.55 ? 0 : 1;
      const ids = loadedTreeIds();
      if (ids.length) {
        const id: TreeModelId = ids.length === 2 ? (r() < 0.5 ? 'ginkgo' : 'norfolk_pine') : ids[0];
        this.push(this.modelPoints[id], x, z, lerp(0.75, 1.25, r()) * (SPECIES[sp].h / 18), { y: y - 0.3, lean: 0 });
        this.modelTiles[id].push(sp & 1);
      } else {
        this.push(this.treePoints[sp], x, z, lerp(0.75, 1.25, r()), { y: y - 0.3, lean: 0 });
      }
    }
  }

  build(renderer: THREE.WebGPURenderer): void {
    // Keep a recognizable cluster on the small island even at billboard distance.
    if(loadedTreeIds().includes('norfolk_pine')){
      const cluster=[[-56,175,.56],[-53,170,.73],[-48,174,.98],[-44,170,.61],[-42,175,.44],[-52,177,.42]];
      for(const [x,z,s] of cluster){
        this.modelPoints.norfolk_pine.push(x,height(x,z)-.24,z,s,s*9,.35,s*4,.02);
        this.modelTiles.norfolk_pine.push(x&1);
        this.shade.push({x,z,r:s*5,k:.45});
        this.trees.push({x,y:height(x,z),z,r:.28*s,h:18*s});
      }
    }
    this.buildTrees(renderer);
    this.treeLayers = this.layers.length;
    this.buildStones();
    this.buildUndergrowth();
  }

  private add(points: Float32Array | PointField, geometry: THREE.BufferGeometry, material: THREE.NodeMaterial, capacity: number,
    o: { from?: number; to: number; keep?: number; cast?: boolean; detail?: boolean; low?: boolean }): void {
    const field = points instanceof PointField ? points : new PointField(points);
    const s = new Scatter(geometry, material, Math.min(capacity, field.count));
    s.mesh.castShadow = !!o.cast;
    s.mesh.receiveShadow = true;
    // Grass and small plants skip the depth pre-pass: over half of all triangles, for a difference nobody can see
    if (o.detail) s.mesh.layers.set(1);
    if (o.detail && LOOK.cel) material.mrtNode = PLANT();
    this.group.add(s.mesh);
    this.layers.push({ field, scatter: s, from: o.from ?? 0, to: o.to, keep: o.keep ?? 1, detail: !!o.detail, culled: !o.cast || !!o.low });
  }

  private buildTrees(renderer: THREE.WebGPURenderer): void {
    const cards: number[] = [];
    const ids = loadedTreeIds();
    if (ids.length) {
      ids.forEach((id, k) => {
        const pts = new Float32Array(this.modelPoints[id]);
        if (!pts.length) return;
        const field = new PointField(pts);
        for (const { geometry, material } of treeLOD(id, 0, null, LOD0)) this.add(field, geometry, material, 260, { to: LOD0 + 6, cast: true });
        for (const { geometry, material } of treeLOD(id, 1, LOD0, LOD1)) this.add(field, geometry, material, 850, { from: LOD0 - 6, to: LOD1 + 6, cast: true });
        const tiles = this.modelTiles[id];
        for (let i = 0, t = 0; i < pts.length; i += STRIDE, t++) {
          cards.push(pts[i], pts[i + 1], pts[i + 2], pts[i + 3] * 18, k * 2 + tiles[t], pts[i + 5], 0, 0);
        }
      });
      const cardField = new PointField(new Float32Array(cards), 40);
      this.add(cardField, billboardGeometry(), billboardMaterial(bakeBillboards(renderer), LOD1, ids.length * 2), cardField.count, { from: LOD1 - 6, to: 820 });
      return;
    }
    const near = { leaf: leafMaterial(null, LOD0), wood: woodMaterial(null, LOD0) };
    const mid = { leaf: leafMaterial(LOD0, LOD1), wood: woodMaterial(LOD0, LOD1) };
    SPECIES.forEach((s, i) => {
      const field = new PointField(new Float32Array(this.treePoints[i]));
      const g0 = firGeometry(s, 0), g1 = firGeometry(s, 1);
      this.add(field, g0.wood, near.wood, 260, { to: LOD0 + 6, cast: true });
      this.add(field, g0.leaf, near.leaf, 260, { to: LOD0 + 6, cast: true });
      this.add(field, g1.wood, mid.wood, 1400, { from: LOD0 - 6, to: LOD1 + 6, cast: true });
      this.add(field, g1.leaf, mid.leaf, 1400, { from: LOD0 - 6, to: LOD1 + 6, cast: true });
      const p = field.points;
      for (let k = 0; k < p.length; k += STRIDE) cards.push(p[k], p[k + 1], p[k + 2], p[k + 3] * s.h, i, p[k + 5], 0, 0);
    });
    const field = new PointField(new Float32Array(cards), 40);
    this.add(field, billboardGeometry(), billboardMaterial(bakeBillboards(renderer), LOD1), field.count, { from: LOD1 - 6, to: 820 });
  }

  /** Loaded materials place themselves from the scatter data instead of the mesh transform. */
  private scattered(src: THREE.Material, sway: 'none' | 'grass', o: { fade?: [number, number]; soft?: boolean; tone?: [number[], number[]]; ground?: boolean; wood?: boolean } = {}): THREE.NodeMaterial {
    const m = src.clone() as THREE.MeshStandardNodeMaterial;
    m.positionNode = placed(sway, o.fade);
    const std = src as THREE.MeshStandardNodeMaterial;
    if (o.tone) {
      const c = std.colorNode ? T.vec4(std.colorNode) : T.vec4(T.color(std.color), 1);
      m.colorNode = T.vec4(c.rgb.mul(T.mix(T.vec3(...o.tone[0]), T.vec3(...o.tone[1]), tint())), std.colorNode ? c.a : 1);
    }
    if (LOOK.cel) {
      const n = turnedNormal(), alpha = std.colorNode ? T.vec4(std.colorNode).a : T.float(1);
      if (o.soft) {
        const up = T.varying(T.positionGeometry.y), tip = T.mix(rgb(PALETTE.blade[1]).mul(0.88), rgb(PALETTE.straw[1]).mul(0.86), T.smoothstep(0.6, 0.75, tint()));
        m.colorNode = T.vec4(applyWet(T.mix(rgb(PALETTE.blade[0]), tip, T.smoothstep(0.1, 0.2, up)), T.float(1), 0.7).color, alpha);
        m.normalNode = T.transformNormalToView(T.normalize(T.mix(n, T.vec3(0, 1, 0), 0.62))).normalize();
        m.side = THREE.DoubleSide;
      } else {
        // Judged by the dry colour, or the light shapes would shrink as it rains
        const l = (DRY.get(src) ?? T.color(std.color)).dot(T.vec3(0.3, 0.6, 0.1)), [low, high] = o.wood ? PALETTE.wood : PALETTE.stone;
        const body = T.mix(rgb(low), rgb(high), T.smoothstep(0.1, 0.12, l));
        m.colorNode = T.vec4(applyWet(o.wood ? body : T.mix(body, rgb(PALETTE.moss), T.smoothstep(0.8, 0.84, n.y)), T.float(1), 0.85).color, alpha);
        m.normalNode = T.transformNormalToView(n).normalize();
      }
      return m;
    }
    if (o.soft) {
      const n = turnedNormal();
      m.normalNode = T.transformNormalToView(T.normalize(T.mix(n, T.vec3(0, 1, 0), 0.62))).normalize();
      m.side = THREE.DoubleSide;
      const h = T.varying(T.positionGeometry.y);
      m.aoNode = T.smoothstep(-0.02, 0.2, h).mul(0.62).add(0.38).mul(canopyShade().mul(0.45).oneMinus());
    } else {
      // The loaded normal map works in the mesh's own space, so turn its result with the instance
      const n = turnedNormal();
      const bump = std.normalNode;
      if (bump) {
        const map = std.userData.normalMap as THREE.Texture | undefined;
        if (map) {
          const t = T.texture(map, T.uv()).bias(U.mip).xyz.mul(2).sub(1);
          const side = T.normalize(T.vec3(n.z, 0, n.x.negate()).add(T.vec3(0.001, 0, 0)));
          const other = T.cross(n, side);
          m.normalNode = T.transformNormalToView(T.normalize(n.add(side.mul(t.x).mul(0.8)).add(other.mul(t.y).mul(0.8)))).normalize();
        } else m.normalNode = T.transformNormalToView(n).normalize();
      }
      if (o.ground) m.aoNode = canopyShade().mul(0.35).oneMinus();
    }
    return m;
  }

  private buildStones(): void {
    const r = this.rand;
    const big = parts('rock_moss_set_01').slice(0, 4), mid = parts('rock_moss_set_02').slice(0, 3);
    const kinds = [...big.map((p) => ({ ...p, big: true })), ...mid.map((p) => ({ ...p, big: false }))];
    const lists: number[][] = kinds.map(() => []), small: number[][] = mid.map(() => []);
    const put = (x: number, z: number, wantBig: boolean, s: number) => {
      const options = kinds.map((k, i) => (k.big === wantBig ? i : -1)).filter((i) => i >= 0), k = options[Math.floor(r() * options.length)];
      const b = kinds[k].geometry.boundingBox ?? new THREE.Box3().setFromBufferAttribute(kinds[k].geometry.getAttribute('position') as THREE.BufferAttribute);
      const y = height(x, z) - (b.max.y - b.min.y) * s * lerp(0.18, 0.38, r()), yaw = r() * 6.28, lean = (r() - 0.5) * 0.3;
      this.push(lists[k], x, z, s, { y, yaw, lean });
      const l = lists[k];
      this.rocks.push({ geometry: kinds[k].geometry, x, y, z, s, yaw, lean, phase: l[l.length - 2] });
      this.shade.push({ x, z, r: (b.max.x - b.min.x) * s * 0.75 + 0.5, k: 0.55 });
    };
    const clear = (x: number, z: number, d: number) => clearing(x, z) > d && trailDistance(x, z) > d + 1 && Math.hypot(x - BRIDGE.x, z - BRIDGE.z) > 6;
    for (let i = 0; i < 9000 && this.rocks.length < 560; i++) {
      const x = (r() * 2 - 1) * PLAY, z = (r() * 2 - 1) * PLAY, rock = rockiness(x, z), sd = streamDistance(x, z);
      if(shore(x,z)<-.35 || Math.hypot(x-PIER.x,z-PIER.z)<5)continue;
      const bank = smooth(6, 2.4, Math.min(sd,Math.abs(shore(x,z)))) * smooth(0.8, 2.2, sd);
      if (r() > 0.012 + rock * 0.16 + bank * 0.35 || !clear(x, z, 1.2)) continue;
      const isBig = r() < 0.25 + rock * 0.35;
      put(x, z, isBig, isBig ? lerp(0.45, 1.25, r() * r() + rock * 0.3) : lerp(0.4, 1.1, r()));
    }
    for (let i = 0; i < 40000; i++) { // loose stones along paths and water
      const x = (r() * 2 - 1) * PLAY, z = (r() * 2 - 1) * PLAY, td = trailDistance(x, z), sd = streamDistance(x, z);
      if(shore(x,z)<-.4)continue;
      const want = smooth(2.2, 1.1, td) * smooth(0.45, 0.95, td) * 0.4 + smooth(4.4, 2.4, sd) * 0.8 + rockiness(x, z) * 0.14 + 0.006;
      if (r() > want || clearing(x, z) < -1.5) continue;
      const s = lerp(0.05, 0.2, Math.pow(r(), 2.2)) * (sd < 4 ? 1.7 : 1);
      this.push(small[Math.floor(r() * small.length)], x, z, s, { sink: s * 0.24, lean: (r() - 0.5) * 0.8 });
    }
    const tone: [number[], number[]] = [[0.62, 0.64, 0.6], [0.95, 0.93, 0.88]];
    const mats = new Map<THREE.Material, THREE.NodeMaterial>(), smallMats = new Map<THREE.Material, THREE.NodeMaterial>();
    kinds.forEach((k, i) => {
      if (!lists[i].length) return;
      if (!mats.has(k.material)) mats.set(k.material, this.scattered(k.material, 'none', { tone, ground: true }));
      this.add(new Float32Array(lists[i]), k.geometry, mats.get(k.material)!, 400, { to: 125, cast: true, low: true });
    });
    mid.forEach((k, i) => {
      if (!small[i].length) return;
      if (!smallMats.has(k.material)) smallMats.set(k.material, this.scattered(k.material, 'none', { tone, ground: true, fade: [20, 27] }));
      this.add(new Float32Array(small[i]), k.geometry, smallMats.get(k.material)!, 260, { to: 27, detail: true });
    });
  }

  private buildUndergrowth(): void {
    const r = this.rand;
    const grassy = (x: number, z: number) => {
      const td = trailDistance(x, z), sd = streamDistance(x, z);
      if (td < 0.75 || sd < 3 || shore(x,z)<1.3) return 0;
      const c = clearing(x, z), patch = lerp(0.12, 1, smooth(-0.4, 0.15, fbm(x / 9, z / 9, 3, 81)));
      return patch * smooth(0.7, 1.9, td) * lerp(0.25, 1, smooth(-2, 1.5, c)) * (1 - rockiness(x, z) * 0.88) * (Math.hypot(x, z) < 7 ? 0.1 : 1);
    };

    // Scanned tufts close to the player
    const scans = parts('grass_medium_02', /_[abc]$|^grass_medium_02$/);
    const lists: number[][] = scans.map(() => []);
    const far: number[] = [], fernList: number[][] = [], twigs: number[][] = [];
    const n = 1460000;
    for (let i = 0; i < n; i++) {
      const x = (r() * 2 - 1) * (PLAY + 6), z = (r() * 2 - 1) * (PLAY + 6), g = grassy(x, z);
      if (r() > g) continue;
      const damp = smooth(14, 4, streamDistance(x, z)), dry = clamp(0.5 + fbm(x / 21, z / 21, 2, 90) * 1.3 - damp * 0.5, 0, 1);
      if (i % 5 < 3) {
        const pick = r() < 0.18 + dry * 0.3 ? 3 : Math.floor(r() * 3);
        this.push(lists[pick % lists.length], x, z, lerp(0.8, 1.75, r()) * lerp(0.7, 1.1, g), { tint: dry, sink: 0.015, lean: (r() - 0.5) * 0.35 });
      }
      if (i % 5 > 1) this.push(far, x, z, lerp(0.75, 1.6, r()) * lerp(0.6, 1.1, g), { tint: dry, sink: 0.02, lean: (r() - 0.5) * 0.3 });
    }
    const mats = new Map<THREE.Material, THREE.NodeMaterial>();
    scans.forEach((s, i) => {
      if (!lists[i].length) return;
      if (!mats.has(s.material)) mats.set(s.material, this.scattered(s.material, 'grass', { fade: [6, 8.5], soft: true, tone: [[0.72, 0.8, 0.55], [1.25, 1.05, 0.62]] }));
      this.add(new Float32Array(lists[i]), s.geometry, mats.get(s.material)!, 1100, { to: 11, keep: 0.6, detail: true }); // drawn a little past the fade, because the list is only refilled every 2.5 m
    });
    const meadow = new PointField(meadowPoints(), 7);
    this.add(meadow, meadowBlades(false), meadowMaterial(false), 6100, { to: 21, detail: true });
    this.add(meadow, meadowBlades(true), meadowMaterial(true), 19000, { from: 9, to: 56, detail: true });
    const tufts = new PointField(new Float32Array(far));
    this.add(tufts, tuftGeometry(34, 0.36, 1), tuftMaterial([16, 21], null), 7000, { to: 21, detail: true });
    this.add(tufts, tuftGeometry(15, 0.46, 2, true), tuftMaterial([62, 74], [16, 21]), 30000, { from: 15, to: 74, keep: 0.6, detail: true });

    // Ferns in the shade, fallen twigs under the trees
    const ferns = parts('fern_02').slice(0, 2), sticks = parts('dry_branches_medium_01').slice(0, 1);
    ferns.forEach(() => fernList.push([])); sticks.forEach(() => twigs.push([]));
    for (const t of this.trees) {
      if (t.h > 8) for (let i = 0; i < 4; i++) {
        const a = r() * 6.28, d = 0.6 + r() * 3.4, x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
        if (trailDistance(x, z) < 1.1 || clearing(x, z) < 0.5 || rockiness(x, z) > 0.55) continue;
        if (fbm(x / 15, z / 15, 2, 33) > -0.02 && streamDistance(x, z) > 2.8) this.push(fernList[Math.floor(r() * ferns.length)], x, z, lerp(0.7, 1.5, r()), { sink: 0.02, lean: (r() - 0.5) * 0.25 });
        else if (r() < 0.55) this.push(twigs[Math.floor(r() * sticks.length)], x, z, lerp(0.5, 1.4, r()), { sink: 0.02, lean: 0 });
      }
    }
    const fernMat = new Map<THREE.Material, THREE.NodeMaterial>();
    ferns.forEach((f, i) => {
      if (!fernList[i].length) return;
      if (!fernMat.has(f.material)) fernMat.set(f.material, this.scattered(f.material, 'grass', { fade: [34, 42], soft: true, tone: [[0.5, 0.62, 0.42], [0.95, 0.95, 0.6]] }));
      this.add(new Float32Array(fernList[i]), f.geometry, fernMat.get(f.material)!, 260, { to: 42, detail: true });
    });
    const stickMat = new Map<THREE.Material, THREE.NodeMaterial>();
    sticks.forEach((s, i) => {
      if (!twigs[i].length) return;
      if (!stickMat.has(s.material)) stickMat.set(s.material, this.scattered(s.material, 'none', { fade: [24, 30], ground: true, wood: true, tone: [[0.6, 0.55, 0.5], [0.9, 0.85, 0.8]] }));
      this.add(new Float32Array(twigs[i]), s.geometry, stickMat.get(s.material)!, 200, { to: 30, detail: true });
    });

    // Trunks across the forest floor, and stumps
    const logs = [...parts('dead_tree_trunk'), ...parts('dead_tree_trunk_02')], stump = parts('tree_stump_01');
    const logList: number[][] = logs.map(() => []), stumps: number[] = [];
    for (let i = 0; i < 900; i++) {
      const x = (r() * 2 - 1) * PLAY, z = (r() * 2 - 1) * PLAY;
      if (forest(x, z) < 0.35 || trailDistance(x, z) < 3.4 || clearing(x, z) < 3 || slope(x, z) > 0.05) continue;
      if (this.trees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.6)) continue;
      if (r() < 0.08) { this.push(stumps, x, z, lerp(0.7, 1.1, r()), { sink: 0.12, lean: 0 }); this.trees.push({ x, y: height(x, z), z, r: 0.45, h: 0.45 }); } else if (r() < 0.12) {
        const k = Math.floor(r() * logs.length), l = logList[k], s = lerp(0.8, 1.6, r());
        this.push(l, x, z, s, { sink: 0.1, lean: 0 });
        this.rocks.push({ geometry: logs[k].geometry, x, y: l[l.length - 7], z, s, yaw: l[l.length - 4], lean: 0, phase: 0 });
      }
      this.shade.push({ x, z, r: 1.6, k: 0.3 });
    }
    logs.forEach((l, i) => { if (logList[i].length) this.add(new Float32Array(logList[i]), l.geometry, this.scattered(l.material, 'none', { ground: true, wood: true, tone: [[0.55, 0.55, 0.5], [0.85, 0.85, 0.8]] }), 80, { to: 90, cast: true, low: true }); });
    if (stumps.length) this.add(new Float32Array(stumps), stump[0].geometry, this.scattered(stump[0].material, 'none', { ground: true, wood: true, tone: [[0.6, 0.62, 0.55], [0.85, 0.85, 0.8]] }), 60, { to: 90, cast: true, low: true });
  }

  /** Refills the plant lists when the viewer has moved or turned far enough. */
  update(x: number, z: number, yaw: number, fov: number, force = false): void {
    const moved = Math.hypot(x - this.lastX, z - this.lastZ) > 2.5;
    const turned = Math.abs(Math.atan2(Math.sin(yaw - this.lastYaw), Math.cos(yaw - this.lastYaw))) > 0.14;
    if (!force && !moved && !turned) return;
    if (moved || force) { this.lastX = x; this.lastZ = z; }
    this.lastYaw = yaw;
    const view = { x: -Math.sin(yaw), z: -Math.cos(yaw), cos: Math.cos(Math.min(2.4, fov / 2 + 0.24)) };
    const range = canopyRange.value = this.density < .5 ? .52 : this.density < .8 ? .74 : 1;
    for (const [index,l] of this.layers.entries()) {
      // Trees behind the viewer must stay, because their long shadows can reach into the view
      const culled = l.culled;
      if (!culled && !moved && !force) continue;
      const tree = index < this.treeLayers;
      const from = tree && l.from ? (l.from+6)*range-6 : l.from;
      const to = tree && l.to < 800 ? (l.to-6)*range+6 : l.to;
      const hit = l.field.near(this.lastX, this.lastZ, from, to, l.detail ? l.keep * this.density : l.keep, culled ? view : undefined);
      l.scatter.fill(l.field.points, hit.picks, hit.count);
    }
  }
}

/** A patch of bent blades. `wide` thickens them for use at a distance. */
function tuftGeometry(blades: number, radius: number, wide: number, flat = false): THREE.BufferGeometry {
  const r = rng(5), pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < blades; i++) {
    const a = r() * 6.28, b0 = r() * 6.28, d = Math.sqrt(r()) * radius, h = 0.12 + Math.pow(r(), 1.6) * 0.34, lean = (0.2 + r() * 0.75) * h, w = (0.0035 + r() * 0.0035) * wide;
    const x = Math.cos(b0) * d, z = Math.sin(b0) * d, sx = -Math.sin(a) * w, sz = Math.cos(a) * w, b = pos.length / 3, shade = 0.75 + r() * 0.25;
    if (flat) {
      pos.push(x - sx, 0, z - sz, x + sx, 0, z + sz, x + Math.cos(a) * lean, h, z + Math.sin(a) * lean);
      for (let k = 0; k < 3; k++) { nor.push(Math.cos(a) * 0.35, 0.9, Math.sin(a) * 0.35); uv.push(shade, k === 2 ? 1 : 0); }
      idx.push(b, b + 1, b + 2);
      continue;
    }
    const mx = x + Math.cos(a) * lean * 0.38, mz = z + Math.sin(a) * lean * 0.38;
    pos.push(x - sx, 0, z - sz, x + sx, 0, z + sz, mx - sx * 0.8, h * 0.62, mz - sz * 0.8, mx + sx * 0.8, h * 0.62, mz + sz * 0.8, x + Math.cos(a) * lean, h, z + Math.sin(a) * lean);
    for (let k = 0; k < 5; k++) { nor.push(Math.cos(a) * 0.35, 0.9, Math.sin(a) * 0.35); uv.push(shade, k < 2 ? 0 : k < 4 ? 0.6 : 1); }
    idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function tuftMaterial(fade: [number, number], after: [number, number] | null): THREE.NodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const t = T.uv().y, d = T.varying(T.distance(T.attribute('iA', 'vec4').xz, U.eye.xz));
  const green = T.mix(T.vec3(0.03, 0.045, 0.014), T.vec3(0.1, 0.13, 0.042), t), straw = T.mix(T.vec3(0.055, 0.047, 0.022), T.vec3(0.24, 0.195, 0.095), t);
  const step = T.smoothstep(0.35, 0.55, t), blade = (c: readonly (readonly number[])[]): N => T.mix(rgb(c[0]), rgb(c[1]), step);
  const color = LOOK.cel ? T.mix(blade(PALETTE.blade), blade(PALETTE.straw), T.smoothstep(0.6, 0.75, tint())) : T.mix(green, straw, tint()).mul(T.uv().x);
  const wet = applyWet(color, T.float(0.75), 0.7);
  m.colorNode = wet.color;
  m.roughnessNode = wet.rough;
  m.metalness = 0;
  m.positionNode = placed('grass', fade);
  m.normalNode = T.transformNormalToView(T.normalize(T.mix(turnedNormal(), T.vec3(0, 1, 0), 0.6))).normalize();
  if (!LOOK.cel) m.aoNode = t.mul(0.6).add(0.4).mul(canopyShade().mul(0.45).oneMinus());
  if (after) {
    m.maskNode = T.smoothstep(after[0], after[1], d).greaterThan(T.interleavedGradientNoise(T.screenCoordinate.xy.add(U.dither)));
    m.maskShadowNode = d.greaterThan((after[0] + after[1]) / 2);
  }
  return m;
}

