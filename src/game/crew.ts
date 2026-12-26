import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { height } from '../world/layout';
import { U } from '../gfx/world-uniforms';
import { Arm, Gun, HOLDS, loadMotion, Playback, turn, type ClipName, type GunKind, type Motion } from './rifle';
import { softDot } from './effects';
import type { Trails } from './patrol';
import type { World } from './game';

const UP = new T.Vector3(0, 1, 0), v = new T.Vector3(), w = new T.Vector3(), d = new T.Vector3(), q = new T.Quaternion(), m = new T.Matrix4(), O = new T.Vector3();
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** A person with a long gun. The body plays the baked clips, and both hands are then fitted to the gun. */
export class Shooter {
  readonly gun: Gun;
  readonly chest: T.Object3D;
  readonly head: T.Object3D;
  readonly hips: T.Object3D;
  readonly shins: T.Object3D[];
  private readonly right: Arm;
  private readonly left: Arm;
  readonly play: Playback;
  aim = 0;
  kick = 0;
  private bolt = 9;
  private readonly from = new T.Quaternion();
  private readonly drop = new T.Vector3();
  private loose = 0;

  constructor(scene: T.Scene, readonly root: T.Object3D, body: T.Object3D, motion: Motion, kind: GunKind) {
    const get = (n: string) => body.getObjectByName('Bip01_' + n)!;
    root.updateMatrixWorld(true);
    this.chest = get('Spine2'); this.head = get('Head'); this.hips = get('Pelvis'); this.shins = [get('L_Calf'), get('R_Calf')];
    this.right = Arm.of(body, 'bip', false); this.left = Arm.of(body, 'bip', true);
    this.play = new Playback(motion, body); this.gun = new Gun(kind);
    scene.add(this.gun.root);
  }
  /** Drives the pose for one frame. `target` is where the gun should point while aiming. */
  pose(dt: number, clip: ClipName, rate: number, target: T.Vector3 | null, fade = .22): void {
    this.play.play(clip, fade); this.play.update(dt, rate);
    this.aim += ((target ? 1 : 0) - this.aim) * (1 - Math.exp(-dt * 9)); this.kick *= Math.exp(-dt * 9); this.bolt += dt;
    const root = this.root, gun = this.gun;
    root.updateMatrixWorld(true);
    const yaw = root.rotation.y, side = v.set(-Math.cos(yaw), 0, Math.sin(yaw)); // the character's right
    const shoulder = this.right.upper.getWorldPosition(new T.Vector3());
    if (target) d.subVectors(target, shoulder).normalize(); else d.set(Math.sin(yaw), 0, Math.cos(yaw));
    const pitch = Math.asin(T.MathUtils.clamp(d.y, -.9, .9));
    if (this.aim > .01) turn(this.chest, q.setFromAxisAngle(side, pitch * .8 * this.aim + this.kick * .07));
    // Across the body, as the clip carries it
    const R = this.right.palm(new T.Vector3()), L = this.left.palm(new T.Vector3());
    const carried = new T.Quaternion().setFromRotationMatrix(m.lookAt(O, w.subVectors(L, R).normalize(), UP));
    const pc = w.copy(gun.grip).applyQuaternion(carried).negate().add(R).clone();
    const aimed = new T.Quaternion().setFromRotationMatrix(m.lookAt(O, d, UP));
    this.right.upper.getWorldPosition(shoulder);
    const pa = w.copy(gun.butt).applyQuaternion(aimed).negate().add(shoulder).addScaledVector(side, -.055).addScaledVector(d, .075 - this.kick * .05); pa.y += .015;
    const a = this.aim * this.aim * (3 - 2 * this.aim);
    gun.root.quaternion.slerpQuaternions(carried, aimed, a); gun.root.position.lerpVectors(pc, pa, a); gun.root.updateMatrixWorld(true);
    // The bolt is worked after each shot
    const t = this.bolt, open = t > .3 && t < .9 ? Math.sin((t - .3) / .6 * Math.PI) : 0; gun.cycle(gun.kind === 'pump' ? open : open);
    const grip = gun.root.localToWorld(v.copy(gun.grip)), pole = w.set(-.75 * -1, -1, -.1).normalize();
    pole.set(-Math.cos(yaw) * .75, -1, Math.sin(yaw) * .75).normalize();
    this.right.solve(grip.clone(), gun.root.quaternion, HOLDS.grip, pole);
    pole.set(Math.cos(yaw) * .35, -1, -Math.sin(yaw) * .35).normalize();
    const rest = v.copy(gun.rest); if (gun.kind === 'pump') rest.z += open * .09;
    this.left.solve(gun.root.localToWorld(rest).clone(), gun.root.quaternion, HOLDS.rest, pole);
    this.loose = 0;
  }
  fired(): void { this.kick = 1; this.bolt = 0; }
  /** The gun leaves the hands and settles on the ground. */
  fall(dt: number, clip: ClipName): void {
    this.play.play(clip, .1); this.play.update(dt); this.root.updateMatrixWorld(true);
    const g = this.gun.root;
    if (!this.loose) { this.from.copy(g.quaternion); this.drop.set(Math.random() - .5, .6, Math.random() - .5); }
    this.loose += dt;
    const floor = height(g.position.x, g.position.z) + .05;
    if (g.position.y > floor) { this.drop.y -= 9.8 * dt; g.position.addScaledVector(this.drop, dt); }
    g.position.y = Math.max(floor, g.position.y);
    const flat = new T.Quaternion().setFromEuler(new T.Euler(0, this.root.rotation.y + 1.1, Math.PI / 2, 'YXZ'));
    g.quaternion.slerpQuaternions(this.from, flat, Math.min(1, this.loose * 2.6));
  }
  show(on: boolean): void { this.root.visible = this.gun.root.visible = on; }
}

