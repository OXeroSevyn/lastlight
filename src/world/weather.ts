import * as THREE from 'three/webgpu';
import { T, type N } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { rng } from './noise';

/** Light carried by the player, used to brighten nearby drops. */
export const LAMP = T.uniform(0);
const COUNT = 7000;
/** Depth of the finished scene, so drops can be hidden behind things without being smeared by the anti-aliasing. */
export interface Behind { depth: N; near: N; far: N }

/** Rain around the viewer. Drops wrap inside a moving box, so the count stays the same everywhere. */
export function buildRain(roof: { x: number; z0: number; z1: number; y: number }, behind: Behind): THREE.Mesh {
  const r = rng(12), seed = new Float32Array(COUNT * 4), g = new THREE.InstancedBufferGeometry();
  for (let i = 0; i < seed.length; i++) seed[i] = r();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  g.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
  g.instanceCount = COUNT;

  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, fog: false });
  const s: N = T.attribute('seed', 'vec4'), box = T.vec3(20, 13, 20);
  const slant = U.wind.mul(5.5), speed = T.mix(8, 11, s.w), v = T.vec3(slant, speed.negate(), slant.mul(0.5));
  const at: N = T.Fn(() => {
    const p = s.xyz.mul(box).add(T.vec3(U.rainDrift, speed.mul(U.time).negate(), U.rainDrift.mul(0.5))).sub(U.eye);
    // Wrap around the eye, on every axis
    return p.sub(box.mul(T.floor(p.div(box)))).sub(box.mul(0.5)).add(U.eye);
  })();
  // Never thinner than about a pixel, or distant rain vanishes
  const wide = T.distance(at, U.eye).mul(0.00085).max(0.0024);
  const dir = v.normalize(), to = T.normalize(U.eye.sub(at)), side = T.normalize(T.cross(dir, to));
  // Nothing falls through the cabin and porch roofs
  const dry = at.x.abs().lessThan(roof.x).and(at.z.greaterThan(roof.z0)).and(at.z.lessThan(roof.z1)).and(at.y.lessThan(roof.y));
  const on = T.step(s.w.mul(0.98).add(0.01), U.rain).mul(T.select(dry, T.float(0), T.float(1)));
  m.positionNode = at.add(side.mul(T.positionGeometry.x.mul(wide))).add(dir.mul(T.positionGeometry.y.mul(T.mix(0.28, 0.5, s.w)))).mul(on).add(U.eye.mul(on.oneMinus()));
  const d = T.varying(T.distance(at, U.eye));
  const light = U.fogColor.mul(1.5).add(T.vec3(0.8, 0.9, 1).mul(U.flash).mul(1.4)).add(T.vec3(1, 0.68, 0.36).mul(LAMP).mul(T.float(1.6).div(d.mul(d).add(1))));
  m.colorNode = light;
  m.opacityNode = T.uv().y.mul(T.uv().y.oneMinus()).mul(4).mul(T.uv().x.mul(T.uv().x.oneMinus()).mul(4)).mul(T.smoothstep(0.9, 2.6, d)).mul(T.smoothstep(6, 10, d).oneMinus()).mul(0.3)
    .mul(T.step(T.perspectiveDepthToViewZ(behind.depth.sample(T.screenUV).r, behind.near, behind.far), T.positionView.z));
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.name = 'rain';
  return mesh;
}

/** Breath in cold air. `age` runs 0 to 1 over one breath, `amount` is how visible it is. */
export const BREATH = { third: T.uniform(0), age: T.uniform(1), amount: T.uniform(0) };

/** One soft puff that leaves the mouth, spreads and thins out. */
export function buildBreath(world = false): THREE.Mesh {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: world, fog: false });
  const age: N = BREATH.age, grow = T.pow(age, 0.6), size = grow.mul(0.34).add(0.05), away = grow.mul(0.42).add(0.32);
  if (!world) m.vertexNode = T.cameraProjectionMatrix.mul(T.vec4(T.positionGeometry.x.mul(size), T.positionGeometry.y.mul(size).sub(0.15).add(age.mul(0.05)), away.negate(), 1));
  const p = T.uv().sub(0.5).mul(2), n = T.mx_fractal_noise_float(T.vec3(p.mul(1.5), U.time.mul(0.35)), 3).mul(0.5).add(0.5);
  m.colorNode = U.fogColor.mul(1.5).add(0.02).add(T.vec3(1, 0.62, 0.3).mul(LAMP).mul(0.12)).add(U.flash.mul(0.4));
  m.opacityNode = T.smoothstep(0.1, 1, p.length().add(n.mul(0.5).sub(0.2))).oneMinus().mul(n).mul(T.smoothstep(0, 0.14, age)).mul(age.oneMinus().pow(1.6)).mul(BREATH.amount).mul(world ? BREATH.third.mul(2.8) : BREATH.third.oneMinus());
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m);
  mesh.frustumCulled = false; mesh.renderOrder = 6; mesh.name = 'breath';
  return mesh;
}
