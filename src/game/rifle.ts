import * as T from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { T as N } from '../gfx/tsl';
import { plain } from '../gfx/materials';

export type GunKind = 'service' | 'carbine' | 'pump';
type V3 = [number, number, number];
/** One slice of the woodwork: position along the gun, centre height, half height, half width. */
type Slice = [z: number, y: number, h: number, w: number];

/** Skins a tube through the slices. Corners are slightly squared, like a shaped stock. */
function loft(slices: Slice[], sides = 18): T.BufferGeometry {
  const pos: number[] = [], idx: number[] = [], n = 2 / 2.7;
  for (const [z, y, h, w] of slices) for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    pos.push(w * Math.sign(c) * Math.abs(c) ** n, y + h * Math.sign(s) * Math.abs(s) ** n, z);
  }
  for (let k = 0; k < slices.length - 1; k++) for (let i = 0; i < sides; i++) {
    const a = k * sides + i, b = k * sides + (i + 1) % sides;
    idx.push(a, a + sides, b, b, a + sides, b + sides);
  }
  for (const k of [0, slices.length - 1]) {
    const c = pos.length / 3; pos.push(0, slices[k][1], slices[k][0]);
    for (let i = 0; i < sides; i++) { const a = k * sides + i, b = k * sides + (i + 1) % sides; if (k) idx.push(c, b, a); else idx.push(c, a, b); }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const tube = (r: number, z0: number, z1: number, y = 0, r2 = r, sides = 14) => new T.CylinderGeometry(r2, r, Math.abs(z1 - z0), sides).rotateX(-Math.PI / 2).translate(0, y, (z0 + z1) / 2);
const block = (w: number, h: number, d: number, x: number, y: number, z: number, rx = 0) => new T.BoxGeometry(w, h, d).rotateX(rx).translate(x, y, z);
function bar(r: number, a: V3, b: V3, sides = 8): T.BufferGeometry {
  const A = new T.Vector3(...a), d = new T.Vector3(...b).sub(A), l = d.length();
  return new T.CylinderGeometry(r, r, l, sides).applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize())).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}
const merge = (list: T.BufferGeometry[]) => mergeGeometries(list.map((g) => { const c = g.index ? g.toNonIndexed() : g; c.deleteAttribute('uv'); return c; }))!;

let wood: T.MeshStandardNodeMaterial | undefined;
function walnut(): T.MeshStandardNodeMaterial {
  if (wood) return wood;
  wood = new T.MeshStandardNodeMaterial();
  const p = N.positionGeometry, grain = N.mx_noise_float(p.mul(N.vec3(150, 120, 9))).mul(.5).add(N.mx_noise_float(p.mul(N.vec3(36, 40, 4))).mul(.5));
  wood.colorNode = N.mix(N.color(0x3b1d0e), N.color(0x7b4524), grain.mul(.7).add(.5).clamp(0, 1));
  wood.roughnessNode = grain.mul(.12).add(.5); wood.metalness = 0;
  return wood;
}

/**
 * A bolt action service rifle, its short carbine, or a pump shotgun. The muzzle points down -Z, +Y is up,
 * and the origin sits in the web of the firing hand. `grip` and `rest` are where the two palms close.
 */
export class Gun {
  readonly root = new T.Group();
  readonly bolt = new T.Group();
  readonly muzzle = new T.Object3D();
  readonly eject = new T.Vector3(.022, .03, -.13);
  /** The line of sight, above the origin. */
  readonly sight: number;
  readonly grip = new T.Vector3(0, -.036, .022);
  readonly rest: T.Vector3;
  readonly butt = new T.Vector3(0, -.075, .37);