export type Kind = 'a' | 'b' | 'c' | 'rana';
type State = 'calm' | 'fight' | 'flee' | 'dead';
export interface Orders { torch?: boolean; beat?: [number, number][]; calm?: boolean; hp?: number; heavy?: boolean; burn?: boolean }

/** One of Rana's men. */
export class Man {
  state: State = 'calm';
  hp = 100;
  aware = 0;
  readonly at = new T.Vector3();
  yaw = 0;
  path: T.Vector3[] = [];
  plan?: Generator<void, T.Vector3[]>;
  /** Where he last knew the player to be. */
  readonly seen = new T.Vector3();
  lost = 0;
  phase: 'move' | 'hide' | 'peek' | 'wait' = 'wait';
  timer = 0;
  shots = 0;
  aimed = 0;
  cycles = 0;
  /** Peeks in a row without a clear shot. */
  stale = 0;
  beat: T.Vector3[] = [];
  leg = 0;
  heavy = false;
  burn = false;
  cover: T.Vector3 | null = null;
  side = 1;
  walked = 0;
  gone = 0;
  fallClip: ClipName = 'dieFront';
  flinch = 0;
  searched = false;
  dropped = false;
  speed = 0;
  readonly aimAt = new T.Vector3();
  constructor(readonly kind: Kind, readonly look: Shooter, readonly torch: T.Group) {}
  get alive() { return this.state !== 'dead'; }
  eye(out: T.Vector3): T.Vector3 { return out.set(this.at.x, this.at.y + (this.low ? 1.02 : 1.58), this.at.z); }
  low = false;
}

function torchBeam(dot: T.Texture): T.Group {
  const g = new T.Group(), len = 8;
  const cone = new T.ConeGeometry(1.15, len, 20, 1, true).rotateX(Math.PI / 2).translate(0, 0, -len / 2);
  const c = document.createElement('canvas'); c.width = 4; c.height = 128;
  const k = c.getContext('2d')!, f = k.createLinearGradient(0, 0, 0, 128); f.addColorStop(0, '#fff'); f.addColorStop(.3, '#777'); f.addColorStop(1, '#000');
  k.fillStyle = f; k.fillRect(0, 0, 4, 128);
  const mat = new T.MeshBasicNodeMaterial({ map: new T.CanvasTexture(c), color: new T.Color(.16, .15, .12), transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, fog: false });
  const beam = new T.Mesh(cone, mat); beam.renderOrder = 6; beam.frustumCulled = false;
  const lens = new T.Mesh(new T.PlaneGeometry(.55, .55), new T.MeshBasicNodeMaterial({ map: dot, color: new T.Color(4.5, 4, 3), transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false }));
  lens.name = 'lens'; lens.renderOrder = 6;
  g.add(beam, lens); g.visible = false;
  return g;
}

