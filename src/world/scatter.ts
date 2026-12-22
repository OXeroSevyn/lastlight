import * as THREE from 'three/webgpu';
import { T, type N } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';

/** x, y, z, scale, yaw, tint, phase, lean */
export const STRIDE = 8;
export type Sway = 'none' | 'grass' | 'tree';

/**
 * Many copies of one shape in a single draw. The list is refilled around the player as they walk.
 * Previous-frame positions are computed in the shader too, so moving plants do not smear.
 */
export class Scatter {
  readonly mesh: THREE.Mesh;
  private readonly a: THREE.InstancedBufferAttribute;
  private readonly b: THREE.InstancedBufferAttribute;
  private readonly geo: THREE.InstancedBufferGeometry;

  constructor(source: THREE.BufferGeometry, material: THREE.NodeMaterial, readonly capacity: number) {
    const g = new THREE.InstancedBufferGeometry();
    for (const k of Object.keys(source.attributes)) g.setAttribute(k, source.getAttribute(k));
    g.setIndex(source.index);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.a.setUsage(THREE.DynamicDrawUsage);
    this.b.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', this.a);
    g.setAttribute('iB', this.b);
    g.instanceCount = 0;
    this.geo = g;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
  }

  fill(points: Float32Array, picks: ArrayLike<number>, count: number): void {
    const n = Math.min(count, this.capacity), a = this.a.array as Float32Array, b = this.b.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const s = picks[i] * STRIDE, k = i * 4;
      a[k] = points[s]; a[k + 1] = points[s + 1]; a[k + 2] = points[s + 2]; a[k + 3] = points[s + 3];
      b[k] = points[s + 4]; b[k + 1] = points[s + 5]; b[k + 2] = points[s + 6]; b[k + 3] = points[s + 7];
    }
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    this.a.clearUpdateRanges(); this.b.clearUpdateRanges();
    this.a.addUpdateRange(0, n * 4); this.b.addUpdateRange(0, n * 4);
    this.a.needsUpdate = true; this.b.needsUpdate = true;
  }
}

const iA = (): N => T.attribute('iA', 'vec4');
const iB = (): N => T.attribute('iB', 'vec4');
export const tint = (): N => T.varying(iB().y);

const yawed = (v: N, yaw: N): N => {
  const s = T.sin(yaw), c = T.cos(yaw);
  return T.vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
};

/** Direction of a local normal after the instance is turned. */
export const turnedNormal = (n: N = T.normalGeometry): N => T.varying(yawed(n, iB().x));

function wind(at: N, h: N, phase: N, t: N, strength: N, sway: Sway): N {
  if (sway === 'none') return T.vec3(0);
  const gust = T.sin(at.x.mul(0.07).add(at.z.mul(0.05)).add(t.mul(0.7))).mul(0.5).add(0.5).mul(0.7).add(0.3);
  if (sway === 'grass') {
    const a = T.sin(t.mul(2.6).add(at.x.mul(0.6)).add(phase)).mul(0.5).add(0.6);
    const flutter = T.sin(t.mul(7).add(phase.mul(3)).add(at.z)).mul(0.12);
    const k = h.mul(h).mul(strength).mul(gust).mul(2.2);
    return T.vec3(k.mul(a.add(flutter)), k.mul(-0.25), k.mul(a.mul(0.45).add(flutter)));
  }
  const bend = h.mul(h).mul(0.0022).mul(strength).mul(gust);
  const a = T.sin(t.mul(0.9).add(phase)).mul(0.4).add(0.75);
  const reach = T.positionGeometry.xz.length();
  const flick = T.sin(t.mul(3.1).add(phase).add(h.mul(1.3)).add(reach.mul(2))).mul(reach).mul(0.035).mul(strength);
  return T.vec3(bend.mul(a), flick, bend.mul(a).mul(0.5).add(flick.mul(0.4)));
}

/** Vertex placement for scattered plants and stones. `fade` shrinks copies near the edge of their range. */
export function placed(sway: Sway, fade?: [number, number]): N {
  return T.Fn((builder: N) => {
    const a = iA(), b = iB();
    let size: N = a.w;
    if (fade) size = size.mul(T.smoothstep(fade[0], fade[1], T.distance(a.xz, U.eye.xz)).oneMinus());
    const local = yawed(T.positionGeometry, b.x).mul(size).toVar();
    // Lean keeps the base planted
    const tilt = local.y.mul(b.w);
    const world = local.add(T.vec3(tilt, 0, tilt.mul(T.sin(b.z.mul(5))))).add(a.xyz).toVar();
    if (builder.needsPreviousData()) {
      T.positionPrevious.assign(world.add(wind(a.xyz, local.y, b.z, U.windPhasePrev, U.windPrev, sway)));
    }
    return world.add(wind(a.xyz, local.y, b.z, U.windPhase, U.wind, sway));
  })();
}

/** Points sorted into cells, so the ones near the player can be collected quickly. */
export class PointField {
  private readonly cells = new Map<number, number[]>();
  private readonly picks: Uint32Array;
  readonly count: number;

  constructor(readonly points: Float32Array, private readonly size = 12) {
    this.count = points.length / STRIDE;
    this.picks = new Uint32Array(this.count);
    for (let i = 0; i < this.count; i++) {
      const k = this.key(Math.floor(points[i * STRIDE] / size), Math.floor(points[i * STRIDE + 2] / size));
      let c = this.cells.get(k);
      if (!c) this.cells.set(k, (c = []));
      c.push(i);
    }
  }

  private key(x: number, z: number): number { return (x + 512) * 1024 + z + 512; }

  /** `view` is the direction looked in and the cosine of the half-angle to keep. */
  near(x: number, z: number, from: number, to: number, keep = 1, view?: { x: number; z: number; cos: number }): { picks: Uint32Array; count: number } {
    let n = 0;
    const s = this.size;
    const x0 = Math.floor((x - to) / s), x1 = Math.floor((x + to) / s), z0 = Math.floor((z - to) / s), z1 = Math.floor((z + to) / s);
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const c = this.cells.get(this.key(cx, cz));
      if (!c) continue;
      for (const i of c) {
        const dx = this.points[i * STRIDE] - x, dz = this.points[i * STRIDE + 2] - z, d = dx * dx + dz * dz;
        if (view) { // the cone starts a little behind the eye, so nothing underfoot is missed
          const bx = dx + view.x * 9, bz = dz + view.z * 9;
          if (bx * view.x + bz * view.z < view.cos * Math.sqrt(bx * bx + bz * bz)) continue;
        }
        if (d < to * to && d >= from * from && (keep >= 1 || (i * 0.61803) % 1 < keep)) this.picks[n++] = i;
      }
    }
    return { picks: this.picks, count: n };
  }
}
