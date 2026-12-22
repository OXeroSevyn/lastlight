import * as THREE from 'three/webgpu';
import { T, type N } from './tsl';
import { fbm, noise, rng } from '../world/noise';

const CELLS = 32, SIZE = 512;

/** Gradient noise drawn once into a repeating picture. One texture read replaces about eighty shader instructions. */
function softTexture(): THREE.DataTexture {
  const r = rng(77), turn = Uint8Array.from({ length: CELLS * CELLS }, () => Math.floor(r() * 8)), data = new Uint8Array(SIZE * SIZE);
  const slope = (ix: number, iy: number, x: number, y: number) => {
    const h = turn[(iy % CELLS) * CELLS + (ix % CELLS)], u = h < 4 ? x : y, v = 2 * (h < 4 ? y : x);
    return (h & 1 ? -u : u) + (h & 2 ? -v : v);
  };
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const x = ((i + 0.5) / SIZE) * CELLS, y = ((j + 0.5) / SIZE) * CELLS, ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = ease(fx), v = ease(fy);
    const top = slope(ix, iy, fx, fy) * (1 - u) + slope(ix + 1, iy, fx - 1, fy) * u, low = slope(ix, iy + 1, fx, fy - 1) * (1 - u) + slope(ix + 1, iy + 1, fx - 1, fy - 1) * u;
    data[j * SIZE + i] = Math.max(0, Math.min(255, ((top * (1 - v) + low * v) * 0.6616 * 0.5 + 0.5) * 255));
  }
  return tiled(data, SIZE, THREE.RedFormat);
}

function tiled(data: Uint8Array<ArrayBuffer>, size: number, format: THREE.PixelFormat): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, format);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

/** Eroded rock: slope in red and green, height in blue, crevices in alpha. */
function reliefTexture(): THREE.DataTexture {
  const n = 512, h = new Float32Array(n * n), data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i / n) * 5, y = (j / n) * 5;
    const wx = x + fbm(x, y, 3, 301, 5) * 0.5, wy = y + fbm(x, y, 3, 302, 5) * 0.5;
    let sum = 0, amp = 0.5, before = 1;
    for (let o = 0, f = 1; o < 6; o++, f *= 2) {
      const r = 1 - Math.abs(noise(wx * f, wy * f, 310 + o, 5 * f) * 2 - 1);
      sum += r * r * amp * before; before = r * 0.75 + 0.25; amp *= 0.52;
    }
    h[j * n + i] = Math.min(1, sum * 1.1);
  }
  const at = (i: number, j: number) => h[((j + n) % n) * n + ((i + n) % n)];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = (j * n + i) * 4, c = at(i, j);
    const around = (at(i - 4, j) + at(i + 4, j) + at(i, j - 4) + at(i, j + 4)) / 4;
    data[k] = Math.max(0, Math.min(255, 128 + (at(i - 1, j) - at(i + 1, j)) * 1500));
    data[k + 1] = Math.max(0, Math.min(255, 128 + (at(i, j - 1) - at(i, j + 1)) * 1500));
    data[k + 2] = c * 255;
    data[k + 3] = Math.max(0, Math.min(255, (0.78 + (c - around) * 4) * 255));
  }
  return tiled(data, n, THREE.RGBAFormat);
}

let soft: THREE.DataTexture | null = null, relief: THREE.DataTexture | null = null;

/** Smooth noise, about -1 to 1, one lump per unit. Repeats every 32 units. */
export const softNoise = (p: N): N => T.texture((soft ??= softTexture()), p.div(CELLS)).r.mul(2).sub(1);
/** For points on objects that face every way. */
export const softNoise3 = (p: N): N => softNoise(T.vec2(p.x.add(p.y.mul(0.71)), p.z.sub(p.y.mul(0.63))));
/** Slope (x, y), height and crevices of eroded rock. `at` is in tiles. */
export const rockRelief = (at: N): N => T.texture((relief ??= reliefTexture()), at).bias(-0.5);