export interface Fight {
  /** Damage from 0 to 1, and where it came from. */
  hurt(amount: number, from: T.Vector3): void;
  pane(id: number, from: T.Vector3): void;
  /** Openings to fire at while the player cannot be seen. */
  suppress(): T.Vector3[];
  bark(id: string, at: T.Vector3): void;
  hidden(): boolean;
}

/** Runs every hostile man: what he notices, where he goes and when he shoots. */
export class Crew {
  readonly men: Man[] = [];
  private readonly pool: Man[] = [];
  private spoke = 0;
  private hitGap = 0;
  onKill: (man: Man) => void = () => undefined;
  constructor(private readonly g: World, private readonly trails: Trails, private readonly trees: { x: number; z: number; r: number; h: number }[], private readonly fight: Fight) {}

  async load(): Promise<void> {
    const files: Record<Kind, [string, number, GunKind]> = { a: ['crew-a', 3, 'service'], b: ['crew-b', 3, 'carbine'], c: ['crew-c', 3, 'service'], rana: ['rana', 1, 'pump'] };
    const motion = await loadMotion('cast'), loader = new GLTFLoader(), dot = softDot();
    await Promise.all(Object.entries(files).map(async ([kind, [file, count, gun]]) => {
      const { scene } = await loader.loadAsync(import.meta.env.BASE_URL + 'assets/models/cast/' + file + '.glb');
      dress(scene);
      // The forester's mesh visor would hide his face
      if (kind === 'a') scene.traverse((o) => { if (o instanceof T.Mesh && /opacity/.test((o.material as T.Material).name)) o.visible = false; });
      for (let i = 0; i < count; i++) {
        const body = i ? clone(scene) : scene.clone === undefined ? scene : clone(scene), root = new T.Group(); root.add(body);
        body.traverse((o) => { o.frustumCulled = false; });
        const torch = torchBeam(dot), man = new Man(kind as Kind, new Shooter(this.g.scene, root, body, motion, gun), torch);
        this.g.scene.add(root, torch); man.look.show(false); this.pool.push(man);
      }
    }));
  }
  get alive(): number { return this.men.filter((k) => k.alive).length; }
  /** Men still to be dealt with. */
  get fighting(): number { return this.men.filter((k) => k.state === 'calm' || k.state === 'fight').length; }
  /** Breaks off and runs for a point, then is gone. */
  flee(k: Man, x: number, z: number): void { k.state = 'flee'; k.cover = null; k.path = []; k.plan = this.trails.route(k.at, new T.Vector3(x, height(x, z), z), 2.5); }
  get alerted(): boolean { return this.men.some((k) => k.state === 'fight'); }
  /** The most suspicious man still unaware, for the display. */
  get suspicion(): number { return this.men.reduce((a, k) => Math.max(a, k.state === 'calm' ? k.aware : k.alive ? 1 : 0), 0); }