  constructor(readonly kind: GunKind = 'service') {
    const steel = plain(0x23262a, .36, .85), worn = plain(0x5d6063, .3, .9), brass = plain(0xa98544, .32, .9), strap = plain(0x5a4a30, .95);
    const long = kind === 'service', end = long ? -.70 : kind === 'pump' ? -.5 : -.44, tip = long ? -.765 : kind === 'pump' ? -.68 : -.6;
    const W: T.BufferGeometry[] = [], S: T.BufferGeometry[] = [], P: T.BufferGeometry[] = [], C: T.BufferGeometry[] = [];
    // Butt, semi-pistol wrist and the swell under the receiver
    W.push(loft([[.37, -.078, .062, .0205], [.34, -.077, .061, .021], [.25, -.064, .049, .0205], [.16, -.053, .036, .019], [.09, -.046, .028, .0185], [.05, -.041, .026, .0185], [.02, -.033, .027, .0195],
      [-.02, -.021, .027, .0215], [-.05, -.014, .026, .023], [-.12, -.014, .025, .0235], [-.2, -.014, .024, .0235], ...(kind === 'pump' ? [[-.23, -.012, .021, .02] as Slice] : [[-.28, -.0135, .024, .0225], [end, -.008, .019, .0185]] as Slice[])]));
    P.push(loft([[.379, -.079, .063, .0212], [.37, -.079, .063, .0212]]));
    // Receiver, barrel, trigger and guard
    S.push(tube(.0165, .015, -.215, .012), block(.034, .024, .19, 0, .001, -.11), tube(kind === 'pump' ? .0125 : .0112, -.2, tip, .012, kind === 'pump' ? .0125 : .0085));
    S.push(bar(.0022, [0, -.036, -.062], [0, -.058, -.055], 6), bar(.0026, [0, -.04, -.1], [0, -.069, -.088], 6), bar(.0026, [0, -.069, -.088], [0, -.069, -.052], 6), bar(.0026, [0, -.069, -.052], [0, -.05, -.026], 6));
    if (kind === 'pump') {
      S.push(tube(.0128, -.2, -.62, -.016));
      W.push(loft([[-.3, -.017, .023, .0235], [-.31, -.017, .0245, .025], [-.47, -.017, .0245, .025], [-.48, -.017, .022, .0225]]));
      S.push(new T.SphereGeometry(.0035, 8, 6).translate(0, .027, tip + .012));
    } else {
      S.push(block(.024, .062, .078, 0, -.064, -.156, .13)); // box magazine
      S.push(block(.021, .012, .05, 0, .029, -.25), block(.014, .012, .004, 0, .038, -.272)); // rear sight
      S.push(block(.0022, .017, .006, 0, .031, tip + .035), block(.003, .02, .012, .0085, .03, tip + .035), block(.003, .02, .012, -.0085, .03, tip + .035)); // foresight and its ears
      S.push(tube(.0205, end + .012, end - .012, .0, .0195), tube(.0225, -.44, -.455, -.007));
      // Handguard over the barrel
      W.push(loft([[-.28, .017, .012, .0165], [-.3, .019, .013, .0175], [end + .02, .016, .012, .0155], [end, .014, .010, .0135]]));
    }
    // Bolt and its handle, which move together
    const B = [tube(.0085, .035, -.12, .021), bar(.0042, [.012, .02, .008], [.043, -.006, .012]), new T.SphereGeometry(.0082, 12, 9).translate(.047, -.009, .012), tube(.0095, .05, .034, .021)];
    this.bolt.add(new T.Mesh(merge(B), worn));
    // Canvas sling, hanging in a shallow curve
    const pts: V3[] = [[0, -.128, .27], [.004, -.155, .15], [.006, -.163, .0], [.006, -.152, -.17], [.004, -.12, -.3], [0, -.045, long ? -.45 : -.4]];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]], l = Math.hypot(b[1] - a[1], b[2] - a[2]);
      C.push(block(.003, .026, l * 1.04, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, Math.atan2(b[1] - a[1], -(b[2] - a[2]))).translate(0, 0, 0));
    }
    for (const [list, mat] of [[W, walnut()], [S, steel], [P, brass], [C, strap]] as const) this.root.add(new T.Mesh(merge(list), mat));
    this.root.add(this.bolt, this.muzzle);
    this.root.traverse((o) => { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; });
    this.muzzle.position.set(0, .012, tip - .01);
    this.sight = kind === 'pump' ? .032 : .041;
    this.rest = new T.Vector3(0, kind === 'pump' ? -.043 : -.036, long ? -.41 : kind === 'pump' ? -.385 : -.355);
  }
  /** 0 closed, 1 fully back. The handle lifts first, then the bolt slides. */
  cycle(open: number): void {
    const lift = Math.min(1, open * 3.2), slide = Math.max(0, open - .3) / .7;
    if (this.kind === 'pump') { this.bolt.position.z = slide * .05; return; }
    this.bolt.rotation.z = 0; this.bolt.position.set(0, 0, slide * .085);
    this.bolt.rotation.z = lift * 1.0; // about the bolt's own axis, which sits just above the origin
    this.bolt.position.y = .021 - .021 * Math.cos(this.bolt.rotation.z); this.bolt.position.x = .021 * Math.sin(this.bolt.rotation.z);
  }
}

