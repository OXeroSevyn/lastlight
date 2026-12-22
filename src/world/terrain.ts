import * as THREE from 'three/webgpu';
import { T, type N } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { groundArrays } from '../gfx/assets';
import { clamp, fbm, smooth } from './noise';
import { height, rockiness, SPOTS, streamDistance, trailDistance } from './layout';

const MASK_HALF = 132;
const SHADE = 264;

/** Trail, stream bed, tree shade and rock, painted once at 25 cm. */
const maskTexture = new THREE.DataTexture(new Uint8Array(4), 1, 1);
let shade = new Float32Array(SHADE * SHADE);

/** Darkens the ground around trunks, rocks and under the canopy. Call before `buildTerrain`. */
export function setShade(spots: { x: number; z: number; r: number; k: number }[]): void {
  shade = new Float32Array(SHADE * SHADE);
  for (const s of spots) {
    const x0 = Math.floor(s.x + MASK_HALF - s.r), x1 = Math.ceil(s.x + MASK_HALF + s.r);
    const z0 = Math.floor(s.z + MASK_HALF - s.r), z1 = Math.ceil(s.z + MASK_HALF + s.r);
    for (let z = Math.max(0, z0); z <= Math.min(SHADE - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(SHADE - 1, x1); x++) {
      const d = Math.hypot(x - MASK_HALF - s.x, z - MASK_HALF - s.z) / s.r;
      if (d < 1) shade[z * SHADE + x] = 1 - (1 - shade[z * SHADE + x]) * (1 - s.k * (1 - d * d));
    }
  }
}

function buildMask(): void {
  const n = 1024, data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n * 2 - 1) * MASK_HALF, z = ((j + 0.5) / n * 2 - 1) * MASK_HALF, k = (j * n + i) * 4;
    const wob = fbm(x / 2.3, z / 2.3, 3, 71);
    let trail = 1 - smooth(0.35, 1.5, trailDistance(x, z) + wob * 0.55);
    for (const s of SPOTS) trail = Math.max(trail, (1 - smooth(0.45, 1.05, (Math.hypot(x - s.x, z - s.z) + wob * 1.6) / s.r)) * 0.8);
    data[k] = trail * 255;
    data[k + 1] = (1 - smooth(1.6, 4.4, streamDistance(x, z) + wob * 1.3)) * 255;
    const sx = clamp(Math.floor(x + MASK_HALF), 0, SHADE - 2), sz = clamp(Math.floor(z + MASK_HALF), 0, SHADE - 2);
    const u = clamp(x + MASK_HALF - sx, 0, 1), v = clamp(z + MASK_HALF - sz, 0, 1), s = sz * SHADE + sx;
    data[k + 2] = clamp((shade[s] * (1 - u) + shade[s + 1] * u) * (1 - v) + (shade[s + SHADE] * (1 - u) + shade[s + SHADE + 1] * u) * v, 0, 1) * 255;
    data[k + 3] = rockiness(x, z) * 255;
  }
  maskTexture.image = { data, width: n, height: n };
  maskTexture.magFilter = THREE.LinearFilter;
  maskTexture.minFilter = THREE.LinearMipmapLinearFilter;
  maskTexture.generateMipmaps = true;
  maskTexture.needsUpdate = true;
}