  spawn(kind: Kind, x: number, z: number, o: Orders = {}): Man | null {
    // The dead are used again only once they are the last ones left of their kind
    const free = this.pool.find((k) => k.kind === kind && !this.men.includes(k)) ?? this.pool.find((k) => k.kind !== 'rana' && !this.men.includes(k))
      ?? this.men.filter((k) => !k.alive && k.kind !== 'rana').sort((a, b) => b.gone - a.gone)[0];
    if (!free) return null;
    const i = this.men.indexOf(free); if (i >= 0) this.men.splice(i, 1);
    let spot = { x: Math.round(x), z: Math.round(z) };
    for (let r = 0; r < 7 && !this.trails.cell(spot.x, spot.z); r++) for (let a = 0; a < 8; a++) { const p = { x: Math.round(x + Math.cos(a * .785) * r), z: Math.round(z + Math.sin(a * .785) * r) }; if (this.trails.cell(p.x, p.z)) { spot = p; break; } }
    Object.assign(free, { state: o.calm ? 'calm' : 'fight', hp: o.hp ?? 100, aware: 0, lost: 0, phase: 'wait', timer: Math.random() * .8, shots: 0, aimed: 0, cycles: 0, stale: 0, leg: 0, heavy: !!o.heavy, burn: !!o.burn, cover: null, path: [], plan: undefined, gone: 0, flinch: 0, searched: false, dropped: false, low: false, speed: 0, side: Math.random() < .5 ? 1 : -1 });
    free.at.set(spot.x, height(spot.x, spot.z), spot.z); free.beat = (o.beat ?? []).map(([a, b]) => new T.Vector3(a, height(a, b), b));
    free.yaw = Math.atan2(this.g.player.feet.x - spot.x, this.g.player.feet.z - spot.z); if (o.calm) free.yaw = Math.random() * 6;
    free.seen.copy(this.g.player.eye); free.torch.visible = !!o.torch; free.torch.userData.on = !!o.torch;
    free.look.root.position.copy(free.at); free.look.root.rotation.y = free.yaw; free.look.aim = 0; free.look.play.name = 'idle'; free.look.play.play('idle', .001, .01); free.look.show(true);
    this.men.push(free);
    return free;
  }
  clear(): void { for (const k of this.men) { k.look.show(false); k.torch.visible = false; } this.men.length = 0; }

  /** A noise. Men within reach of it come to it with their guns up. */
  hear(at: T.Vector3, reach: number): void {
    let first = true;
    for (const k of this.men) if (k.state === 'calm' && k.at.distanceTo(at) < reach) { k.seen.copy(at); this.alarm(k, first); first = false; }
      else if (k.state === 'fight' && k.lost > 2 && k.at.distanceTo(at) < reach) k.seen.copy(at);
  }
  private alarm(k: Man, speak = true): void {
    if (k.state !== 'calm') return;
    k.state = 'fight'; k.aware = 1; k.phase = 'wait'; k.timer = .35 + Math.random() * .7; k.lost = 0; k.path = []; k.plan = undefined;
    if (speak) this.say(Math.random() < .5 ? 'c-there' : 'c-shoot', k.at, true);
    for (const o of this.men) if (o !== k && o.state === 'calm' && o.at.distanceTo(k.at) < 45) { o.seen.copy(k.seen); o.state = 'fight'; o.aware = 1; o.phase = 'wait'; o.timer = .6 + Math.random() * 1.3; o.path = []; o.plan = undefined; }
  }
  private say(id: string, at: T.Vector3, now = false): void { if (this.spoke > 0 && !now) return; this.spoke = 4.5 + Math.random() * 4; this.fight.bark(id, v.copy(at).setY(at.y + 1.6)); }