// ------------------------------------------------------------------ hands

const v1 = new T.Vector3(), v2 = new T.Vector3(), v3 = new T.Vector3(), a = new T.Vector3(), e = new T.Vector3(), h = new T.Vector3(), t = new T.Vector3(), pole = new T.Vector3();
const q1 = new T.Quaternion(), q2 = new T.Quaternion(), q3 = new T.Quaternion(), m1 = new T.Matrix4();
const basis = (finger: T.Vector3, palm: T.Vector3, out: T.Quaternion) => {
  const x = v1.copy(finger).normalize(), z = v2.crossVectors(x, palm).normalize();
  return out.setFromRotationMatrix(m1.makeBasis(x, v3.crossVectors(z, x), z));
};
/** Turns a bone by a rotation given in world space. */
export const turn = (bone: T.Object3D, world: T.Quaternion): void => twist(bone, world);
function twist(bone: T.Object3D, world: T.Quaternion): void {
  bone.getWorldQuaternion(q2).premultiply(world);
  bone.quaternion.copy(bone.parent!.getWorldQuaternion(q3).invert().multiply(q2)).normalize();
  bone.updateWorldMatrix(false, true);
}
export interface Hold { finger: V3; palm: V3; curl: V3; index: V3; thumb: V3; spread?: number }
/** How each hand sits on a gun, in the gun's own axes. */
export const HOLDS: Record<'grip' | 'rest' | 'bolt', Hold> = {
  grip: { finger: [-.16, -.52, -.84], palm: [-.93, .1, .12], curl: [.95, 1.15, .8], index: [.42, .75, .45], thumb: [.45, .35, .3] },
  rest: { finger: [.80, -.02, -.60], palm: [-.05, .99, .12], curl: [.62, .95, .62], index: [.5, .85, .55], thumb: [.05, .16, .12] },
  bolt: { finger: [-.45, -.1, -.88], palm: [-.7, .1, .5], curl: [.6, 1, .7], index: [.5, .9, .6], thumb: [.5, .4, .3] },
};
/** Halfway between two ways of holding, for a hand on its way from one to the other. */
export function between(a: Hold, b: Hold, u: number): Hold {
  if (u <= .001) return a; if (u >= .999) return b;
  const m = (k: 'finger' | 'palm' | 'curl' | 'index' | 'thumb') => a[k].map((n, i) => n + (b[k][i] - n) * u) as V3;
  return { finger: m('finger'), palm: m('palm'), curl: m('curl'), index: m('index'), thumb: m('thumb') };
}
const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

/** One arm of any of the rigs. Solves the elbow and wrist so that the palm lands exactly on a point of the gun. */
export class Arm {
  private readonly restBasis = new T.Quaternion();
  private readonly palmAt = new T.Vector3();
  private readonly digits: { bone: T.Object3D; rest: T.Quaternion; axis: T.Vector3; digit: number; joint: number }[] = [];
  readonly upperRest: T.Vector3;
  constructor(readonly upper: T.Object3D, readonly fore: T.Object3D, readonly hand: T.Object3D, find: (digit: number, joint: number) => T.Object3D | undefined, readonly left: boolean) {
    this.upperRest = upper.position.clone();
    upper.updateWorldMatrix(true, true);
    const p = (o: T.Object3D) => o.getWorldPosition(new T.Vector3());
    const wrist = p(hand), knuckle = p(find(2, 0)!), finger = knuckle.clone().sub(wrist), across = p(find(1, 0)!).sub(p(find(4, 0)!));
    const palm = new T.Vector3().crossVectors(finger, across).multiplyScalar(left ? 1 : -1).normalize();
    // The palm's frame, and its hollow, as the wrist bone sees them
    const inv = hand.getWorldQuaternion(new T.Quaternion()).invert();
    basis(finger, palm, this.restBasis).premultiply(inv);
    const size = finger.length();
    this.palmAt.copy(finger).multiplyScalar(.86).addScaledVector(palm, size * .24).applyQuaternion(inv);
    const scale = hand.getWorldScale(new T.Vector3()).x;
    this.palmAt.divideScalar(scale); this.scale = scale;
    for (let d = 0; d < 5; d++) for (let j = 0; j < 3; j++) {
      const bone = find(d, j); if (!bone) continue;
      const next = j < 2 ? find(d, j + 1) : undefined, from = j < 2 ? p(bone) : p(find(d, 1)!), to = next ? p(next) : p(bone);
      const along = to.sub(from).normalize(), axis = new T.Vector3().crossVectors(along, palm).normalize();
      if (d === 0) axis.addScaledVector(finger.clone().normalize(), left ? .5 : -.5).normalize();
      this.digits.push({ bone, rest: bone.quaternion.clone(), axis: axis.applyQuaternion(bone.getWorldQuaternion(new T.Quaternion()).invert()), digit: d, joint: j });
    }
  }
  private readonly scale: number;
  static names(rig: 'mixamo' | 'bip', left: boolean) {
    const side = rig === 'bip' ? 'Bip01_' + (left ? 'L_' : 'R_') : left ? 'Left' : 'Right';
    return rig === 'bip' ? { upper: side + 'UpperArm', fore: side + 'Forearm', hand: side + 'Hand', digit: (d: number, j: number) => side + 'Finger' + d + ['', '1', '2'][j] }
      : { upper: side + 'Arm', fore: side + 'ForeArm', hand: side + 'Hand', digit: (d: number, j: number) => side + 'Hand' + FINGERS[d] + (j + 1) };
  }
  static of(body: T.Object3D, rig: 'mixamo' | 'bip', left: boolean): Arm {
    const n = Arm.names(rig, left), g = (s: string) => body.getObjectByName(s);
    return new Arm(g(n.upper)!, g(n.fore)!, g(n.hand)!, (d, j) => g(n.digit(d, j)), left);
  }
  palm(out: T.Vector3): T.Vector3 { return this.hand.localToWorld(out.copy(this.palmAt)); }

