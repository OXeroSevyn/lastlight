import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { T, type N } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { hasModel, mapTexture, model, twig } from '../gfx/assets';
import { applyWet } from '../gfx/materials';
import { LOOK, painted, PALETTE, rgb } from '../gfx/cel';
import { softNoise3 } from '../gfx/noise-texture';
import { placed, tint, turnedNormal } from './scatter';
import { clamp, lerp, rng } from './noise';

// ---------------------------------------------------------------- bough texture

/** Twig cut-outs inside the scanned texture: x, y, width, height, and where the stem starts. */
const SPRITES = [
  [0.306, 0.395, 0.345, 0.387, 0.483, 0.775], [0.626, 0.45, 0.33, 0.382, 0.788, 0.829],
  [0.648, 0.038, 0.292, 0.333, 0.808, 0.367], [0.186, 0.044, 0.247, 0.27, 0.305, 0.31],
];
interface Sprite { img: OffscreenCanvas; ax: number; ay: number }

/** Needles drawn by hand, for when the scan is missing. */
function drawnTwigs(): Sprite[] {
  const rand = rng(4);
  return [0, 1, 2].map(() => {
    const c = new OffscreenCanvas(300, 360), g = c.getContext('2d')!;
    const line = (x: number, y: number, a: number, l: number) => {
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    };
    const stem = (x: number, y: number, a: number, l: number) => {
      for (let t = 0; t < l; t += 3) for (const s of [-1, 1]) {
        g.strokeStyle = `rgb(${50 + rand() * 40},${74 + rand() * 46},${34 + rand() * 20})`;
        g.lineWidth = 2.2;
        line(x + Math.cos(a) * t, y + Math.sin(a) * t, a + s * (0.7 + rand() * 0.5), 20 * (1 - (t / l) * 0.5));
      }
      g.strokeStyle = '#4a3a28'; g.lineWidth = 3;
      line(x, y, a, l);
    };
    stem(150, 355, -Math.PI / 2, 330);
    for (const y of [270, 190, 120]) for (const s of [-1, 1]) stem(150, y, -Math.PI / 2 + s * 0.85, y * 0.52);
    return { img: c, ax: 150, ay: 355 };
  });
}

function twigSprites(): Sprite[] {
  if (!twig) return drawnTwigs();
  const { diff, alpha } = twig, n = diff.width;
  return SPRITES.map(([x, y, w, h, sx, sy]) => {
    const W = Math.floor(w * n), H = Math.floor(h * n), X = Math.floor(x * n), Y = Math.floor(y * n);
    const c = new OffscreenCanvas(W, H), g = c.getContext('2d')!, d = g.createImageData(W, H);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const s = ((Y + j) * n + X + i) * 4, k = (j * W + i) * 4;
      d.data[k] = diff.data[s]; d.data[k + 1] = diff.data[s + 1]; d.data[k + 2] = diff.data[s + 2]; d.data[k + 3] = alpha.data[s];
    }
    g.putImageData(d, 0, 0);
    return { img: c, ax: (sx - x) * n, ay: (sy - y) * n };
  });
}

const ATLAS = 1024;

