import * as T from 'three/webgpu';
import { Gun } from './rifle';
import type { Effects } from './effects';
import type { Crew, Man } from './crew';
import type { World } from './game';

const ZERO = { x: 0, y: 0, z: 0 };
const ease = (t: number) => t * t * (3 - 2 * t);
const span = (t: number, a: number, b: number) => ease(T.MathUtils.clamp((t - a) / (b - a), 0, 1));

/** What the arms need to know about the rifle this frame. */
export interface Held {
  gun: Gun;
  /** 0 on the back, 1 in both hands. */
  raise: number;
  /** 0 across the body, 1 at the eye. */
  aim: number;
  kick: number;
  /** The firing hand: 0 on the wrist of the stock, 1 on the bolt handle. */
  hand: number;
  /** Reloading: 0 not, otherwise how far through one clip. */
  load: number;
  run: number;
  target: T.Vector3;
  camera: T.Camera;
}

/** The old service rifle Dev hands over: ten rounds, one at a time, loaded with clips of five. */
export class Weapon implements Held {
  readonly gun = new Gun('service');
  readonly target = new T.Vector3();
  owned = false;
  up = false;
  rounds = 10;
  spare = 30;
  raise = 0;
  aim = 0;
  kick = 0;
  hand = 0;
  load = 0;
  run = 0;
  /** Counts for the ending and for tests. */
  fired = 0;
  hits = 0;
  zoom = 1;
  private bolt = 9;
  private loading = -1;
  private hot = 0;
  private sprung = new T.Vector2();
  private readonly clip = new T.Group();
  onHit: (man: Man, dead: boolean, part: string) => void = () => undefined;
  onFire: () => void = () => undefined;
  onPane: (id: number, from: T.Vector3) => void = () => undefined;

  constructor(private readonly w: World, private readonly effects: Effects, private readonly crew: Crew) {
    w.scene.add(this.gun.root); this.gun.root.visible = false;
    const brass = new T.MeshStandardNodeMaterial({ color: 0xb48a42, roughness: .35, metalness: .85 }), round = new T.CylinderGeometry(.0045, .0055, .07, 8);
    for (let i = 0; i < 5; i++) { const m = new T.Mesh(round, brass); m.rotation.x = -Math.PI / 2; m.position.set(0, i * .012 - .024, 0); this.clip.add(m); }
    this.clip.position.set(.004, .085, -.1); this.clip.visible = false; this.gun.root.add(this.clip);
  }
  get camera() { return this.w.camera; }
  get busy() { return this.loading >= 0 || this.bolt < .98; }
  get armed() { return this.owned && (this.up || this.raise > .02); }
  /** Steady, ready to fire and pointed by the eye. */
  get sighted() { return this.aim > .85; }

  reset(): void { this.owned = this.up = false; this.rounds = 10; this.spare = 30; this.raise = this.aim = this.kick = this.hand = this.load = this.run = this.hot = 0; this.bolt = 9; this.loading = -1; this.fired = this.hits = 0; this.sprung.set(0, 0); this.gun.root.visible = false; this.clip.visible = false; this.zoom = 1; }
  give(rounds = 10, spare = 30): void { this.owned = true; this.rounds = rounds; this.spare = spare; }
  stow(): void { this.up = false; this.loading = -1; }

  private reload(): void {
    if (this.loading >= 0 || this.rounds >= 10 || this.spare <= 0 || this.bolt < .98) return;
    this.loading = 0; this.w.sound.play('boltOpen');
  }