  /** `at` is a point of the gun, `gun` its world rotation, `weight` blends from the animated arm. `down` steers the elbow. */
  solve(at: T.Vector3, gun: T.Quaternion, hold: Hold, down: T.Vector3, weight = 1): void {
    if (weight <= .001) return;
    const want = basis(new T.Vector3(...hold.finger), new T.Vector3(...hold.palm), new T.Quaternion()).premultiply(gun).multiply(q1.copy(this.restBasis).invert());
    this.hand.getWorldQuaternion(q2); want.slerp(q2, 1 - weight);
    t.copy(this.palmAt).multiplyScalar(this.scale).applyQuaternion(want).negate().add(at);
    if (weight < 1) { this.hand.getWorldPosition(h); t.lerpVectors(h, t, weight); }
    this.upper.getWorldPosition(a); this.fore.getWorldPosition(e); this.hand.getWorldPosition(h);
    const l1 = a.distanceTo(e), l2 = e.distanceTo(h), dir = v1.subVectors(t, a), d = T.MathUtils.clamp(dir.length(), Math.abs(l1 - l2) + .01, (l1 + l2) * .998);
    dir.normalize();
    const x = (d * d + l1 * l1 - l2 * l2) / (2 * d), y = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    pole.copy(down).addScaledVector(dir, -down.dot(dir)).normalize();
    const elbow = v2.copy(a).addScaledVector(dir, x).addScaledVector(pole, y);
    twist(this.upper, new T.Quaternion().setFromUnitVectors(v3.subVectors(e, a).normalize(), elbow.sub(a).normalize()));
    this.fore.getWorldPosition(e); this.hand.getWorldPosition(h);
    const along = new T.Vector3().subVectors(t, e).normalize();
    twist(this.fore, new T.Quaternion().setFromUnitVectors(v3.subVectors(h, e).normalize(), along));
    // Share the roll of the wrist with the forearm, as the two bones of a real one do
    const need = this.hand.getWorldQuaternion(new T.Quaternion()).invert().premultiply(want), roll = 2 * Math.atan2(need.x * along.x + need.y * along.y + need.z * along.z, need.w);
    const half = Math.atan2(Math.sin(roll), Math.cos(roll)) * .55;
    twist(this.fore, new T.Quaternion().setFromAxisAngle(along, half));
    this.hand.quaternion.copy(this.fore.getWorldQuaternion(q3).invert().multiply(want)).normalize();
    this.close(hold, weight);
    this.hand.updateWorldMatrix(false, true);
  }
  close(hold: Hold, weight = 1): void {
    for (const { bone, rest, axis, digit, joint } of this.digits) {
      const angle = (digit === 0 ? hold.thumb : digit === 1 ? hold.index : hold.curl)[joint] * (digit > 1 ? 1 + (digit - 2) * .06 : 1);
      q1.setFromAxisAngle(axis, angle).premultiply(rest);
      if (weight >= 1) bone.quaternion.copy(q1); else bone.quaternion.slerp(q1, weight);
    }
  }
}