/** Two whole boughs side by side, each assembled from many twigs. The stem starts at the bottom centre. */
function boughTexture(): THREE.DataTexture {
  const sprites = twigSprites(), rand = rng(11);
  const c = new OffscreenCanvas(ATLAS, ATLAS), g = c.getContext('2d', { willReadFrequently: true })!;
  const W = ATLAS / 2, L = ATLAS * 0.93;
  for (let b = 0; b < 2; b++) {
    g.save();
    g.beginPath(); g.rect(b * W, 0, W, ATLAS); g.clip();
    const cx = (b + 0.5) * W;
    const twigAt = (x: number, y: number, a: number, len: number, light: number) => {
      const s = sprites[Math.floor(rand() * sprites.length)], k = len / s.img.height;
      g.save();
      g.translate(x, y); g.rotate(a); g.scale(k * (rand() < 0.5 ? -1 : 1), k);
      g.filter = `brightness(${light.toFixed(2)})`;
      g.drawImage(s.img, -s.ax, -s.ay);
      g.restore();
    };
    const stem = (x: number, y: number, a: number, len: number, wide: number) => {
      g.strokeStyle = '#3d3024'; g.lineWidth = wide; g.lineCap = 'round';
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(a) * len, y - Math.cos(a) * len); g.stroke();
    };
    stem(cx, ATLAS, 0, L, 9);
    // Side branches, longest in the lower middle, with twigs along each
    for (let i = 0; i < 26; i++) {
      const t = 0.1 + (i / 26) * 0.86, side = i % 2 ? 1 : -1, y = ATLAS - t * L;
      const len = W * 0.56 * Math.pow(Math.sin(Math.min(1, t * 1.6 + 0.12) * Math.PI * 0.5), 0.8) * (1 - Math.pow(t, 2.2)) + 34;
      const a = side * (0.98 - t * 0.35 + (rand() - 0.5) * 0.18);
      stem(cx, y, a, len * 0.9, 4);
      const count = Math.max(2, Math.round(len / 34));
      for (let k = 0; k < count; k++) {
        const f = (k + 0.4) / count, turn = (k % 2 ? 1 : -1) * (0.55 + rand() * 0.3) * (1 - f * 0.5);
        twigAt(cx + Math.sin(a) * len * f, y - Math.cos(a) * len * f, a + turn, 92 + rand() * 42, 0.62 + f * 0.42);
      }
      twigAt(cx + Math.sin(a) * len * 0.72, y - Math.cos(a) * len * 0.72, a, 118, 1.06);
    }
    for (let i = 0; i < 9; i++) twigAt(cx, ATLAS - (0.12 + i * 0.09) * L, (rand() - 0.5) * 0.5, 128, 0.7 + i * 0.045);
    twigAt(cx, ATLAS - L * 0.84, 0, 150, 1.1);
    g.restore();
  }
  return coverageMips(g.getImageData(0, 0, ATLAS, ATLAS));
}

/** Smaller copies keep the same leaf coverage, so distant trees do not go bald. */
function coverageMips(src: ImageData): THREE.DataTexture {
  const mips: { data: Uint8Array; width: number; height: number }[] = [];
  let size = src.width, level = new Float32Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = src.data[i * 4 + 3] / 255;
    for (let k = 0; k < 3; k++) level[i * 4 + k] = Math.pow(src.data[i * 4 + k] / 255, 2.2) * a;
    level[i * 4 + 3] = a;
  }
  const coverage = (d: Float32Array, scale: number) => {
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] * scale > 0.4) n++;
    return n / (d.length / 4);
  };
  const target = coverage(level, 1), behind = [0.022, 0.04, 0.014]; // colour in the holes, to avoid pale fringes
  for (;;) {
    let scale = 1;
    if (mips.length) {
      let lo = 0.5, hi = 6;
      for (let i = 0; i < 12; i++) { scale = (lo + hi) / 2; if (coverage(level, scale) < target) lo = scale; else hi = scale; }
    }
    const out = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      const a = level[i * 4 + 3];
      for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.pow(a > 0.02 ? level[i * 4 + k] / a : behind[k], 1 / 2.2) * 255;
      out[i * 4 + 3] = clamp(a * scale, 0, 1) * 255;
    }
    mips.push({ data: out, width: size, height: size });
    if (size === 1) break;
    const half = size / 2, next = new Float32Array(half * half * 4);
    for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) for (let k = 0; k < 4; k++) {
      const i = (y * 2 * size + x * 2) * 4 + k;
      next[(y * half + x) * 4 + k] = (level[i] + level[i + 4] + level[i + size * 4] + level[i + size * 4 + 4]) / 4;
    }
    level = next;
    size = half;
  }
  const tex = new THREE.DataTexture(mips[0].data as Uint8Array<ArrayBuffer>, src.width, src.width);
  tex.mipmaps = mips as never;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------- geometry