export function buildTerrain(): THREE.Group {
  buildMask();
  const group = new THREE.Group(), material = terrainMaterial();
  // Cut into tiles that share one set of points, so ground outside the view is not drawn
  const add = (g: THREE.BufferGeometry, name: string, nx: number, nz: number, tx: number, tz: number) => {
    const all = g.index!.array as Uint32Array, p = g.attributes.position, box = new THREE.Box3(), v = new THREE.Vector3();
    for (let b = 0; b < tz; b++) for (let a = 0; a < tx; a++) {
      const i0 = Math.floor(((nx - 1) * a) / tx), i1 = Math.floor(((nx - 1) * (a + 1)) / tx), j0 = Math.floor(((nz - 1) * b) / tz), j1 = Math.floor(((nz - 1) * (b + 1)) / tz);
      const part = new Uint32Array((i1 - i0) * (j1 - j0) * 6);
      box.makeEmpty();
      for (let j = j0, w = 0; j < j1; j++, w += (i1 - i0) * 6) part.set(all.subarray((j * (nx - 1) + i0) * 6, (j * (nx - 1) + i1) * 6), w);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) box.expandByPoint(v.fromBufferAttribute(p, j * nx + i));
      const tile = new THREE.BufferGeometry();
      tile.setAttribute('position', p);
      tile.setAttribute('normal', g.attributes.normal);
      tile.setIndex(new THREE.BufferAttribute(part, 1));
      tile.boundingBox = box.clone();
      tile.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      const mesh = new THREE.Mesh(tile, material);
      mesh.receiveShadow = true;
      mesh.name = name;
      group.add(mesh);
    }
  };
  // Walkable ground on a 1 m grid whose cells grow outward
  const axis: number[] = [];
  for (let i = -132; i <= 132; i++) axis.push(i);
  for (let step = 1.15, p = 132; p < 440; step = Math.min(9, step * 1.1)) { p += step; axis.push(p); axis.unshift(-p); }
  const n = axis.length;
  add(gridGeometry(n, n, (i, j) => [axis[i], axis[j]], () => 0), 'terrain', n, n, 5, 5);
  // Mountains as a ring, evenly detailed in every direction. The inner edge dips under the grid above.
  const around = 720, rings = 84;
  add(gridGeometry(around + 1, rings, (i, j) => {
    const a = -(i / around) * Math.PI * 2, r = 400 * Math.pow(8.5, j / (rings - 1));
    return [Math.cos(a) * r, Math.sin(a) * r];
  }, (x, z) => 14 * (1 - smooth(440, 640, Math.hypot(x, z)))), 'mountains', around + 1, rings, 8, 1);
  return group;
}

function gridGeometry(nx: number, nz: number, at: (i: number, j: number) => [number, number], sink: (x: number, z: number) => number): THREE.BufferGeometry {
  const pos = new Float32Array(nx * nz * 3), nor = new Float32Array(nx * nz * 3), idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const [x, z] = at(i, j), k = (j * nx + i) * 3, e = clamp(Math.hypot(x, z) * 0.012, 1, 24);
    pos[k] = x; pos[k + 1] = height(x, z) - sink(x, z); pos[k + 2] = z;
    const dx = (height(x + e, z) - height(x - e, z)) / (2 * e), dz = (height(x, z + e) - height(x, z - e)) / (2 * e), l = Math.hypot(dx, 1, dz);
    nor[k] = -dx / l; nor[k + 1] = 1 / l; nor[k + 2] = -dz / l;
  }
  let w = 0;
  for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    idx.set([a, c, b, b, c, d], w);
    w += 6;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

