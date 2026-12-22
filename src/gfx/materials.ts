import * as THREE from 'three/webgpu';
import { T, type N } from './tsl';
import { U } from './world-uniforms';
import { mapTexture, type TextureId } from './assets';
import { softNoise3 } from './noise-texture';
import { LOOK, painted } from './cel';

/** Rain darkens a surface and makes it glossy, but only where sky can reach it. */
export function wetness(): N {
  const up = T.normalWorldGeometry.y.mul(0.5).add(0.5);
  return U.wet.mul(up.mul(0.75).add(0.25)).mul(U_outside());
}

/** 1 outdoors, 0 inside the cabin. Set by the cabin module through `INTERIOR`. */
export const INTERIOR = {
  inverse: T.uniform(new THREE.Matrix4()),
  half: T.uniform(new THREE.Vector3(3, 1.6, 2.5)),
};
export const U_outside: () => N = T.Fn(() => {
  const p = INTERIOR.inverse.mul(T.vec4(T.positionWorld, 1)).xyz.abs().sub(INTERIOR.half);
  return T.smoothstep(-0.02, 0.1, T.max(p.x, T.max(p.y, p.z)));
});

export function applyWet(color: N, rough: N, porous: N | number = 1): { color: N; rough: N } {
  const w = wetness().mul(porous);
  return { color: color.mul(w.mul(0.42).oneMinus()), rough: T.mix(rough, rough.mul(0.35).add(0.05), w) };
}

const cache = new Map<string, THREE.MeshStandardNodeMaterial>();

/** A tiling material. Geometry made by `Builder` carries UVs in metres; `scale` is metres per tile. */
export function surface(id: TextureId, o: { scale?: number; tint?: number; metal?: number; side?: THREE.Side; rough?: number } = {}): THREE.MeshStandardNodeMaterial {
  const key = id + JSON.stringify(o);
  const hit = cache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardNodeMaterial();
  const st = T.uv().div(o.scale ?? 1.5);
  const arm = T.texture(mapTexture(id, 'arm'), st).bias(U.mip);
  if (LOOK.cel) {
    const dry = painted((blur) => T.texture(mapTexture(id, 'diff'), st).bias(blur).rgb, 5).mul(T.color(o.tint ?? 0xffffff)).mul(2.1);
    DRY.set(m, dry);
    m.colorNode = applyWet(dry, T.float(1), 0.9).color;
    m.side = o.side ?? THREE.FrontSide;
    cache.set(key, m);
    return m;
  }
  // Slow variation across the world breaks up repetition
  const macro = softNoise3(T.positionWorld.mul(0.7)).mul(0.16).add(1);
  const color = T.texture(mapTexture(id, 'diff'), st).bias(U.mip).rgb.mul(T.color(o.tint ?? 0xffffff)).mul(macro);
  const wet = applyWet(color, arm.g.mul(o.rough ?? 1), 0.9);
  m.colorNode = wet.color;
  m.roughnessNode = wet.rough.clamp(0.06, 1);
  m.metalnessNode = arm.b.mul(o.metal ?? 1);
  m.aoNode = arm.r;
  m.normalNode = T.normalMap(T.texture(mapTexture(id, 'nor'), st).bias(U.mip), T.vec2(1, -1)); // image rows run downward
  m.side = o.side ?? THREE.FrontSide;
  cache.set(key, m);
  return m;
}

/** Rebuilds a loaded material so it reacts to rain like everything else. */
/** Colours before rain darkens them, for the cel shaded look. */
export const DRY = new WeakMap<THREE.Material, N>();

export function toNodeMaterial(src: THREE.MeshStandardMaterial): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  m.name = src.name;
  const cut = src.transparent || src.alphaTest > 0;
  for (const t of [src.map, src.normalMap, src.roughnessMap]) if (t) t.anisotropy = 8;
  const base = src.map ? T.texture(src.map).bias(U.mip) : T.vec4(1);
  const color = LOOK.cel && src.map && !cut ? painted((blur) => T.texture(src.map!).bias(blur).rgb, 4).mul(T.color(src.color)).mul(1.8) : base.rgb.mul(T.color(src.color));
  const arm = src.roughnessMap ? T.texture(src.roughnessMap).bias(U.mip) : null;
  const wet = applyWet(color, arm ? arm.g.mul(src.roughness) : T.float(src.roughness), 0.85);
  DRY.set(m, color);
  m.colorNode = cut ? T.vec4(wet.color, base.a) : wet.color;
  m.roughnessNode = wet.rough.clamp(0.06, 1);
  m.metalnessNode = arm ? arm.b.mul(src.metalness) : T.float(src.metalness);
  if (!LOOK.cel && arm && src.aoMap) m.aoNode = arm.r;
  if (!LOOK.cel && src.normalMap) m.normalNode = T.normalMap(T.texture(src.normalMap).bias(U.mip), T.vec2(src.normalScale.x, src.normalScale.y));
  m.side = src.side;
  if (cut) m.alphaTest = 0.4;
  m.userData.map = src.map;
  m.userData.normalMap = src.normalMap;
  return m;
}

/** A plain painted or glowing material for small parts. */
export function plain(color: number, rough = 0.6, metal = 0, emissive = 0, strength = 0): THREE.MeshStandardNodeMaterial {
  const key = `plain${color}|${rough}|${metal}|${emissive}|${strength}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const m = new THREE.MeshStandardNodeMaterial();
  const n = softNoise3(T.positionWorld.mul(9)).mul(0.12);
  const wet = applyWet(T.color(color).mul(n.add(1)), T.float(rough).add(n), 0.7);
  m.colorNode = wet.color; m.roughnessNode = wet.rough.clamp(0.06, 1); m.metalness = metal;
  if (strength) m.emissiveNode = T.color(emissive).mul(strength);
  cache.set(key, m);
  return m;
}