export interface Species { h: number; crown: number; radius: number; trunk: number; whorl: number; per: number; seed: number; dead?: number }
export const SPECIES: Species[] = [
  { h: 18, crown: 0.16, radius: 3.0, trunk: 0.24, whorl: 0.52, per: 6, seed: 1 },
  { h: 14, crown: 0.1, radius: 2.7, trunk: 0.19, whorl: 0.48, per: 6, seed: 2 },
  { h: 5.5, crown: 0.04, radius: 1.45, trunk: 0.075, whorl: 0.3, per: 5, seed: 3 },
  { h: 13, crown: 0.2, radius: 1.7, trunk: 0.17, whorl: 1.1, per: 3, seed: 4, dead: 0.6 },
];

class Mesher {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly uv: number[] = [];
  private readonly occ: number[] = [];
  readonly idx: number[] = [];
  vert(p: number[], n: number[], u: number, v: number, o: number): number {
    this.pos.push(p[0], p[1], p[2]); this.nor.push(n[0], n[1], n[2]); this.uv.push(u, v); this.occ.push(o);
    return this.occ.length - 1;
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('occ', new THREE.Float32BufferAttribute(this.occ, 1));
    g.setIndex(this.idx);
    return g;
  }
}

export function firGeometry(s: Species, lod: 0 | 1): { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry } {
  const rand = rng(s.seed * 97), wood = new Mesher(), leaf = new Mesher();
  const sides = lod ? 5 : 10, rings = lod ? 3 : 9;
  const bendX = (rand() - 0.5) * 0.25, bendZ = (rand() - 0.5) * 0.25;
  const axis = (y: number) => [bendX * Math.sin((y / s.h) * 2.4), y, bendZ * Math.sin((y / s.h) * 3.1)];
  for (let r = 0; r <= rings; r++) {
    const t = Math.pow(r / rings, 1.5), y = t * s.h * 0.99 - (r === 0 ? 0.35 : 0), c = axis(Math.max(0, y));
    const flare = 1 + 1.15 * Math.exp(-Math.max(0, y) * 3.2);
    const rad = s.trunk * flare * Math.pow(1 - t, 0.85) + 0.012;
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2, k = rad * (1 + 0.14 * Math.sin(a * 3 + s.seed) * (flare - 1));
      wood.vert([c[0] + Math.cos(a) * k, y, c[2] + Math.sin(a) * k], [Math.cos(a), 0.05, Math.sin(a)],
        (i / sides) * Math.max(1, Math.round(s.trunk * 8)), y / 1.4, lerp(0.7, 1, clamp(y / 1.2, 0, 1)));
    }
  }
  for (let r = 0; r < rings; r++) for (let i = 0; i < sides; i++) {
    const a = r * (sides + 1) + i, b = a + sides + 1;
    wood.idx.push(a, b, a + 1, a + 1, b, b + 1);
  }

  const start = s.crown * s.h, step = s.whorl * (lod ? 1.4 : 1);
  let whorl = 0;
  for (let y = start; y < s.h - 0.12; y += step * lerp(1, 0.42, (y - start) / (s.h - start)), whorl++) {
    const t = (y - start) / (s.h - start);
    const profile = Math.pow(1 - t, 0.82) * lerp(0.72, 1, clamp(t * 7, 0, 1));
    const n = Math.max(3, Math.round(s.per * lerp(1, 0.75, t)));
    for (let i = 0; i < n; i++) {
      if (s.dead && rand() < s.dead) continue;
      const a = whorl * 2.17 + (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.5;
      const len = (s.radius * profile + 0.16) * (0.78 + rand() * 0.42), wide = len * (lod ? 0.42 : 0.33);
      const c = axis(y + (rand() - 0.5) * step * 0.6), out = [Math.cos(a), 0, Math.sin(a)], across = [-out[2], 0, out[0]];
      // Low boughs hang, high ones reach up
      const pitch = lerp(-0.42, 0.5, Math.pow(t, 1.6)) + (rand() - 0.5) * 0.2, sag = lerp(0.2, 0.05, t) * len, roll = (rand() - 0.5) * 0.5;
      const cuts = lod ? 1 : 2, atlas = rand() < 0.5 ? 0 : 0.5, rows: number[][] = [];
      for (let k = 0; k <= cuts; k++) {
        const f = k / cuts, d = f * len, run = Math.cos(pitch) * d;
        const lift = Math.sin(pitch) * d - sag * f * f * 1.4 + (f > 0.99 ? sag * 0.35 : 0);
        rows.push([-1, 0, 1].map((e) => {
          const droop = Math.abs(e) * wide * 0.3 * (k ? 1 : 0.4), tilt = e * wide * roll;
          const p = [c[0] + out[0] * run + across[0] * e * wide, c[1] + lift - droop + tilt, c[2] + out[2] * run + across[2] * e * wide];
          // Soft normals point outward from the crown, not off the flat card
          const nx = out[0] * 0.75 + across[0] * e * 0.45, nz = out[2] * 0.75 + across[2] * e * 0.45, ny = 0.62 + f * 0.1, l = Math.hypot(nx, ny, nz);
          return leaf.vert(p, [nx / l, ny / l, nz / l], atlas + 0.25 + e * 0.248, 1 - f * 0.995, lerp(0.22, 1, Math.pow(f, 0.7)) * lerp(0.62, 1, t));
        }));
      }
      for (let k = 0; k < cuts; k++) for (let e = 0; e < 2; e++) {
        leaf.idx.push(rows[k][e], rows[k][e + 1], rows[k + 1][e], rows[k][e + 1], rows[k + 1][e + 1], rows[k + 1][e]);
      }
    }
  }
  if (!s.dead) for (let i = 0; i < 3; i++) { // leader shoot
    const a = (i / 3) * Math.PI, c = axis(s.h - 0.5), x = Math.cos(a) * 0.06, z = Math.sin(a) * 0.06;
    const b = [[-1, 0], [1, 0], [-1, 1], [1, 1]].map(([e, f]) =>
      leaf.vert([c[0] + x * e, c[1] + f * 0.85, c[2] + z * e], [x * e, 0.8, z * e], 0.25 + e * 0.07, 0.6 - f * 0.55, 0.95));
    leaf.idx.push(b[0], b[1], b[2], b[1], b[3], b[2]);
  }
  return { wood: wood.build(), leaf: leaf.build() };
}