  /** The first man a bullet meets, if any, closer than `max`. */
  ray(from: T.Vector3, dir: T.Vector3, max: number): { man: Man; t: number; part: 'head' | 'body' | 'legs' } | null {
    let best: { man: Man; t: number; part: 'head' | 'body' | 'legs' } | null = null;
    for (const k of this.men) {
      if (!k.alive) continue;
      const near = v.copy(k.at).setY(k.at.y + .9).sub(from), along = near.dot(dir);
      if (along < 0 || along > max + 1.4 || near.lengthSq() - along * along > 2) continue;
      const head = k.look.head.getWorldPosition(new T.Vector3()); head.y += .09;
      const hips = k.look.hips.getWorldPosition(new T.Vector3()), chest = k.look.chest.getWorldPosition(new T.Vector3());
      const try1 = (p: T.Vector3, r: number, part: 'head' | 'body' | 'legs') => {
        const o = w.subVectors(p, from), t = o.dot(dir), off = o.lengthSq() - t * t;
        if (t > 0 && off < r * r) { const hit = t - Math.sqrt(r * r - off); if (hit < (best?.t ?? max)) best = { man: k, t: hit, part }; }
      };
      try1(head, .145, 'head'); try1(chest, .22, 'body'); try1(chest.clone().lerp(hips, .5), .21, 'body'); try1(hips, .2, 'body');
      for (const s of k.look.shins) { const p = s.getWorldPosition(new T.Vector3()); try1(p, .13, 'legs'); try1(p.clone().lerp(hips, .5), .15, 'legs'); try1(p.clone().setY(p.y - .22), .11, 'legs'); }
    }
    return best;
  }
  /** Returns true when the wound was the last one. */
  wound(k: Man, amount: number, part: 'head' | 'body' | 'legs', dir: T.Vector3): boolean {
    if (!k.alive) return false;
    k.hp -= amount; k.flinch = .45;
    if (k.kind === 'rana') k.hp = Math.max(1, k.hp); // he gets away
    if (k.state === 'calm') { k.seen.copy(this.g.player.eye); this.alarm(k); }
    if (k.hp > 0) return false;
    const facing = Math.sin(k.yaw) * dir.x + Math.cos(k.yaw) * dir.z;
    k.fallClip = k.low ? 'dieLow' : part === 'head' ? 'dieHead' : facing > .3 ? 'dieBack' : Math.abs(facing) < .4 ? 'dieRight' : 'dieFront';
    k.state = 'dead'; k.torch.visible = false; k.gone = 0;
    this.g.sound.play('body', k.at);
    if (this.alive && Math.random() < .55) { const pal = this.men.find((o) => o.alive && o.at.distanceTo(k.at) < 40); if (pal) this.say('c-down', pal.at); }
    this.onKill(k);
    return true;
  }
  /** Someone unaware, close and seen from behind. */
  behind(): Man | null {
    const p = this.g.player.feet;
    return this.men.find((k) => k.state === 'calm' && k.at.distanceTo(p) < 1.7 && Math.sin(k.yaw) * (p.x - k.at.x) + Math.cos(k.yaw) * (p.z - k.at.z) < .1) ?? null;
  }

  private pickCover(k: Man): void {
    const p = this.g.player.eye, target = k.seen;
    let best: T.Vector3 | null = null, score = Infinity;
    // Someone who has not had a clear shot for a while works his way closer, and never settles for the same tree
    const ideal = Math.max(7, (k.heavy ? 15 : k.cycles > 3 ? 12 : 19) - k.stale * 3), nearest = k.stale > 1 ? 4 : 7;
    for (const t of this.trees) {
      if (t.h < 1) continue;
      const far = Math.hypot(t.x - k.at.x, t.z - k.at.z); if (far > 22) continue;
      const dx = t.x - target.x, dz = t.z - target.z, l = Math.hypot(dx, dz); if (l < nearest || l > 42) continue;
      const x = t.x + dx / l * (t.r + .62), z = t.z + dz / l * (t.r + .62);
      let s = far + Math.abs(l - ideal) * (1.1 + k.stale * .4) + Math.random() * 7; if (k.stale && far < 2.5) s += 40;
      for (const o of this.men) if (o !== k && o.alive && o.cover && Math.hypot(o.cover.x - x, o.cover.z - z) < 3.5) s += 25;
      if (s < score && this.trails.cell(Math.round(x), Math.round(z))) { score = s; (best ??= new T.Vector3()).set(x, height(x, z), z); }
    }
    if (!best) { // nothing to hide behind: close in on foot
      const a = Math.atan2(k.at.x - p.x, k.at.z - p.z) + (Math.random() - .5) * 1.2, r = ideal * (.8 + Math.random() * .5);
      best = new T.Vector3(target.x + Math.sin(a) * r, 0, target.z + Math.cos(a) * r); best.y = height(best.x, best.z);
    }
    k.cover = best; k.phase = 'move'; k.path = []; k.plan = this.trails.route(k.at, best, 1.1); k.timer = 9;
  }
  go(k: Man, x: number, z: number): void { k.cover = new T.Vector3(x, height(x, z), z); k.phase = 'move'; k.path = []; k.plan = this.trails.route(k.at, k.cover, 1.1); k.timer = 14; }

