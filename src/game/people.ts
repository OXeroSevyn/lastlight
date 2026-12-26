import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { dress } from './crew';
import { Arm, loadMotion, Playback, type Hold } from './rifle';

const HANG: [Hold, Hold] = [
  { finger: [-.05, -1, -.12], palm: [-1, 0, -.15], curl: [.35, .45, .3], index: [.22, .3, .2], thumb: [.2, .15, .1] },
  { finger: [.05, -1, -.12], palm: [1, 0, -.15], curl: [.35, .45, .3], index: [.22, .3, .2], thumb: [.2, .15, .1] }];
const REST: [Hold, Hold] = [
  { finger: [-.35, -.2, -.9], palm: [-.1, -1, .1], curl: [.25, .3, .2], index: [.15, .2, .1], thumb: [.1, .1, .1] },
  { finger: [.35, -.2, -.9], palm: [.1, -1, .1], curl: [.25, .3, .2], index: [.15, .2, .1], thumb: [.1, .1, .1] }];
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Somebody without a gun: stands or walks with free arms, or keeps both hands on a counter. */
export class Person {
  readonly root = new T.Group();
  readonly head: T.Object3D;
  counter = 0;
  /** Where to walk, one point after another. */
  path: T.Vector3[] = [];
  yaw = 0;
  look: T.Vector3 | null = null;
  pace = 1.25;
  private readonly arms: [Arm, Arm];
  private readonly play: Playback;
  private walk = 0;
  private phase = Math.random() * 6;
  private gaze = 0;

  constructor(scene: T.Scene, body: T.Object3D, motion: Awaited<ReturnType<typeof loadMotion>>) {
    this.root.add(body); body.traverse((o) => { o.frustumCulled = false; }); this.root.updateMatrixWorld(true);
    this.arms = [Arm.of(body, 'bip', false), Arm.of(body, 'bip', true)];
    this.head = body.getObjectByName('Bip01_Head')!; this.play = new Playback(motion, body); this.root.visible = false; scene.add(this.root);
  }
  put(p: T.Vector3, yaw: number): void { this.root.position.copy(p); this.yaw = this.root.rotation.y = yaw; this.path = []; this.root.visible = true; }

  update(dt: number): void {
    if (!this.root.visible) return;
    const p = this.root.position, next = this.path[0]; let want = 0;
    if (next) { const dx = next.x - p.x, dz = next.z - p.z, l = Math.hypot(dx, dz); this.yaw = Math.atan2(dx, dz); want = 1; const s = Math.min(l, this.pace * this.walk * dt); if (l > .001) { p.x += dx / l * s; p.z += dz / l * s; p.y += (next.y - p.y) * Math.min(1, s / l * 1.2); } if (l - s < .12) this.path.shift(); }
    this.walk += (want - this.walk) * Math.min(1, dt * 5);
    this.root.rotation.y += wrap(this.yaw - this.root.rotation.y) * (1 - Math.exp(-dt * 5));
    this.play.play(want ? 'walk' : 'idle', .3); this.play.update(dt, want ? this.pace / 1.66 : .8); this.phase += dt * (want ? this.pace / 1.66 * 6.283 / this.play.length : 0);
    this.root.updateMatrixWorld(true);
    const yaw = this.root.rotation.y, gun = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw + Math.PI), fwd = new T.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), right = new T.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
    this.arms.forEach((arm, i) => {
      const s = i ? -1 : 1, at = arm.upper.getWorldPosition(new T.Vector3()), pole = right.clone().multiplyScalar(s * .5).addScaledVector(fwd, -1);
      if (this.counter) { at.copy(p).addScaledVector(fwd, .44).addScaledVector(right, s * .19); at.y += this.counter; pole.y = -.8; }
      else { at.addScaledVector(right, s * .075).addScaledVector(fwd, .03 + s * Math.sin(this.play.time / this.play.length * 6.283) * .15 * this.walk); at.y -= .545 - .03 * this.walk; }
      arm.solve(at, gun, (this.counter ? REST : HANG)[i], pole);
    });
    // A glance, no further than a neck turns
    let turn = 0; if (this.look) turn = T.MathUtils.clamp(wrap(Math.atan2(this.look.x - p.x, this.look.z - p.z) - yaw), -1.1, 1.1);
    this.gaze += (turn - this.gaze) * Math.min(1, dt * 3);
    if (Math.abs(this.gaze) > .01) { const q = this.head.getWorldQuaternion(new T.Quaternion()).premultiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), this.gaze)); this.head.quaternion.copy(this.head.parent!.getWorldQuaternion(new T.Quaternion()).invert().multiply(q)); }
  }
}

export async function loadPeople(scene: T.Scene): Promise<{ seller: Person; follower: Person; walkers: Person[] }> {
  const motion = await loadMotion('cast'), get = async (f: string) => { const g = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'assets/models/cast/' + f + '.glb'); dress(g.scene); return g.scene; };
  const [s, f] = await Promise.all([get('tea-seller'), get('follower')]);
  const tint = (o: T.Object3D, c: number) => { o.traverse((k) => { if (k instanceof T.Mesh && /body/i.test((k.material as T.Material).name)) { k.material = (k.material as T.MeshStandardNodeMaterial).clone(); (k.material as T.MeshStandardNodeMaterial).color.set(c); } }); return o; };
  return { seller: new Person(scene, clone(s), motion), follower: new Person(scene, clone(f), motion), walkers: [tint(clone(s), 0x8fa3c0), tint(clone(f), 0xc7a183), tint(clone(s), 0xb9a06e)].map((o) => new Person(scene, o, motion)) };
}