// ---------------------------------------------------------------- materials

let boughs: THREE.DataTexture | null = null;
const boughMap = (): THREE.DataTexture => (boughs ??= boughTexture());
const occlusion = (): N => T.varying(T.attribute('occ', 'float'));

/**
 * Dithered hand-over between detail levels. The pattern moves every frame, so the smoothing pass turns it into a blend.
 * Shadows switch in one step, because a pattern there would let sparks of sun through.
 */
// Keep the shader transition and the CPU instance selection on the same distance scale.
export const canopyRange = T.uniform(1);
function crossfade(m: THREE.NodeMaterial, near: number | null, far: number | null): void {
  const d = T.varying(T.distance(T.attribute('iA', 'vec4').xz, U.eye.xz));
  const range = d.div(canopyRange);
  const noise = T.interleavedGradientNoise(T.screenCoordinate.xy.add(U.dither));
  let keep: N = T.float(1).greaterThan(0), solid: N = keep;
  if (far !== null) { keep = keep.and(T.smoothstep(far - 3, far + 3, range).lessThanEqual(noise)); solid = solid.and(range.lessThanEqual(far)); }
  if (near !== null) { keep = keep.and(T.smoothstep(near - 3, near + 3, range).greaterThan(noise)); solid = solid.and(range.greaterThan(near)); }
  m.maskNode = keep;
  m.maskShadowNode = solid;
}

const needles = (): N => T.mix(rgb(PALETTE.needles[0]), rgb(PALETTE.needles[1]), tint());