function terrainMaterial(): THREE.MeshStandardNodeMaterial {
  const { color, detail } = groundArrays(['forrest_ground_01', 'forest_ground_04', 'rocky_terrain_02', 'rocky_trail', 'river_small_rocks', 'rock_face_04']);
  const SCALE = [2.3, 2.1, 2.6, 1.9, 2.4, 4.2];
  const m = new THREE.MeshStandardNodeMaterial();

  const ground = T.Fn(() => {
    const p = T.positionWorld.xz.toVar();
    const dist = T.positionView.length().toVar();
    const mask = T.texture(maskTexture, p.div(MASK_HALF * 2).add(0.5)).toVar();
    const inside = T.smoothstep(MASK_HALF - 8, MASK_HALF, T.max(p.x.abs(), p.y.abs())).oneMinus().toVar();
    const up = T.normalWorldGeometry.y.toVar();
    const n1 = T.mx_noise_float(p.mul(0.09)).toVar();
    const n2 = T.mx_noise_float(p.mul(0.37).add(19)).toVar();
    const trail = mask.r.mul(inside).toVar(), bed = mask.g.mul(inside).toVar();
    const rock = T.max(mask.a.mul(inside), T.smoothstep(0.72, 0.86, up.add(n2.mul(0.05))).oneMinus()).toVar();
    const shadeK = mask.b.mul(inside).toVar();

    // Weights: grassy soil, needle litter, moss, trail, stream bed, rock
    const soil = T.max(trail, T.max(bed, rock)).oneMinus().toVar();
    const w: N[] = [
      T.smoothstep(-0.25, 0.35, n1.add(n2.mul(0.5))).mul(shadeK.mul(0.7).oneMinus()).add(0.12).mul(soil),
      T.smoothstep(-0.35, 0.25, n1).oneMinus().add(shadeK.mul(0.9)).add(0.1).mul(soil),
      T.smoothstep(0.05, 0.6, n2.sub(n1.mul(0.4))).mul(0.8).add(shadeK.mul(0.18)).mul(soil),
      trail.mul(bed.oneMinus()).mul(1.5),
      bed.mul(1.6),
      rock.mul(T.max(trail, bed).mul(0.8).oneMinus()).mul(1.4),
    ];
    const cs: N[] = [], ds: N[] = [], hs: N[] = [];
    for (let i = 0; i < 6; i++) {
      const flat = p.div(SCALE[i]);
      // Rock on steep ground is projected from the side so it does not stretch
      const st = i === 5 ? T.mix(flat, T.vec2(p.x.add(p.y).mul(0.7), T.positionWorld.y).div(SCALE[i]), T.smoothstep(0.7, 0.82, up).oneMinus()) : flat;
      cs.push(T.texture(color, st).depth(T.int(i)).toVar());
      ds.push(T.texture(detail, st).depth(T.int(i)).toVar());
      hs.push(w[i].add(ds[i].a.mul(0.45)).mul(T.step(0.03, w[i])).toVar());
    }
    // Height blending: stones stay on top while soil fills the gaps
    let top: N = hs[0];
    for (let i = 1; i < 6; i++) top = T.max(top, hs[i]);
    const edge = top.sub(0.16).toVar();
    let sum: N = T.float(0.0001), c: N = T.vec4(0), d: N = T.vec4(0);
    for (let i = 0; i < 6; i++) {
      const b = hs[i].sub(edge).max(0).toVar();
      sum = sum.add(b); c = c.add(cs[i].mul(b)); d = d.add(ds[i].mul(b));
    }
    c = c.div(sum).toVar(); d = d.div(sum).toVar();

    // Slow colour drift nearby; forest and bare rock tones on far slopes
    const macro = T.mx_noise_float(p.mul(0.021)).mul(0.2).add(T.mx_noise_float(p.mul(0.16)).mul(0.13)).add(1);
    const farK = T.smoothstep(150, 420, dist).toVar();
    const farNoise = T.mx_noise_float(p.mul(0.045)).mul(0.5).add(0.5).toVar();
    const farForest = T.mix(T.vec3(0.012, 0.021, 0.012), T.vec3(0.03, 0.045, 0.02), farNoise);
    const farRock = T.mix(T.vec3(0.07, 0.07, 0.075), T.vec3(0.15, 0.145, 0.14), farNoise);
    const bare = T.max(T.smoothstep(230, 350, T.positionWorld.y.add(farNoise.mul(60))), T.smoothstep(0.66, 0.8, up).oneMinus());
    // Scanned soil is redder than this place should be
    const cool = T.mix(T.vec3(0.78, 0.86, 0.74), T.vec3(0.9, 0.9, 0.88), T.max(trail, T.max(bed, rock)));
    const albedo = T.mix(c.rgb.mul(macro).mul(cool), T.mix(farForest, farRock, bare), farK).toVar();

    // Rain: soaked soil, then puddles in level hollows of the trail
    const pud = T.smoothstep(0.1, 0.42, T.mx_noise_float(p.mul(0.55).add(7)).add(trail.mul(0.25)).sub(d.a.mul(0.25)))
      .mul(T.smoothstep(0.985, 0.997, up)).mul(T.smoothstep(0.55, 1, U.wet)).mul(T.max(trail, 0.25)).mul(bed.oneMinus()).toVar();
    const damp = T.max(U.wet.mul(0.9), bed.mul(0.85)).toVar();
    const rough = T.mix(T.mix(c.a, c.a.mul(0.55), damp), 0.03, pud);
    return T.mat3(
      albedo.mul(damp.mul(0.45).oneMinus()).mul(pud.mul(0.55).oneMinus()),
      T.vec3(d.xy.mul(2).sub(1).mul(pud.oneMinus()).mul(farK.oneMinus()), rough),
      T.vec3(d.z.mul(shadeK.mul(0.25).oneMinus()), pud, 0),
    );
  })().toVar('ground');

  m.colorNode = ground[0];
  m.roughnessNode = ground[1].z.clamp(0.03, 1);
  m.metalness = 0;
  m.aoNode = ground[2].x;
  const n = T.normalWorldGeometry, t = ground[1];
  const ripple = T.mx_noise_vec3(T.vec3(T.positionWorld.xz.mul(9), U.time.mul(4))).xy.mul(0.05).mul(ground[2].y).mul(U.rain);
  // Image rows run toward +z, and green points up the image, so its sign flips
  m.normalNode = T.transformNormalToView(T.normalize(T.vec3(n.x.add(t.x).add(ripple.x), n.y, n.z.sub(t.y).add(ripple.y))));
  return m;
}

/** Shade under trees at a world position, 0..1. */
export const canopyShade = (): N => T.texture(maskTexture, T.positionWorld.xz.div(MASK_HALF * 2).add(0.5)).b;