  private shoot(): void {
    const { player, physics, sound, camera } = this.w;
    if (this.rounds <= 0) { sound.play('dry'); this.bolt = .7; if (this.spare > 0) this.reload(); else this.w.ui.caption(null, 'Empty. Search the men who fell for rounds.', 3, true); return; }
    this.rounds--; this.fired++; this.bolt = 0; this.kick = 1; this.hot = 1.3;
    const moving = Math.min(1, player.speed / 4), spread = (this.sighted ? .0012 + moving * .009 : .017 + moving * .022) * (player.crouched ? .7 : 1) + (player.grounded ? 0 : .03);
    const dir = camera.getWorldDirection(new T.Vector3()), a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * spread;
    const right = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), up = new T.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
    // The view decides what is aimed at. In third person the ray starts level with the shooter, not behind them.
    const from = camera.position.clone().addScaledVector(dir, Math.max(0, player.eye.clone().sub(camera.position).dot(dir)) + (player.third ? .35 : 0));
    let wall = physics.shot(from, dir, 220), hit = this.crew.ray(from, dir, wall.t);
    let start = from, way = dir;
    const muzzle = this.gun.muzzle.getWorldPosition(new T.Vector3());
    if (player.third) { // what the barrel meets first counts, so cover works both ways
      const goal = from.clone().addScaledVector(dir, hit ? hit.t : wall.t), along = goal.clone().sub(player.eye).normalize(), far = goal.distanceTo(player.eye);
      const block = physics.shot(player.eye, along, far);
      if (block.t < far - .6) { wall = block; start = player.eye.clone(); way = along; hit = this.crew.ray(start, way, wall.t); }
    }
    for (const id of wall.panes) this.onPane(id, start);
    const end = start.clone().addScaledVector(way, hit ? hit.t : wall.t);
    this.effects.muzzle(muzzle, way, false, !player.third); this.effects.tracer(muzzle, end); sound.play('shot');
    if (hit) {
      this.hits++; this.effects.blood(end, way); sound.play('impact', end);
      const dead = this.crew.wound(hit.man, hit.part === 'head' ? 400 : hit.part === 'body' ? 105 : 52, hit.part, way);
      this.onHit(hit.man, dead, hit.part);
    } else if (wall.normal) { this.effects.impact(end, wall.normal); sound.play('impact', end); }
    // Recoil lifts the view, and part of it settles back
    const steady = player.crouched ? .75 : 1, calm = this.w.calm ? .4 : 1;
    player.pitch = Math.min(1.5, player.pitch + .013 * steady * calm); this.sprung.set((Math.random() - .5) * .012, .03 * steady * calm);
    this.crew.hear(player.eye, 150); this.onFire();
  }

  /** `free` is false while something else holds the hands, such as a repair or a conversation. */
  update(dt: number, free: boolean): void {
    const { player, input, sound, camera, physics, settings } = this.w;
    const able = this.owned && free && !player.swimming && !player.traversal?.handsBusy;
    if (able && input.took('Digit4')) { this.up = !this.up; sound.play(this.up ? 'boltClose' : 'pickup'); this.loading = -1; }
    if (able && !this.up && (input.pressed.has('Mouse0') || input.pressed.has('Mouse2'))) { this.up = true; sound.play('boltClose'); input.pressed.delete('Mouse0'); }
    if (!able && this.owned && (player.swimming || !free)) this.loading = -1;
    const out = able && this.up, before = this.bolt;
    this.raise = T.MathUtils.clamp(this.raise + (out ? dt / .38 : -dt / .3), 0, 1);
    this.bolt += dt; this.hot = Math.max(0, this.hot - dt); this.kick *= Math.exp(-dt * 11);
    const ready = out && this.raise > .96, aiming = ready && input.has('Mouse2') && this.loading < 0;
    player.steady = aiming || (ready && this.hot > 0); player.armed = out;
    this.aim += ((aiming ? 1 : player.third && this.hot > 0 && ready ? 1 : 0) - this.aim) * (1 - Math.exp(-dt * (aiming ? 12 : 9)));
    this.run += ((player.sprinting && player.speed > 2.6 && !aiming && this.hot <= 0 ? 1 : 0) - this.run) * (1 - Math.exp(-dt * 8));
    if (ready) {
      if (input.took('KeyR')) this.reload();
      if (input.took('Mouse0')) {
        if (this.loading >= 0) { if (this.rounds > 0) { this.loading = -1; this.bolt = .55; } } else if (this.bolt > .98) this.shoot();
        else if (this.bolt > .7) this.queued = .3; // pressed a moment early
      } else if ((this.queued -= dt) > 0 && this.bolt > .98 && this.loading < 0) { this.queued = 0; this.shoot(); }
    }
    input.pressed.delete('Mouse0'); input.pressed.delete('Mouse2');
    // Bolt: the hand leaves the stock, lifts and draws the handle, pushes it home, and returns
    const t = this.bolt;
    let open = t < 1 ? span(t, .26, .5) * (1 - span(t, .54, .76)) : 0; this.hand = t < 1 ? span(t, .12, .26) * (1 - span(t, .78, .97)) : 0;
    if (this.raise > .5 && before < .3 && t >= .3) sound.play('boltOpen');
    if (before < .43 && t >= .43 && this.fired) { const right = new T.Vector3(1, 0, 0).applyQuaternion(this.gun.root.quaternion); this.effects.casing(this.gun.root.localToWorld(this.gun.eject.clone()), right); }
    if (this.raise > .5 && before < .6 && t >= .6) sound.play('boltClose');
    if (this.loading >= 0) {
      const was = this.loading, u = this.loading = this.loading + dt / 1.75;
      this.load = Math.min(1, u); open = span(u, .06, .16) * (1 - span(u, .82, .92)); this.hand = span(u, 0, .06) * (1 - span(u, .93, 1));
      if (was < .52 && u >= .52) for (let i = 0; i < 1; i++) sound.play('round');
      if (was < .6 && u >= .6) { const n = Math.min(5, 10 - this.rounds, this.spare); this.rounds += n; this.spare -= n; sound.play('round'); }
      if (was < .82 && u >= .82) { if (this.rounds <= 5 && this.spare > 0) this.loading = .2; else sound.play('boltClose'); }
      this.clip.visible = this.loading > .3 && this.loading < .6; this.clip.position.y = .085 - .05 * span(this.loading, .46, .58);
      if (this.loading >= 1) this.loading = -1;
    } else { this.load = 0; this.clip.visible = false; }
    this.gun.cycle(open);
    // The view climbs with a shot and settles
    const lift = this.sprung.y * (1 - Math.exp(-dt * 14)); this.sprung.y -= lift; player.pitch = Math.min(1.5, player.pitch + lift);
    const drift = this.sprung.x * (1 - Math.exp(-dt * 14)); this.sprung.x -= drift; player.yaw += drift;
    player.aiming = this.aim * Number(aiming || this.aim > .3);
    this.zoom = T.MathUtils.lerp(1, player.third ? 1.28 : 1.42, ease(T.MathUtils.clamp(aiming ? this.aim : this.aim * Number(input.has('Mouse2')), 0, 1)));
    // Where the barrel should point
    const dir = camera.getWorldDirection(new T.Vector3());
    const start = camera.position.clone().addScaledVector(dir, Math.max(0, player.eye.clone().sub(camera.position).dot(dir)) + .4);
    this.target.copy(start).addScaledVector(dir, Math.max(4, player.third && this.raise > .1 ? physics.shot(start, dir, 60).t : 60));
    void settings; void ZERO;
  }
  private queued = 0;
}