export function leafMaterial(near: number | null, far: number | null): THREE.NodeMaterial {
  const m = new THREE.MeshSSSNodeMaterial({ side: THREE.DoubleSide });
  const tex = T.texture(boughMap()).bias(U.mip);
  // Drawn, a bough has three flat tones: deep inside the crown, along the branch, and at the tips
  const color = LOOK.cel ? needles().mul(T.smoothstep(0.42, 0.46, occlusion()).mul(0.4).add(T.smoothstep(0.7, 0.74, occlusion()).mul(0.35)).add(0.5))
    : tex.rgb.mul(T.mix(T.vec3(0.62, 0.74, 0.6), T.vec3(1.0, 0.98, 0.72), tint())).mul(0.92);
  const wet = applyWet(color, T.float(0.72), 0.7);
  m.colorNode = T.vec4(wet.color, tex.a);
  m.alphaTest = 0.4;
  m.roughnessNode = wet.rough;
  m.metalness = 0;
  m.specularIntensity = 0.45;
  if (!LOOK.cel) m.aoNode = occlusion();
  m.positionNode = placed('tree');
  m.normalNode = T.transformNormalToView(turnedNormal()).normalize();
  // Light coming through the needles when looking toward the sun
  m.thicknessColorNode = color.mul(T.vec3(1.1, 1.25, 0.5)).mul(occlusion());
  m.thicknessDistortionNode = T.float(0.35);
  m.thicknessAmbientNode = T.float(0.02);
  m.thicknessAttenuationNode = T.float(0.5);
  m.thicknessPowerNode = T.float(4);
  m.thicknessScaleNode = T.float(1.6);
  crossfade(m, near, far);
  return m;
}

export function woodMaterial(near: number | null, far: number | null): THREE.NodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  const st = T.uv(), arm = T.texture(mapTexture('bark', 'arm'), st).bias(U.mip);
  const low = T.varying(T.smoothstep(0.5, 6, T.positionGeometry.y).oneMinus());
  const moss = T.smoothstep(0.1, 0.55, softNoise3(T.positionWorld.mul(1.7)).add(turnedNormal().z.mul(-0.35))).mul(low);
  const bark = LOOK.cel ? painted((blur) => T.texture(mapTexture('bark', 'diff'), st).bias(blur).rgb, 4).mul(2) : T.texture(mapTexture('bark', 'diff'), st).bias(U.mip).rgb.mul(0.8);
  const wet = applyWet(T.mix(bark, T.vec3(0.05, 0.065, 0.022), moss.mul(0.6)), arm.g, 0.9);
  m.colorNode = wet.color;
  m.roughnessNode = wet.rough;
  m.metalness = 0;
  m.aoNode = LOOK.cel ? occlusion() : arm.r.mul(occlusion());
  m.positionNode = placed('tree');
  const n = turnedNormal(), side = T.normalize(T.vec3(n.z.negate(), 0, n.x));
  const t = T.texture(mapTexture('bark', 'nor'), st).bias(U.mip).xyz.mul(2).sub(1);
  m.normalNode = LOOK.cel ? T.transformNormalToView(n).normalize() : T.transformNormalToView(T.normalize(n.add(side.mul(t.x.mul(1.8))).sub(T.vec3(0, 1, 0).mul(t.y.mul(1.8))))).normalize();
  crossfade(m, near, far);
  return m;
}

// ---------------------------------------------------------------- loaded trees (norfolk pine & ginkgo)

export type TreeModelId = 'norfolk_pine' | 'ginkgo';

const LEAF_TINTS: Record<TreeModelId, [number[], number[]]> = {
  norfolk_pine: [[0.76, 0.86, 0.78], [1.12, 1.06, 0.82]],
  ginkgo: [[0.82, 0.74, 0.48], [1.18, 1.04, 0.68]],
};

