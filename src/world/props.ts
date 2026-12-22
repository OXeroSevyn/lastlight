import * as THREE from 'three/webgpu';
import { model } from '../gfx/assets';
import { T } from '../gfx/tsl';
import { applyWet } from '../gfx/materials';

/** Places a scanned model. Its parts stay still, so their matrices are worked out once. */
export function prop(parent: THREE.Object3D, id: string, x: number, y: number, z: number, yaw: number, scale = 1): THREE.Object3D {
  const o = model(id);
  o.position.set(x, y, z);
  o.rotation.y = yaw;
  o.scale.multiplyScalar(scale);
  parent.add(o);
  return o;
}

/** A drawn label, sign or sheet of paper. */
export function decal(w: number, h: number, at: [number, number, number], rot: [number, number, number], draw: (g: OffscreenCanvasRenderingContext2D, w: number, h: number) => void): THREE.Mesh {
  const k = Math.min(1024 / Math.max(w, h), 2600), W = Math.round(w * k), H = Math.round(h * k);
  const c = new OffscreenCanvas(W, H), g = c.getContext('2d')!;
  draw(g, W, H);
  const t = new THREE.CanvasTexture(c as unknown as HTMLCanvasElement);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  const m = new THREE.MeshStandardNodeMaterial();
  const s = T.texture(t), wet = applyWet(s.rgb.mul(0.82), T.float(0.8), 0.6);
  m.colorNode = wet.color; m.roughnessNode = wet.rough; m.metalness = 0;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  mesh.position.set(...at);
  mesh.rotation.set(...rot, 'YXZ');
  mesh.receiveShadow = true;
  return mesh;
}

/** Finds a named part of a model. Works for scanned models and is null for stand-ins. */
export function part(root: THREE.Object3D, name: RegExp): THREE.Object3D | null {
  let hit: THREE.Object3D | null = null;
  root.traverse((o) => { if (!hit && name.test(o.name)) hit = o; });
  return hit;
}