// ------------------------------------------------------------------ baked clips

export type ClipName = 'idle' | 'aim' | 'low' | 'lowAim' | 'walk' | 'back' | 'left' | 'right' | 'run' | 'runLeft' | 'runRight' | 'sprint' | 'lowWalk' | 'dieFront' | 'dieBack' | 'dieRight' | 'dieHead' | 'dieLow';
interface Raw { fps: number; joints: string[]; hips: string; fingers: Record<string, number[]>; clips: Record<ClipName, { n: number; time: number; speed: number; hips: number[]; rot: string }> }
export interface Clip { n: number; time: number; speed: number; hips: Float32Array; rot: Int16Array }
export interface Motion { joints: string[]; hips: string; clips: Record<ClipName, Clip> }
const files = new Map<string, Promise<Motion>>();
export function loadMotion(rig: 'cast' | 'dev' | 'keeper'): Promise<Motion> {
  let hit = files.get(rig);
  if (!hit) files.set(rig, hit = fetch(import.meta.env.BASE_URL + 'assets/models/rifle-' + rig + '.json').then((r) => r.json()).then((raw: Raw) => ({
    joints: raw.joints, hips: raw.hips,
    clips: Object.fromEntries(Object.entries(raw.clips).map(([k, c]) => [k, { n: c.n, time: c.time, speed: c.speed, hips: new Float32Array(c.hips), rot: new Int16Array(Uint8Array.from(atob(c.rot), (s) => s.charCodeAt(0)).buffer) }])) as Record<ClipName, Clip>,
  })));
  return hit;
}

/** Plays baked clips on a skeleton, crossfading from whatever it showed before. */
export class Playback {
  private readonly bones: (T.Object3D | undefined)[];
  private readonly from: T.Quaternion[];
  private readonly fromHips = new T.Vector3();
  private readonly hips: T.Object3D;
  name: ClipName = 'idle';
  time = 0;
  private fade = 1;
  private span = .2;
  constructor(private readonly motion: Motion, body: T.Object3D, private readonly upperOnly = false) {
    this.bones = motion.joints.map((n) => upperOnly && /Hips|UpLeg|Leg|Foot|Toe/.test(n) ? undefined : body.getObjectByName(n));
    this.from = motion.joints.map(() => new T.Quaternion());
    this.hips = body.getObjectByName(motion.hips)!;
  }
  get length() { return this.motion.clips[this.name].time; }
  get speed() { return this.motion.clips[this.name].speed; }
  play(name: ClipName, fade = .2, start = 0): void {
    if (name === this.name && start === 0) return;
    this.bones.forEach((b, i) => b && this.from[i].copy(b.quaternion)); this.fromHips.copy(this.hips.position);
    const share = this.time / this.length;
    // Step cycles stay in phase when one gait turns into another
    this.name = name; this.time = start || (this.speed ? share % 1 * this.length : 0); this.fade = 0; this.span = Math.max(.001, fade);
  }
  update(dt: number, rate = 1): void {
    const c = this.motion.clips[this.name], loop = !this.name.startsWith('die');
    this.time += dt * rate;
    if (loop) this.time = ((this.time % c.time) + c.time) % c.time; else this.time = Math.min(this.time, c.time - .001);
    this.fade = Math.min(1, this.fade + dt / this.span);
    const f = (this.time / c.time) * (c.n - 1), i = Math.min(c.n - 2, Math.floor(f)), u = f - i, w = this.fade * this.fade * (3 - 2 * this.fade), J = this.bones.length, k = 1 / 32767;
    for (let j = 0; j < J; j++) {
      const bone = this.bones[j]; if (!bone) continue;
      const p = (i * J + j) * 4, n = p + J * 4, r = c.rot;
      q1.set(r[p] * k, r[p + 1] * k, r[p + 2] * k, r[p + 3] * k); q2.set(r[n] * k, r[n + 1] * k, r[n + 2] * k, r[n + 3] * k);
      q1.slerp(q2, u); if (w < 1) q1.slerp(this.from[j], 1 - w);
      bone.quaternion.copy(q1).normalize();
    }
    if (this.upperOnly) return;
    v1.fromArray(c.hips, i * 3).lerp(v2.fromArray(c.hips, i * 3 + 3), u); if (w < 1) v1.lerp(this.fromHips, 1 - w);
    this.hips.position.copy(v1);
  }
}