// Extend each short bark mesh up to its separated crown. Keep the same bend at both LODs.
// Merge into the bark batch so the stems share the tree shader, wind and shadows.
function crownStem(base:THREE.BufferGeometry,id:TreeModelId,far:boolean){
  const pine=id==='norfolk_pine', pieces=[base],rand=rng(pine?91:71);
  const start=pine?5.7:3.94,top=pine?17.03:17.62;
  const stem=(u:number)=>new THREE.Vector3(
    pine?.275+.56*u:-.045+.2*Math.sin(u*5.2),lerp(start,top,u),
    pine?.16+.29*u:-.045+.15*Math.sin(5*u)-.1*u);
  const rod=(a:THREE.Vector3,b:THREE.Vector3,width:number,tip:number,sides:number)=>{
    const axis=b.clone().sub(a);
    const geo=new THREE.CylinderGeometry(tip,width,axis.length()+.035,sides,1,true);
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),axis.normalize()));
    geo.translate((a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2);
    pieces.push(geo);
  };
  const radius=(t:number)=>(pine?.148:.099)*(1-t)+.014;
  for(let i=0;i<6;i++)rod(stem(i/6),stem((i+1)/6),radius(i/6),radius((i+1)/6),far?4:7);
  const count=pine?38:29;
  for(let j=0;j<count;j++){
    const u=pine?Math.floor(j/5)*.112+.055:j/count*.81;
    const a=stem(u),angle=j*2.4+rand()*.3;
    const length=(pine?2.9:1.61)*(1-u*.72)*(.6+rand()*.48);
    const lift=(pine?.24:1.48)*(.65+rand()*.65)*(1-u*.4);
    if(far && j%2)continue;
    const v=new THREE.Vector3(Math.cos(angle)*length,lift,Math.sin(angle)*length);
    rod(a,a.clone().add(v),.048*(1-u*.65),.006,far?3:4);
  }
  return mergeGeometries(pieces)!;
}

function unpackMesh(srcMesh: THREE.Mesh,id:TreeModelId): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const key of ['position', 'normal', 'uv']) {
    const src = srcMesh.geometry.getAttribute(key);
    if (!src) continue;
    const arr = new Float32Array(src.count * src.itemSize);
    for (let i = 0; i < src.count; i++) for (let c = 0; c < src.itemSize; c++) arr[i * src.itemSize + c] = src.getComponent(i, c);
    g.setAttribute(key, new THREE.BufferAttribute(arr, src.itemSize));
  }
  if (srcMesh.geometry.index) g.setIndex(Array.from(srcMesh.geometry.index.array));
  else g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
  g.applyMatrix4(srcMesh.matrixWorld);
  const material=srcMesh.material as THREE.Material;
  if(/^bark$/i.test(material.name))return crownStem(g,id,/lod1/i.test(srcMesh.name));
  return g;
}