  private shoot(k: Man, goal: T.Vector3, wild: boolean): void {
    const { player, physics, sound } = this.g, gun = k.look.gun;
    const from = gun.muzzle.getWorldPosition(new T.Vector3()), dir = new T.Vector3().subVectors(goal, from), dist = dir.length(); dir.divideScalar(dist);
    let spread = k.heavy ? .034 : T.MathUtils.lerp(.05, .017, Math.min(1, k.shots / 3 + k.cycles * .16));
    if (player.speed > 3) spread *= 1.5; if (player.crouched) spread *= 1.2; if (this.fight.hidden()) spread *= 1.25; if (wild) spread = .055;
    k.shots++; k.look.fired(); sound.play(k.heavy ? 'shotHeavy' : 'shotFar', from);
    for (let n = 0; n < (k.heavy ? 3 : 1); n++) {
      const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * spread;
      const ray = w.copy(dir).add(new T.Vector3(Math.cos(a) * r, Math.sin(a) * r * .8, Math.sin(a * 1.7) * r)).normalize().clone();
      const hit = physics.shot(from, ray, 130), end = from.clone().addScaledVector(ray, hit.t);
      for (const id of hit.panes) this.fight.pane(id, from);
      // The nearest the bullet comes to the player's body
      const px = player.feet.x - from.x, pz = player.feet.z - from.z, flat = ray.x * ray.x + ray.z * ray.z || 1, t = (px * ray.x + pz * ray.z) / flat;
      const miss = Math.hypot(px - ray.x * t, pz - ray.z * t), y = from.y + ray.y * t, top = player.eye.y + .13;
      if (t > 0 && t < hit.t && miss < .27 && y > player.feet.y && y < top) {
        if (this.hitGap <= 0) { this.hitGap = .8; this.fight.hurt(k.heavy ? .2 : .155, from); }
      } else if (t > 0 && t < hit.t + 1 && miss < 1.8 && Math.random() < .6) sound.play('ricochet', { x: from.x + ray.x * t, y, z: from.z + ray.z * t });
      this.effects?.tracer(from, end); if (hit.normal) { this.effects?.impact(end, hit.normal); if (Math.random() < .35) sound.play('impact', end); }
    }
    this.effects?.muzzle(from, dir, k.heavy);
  }
  effects?: import('./effects').Effects;

  private notice(k: Man, dt: number, dist: number, sees: boolean): void {
    const { player } = this.g, front = Math.sin(k.yaw) * (player.feet.x - k.at.x) / dist + Math.cos(k.yaw) * (player.feet.z - k.at.z) / dist;
    const range = 36 * (player.crouched ? .5 : 1) * (this.g.lantern?.() ? 1.5 : 1) * (1 - .3 * U.rain.value) * (.75 + .25 * Math.min(1, player.speed));
    let gain = -.13;
    if (sees && dist < range && front > .25) gain = 1.5 * (1 - dist / range) + .18;
    if (dist < 2.4) gain = Math.max(gain, player.crouched ? .1 : 1.4);
    else if (player.speed > 3 && dist < 10) gain = Math.max(gain, .75);
    const before = k.aware; k.aware = T.MathUtils.clamp(k.aware + gain * dt, 0, 1);
    if (before < .45 && k.aware >= .45) { this.say('c-who', k.at); k.seen.copy(player.eye); }
    if (before > .12 && k.aware <= .12 && Math.random() < .5) this.say('c-nothing', k.at);
    if (k.aware >= 1) { k.seen.copy(player.eye); this.alarm(k); }
  }

