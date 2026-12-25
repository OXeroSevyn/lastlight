import * as THREE from 'three/webgpu';
import { T, type N } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { groundArrays } from '../gfx/assets';
import { flat, LOOK, PALETTE, rgb } from '../gfx/cel';
import { rockRelief, softNoise } from '../gfx/noise-texture';
import { clamp, fbm, smooth } from './noise';
import { PLAY, shore, height, rockiness, SPOTS, streamDistance, trailDistance } from './layout';

const MASK_HALF = PLAY+10;
const SHADE = MASK_HALF*2;

/** Trail, stream bed, tree shade and rock, painted once at roughly half-metre intervals. */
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
    data[k + 1] = (1 - smooth(1.6, 4.4, Math.min(streamDistance(x, z),shore(x,z)) + wob * 1.3)) * 255;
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
  for (let i = -MASK_HALF; i <= MASK_HALF; i++) axis.push(i);
  for (let step = 1.15, p = MASK_HALF; p < 440; step = Math.min(9, step * 1.1)) { p += step; axis.push(p); axis.unshift(-p); }
  const n = axis.length;
  add(gridGeometry(n, n, (i, j) => [axis[i], axis[j]], () => 0), 'terrain', n, n, 9, 9);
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
    const p = T.positionWorld.xz.toVar(), y = T.positionWorld.y.toVar();
    const dist = T.positionView.length().toVar();
    const mask = T.texture(maskTexture, p.div(MASK_HALF * 2).add(0.5)).toVar();
    const inside = T.smoothstep(MASK_HALF - 8, MASK_HALF, T.max(p.x.abs(), p.y.abs())).oneMinus().toVar();
    const face = T.normalize(T.normalWorldGeometry).toVar(), up = face.y;
    const farK = T.smoothstep(150, 420, dist).toVar();
    // Everything that needs the size of a pixel is worked out before the branches below
    const n1 = softNoise(p.mul(0.09)).toVar(), n2 = softNoise(p.mul(0.37).add(19)).toVar(), n3 = softNoise(p.mul(2.3).add(5)).toVar();
    const macro = softNoise(p.mul(0.021)).mul(0.2).add(softNoise(p.mul(0.16)).mul(0.13)).add(1).toVar();
    const hollow = softNoise(p.mul(0.55).add(7)).toVar();
    const sharper = T.exp2(U.mip), dx = p.dFdx().mul(sharper).toVar(), dy = p.dFdy().mul(sharper).toVar();
    // Rock on steep ground is projected from the side so it does not stretch
    const cliff = T.mix(p, T.vec2(p.x.add(p.y).mul(0.7), y), T.smoothstep(0.7, 0.82, up).oneMinus()).toVar();
    const cx = cliff.dFdx().mul(sharper).toVar(), cy = cliff.dFdy().mul(sharper).toVar();

    const albedo = T.vec3(0).toVar(), tilt = T.vec2(0).toVar(), rough = T.float(0.95).toVar(), hole = T.float(1).toVar(), pud = T.float(0).toVar(), damp = U.wet.mul(0.9).toVar();

    T.If(farK.lessThan(1), () => {
      // Paths and banks are ragged at the scale of a hand, not a clean painted line
      const frayed = (m: N): N => T.smoothstep(0.22, 0.78, m.add(n2.mul(0.2)).add(n3.mul(0.24)).mul(T.smoothstep(0.02, 0.2, m)));
      const trail = frayed(mask.r).mul(inside).toVar(), bed = mask.g.mul(inside).toVar();
      const rock = T.max(mask.a.mul(inside), T.smoothstep(0.72, 0.86, up.add(n2.mul(0.05))).oneMinus()).toVar();
      const shadeK = mask.b.mul(inside).toVar();
      // Weights: grassy soil, needle litter, moss, trail, stream bed, rock
      const soil = T.max(trail, T.max(bed, rock)).oneMinus().toVar();
      const w: N[] = [
        T.smoothstep(-0.25, 0.35, n1.add(n2.mul(0.5)).add(n3.mul(0.2))).mul(shadeK.mul(0.7).oneMinus()).add(0.12).mul(soil),
        T.smoothstep(-0.35, 0.25, n1.add(n3.mul(0.2))).oneMinus().add(shadeK.mul(0.9)).add(0.1).mul(soil),
        T.smoothstep(0.05, 0.6, n2.sub(n1.mul(0.4)).add(n3.mul(0.3))).mul(0.8).add(shadeK.mul(0.18)).mul(soil),
        trail.mul(bed.oneMinus()).mul(1.5),
        bed.mul(1.6),
        rock.mul(T.max(trail, bed).mul(0.8).oneMinus()).mul(1.4),
      ];
      const cs: N[] = [], ds: N[] = [], hs: N[] = [];
      for (let i = 0; i < 6; i++) {
        const weight = w[i].toVar(), ci = T.vec4(0).toVar(), di = T.vec4(0).toVar(), hi = T.float(0).toVar();
        const at = (i === 5 ? cliff : p).div(SCALE[i]), gx = (i === 5 ? cx : dx).div(SCALE[i]), gy = (i === 5 ? cy : dy).div(SCALE[i]);
        // Most places show two or three of the six, so the others are never read
        T.If(weight.greaterThan(0.03), () => {
          di.assign(T.texture(detail, at).depth(T.int(i)).grad(gx, gy));
          if (LOOK.cel) {
            // One flat colour each, and a lighter one for stones or for broad patches
            const [a, b] = PALETTE.ground[i], k = i > 2 ? T.smoothstep(0.5, 0.56, di.a) : T.smoothstep(0.06, 0.1, i === 1 ? n3 : n2);
            ci.assign(T.vec4(T.mix(rgb(a), rgb(b), k), 0.95));
            if (i === 3) ci.assign(T.vec4(ci.rgb.mul(T.smoothstep(0.3, 0.33, di.a).mul(0.35).add(0.65)).add(T.smoothstep(0.66, 0.69, di.a).mul(0.07)), 0.95));
          } else ci.assign(T.texture(color, at).depth(T.int(i)).grad(gx, gy));
          hi.assign(weight.add(di.a.mul(0.45)));
        });
        cs.push(ci); ds.push(di); hs.push(hi);
      }
      // Height blending: stones stay on top while soil fills the gaps
      let top: N = hs[0];
      for (let i = 1; i < 6; i++) top = T.max(top, hs[i]);
      const edge = top.sub(LOOK.cel ? 0.03 : 0.24).toVar(); // in the drawn look, one kind of ground ends where the next begins
      const sum = T.float(0.0001).toVar(), c = T.vec4(0).toVar(), d = T.vec4(0).toVar();
      for (let i = 0; i < 6; i++) {
        const b = hs[i].sub(edge).max(0).toVar();
        sum.addAssign(b); c.addAssign(cs[i].mul(b)); d.addAssign(ds[i].mul(b));
      }
      c.divAssign(sum); d.divAssign(sum);
      // Scanned soil is redder than this place should be
      if (LOOK.cel) {
        albedo.assign(c.rgb);
        hole.assign(shadeK.mul(0.12).oneMinus());
      } else {
      const cool = T.mix(T.vec3(0.78, 0.86, 0.74), T.vec3(0.9, 0.9, 0.88), T.max(trail, T.max(bed, rock)));
      albedo.assign(c.rgb.mul(macro).mul(cool));
      tilt.assign(d.xy.mul(2).sub(1));
      hole.assign(d.z.mul(shadeK.mul(0.25).oneMinus()));
      }
      // Rain: soaked soil, then puddles in level hollows of the trail
      pud.assign(T.smoothstep(0.1, 0.42, hollow.add(trail.mul(0.25)).sub(d.a.mul(0.25)))
        .mul(T.smoothstep(0.985, 0.997, up)).mul(T.smoothstep(0.55, 1, U.wet)).mul(T.max(trail, 0.25)).mul(bed.oneMinus()));
      damp.assign(T.max(damp, bed.mul(0.85)));
      rough.assign(T.mix(c.a, c.a.mul(0.55), damp));
    });

    // Mountainsides: ribs, gullies, scree and old snow, all far too large and far away for the ground pictures
    const broad = rockRelief(p.div(1150)).toVar(), close = rockRelief(T.vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8))).div(310)).toVar();
    // Water and rockfall cut downhill, so on steep faces the pattern is stretched from top to bottom
    const alongX = rockRelief(T.vec2(p.x.div(420), y.div(1500))).toVar(), alongZ = rockRelief(T.vec2(p.y.div(420), y.div(1500))).toVar();
    T.If(farK.greaterThan(0), () => {
      const sx = face.z.mul(face.z), sz = face.x.mul(face.x), side = sx.add(sz).max(1e-4), steep = T.smoothstep(0.93, 0.72, up).toVar();
      const gully = alongX.mul(sx).add(alongZ.mul(sz)).div(side).toVar();
      // The close pattern is laid at an angle, so its slopes are turned back to match the world
      const cs = close.xy.sub(0.5), turned = T.vec2(cs.x.mul(0.8).add(cs.y.mul(0.6)), cs.y.mul(0.8).sub(cs.x.mul(0.6)));
      const lean = broad.xy.sub(0.5).mul(2.2).add(turned.mul(1.5)).toVar();
      lean.addAssign(T.vec2(alongX.x.sub(0.5).mul(sx), alongZ.x.sub(0.5).mul(sz)).div(side).mul(steep).mul(2.6));
      const crease = broad.a.mul(close.a).mul(T.mix(T.float(0.8), gully.a, steep)).mul(1.7).clamp(0.25, 1.15).toVar();
      const high = y.add(broad.z.sub(0.5).mul(90)).add(close.z.sub(0.5).mul(50)).toVar();
      const layers = softNoise(T.vec2(y.mul(0.055).add(broad.z.mul(3)), p.x.add(p.y).mul(0.002)));
      const stone = T.mix(T.vec3(0.075, 0.074, 0.078), T.vec3(0.2, 0.19, 0.175), T.mix(close.z, gully.z, steep.mul(0.6)).mul(0.8).add(layers.mul(0.16)).add(0.1).clamp(0, 1));
      const scree = T.mix(stone, T.vec3(0.17, 0.162, 0.15), T.smoothstep(0.72, 0.88, up).mul(0.6));
      const wood = T.mix(T.vec3(0.012, 0.021, 0.012), T.vec3(0.034, 0.046, 0.021), close.z.mul(0.7).add(broad.z.mul(0.3)));
      const meadow = T.mix(T.vec3(0.05, 0.056, 0.026), T.vec3(0.085, 0.08, 0.04), broad.z);
      const bare = T.max(T.smoothstep(215, 285, high), T.smoothstep(0.7, 0.82, up).oneMinus()).toVar();
      const green = T.mix(wood, meadow, T.smoothstep(150, 235, high));
      const far = T.mix(green, scree, bare).mul(crease).toVar();
      // Snow lies on ledges near the tops and lasts longest down in the gullies
      const snow = T.smoothstep(0, 1, high.sub(300).div(110).add(up.sub(0.78).mul(3.2)).add(gully.z.oneMinus().sub(0.55).mul(1.3))).mul(T.smoothstep(0.5, 0.68, up.add(lean.length().mul(-0.06)))).toVar();
      if (LOOK.cel) far.assign(T.mix(flat(far.mul(2.1), 6, 1.5).mul(T.vec3(0.95, 0.98, 1.12)), T.vec3(0.8, 0.86, 0.95), T.smoothstep(0.45, 0.52, snow)));
      else far.assign(T.mix(far, T.vec3(0.62, 0.66, 0.72).mul(crease.mul(0.35).add(0.65)), snow));
      albedo.assign(T.mix(albedo, far, farK));
      tilt.assign(T.mix(tilt, T.vec2(lean.x, lean.y.negate()).mul(snow.mul(0.45).oneMinus()), farK));
      hole.assign(T.mix(hole, T.float(1), farK));
      rough.assign(T.mix(rough, T.float(0.95), farK));
    });

    return T.mat3(
      albedo.mul(damp.mul(0.45).oneMinus()).mul(pud.mul(0.55).oneMinus()),
      T.vec3(tilt.mul(pud.oneMinus()), T.mix(rough, 0.03, pud)),
      T.vec3(hole, pud, 0),
    );
  })().toVar('ground');

  m.colorNode = ground[0];
  m.roughnessNode = ground[1].z.clamp(0.03, 1);
  m.metalness = 0;
  m.aoNode = ground[2].x;
  const n = T.normalWorldGeometry, t = ground[1];
  if (LOOK.cel) { m.normalNode = T.transformNormalToView(T.normalize(T.vec3(n.x.add(t.x), n.y, n.z.sub(t.y)))); return m; }
  const ripple = T.mx_noise_vec3(T.vec3(T.positionWorld.xz.mul(9), U.time.mul(4))).xy.mul(0.05).mul(ground[2].y).mul(U.rain);
  // Image rows run toward +z, and green points up the image, so its sign flips
  m.normalNode = T.transformNormalToView(T.normalize(T.vec3(n.x.add(t.x).add(ripple.x), n.y, n.z.sub(t.y).add(ripple.y))));
  return m;
}

/** Shade under trees at a world position, 0..1. */
export const canopyShade = (): N => T.texture(maskTexture, T.positionWorld.xz.div(MASK_HALF * 2).add(0.5)).b;