export function treeLOD(id: TreeModelId, lod: 0 | 1, near: number | null, far: number | null): { geometry: THREE.BufferGeometry; material: THREE.NodeMaterial }[] {
  const out: { geometry: THREE.BufferGeometry; material: THREE.NodeMaterial }[] = [];
  const tree = model(id);
  tree.updateMatrixWorld(true);
  const root = tree.getObjectByName(`lod${lod}`);
  if (!root) return out;
  const [lowTint, highTint] = LEAF_TINTS[id];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = mesh.material as THREE.MeshStandardNodeMaterial;
    const map = src.userData.map as THREE.Texture | undefined;
    const normalMap = src.userData.normalMap as THREE.Texture | undefined;
    const isLeaf = /leaf/i.test(src.name) || /leaf/i.test(mesh.name);
    const geometry = unpackMesh(mesh,id);
    const n = turnedNormal();
    const applyNormal = (m: THREE.MeshStandardNodeMaterial) => {
      if (!LOOK.cel && normalMap) {
        const t = T.texture(normalMap, T.uv()).bias(U.mip).xyz.mul(2).sub(1);
        const side = T.normalize(T.vec3(n.z, 0, n.x.negate()).add(T.vec3(0.001, 0, 0)));
        const other = T.cross(n, side);
        m.normalNode = T.transformNormalToView(T.normalize(n.add(side.mul(t.x).mul(0.8)).add(other.mul(t.y).mul(0.8)))).normalize();
      } else {
        m.normalNode = T.transformNormalToView(n).normalize();
      }
    };
    if (isLeaf) {
      const m = new THREE.MeshSSSNodeMaterial({ side: THREE.DoubleSide });
      const base = map ? T.texture(map).bias(U.mip) : T.vec4(0.18, 0.28, 0.16, 1);
      const tinted = base.rgb.mul(T.mix(T.vec3(...lowTint), T.vec3(...highTint), tint()));
      const col = LOOK.cel
        ? (id === 'ginkgo' ? tinted.mul(1.25) : needles().mul(base.rgb.dot(T.vec3(0.3, 0.6, 0.1)).mul(1.8).add(0.45)))
        : tinted;
      const wet = applyWet(col, T.float(0.72), 0.7);
      m.colorNode = T.vec4(wet.color, base.a);
      m.alphaTest = 0.43;
      m.roughnessNode = wet.rough;
      m.metalness = 0;
      m.specularIntensity = 0.45;
      m.positionNode = placed('tree');
      applyNormal(m);
      m.thicknessColorNode = col.mul(T.vec3(1.05, 1.12, 0.5));
      m.thicknessDistortionNode = T.float(0.35);
      m.thicknessAmbientNode = T.float(0.02);
      m.thicknessAttenuationNode = T.float(0.5);
      m.thicknessPowerNode = T.float(4);
      m.thicknessScaleNode = T.float(1.4);
      crossfade(m, near, far);
      out.push({ geometry, material: m });
    } else {
      const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
      const base = map ? T.texture(map).bias(U.mip).rgb : T.vec3(0.28, 0.24, 0.2);
      const col = LOOK.cel ? painted((blur) => T.texture(map!, T.uv()).bias(blur).rgb, 4).mul(1.8) : base;
      const wet = applyWet(col, T.float(0.85), 0.9);
      m.colorNode = wet.color;
      m.roughnessNode = wet.rough;
      m.metalness = 0;
      m.positionNode = placed('tree');
      applyNormal(m);
      crossfade(m, near, far);
      out.push({ geometry, material: m });
    }
  });
  return out;
}

// ---------------------------------------------------------------- billboards

export function loadedTreeIds(): TreeModelId[] {
  return (['norfolk_pine', 'ginkgo'] as const).filter((id) => hasModel(id));
}