  update(dt: number, active: boolean): void {
    this.spoke -= dt; this.hitGap -= dt;
    const { player, physics, camera } = this.g;
    let planner = true;
    for (const k of this.men) {
      const look = k.look, root = look.root;
      if (k.state === 'dead') {
        k.gone += dt;
        const near = camera.position.distanceToSquared(k.at) < 4900; look.show(near);
        if (near && k.gone < 5) look.fall(dt, k.fallClip);
        continue;
      }
      const eye = k.eye(new T.Vector3()), dist = eye.distanceTo(player.eye);
      const sees = active && dist < 95 && physics.sight(eye, player.eye);
      if (sees && k.state === 'fight') { k.seen.copy(player.eye); k.lost = 0; } else k.lost += dt;
      k.flinch = Math.max(0, k.flinch - dt); k.timer -= dt;
      let clip: ClipName = 'idle', rate = 1, target: T.Vector3 | null = null, speed = 0, face = k.yaw;
      // One route is worked out at a time, a little every frame
      if (k.plan && planner) { planner = false; for (let i = 0; i < 3 && k.plan; i++) { const r = k.plan.next(); if (r.done) { k.path = r.value; k.plan = undefined; } } }
      const follow = (pace: number) => {
        const next = k.path[0]; if (!next) return;
        const dx = next.x - k.at.x, dz = next.z - k.at.z, l = Math.hypot(dx, dz);
        face = Math.atan2(dx, dz); speed = pace * (k.flinch > 0 ? .4 : 1);
        const step = Math.min(l, speed * dt); if (l > .001) { k.at.x += dx / l * step; k.at.z += dz / l * step; }
        if (l - step < .3) k.path.shift();
      };
      if (k.state === 'calm') {
        if (active) this.notice(k, dt, dist, sees);
        if (k.state === 'calm') {
          if (k.aware > .45) { face = Math.atan2(k.seen.x - k.at.x, k.seen.z - k.at.z); clip = 'idle'; if (k.aware > .75) { target = k.aimAt.lerp(k.seen, 1); clip = 'aim'; } k.path = []; }
          else if (k.path.length) { follow(1.45); clip = 'walk'; }
          else if (k.beat.length && !k.plan && k.timer <= 0) { if (k.phase === 'move') { k.phase = 'wait'; k.timer = 2.5 + Math.random() * 4; k.leg++; } else { k.phase = 'move'; const p = k.beat[k.leg % k.beat.length]; k.plan = this.trails.route(k.at, p, 1.1); } }
        }
      } else if (k.state === 'flee') {
        if (k.path.length) { follow(4.6); clip = 'sprint'; } else if (!k.plan) { look.show(false); k.torch.visible = false; k.gone += dt; }
      } else {
        const windows = this.fight.suppress(), cannot = !sees && k.lost > .6;
        if (k.phase === 'wait') {
          target = k.aimAt.lerp(k.seen, 1 - Math.exp(-dt * 7)); clip = k.cycles % 2 ? 'lowAim' : 'aim'; face = Math.atan2(k.seen.x - k.at.x, k.seen.z - k.at.z);
          if (k.timer <= 0) this.pickCover(k);
        } else if (k.phase === 'move') {
          if (k.path.length) { follow(4.05); clip = 'run'; }
          if ((!k.path.length && !k.plan) || k.timer <= 0) { k.phase = 'hide'; k.path = []; k.plan = undefined; k.timer = .35 + Math.random() * .8; if (Math.random() < .25) this.say('c-side', k.at); }
        } else if (k.phase === 'hide') {
          clip = 'low'; face = Math.atan2(k.seen.x - k.at.x, k.seen.z - k.at.z);
          if (k.timer <= 0) { k.phase = 'peek'; k.aimed = 0; k.shots = 0; k.timer = 3.4 + Math.random() * 1.6; k.side = -k.side; k.walked = 0; }
        } else {
          // Step out from behind the trunk until there is a clear line
          const goal = sees ? player.eye : windows.length ? windows[(this.men.indexOf(k) + k.cycles) % windows.length] : k.seen;
          face = Math.atan2(goal.x - k.at.x, goal.z - k.at.z);
          const open = sees || (!!windows.length && physics.sight(eye, goal));
          if (!open && k.walked < 1.1) {
            const step = dt * 1.35 * k.side; k.walked += Math.abs(step);
            const x = k.at.x + Math.cos(face) * step, z = k.at.z - Math.sin(face) * step;
            if (physics.rangerClear(x, height(x, z), z)) { k.at.x = x; k.at.z = z; } else k.walked = 9;
            clip = k.side > 0 ? 'left' : 'right'; rate = .8;
          } else clip = k.cycles % 3 === 2 ? 'lowAim' : 'aim';
          k.aimAt.lerp(sees ? v.copy(player.eye).setY(player.eye.y - .28) : goal, 1 - Math.exp(-dt * 9)); target = k.aimAt;
          if (open && k.flinch <= 0) k.aimed += dt; else k.aimed = Math.max(0, k.aimed - dt);
          const need = k.shots ? (k.heavy ? .85 : 1.35) : .75;
          if (k.aimed > need && active && look.aim > .9) { k.aimed = 0; this.shoot(k, k.aimAt, !sees); }
          if (k.shots >= (k.heavy ? 4 : 3) || k.timer <= 0) {
            k.stale = k.shots ? 0 : k.stale + 1; k.cycles++; k.phase = 'hide'; k.timer = 1.2 + Math.random() * 1.5; k.shots = 0;
            if (Math.random() < .22) this.say('c-load', k.at);
            if (cannot || k.cycles % 2 === 0) this.pickCover(k);
          }
        }
      }
      for (const o of this.men) if (o !== k && o.alive) { const dx = k.at.x - o.at.x, dz = k.at.z - o.at.z, l = Math.hypot(dx, dz); if (l < .75 && l > .01) { k.at.x += dx / l * dt * .8; k.at.z += dz / l * dt * .8; } }
      k.at.y += (height(k.at.x, k.at.z) - k.at.y) * Math.min(1, dt * 14);
      k.yaw += wrap(face - k.yaw) * (1 - Math.exp(-dt * (k.state === 'calm' ? 5 : 9)));
      k.low = clip === 'low' || clip === 'lowAim'; k.speed = speed;
      root.position.copy(k.at); root.rotation.y = k.yaw;
      const far = camera.position.distanceToSquared(k.at);
      if (k.state !== 'flee' || k.path.length || k.plan) look.show(far < 130 * 130);
      if (!root.visible) continue;
      if (speed) rate = speed / ({ walk: 1.66, run: 4.15, sprint: 6.22 } as Record<string, number>)[clip];
      look.pose(dt, clip, rate, target);
      if (k.torch.visible) {
        const g = look.gun.root; k.torch.position.copy(look.gun.muzzle.getWorldPosition(v)); k.torch.quaternion.copy(g.quaternion);
        const lens = k.torch.getObjectByName('lens')!; lens.quaternion.copy(q.copy(k.torch.quaternion).invert()).multiply(camera.quaternion);
        const toward = d.set(0, 0, -1).applyQuaternion(g.quaternion).dot(w.subVectors(camera.position, k.torch.position).normalize());
        lens.scale.setScalar(.35 + Math.max(0, toward) ** 3 * 2.4);
      }
    }
  }
}

/** Rocketbox materials: matte cloth, and cut-out hair instead of blended hair. */
export function dress(scene: T.Object3D): void {
  scene.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    o.castShadow = o.receiveShadow = true;
    const s = o.material as T.MeshStandardMaterial, n = new T.MeshStandardNodeMaterial();
    n.name = s.name; n.map = s.map; n.normalMap = s.normalMap; n.normalScale.copy(s.normalScale); n.color.copy(s.color); n.roughness = /head/.test(s.name) ? .62 : .84; n.metalness = 0; n.side = s.side;
    if (s.transparent || s.alphaTest || /opacity/.test(s.name)) { n.alphaTest = .42; n.side = T.DoubleSide; }
    o.material = n;
  });
}