/** Photographs each tree species once, for trees too far away to need geometry. */
export function bakeBillboards(renderer: THREE.WebGPURenderer): THREE.Texture {
  const ids = loadedTreeIds();
  const n = ids.length ? ids.length * 2 : SPECIES.length;
  const rt = new THREE.RenderTarget(256 * n, 512, {
    generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, type: THREE.UnsignedByteType, colorSpace: THREE.NoColorSpace,
  });
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(0, n, 1, 0, -10, 10);
  if (ids.length) {
    ids.forEach((id, k) => {
      const tree = model(id);
      tree.updateMatrixWorld(true);
      const lod0 = tree.getObjectByName('lod0')!;
      const bakedParts: { geometry: THREE.BufferGeometry; map?: THREE.Texture; isLeaf: boolean }[] = [];
      lod0.traverse((o) => {
        const srcMesh = o as THREE.Mesh;
        if (!srcMesh.isMesh) return;
        const srcMat = srcMesh.material as THREE.MeshStandardNodeMaterial;
        bakedParts.push({
          geometry: unpackMesh(srcMesh,id),
          map: srcMat.userData.map as THREE.Texture | undefined,
          isLeaf: /leaf/i.test(srcMat.name) || /leaf/i.test(srcMesh.name),
        });
      });
      for (let j = 0; j < 2; j++) {
        const tile = k * 2 + j;
        const angle = j * (Math.PI / 2);
        for (const part of bakedParts) {
          const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
          const c = part.map ? T.texture(part.map) : T.vec4(0.2, 0.25, 0.16, 1);
          const shade = T.smoothstep(0, 18, T.positionGeometry.y).mul(0.35).add(0.65);
          m.colorNode = T.vec4(c.rgb.mul(shade).mul(2).sqrt(), part.isLeaf ? c.a : T.float(1));
          if (part.isLeaf) m.alphaTest = 0.43;
          m.toneMapped = false;
          const mesh = new THREE.Mesh(part.geometry, m);
          mesh.rotation.y = angle;
          mesh.scale.set(j ? 1/18 : 2/18, 1/18, j ? 2/18 : 1/18);
          mesh.position.set(tile + 0.5, 0, 0);
          scene.add(mesh);
        }
      }
    });
  } else {
    SPECIES.forEach((s, i) => {
      const { wood, leaf } = firGeometry(s, 0);
      for (const [g, isLeaf] of [[wood, false], [leaf, true]] as const) {
        const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
        // Stored brightened and square-root encoded, to keep dark greens smooth in 8 bits
        const c = isLeaf ? T.texture(boughMap()) : T.vec4(T.texture(mapTexture('bark', 'diff'), T.uv()).rgb.mul(0.8), 1);
        m.colorNode = T.vec4(c.rgb.mul(occlusion()).mul(isLeaf ? T.vec3(0.8, 0.86, 0.66) : T.vec3(1)).mul(2).sqrt(), c.a);
        m.alphaTest = 0.4;
        m.toneMapped = false;
        const mesh = new THREE.Mesh(g, m);
        mesh.scale.set(2 / s.h, 1 / s.h, 1 / s.h); // each picture is half as wide as it is tall
        mesh.position.set(i + 0.5, 0, 0);
        scene.add(mesh);
      }
    });
  }
  const tone = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  renderer.toneMapping = tone;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  return rt.texture;
}

export function billboardGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1);
  g.translate(0, 0.5, 0);
  return g;
}

/** For billboards the instance scale is the tree height, and the yaw slot holds the species/tile number. */
export function billboardMaterial(tex: THREE.Texture, near: number, tiles = SPECIES.length): THREE.NodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const a = T.attribute('iA', 'vec4'), b = T.attribute('iB', 'vec4');
  const toCam = T.normalize(T.vec3(U.eye.x.sub(a.x), 0, U.eye.z.sub(a.z)));
  const right = T.vec3(toCam.z, 0, toCam.x.negate());
  m.positionNode = T.Fn((builder: N) => {
    const p = T.positionGeometry;
    const w = a.xyz.add(right.mul(p.x.mul(a.w).mul(0.5))).add(T.vec3(0, p.y.mul(a.w), 0)).toVar();
    if (builder.needsPreviousData()) T.positionPrevious.assign(w);
    return w;
  })();
  const u = T.uv(), st = T.vec2(u.x.add(T.varying(b.x)).div(tiles), u.y.oneMinus());
  const c = T.texture(tex, st).bias(U.mip);
  // Undo the encoding, and the darkening that empty neighbours cause in small mip levels
  const enc = c.rgb.div(T.max(c.a, 0.35));
  const albedo = enc.mul(enc).mul(0.5).mul(T.mix(T.vec3(0.74, 0.86, 0.8), T.vec3(1.18, 1.1, 0.86), tint()));
  const l = albedo.dot(T.vec3(0.3, 0.6, 0.1));
  const drawn = LOOK.cel ? needles().mul(T.smoothstep(0.012, 0.016, l).mul(0.35).add(T.smoothstep(0.03, 0.036, l).mul(0.35)).add(0.5)) : albedo;
  m.colorNode = T.vec4(drawn.mul(U.wet.mul(0.3).oneMinus()), c.a);
  m.alphaTest = 0.28;
  m.roughness = 0.9;
  m.metalness = 0;
  const x = u.x.sub(0.5).mul(2.4);
  m.normalNode = T.transformNormalToView(T.normalize(T.varying(right).mul(x).add(T.varying(toCam).mul(0.6)).add(T.vec3(0, 0.55, 0))));
  crossfade(m, near, null);
  return m;
}
