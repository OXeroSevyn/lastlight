import * as T from 'three/webgpu';
import { U } from '../gfx/world-uniforms';
import { clamp, smooth } from '../world/noise';
import { height, RELAY_A, RELAY_B, RELAY_C, SHAFT, SHED } from '../world/layout';
import type { ChapterSet } from '../world/chapter';
import type { City } from '../world/city';
import type { TreeBody } from '../world/vegetation';
import type { Mark } from '../ui/survey';
import { CombatHud } from '../ui/combat';
import { Crew, type Kind, type Man } from './crew';
import { Drive } from './drive';
import { Effects } from './effects';
import { loadPeople, type Person } from './people';
import { Trails } from './patrol';
import { Weapon } from './weapon';
import type { Game, Use, World } from './game';
import voices from './voices.json';

type VoiceId = keyof typeof voices;
export const STAGES = ['search', 'home', 'siege', 'dawn', 'shaft', 'key', 'drive', 'street', 'room', 'done'] as const;
export type Stage = (typeof STAGES)[number];
export interface StorySave { stage: Stage; wave: number; seen: string[]; gun: [number, number, number] }
type Step = VoiceId | number | (() => void);
const v = new T.Vector3();
const flat = (a: { x: number; z: number }, x: number, z: number) => Math.hypot(a.x - x, a.z - z);

/** Chapter 1: what happens, in what order, and everything that shoots. */
export class Story {
  readonly effects: Effects;
  readonly crew: Crew;
  readonly weapon: Weapon;
  readonly hud: CombatHud;
  private readonly drive: Drive;
  private people!: { seller: Person; follower: Person; walkers: Person[] };
  stage: Stage = 'search';
  wave = 0;
  health = 1;
  /** 0 when the lights are out. */
  power = 1;
  readonly seen = new Set<string>();
  private steps: Step[] = [];
  private wait = 0;
  private rest = 0;
  private grace = 0;
  private clock = 0;
  private fight = '';
  private between = 0;
  private fire = 0;
  private burning = 0;
  private burner: Man | null = null;
  private devHit = false;
  private devShot = 3;
  private black = 0;
  private blackTo = 0;
  private readonly broken = new Set<number>();
  private readonly body = new T.Vector3(0, -50, 0);
  private readonly target = new T.Vector3(0, -50, 0);
  private readonly bodyMan: { man: Man | null } = { man: null };
  private readonly ammo = new T.Group();
  private readonly lights: T.PointLight[] = [];
  private readonly curtain = document.createElement('div');
  private hiddenThings: T.Object3D[] = [];
  private stopVoice: () => void = () => undefined;
  private ring = 0;
  private street = { train: 9, horn: 4, puff: 0, shutter: 0 };
  private doorTurn = 0;
  /** How far the photograph has been turned over. */
  private taken = 0;
  private lit = 0;
  cut = false;
  /** Set by the page: gives the mouse back during the ride, and takes it again after it. */
  onRide: (on: boolean) => void = () => undefined;
  readonly uses: Use[];

  constructor(private readonly w: World, private readonly g: Game, trees: TreeBody[], readonly set: ChapterSet, readonly city: City) {
    this.effects = new Effects(w.scene, height);
    this.hud = new CombatHud(w.calm);
    this.crew = new Crew(w, new Trails(w), trees, {
      hurt: (n, from) => this.hurt(n, from), pane: (id, from) => this.shatter(id, from), bark: (id, at) => this.bark(id as VoiceId, at),
      hidden: () => g.inside(), suppress: () => (g.inside() ? w.cabin.windows.map((k) => k.at) : []),
    });
    this.crew.effects = this.effects;
    this.weapon = new Weapon(w, this.effects, this.crew);
    this.weapon.onHit = (_, dead) => this.hud.landed(dead);
    this.weapon.onPane = (id, from) => this.shatter(id, from);
    this.crew.onKill = (man) => { if (man === this.burner) this.burner = null; };
    this.drive = new Drive(w.scene);
    for (let i = 0; i < 4; i++) { const l = new T.PointLight(0xffb060, 0, 14, 1.9); l.visible = false; w.scene.add(l); this.lights.push(l); }
    const F = w.cabin.floor, box = new T.Mesh(new T.BoxGeometry(.2, .1, .13), new T.MeshStandardNodeMaterial({ color: 0x6c6a45, roughness: .8 })), lid = new T.Mesh(new T.BoxGeometry(.205, .02, .135), new T.MeshStandardNodeMaterial({ color: 0x55532f, roughness: .8 }));
    lid.position.set(0, .06, -.05); lid.rotation.x = -.7; this.ammo.add(box, lid); this.ammo.position.set(-2.3, F + .79, .52); this.ammo.rotation.y = .4; this.ammo.visible = false; w.scene.add(this.ammo);
    this.curtain.className = 'black'; document.body.append(this.curtain);
    this.uses = this.makeUses();
  }

  async load(): Promise<void> {
    const [people] = await Promise.all([loadPeople(this.w.scene), this.crew.load(), this.w.sound.lines(Object.keys(voices))]);
    this.people = people;
    this.g.hands.held = this.weapon; this.w.lantern = () => this.g.hands.lantern;
  }

  // ---------------------------------------------------------------- voices and timing

  private say(id: VoiceId, at?: T.Vector3, level = 1): number {
    const line = voices[id]; this.stopVoice(); this.stopVoice = this.w.sound.speak(id, at, level);
    this.w.ui.caption(line.who, line.text, line.dur, true); return line.dur + .45;
  }
  private bark(id: VoiceId, at: T.Vector3): void {
    this.w.sound.speak(id, at, .95);
    if (!this.steps.length && this.wait <= 0 && at.distanceTo(this.w.player.eye) < 60) this.w.ui.caption(voices[id].who, voices[id].text, voices[id].dur, true);
  }
  /** Lines, pauses in seconds and actions, one after another. */
  private then(...steps: Step[]): void { this.steps.push(...steps); }
  private runSteps(dt: number): void {
    if ((this.wait -= dt) > 0) return;
    this.wait = 0;
    while (this.steps.length && this.wait <= 0) {
      const s = this.steps.shift()!;
      if (typeof s === 'number') this.wait = s; else if (typeof s === 'function') s();
      else this.wait = this.say(s, this.voiceAt(s), s.startsWith('m-cassette') ? .8 : 1);
    }
  }
  private voiceAt(id: string): T.Vector3 | undefined {
    if (id.startsWith('d-')) return this.g.ranger.at; if (id.startsWith('t-')) return this.city.seller.clone().setY(this.city.seller.y + 1.6);
    if (id === 'r-come') { const r = this.crew.men.find((k) => k.kind === 'rana'); return r ? r.at.clone().setY(r.at.y + 1.6) : undefined; }
    return undefined;
  }
  private once(id: string, ...steps: Step[]): boolean { if (this.seen.has(id)) return false; this.seen.add(id); this.then(...steps); return true; }
  private note(text: string, seconds = 5): void { this.w.ui.caption(null, text, seconds, true); }
  /** Goes to black, does something unseen, and comes back. */
  private fade(run: () => void, hold = .7): void { this.blackTo = 1; this.then(1.1, () => { run(); }, hold, () => { this.blackTo = 0; }); }

  // ---------------------------------------------------------------- state

  get urban(): boolean { return this.stage === 'street' || this.stage === 'room' || this.stage === 'done'; }
  get danger(): boolean { return this.crew.alerted; }
  storm(): number | null {
    switch (this.stage) { case 'home': return .9; case 'siege': return .95; case 'dawn': case 'shaft': return .1; case 'key': return .06; case 'street': case 'room': case 'done': return .3; default: return null; }
  }
  /** Relays come back in the order the story needs. */
  gate(k: 'A' | 'B' | 'C'): boolean {
    const r = this.g.relay;
    if (k === 'A') return true;
    if (k === 'B') return r.A === 2 && this.seen.has('rifle') && !this.crew.alerted;
    return r.B === 2 && !this.crew.alerted;
  }
  why(k: 'B' | 'C'): string {
    if (this.crew.alerted) return 'Not while they are shooting.';
    if (k === 'C') return 'Relay B has to carry the signal first.';
    return this.g.relay.A < 2 ? 'No use yet. Relay A has to be on the air first.' : 'Dev is waiting at the bridge. Talk to him first.';
  }
  recorded(k: 'A' | 'B' | 'C'): void {
    this.stopVoice(); this.steps = []; this.wait = 0; const id = ('m-' + k.toLowerCase()) as VoiceId;
    this.stopVoice = this.w.sound.speak(id); this.wait = voices[id].dur + .4;
  }
  /** What to do next, when it is not simply the next relay. */
  goal(): Mark | null {
    const { g, set: s, city: c, w } = this, at = (p: T.Vector3, name: string, task: string, tag = 'Search'): Mark => ({ x: p.x, z: p.z, at: p, name, task, key: null, tag });
    switch (this.stage) {
      case 'search': {
        if (this.crew.alerted) return null;
        if (g.relay.A === 2 && g.relay.B < 2 && g.items.can !== 'world' && !this.seen.has('rifle')) return at(g.ranger.at, 'Dev', 'Meet Dev at the bridge', 'Relay B');
        if (g.done === 3) return { x: w.player.feet.x, z: w.player.feet.z, name: 'Receiver', task: 'Press R and record the last signal', key: null, tag: 'Radio' };
        return null;
      }
      case 'home': return this.seen.has('cross') ? at(w.cabin.radio, 'Station radio', 'Call Mira', 'Radio') : at(w.cabin.map, 'Station map', 'Draw the three lines', 'Bearings');
      case 'siege': return this.fire > 0 ? at(s.porch.at, 'Porch', 'Put out the fire', 'Hold the station') : this.wave === 3 && this.devHit ? { x: 1.2, z: 7, name: 'Outside', task: 'Draw them off', key: null, tag: 'Hold the station' } : at(w.cabin.radio, 'Station', ['Hide', 'Hold the front', 'Watch both sides', 'Hold on'][this.wave], 'Hold the station');
      case 'dawn': return at(s.handset.position, 'Rana’s radio', 'Pick it up', 'First light');
      case 'shaft': return !this.seen.has('warm') ? at(s.shaft.lantern, 'North shaft', 'Find Mira', 'North shaft') : !this.seen.has('lines') ? at(s.shaft.lines, 'North shaft', 'Look at the wall', 'North shaft') : at(s.shaft.tracks, 'North shaft', 'Follow the tracks out', 'North shaft');
      case 'key': return at(g.ranger.at, 'Dev', 'Talk to Dev', 'Station');
      case 'street': return !this.seen.has('tea') ? at(c.tea, 'Tea stall', 'Ask about Mira', 'Siliguri') : !this.seen.has('lock') ? at(this.w.player.feet.y > c.room.y - .4 ? c.lock : c.stair, 'Mira’s room', 'Go up the stair', 'Siliguri') : at(c.photo, 'Mira’s room', 'Go in', 'Siliguri');
      case 'room': return this.seen.has('ring') ? at(c.phone, 'Telephone', 'Answer it', 'Mira’s room') : at(c.photo, 'Mira’s room', 'Search the room', 'Mira’s room');
      default: return null;
    }
  }
  save(): StorySave { return { stage: this.stage === 'drive' ? 'key' : this.stage, wave: this.wave, seen: [...this.seen], gun: [Number(this.weapon.owned), this.weapon.rounds, this.weapon.spare] }; }

  reset(): void {
    this.away(false); this.drive.group.visible = false; this.cut = false; this.stopVoice(); this.steps = []; this.wait = 0;
    this.stage = 'search'; this.wave = 0; this.health = 1; this.power = 1; this.seen.clear(); this.rest = this.grace = this.clock = this.between = this.fire = this.burning = this.ring = this.lit = this.doorTurn = this.taken = 0;
    this.fight = ''; this.burner = null; this.devHit = false; this.black = this.blackTo = 0; this.crew.clear(); this.weapon.reset(); this.effects.clear(); this.hud.reset(); this.mend();
    const s = this.set; s.handset.visible = false; s.porch.scorch.visible = false; for (const f of s.porch.flames) f.mesh.visible = false;
    this.ammo.visible = false; this.city.picture.position.y = this.city.room.y + 1.5; this.city.picture.rotation.set(0, 0, 0); this.city.cassette.visible = true; this.w.physics.paneSolid(this.city.doorBody, true); this.city.car.lens.emissiveIntensity = 0; this.city.car.glow.visible = false;
    this.g.ranger.guard(null); this.g.ranger.post(null); this.lightsOn(true);
    for (const p of [this.people?.seller, this.people?.follower, ...(this.people?.walkers ?? [])]) if (p) p.root.visible = false;
  }
  private lightsOn(on: boolean): void { this.power = Number(on); for (const o of this.w.cabin.lampParts) o.visible = on; }
  private mend(): void { this.broken.clear(); this.w.cabin.windows.forEach((k) => { k.pane.visible = true; this.w.physics.paneSolid(k.body, true); }); }

  /** Puts the world back the way it was at a saved point, and says where the player stands. */
  resume(d: StorySave | undefined): void {
    const { g, w } = this;
    if (!d) { // a run saved before this chapter existed
      if (g.relay.B > 0 || g.items.can === 'used') { for (const k of ['open', 'rifle', 'f1', 'photo']) this.seen.add(k); this.weapon.give(10, 30); }
      if (g.relay.C > 0) this.seen.add('f2'); if (g.relay.C === 2) this.seen.add('f2b');
      return;
    }
    this.stage = d.stage; for (const k of d.seen) this.seen.add(k);
    if (d.gun[0]) this.weapon.give(clamp(d.gun[1], 0, 10), Math.max(d.gun[2], 15));
    const stand = (x: number, z: number, yaw: number) => w.player.place(x, height(x, z) + .05, z, yaw);
    if (this.stage === 'search') {
      const r = g.relay;
      if (this.seen.has('rifle') && !this.seen.has('f1')) { this.postDev('bridge'); stand(-37, -5, 1.2); this.weapon.up = true; }
      else if (r.B === 2 && g.items.coil !== 'world' && !this.seen.has('f2')) stand(24, -85, -1.5);
      else if (this.seen.has('f2') && r.C < 2) stand(72, -72, -.8);
    } else if (this.stage === 'home') this.postDev('cabin');
    else if (this.stage === 'siege') { this.lightsOn(false); this.postDev('window'); this.weapon.up = true; this.startWave(Math.max(1, d.wave)); }
    else if (this.stage === 'dawn' || this.stage === 'shaft') { this.dawn(); if (this.stage !== d.stage) this.stage = d.stage; if (d.stage === 'shaft') { this.set.handset.visible = false; stand(SHAFT.x + 1, SHAFT.z + 9, 0); } }
    else if (this.stage === 'key') this.atJeep();
    else if (this.stage === 'street' || this.stage === 'room') { this.arrive(); if (this.seen.has('lock')) { this.stage = 'room'; this.doorTurn = 1; w.physics.paneSolid(this.city.doorBody, false); w.player.place(this.city.room.x1 + .6, this.city.room.y + .05, this.city.lock.z, 1.5); } }
  }

  /** Dev waits somewhere instead of walking his round. */
  private postDev(where: 'bridge' | 'cabin' | 'window' | 'jeep' | null): void {
    const F = this.w.cabin.floor, r = this.g.ranger; r.guard(null);
    if (!where) r.post(null);
    else if (where === 'bridge') r.post(v.set(-54.5, height(-54.5, -10.5), -10.5).clone(), 1.2);
    else if (where === 'cabin') r.post(new T.Vector3(1.5, F, .7), -2.2);
    else if (where === 'window') { r.post(new T.Vector3(.6, F, -1.5), Math.PI); r.guard(this.devHit ? 'low' : 'aim'); }
    else r.post(this.set.jeep.dev.clone(), 2.5 + 1.9);
  }

  // ---------------------------------------------------------------- damage

  private hurt(amount: number, from: T.Vector3): void {
    if (this.g.mode !== 'play' || this.grace > 0 || this.g.ranger.talking || this.blackTo) return;
    this.health -= amount; this.rest = 4.2; this.hud.hurt(from, this.w.player.eye); this.w.sound.play('hurt');
    if (!this.w.calm) this.w.player.pitch = clamp(this.w.player.pitch + (Math.random() - .3) * .05, -1.5, 1.5);
    if (this.health <= 0) { this.health = 0; this.g.fall(); }
  }
  private shatter(id: number, from: T.Vector3): void {
    if (this.broken.has(id)) return; const k = this.w.cabin.windows[id]; if (!k) return;
    this.broken.add(id); k.pane.visible = false; this.w.physics.paneSolid(k.body, false);
    const push = v.subVectors(k.at, from).dot(k.out) > 0 ? 1 : -1; this.effects.shatter(k.at, k.out, k.w, k.h, push, this.w.cabin.floor); this.w.sound.play('glass', k.at);
  }
  /** How much warmth the cabin loses through broken glass and an open porch fire. */
  get draught(): number { return this.broken.size * .006; }

  // ---------------------------------------------------------------- fights

  private spawn(list: [Kind, number, number][], o: (i: number) => Parameters<Crew['spawn']>[3]): void { list.forEach(([k, x, z], i) => this.crew.spawn(k, x, z, o(i))); }
  private firstFight(): void {
    this.fight = 'f1'; this.late = 9; const { x, z } = RELAY_B;
    this.spawn([['a', x + 3, z + 3], ['c', x - 4, z + 2], ['b', x + 6, z - 5]], (i) => ({ calm: true, hp: 100, beat: [[[x + 4, z + 4], [x + 1, z + 5]], [[x - 4, z + 3], [x - 8, z + 8], [x - 2, z + 9]], [[x + 7, z - 5], [x + 12, z + 1], [x + 9, z + 7]]][i] as [number, number][] }));
  }
  /** More men come out of the trees once the shooting starts. */
  private late = 0;
  private alone = 0;
  private get burnerBusy(): boolean { return this.stage === 'siege' && !!this.burner?.alive && !this.seen.has('fire'); }
  private ridgeFight(): void {
    this.fight = 'f2'; const { x, z } = RELAY_C;
    this.spawn([['a', x - 6, z + 5], ['b', x + 2, z + 7], ['c', x - 14, z + 1], ['a', x + 8, z - 4], ['b', x - 3, z - 7]], (i) => ({ calm: true, torch: true, beat: [[[x - 6, z + 5], [x - 13, z + 10], [x - 4, z + 12]], [[x + 2, z + 7], [x + 9, z + 9], [x + 1, z + 14]], [[x - 14, z + 1], [x - 21, z - 2], [x - 16, z + 8]], [[x + 8, z - 4], [x + 13, z + 3]], [[x - 3, z - 7], [x - 11, z - 6], [x + 4, z - 9]]][i] as [number, number][] }));
  }
  private startWave(n: number): void {
    this.wave = n; this.fight = 's' + n; this.between = 0; this.grace = 2.5; this.weapon.spare = Math.max(this.weapon.spare, 20);
    if (n === 1) this.spawn([['a', -12, 24], ['b', 2, 28], ['c', 14, 22], ['a', -24, 12], ['b', 24, 14]], () => ({ torch: true }));
    else if (n === 2) {
      this.then('d-back'); this.spawn([['a', -9, 25], ['b', 13, 24], ['c', -5, -21], ['a', 6, -24], ['b', 1, -30], ['c', -18, -17]], (i) => ({ torch: i !== 1 }));
      this.burner = this.crew.spawn('c', 20, 21, { torch: false, burn: true, hp: 120 });
    } else {
      this.then(1.5, 'r-come'); this.spawn([['rana', 4, 31], ['a', -14, 26], ['b', 18, 25], ['c', -24, 9], ['a', 9, 30]], (i) => ({ torch: i > 2, hp: i === 0 ? 420 : 125, heavy: i < 3 }));
      this.then(9, () => { this.devHit = true; this.g.ranger.guard('low'); this.w.sound.play('hurt', this.g.ranger.at); }, 'd-hit', () => { this.w.ui.card('Get outside', 'Draw them off'); });
    }
    this.g.checkpoint(true);
  }
  private siege(dt: number): void {
    const { crew, w, set: s, g } = this;
    // The man with the petrol
    const b = this.burner;
    if (b?.alive) {
      if (this.clock > 7 && !b.dropped) { b.dropped = true; this.bark('c-burn', b.at.clone().setY(b.at.y + 1.6)); crew.go(b, 3, 8); }
      if (b.dropped && this.fire === 0 && !this.seen.has('fire') && flat(b.at, 1.2, 5) < 5.4) { this.seen.add('fire'); this.fire = .02; w.sound.play('ignite', s.porch.at); s.porch.scorch.visible = true; this.then('d-fire'); }
      else if (b.dropped && !this.seen.has('fire') && b.phase === 'hide') crew.go(b, 2, 7);
    }
    if (this.fire > 0) { this.fire = Math.min(1, this.fire + dt * .16); this.burning += dt; if (this.burning > 28 && g.inside()) { this.health -= dt * .035; this.rest = 1; if (this.health <= 0) { this.health = 0; g.fall(); } } }
    // Dev covers the back
    if (!this.devHit && (this.devShot -= dt) < 0) {
      const foe = crew.men.find((k) => k.state === 'fight' && k.at.z < -8 && Math.abs(k.at.x - .6) < (-1.5 - k.at.z) * .8 && k.at.distanceTo(g.ranger.root.position) < 42); this.devShot = foe ? 2.6 + Math.random() * 2.4 : .8;
      if (!foe) g.ranger.aimAt.set(.6, w.cabin.floor + 1.2, -14);
      if (foe) { const shooter = g.ranger.shooter!, from = shooter.gun.muzzle.getWorldPosition(new T.Vector3()), goal = foe.at.clone().setY(foe.at.y + 1.1), dir = goal.clone().sub(from).normalize(); g.ranger.aimAt.copy(goal); shooter.fired(); this.effects.muzzle(from, dir, false); this.effects.tracer(from, goal.clone().addScaledVector(dir, 6)); w.sound.play('shotFar', from); this.shatter(1, from); if (Math.random() < .3) crew.wound(foe, 60, 'body', dir); }
    }
    // Rana leaves when he is hurt or alone
    const boss = crew.men.find((k) => k.kind === 'rana' && k.state === 'fight'), others = crew.men.filter((k) => k.kind !== 'rana' && k.alive).length;
    if (boss && (boss.hp < 120 || others === 0)) { crew.flee(boss, boss.at.x > 0 ? 46 : -44, 62); this.seen.add('rana'); }
    if (crew.fighting === 0 && !this.steps.length) {
      this.between += dt;
      if (this.wave < 3 ? this.between > 6.5 : this.between > 3.5) { if (this.wave < 3) { this.clock = 0; this.startWave(this.wave + 1); } else { this.between = -99; this.fade(() => { this.dawn(); w.ui.card('First light', 'The storm is over'); g.checkpoint(true); }, 1.6); } }
    } else if (crew.fighting) this.between = Math.min(this.between, 0);
  }
  private dawn(): void {
    const { w, set: s, g } = this; this.stage = 'dawn'; this.fight = ''; this.crew.clear(); this.fire = this.burning = 0; this.devHit = true; this.lightsOn(false); this.health = 1; g.warmth = 1; g.weather(.1); U.wet.value = .7; U.rain.value = 0;
    this.weapon.stow(); g.hands.lantern = false; g.ranger.guard(null); this.postDev('jeep'); s.porch.scorch.visible = this.seen.has('fire');
    const x = 5.4, z = 12.6; s.handset.position.set(x, height(x, z) + .03, z); s.handset.rotation.y = .8; s.handset.visible = true; w.player.place(1.4, height(1.4, 7.4) + .05, 7.4, Math.PI * .95);
  }
  private atJeep(): void { const { w, set: s } = this, d = s.jeep.dev; this.stage = 'key'; this.postDev('jeep'); this.lightsOn(false); this.g.weather(.06); this.weapon.stow(); const x = d.x + 1.9, z = d.z - 2.6; w.player.place(x, height(x, z) + .05, z, Math.atan2(x - d.x, z - d.z)); this.g.checkpoint(true); }

  // ---------------------------------------------------------------- the city

  /** Hides the whole valley while the story is somewhere else. */
  private away(on: boolean): void {
    if (!on) { for (const o of this.hiddenThings) o.visible = true; this.hiddenThings = []; this.city.group.visible = false; for (const l of this.lights) l.visible = false; return; }
    if (this.hiddenThings.length) return;
    const keep = new Set<T.Object3D>([this.city.group, this.drive.group, this.w.camera, this.w.atmosphere.sky, this.w.atmosphere.sun as unknown as T.Object3D, this.effects.group, ...this.lights, ...this.g.own]);
    for (const o of this.w.scene.children) if (o.visible && !keep.has(o)) { o.visible = false; this.hiddenThings.push(o); }
  }
  private ride(): void {
    this.stage = 'drive'; this.cut = true; this.g.mode = 'intro'; this.blackTo = 0; this.black = 0; this.curtain.style.opacity = '0'; this.crew.clear(); this.weapon.reset(); this.away(true); this.g.hands.lantern = false; this.drive.start(); this.w.ui.prompt(null); this.w.ui.storyFade(1, 0); this.w.ui.show('intro'); this.onRide(true); this.w.sound.play('carStart');
  }
  skip(): boolean { if (!this.cut) return false; this.endRide(); return true; }
  private endRide(): void { this.drive.stop(this.w); this.cut = false; this.g.mode = 'play'; this.arrive(); this.onRide(false); this.g.checkpoint(true); }
  private arrive(): void {
    const { w, city: c, people: p } = this; this.stage = 'street'; this.away(true); c.group.visible = true; for (const l of this.lights) l.visible = true;
    this.lightsOn(true); this.g.weather(.3); U.rain.value = 0; U.wet.value = .8; this.g.warmth = 1; this.g.ranger.post(null); this.g.ranger.root.visible = false;
    w.player.place(c.start.x, c.start.y, c.start.z, c.start.yaw); w.input.pressed.clear();
    const X = 1000, Y = c.start.y; p.seller.put(c.seller.clone(), Math.PI / 2); p.seller.counter = 1.09;
    p.follower.put(new T.Vector3(X + 5.1, Y + .1, 25), Math.PI); p.follower.look = w.player.eye;
    p.walkers[0].put(new T.Vector3(X + 5.4, Y + .1, -12), 0); p.walkers[0].path = [new T.Vector3(X + 5.4, Y + .1, 38)];
    p.walkers[1].put(new T.Vector3(X - 5.4, Y + .1, 22), Math.PI); p.walkers[1].path = [new T.Vector3(X - 5.5, Y + .1, 10.5)]; p.walkers[1].pace = 1.05;
    p.walkers[2].put(new T.Vector3(X + 3.9, Y + .1, 15.3), Math.PI / 2 - .5);
    this.then(.8, () => { w.ui.card('Off Hill Cart Road', 'Siliguri'); });
  }
  private downtown(dt: number): void {
    const { city: c, w, people: p, street: s } = this, me = w.player.feet;
    for (const k of c.traffic) { k.z += dt * k.speed; const span = k.from - k.to, u = ((k.z % (span + 24)) + span + 24) % (span + 24), way = k.lane > 0 ? -1 : 1; const z = way < 0 ? k.from - u : k.to + u; const block = Math.abs(me.x - 1000 - k.lane) < 1.1 && (z - me.z) * -way > 0 && Math.abs(z - me.z) < 4.2; if (block) { k.z -= dt * k.speed; if (s.horn < 0) { s.horn = 3.5; w.sound.play(k.kind === 'toto' ? 'bell' : 'horn', k.group.position); } } k.group.position.set(1000 + k.lane, c.start.y + Math.sin(this.clock * 13 + k.lane) * .006, z); k.group.rotation.y = way < 0 ? 0 : Math.PI; k.group.visible = u < span; }
    if ((s.train -= dt) < 0) { s.train = 38; w.sound.play('train', { x: 940, y: 64, z: -60 }); }
    if ((s.horn -= dt) < -6) { s.horn = 5 + Math.random() * 6; w.sound.play(Math.random() < .5 ? 'bell' : 'horn', { x: 1000, y: 61, z: me.z + (Math.random() < .5 ? -26 : 26) }); }
    if ((s.puff -= dt) < 0) { s.puff = .16; for (const at of c.steam) this.effects.puff(at, 0xd8cfc0, .13, 1.9, { x: (Math.random() - .5) * .16, y: .42 + Math.random() * .2, z: (Math.random() - .5) * .16 }, .2, 3); }
    // Someone closes for the night as Arjun walks by
    if (!s.shutter && Math.abs(me.z - c.shutter.position.z) < 9) { s.shutter = .001; w.sound.play('shutter', c.shutter.position); }
    if (s.shutter && s.shutter < 1) s.shutter = Math.min(1, s.shutter + dt * .45); c.shutter.position.y = c.start.y + 1.5 + (1 - s.shutter) * 2.35;
    // The same man, twice
    const f = p.follower;
    if (this.seen.has('tea') && !this.seen.has('second') && me.z < 4) { this.seen.add('second'); f.put(new T.Vector3(1005.2, c.start.y + .1, me.z + 13), Math.PI); f.path = [new T.Vector3(1005.2, c.start.y + .1, me.z + 9.5)]; }
    if (!this.seen.has('tea') && me.z < 24 && !this.seen.has('first')) { this.seen.add('first'); f.path = [new T.Vector3(1005.2, c.start.y + .1, 17.8)]; }
    if (this.seen.has('second') && c.covered(w.player.eye)) f.root.visible = false;
    for (const o of p.walkers) if (!o.path.length && o !== p.walkers[2]) { const z = o.root.position.z; o.path = [new T.Vector3(o.root.position.x, c.start.y + .1, z > 10 ? z - 30 : z + 30)]; if (o === p.walkers[1]) o.path = []; }
    p.seller.look = me.distanceTo(p.seller.root.position) < 7 ? w.player.eye : null; for (const o of [p.seller, f, ...p.walkers]) o.update(dt);
    // The nearest few lamps are real lights
    const near = c.lamps.map((l) => ({ l, d: l.at.distanceToSquared(w.camera.position) + (c.inRoom(l.at) !== c.inRoom(w.player.eye) ? 260 : 0) })).sort((a, b) => a.d - b.d);
    this.lights.forEach((l, i) => { const k = near[i].l; l.position.copy(k.at); l.color.set(k.color); l.distance = k.reach; l.intensity = k.power * (1 - smooth(300, 900, near[i].d)); });
    this.taken += ((this.seen.has('picture') ? 1 : 0) - this.taken) * Math.min(1, dt * 2.2); c.picture.rotation.y = this.taken * Math.PI; c.picture.position.z = c.room.z0 + .05 + Math.sin(this.taken * Math.PI) * .22 + this.taken * .05;
    this.doorTurn += ((this.seen.has('lock') ? 1 : 0) - this.doorTurn) * Math.min(1, dt * 2.6); c.door.rotation.y = -this.doorTurn * 1.75;
    if (this.stage === 'street' && this.seen.has('lock') && c.inRoom(w.player.eye)) { this.stage = 'room'; this.then(.6, 'a-room'); this.g.checkpoint(true); }
    if (this.seen.has('ring') && !this.seen.has('answered') && (this.ring -= dt) < 0) { this.ring = 3.1; w.sound.play('phone', c.phone); }
    if (this.lit) { this.lit += dt; c.car.lens.emissiveIntensity = this.lit > .5 ? 14 : 0; c.car.glow.visible = this.lit > .5; }
  }

  // ---------------------------------------------------------------- things to use

  private makeUses(): Use[] {
    const { set: s, city: c, w, g } = this, once = (id: string, at: T.Vector3, text: string, on: () => boolean, ...steps: Step[]): Use => ({ at, text: () => (this.seen.has(id) || !on() ? null : text), act: () => { this.once(id, ...steps); g.checkpoint(); } });
    const search = () => this.stage === 'search', up = (p: T.Vector3, y: number) => p.clone().setY(p.y + y);
    return [
      once('coat', s.coat, 'Look at the coat', search, 'a-coat'),
      once('note', s.notebook, 'Read Mira’s notebook', search, () => { w.sound.play('paper', s.notebook); }, 'a-note1', .3, 'a-note2', () => this.note('The last page is a map of the valley, half finished. Three relays, and no mark where they meet.', 6)),
      once('mess', s.mess, 'Look at the floor', search, 'a-shed'), once('shards', s.shards, 'Look at the broken fuse', search, 'a-fuse'),
      once('bag', s.bag, 'Look at the sleeping bag', search, 'a-bag'), once('boots', s.boots, 'Look at the boot prints', search, 'a-boots'), once('scarf', s.scarf, 'Untie the scarf', search, 'a-scarf'),
      once('blast', s.blast, 'Look at the drill holes', () => !this.urban, () => this.note('Fresh drill holes, packed and wired. The date on the crate is last week.', 6)),
      once('boat', s.mooring, 'Look at the mooring', () => !this.urban, () => this.note('A wet rope, cut clean. Mira’s boat is gone.', 5)),
      ...s.pages.map((p, i): Use => ({ at: up(p.mesh.position, .12), text: () => (this.seen.has('page' + i) ? null : 'Pick up the torn page'), act: () => { this.seen.add('page' + i); p.mesh.visible = false; w.sound.play('paper'); this.note(p.text, 9); } })),
      // Fallen men, and men who have not noticed
      { at: this.body, reach: 2.6, text: () => (this.bodyMan.man ? 'Search him' : null), hold: .7, act: () => {
        const k = this.bodyMan.man!; k.searched = true; const n = k.heavy ? 10 : 5; this.weapon.spare = Math.min(60, this.weapon.spare + n); w.sound.play('pickup'); this.bodyMan.man = null; this.body.y = -50;
        if (this.seen.has('f1') && !this.seen.has('photo')) this.once('photo', 'a-photo'); else this.note(`${n} rounds.`, 2);
      } },
      { at: this.target, reach: 2.2, text: () => (this.target.y > -40 ? 'Take him down' : null), act: () => { const k = this.crew.behind(); if (!k) return; w.sound.play('swing', k.at); this.crew.wound(k, 999, 'body', new T.Vector3(Math.sin(k.yaw), 0, Math.cos(k.yaw))); this.hud.landed(true); this.crew.hear(k.at, 5); } },
      { at: this.ammo.position, text: () => (this.stage === 'siege' && this.weapon.spare < 40 ? 'Take cartridges' : null), hold: .5, act: () => { this.weapon.spare = 40; w.sound.play('round'); } },
      { at: w.cabin.map, reach: 2.6, text: () => (this.stage === 'home' && !this.seen.has('cross') ? 'Draw the three lines' : null), hold: 1.2, act: () => { this.seen.add('cross'); g.showMap(); this.then(.3, 'a-cross', .7, () => { w.sound.play('static', w.cabin.radio); }, .8, 'a-old', () => g.checkpoint(true)); } },
      { at: w.cabin.radio, text: () => (this.stage === 'home' && this.seen.has('cross') && !this.steps.length && !this.seen.has('call') ? 'Call Mira' : null), hold: 1.2, start: () => w.sound.transmit(1.2), stop: () => w.sound.hush(), act: () => this.call() },
      { at: s.porch.at, reach: 3.1, text: () => (this.fire > 0 ? 'Beat out the fire' : null), hold: 2.4, start: () => w.sound.play('swing', s.porch.at), act: () => { this.fire = this.burning = 0; w.sound.play('drink', s.porch.at); } },
      { at: s.handset.position, reach: 2.6, text: () => (this.stage === 'dawn' && s.handset.visible ? 'Pick up the radio' : null), act: () => { s.handset.visible = false; this.stage = 'shaft'; w.sound.play('static'); this.then(.6, 'r-dead', .4, () => { w.ui.card('North shaft', 'She is alive'); g.checkpoint(true); }); } },
      { at: s.shaft.lantern, reach: 2.9, text: () => (this.stage === 'shaft' && !this.seen.has('warm') ? 'Touch the lantern' : null), act: () => { this.once('warm', 'a-warm'); } },
      { at: s.shaft.lines, reach: 2.9, text: () => (this.stage === 'shaft' && this.seen.has('warm') && !this.seen.has('lines') ? 'Look at the scratches' : null), act: () => { this.once('lines', 'a-lines'); g.checkpoint(true); } },
      { at: s.shaft.tracks, reach: 3, text: () => (this.stage === 'shaft' && this.seen.has('lines') && !this.seen.has('tracks') ? 'Look at the tyre tracks' : null), act: () => { this.once('tracks', 'a-tracks', .4); this.fade(() => this.atJeep(), 1); } },
      { at: c.tea, reach: 3.2, text: () => (this.stage === 'street' && !this.seen.has('tea') ? 'Ask about Mira' : null), act: () => { this.once('tea', 't-seller', 'a-second', 't-man', () => g.checkpoint(true)); } },
      { at: c.lock, text: () => (this.stage === 'street' && !this.seen.has('lock') ? 'Try the brass key' : null), act: () => { this.once('lock', () => w.sound.play('lever', c.lock), 'a-lock', () => { w.sound.play('doorOpen', c.lock); w.physics.paneSolid(c.doorBody, false); }); } },
      { at: c.photo, reach: 2.6, text: () => (this.stage === 'room' && !this.seen.has('picture') ? 'Take down the photograph' : null), act: () => { this.once('picture', 'a-picture', () => { w.sound.play('click'); c.cassette.visible = false; }, .5, 'm-cassette', () => w.sound.play('click'), 1.6, () => { this.seen.add('ring'); this.ring = 0; }); } },
      { at: c.phone, reach: 2.5, text: () => (this.seen.has('ring') && !this.seen.has('answered') ? 'Answer the phone' : null), act: () => { this.once('answered', () => w.sound.play('plug'), .4, 'a-answer', 1.1, () => w.sound.play('whistle', c.phone), 3.4, 'r-phone', .5, () => { w.sound.play('plug'); w.sound.play('carStart', c.car.group.position); this.lit = .001; }, 4.2, () => { this.blackTo = 1; }, 1.6, () => { this.stage = 'done'; g.finishChapter(); this.black = this.blackTo = 0; }); } },
    ];
  }
  private call(): void {
    const { w, g } = this; this.seen.add('call'); g.closeDoor();
    this.then('a-call', 4.2, () => w.sound.play('whistle1', w.cabin.radio), 2.6, 'a-one', .3, () => {
      w.sound.play('blackout'); this.lightsOn(false); w.atmosphere.strike(w.calm ? .15 : .5); this.stage = 'siege'; this.wave = 0; this.postDev('window'); if (!this.weapon.owned) this.weapon.give(); this.weapon.up = true;
    }, 1.6, 'd-hold', () => { this.clock = 0; w.ui.card('The siege', 'Hold the station'); this.startWave(1); });
  }
  /** What Dev has to say at this point. False: nothing new, use his ordinary lines. */
  talk(): boolean {
    const r = this.g.ranger, go = (ids: VoiceId[], done: () => void) => { r.converse(ids, done); return true; };
    if (this.stage === 'search' && !this.seen.has('open')) return go(['d-open', 'a-three', 'd-nobody'], () => { this.seen.add('open'); this.g.checkpoint(); });
    if (this.stage === 'search' && this.g.relay.A === 2 && this.g.items.can !== 'world' && !this.seen.has('rifle')) return go(['d-boots', 'a-ever', 'd-breathe'], () => {
      this.seen.add('rifle'); this.weapon.give(10, 30); this.weapon.up = true; this.w.sound.play('boltClose'); this.note('Left mouse: fire. Right mouse: aim. R: reload. 4: put the rifle away. Crouch with C to stay unseen.', 9); this.firstFight(); this.g.checkpoint(true);
    });
    if (this.stage === 'key') return go(['d-key', 'a-key', 'd-family', 'a-drive'], () => { this.fade(() => this.ride(), 0); });
    return false;
  }
  get devSpeaks(): boolean { return this.stage === 'search' || (this.stage === 'key' && !this.blackTo); }

  // ---------------------------------------------------------------- every frame

  /** While the player is in control. */
  update(dt: number): void {
    const { w, g, crew, set: s } = this, me = w.player.feet, r = g.relay;
    this.clock += dt; this.grace = Math.max(0, this.grace - dt); this.runSteps(dt);
    if ((this.rest -= dt) < 0) this.health = Math.min(1, this.health + dt * .17);
    if (this.stage === 'search') {
      if (flat(me, SHED.x, SHED.z) < 3.4) this.once('mess', 'a-shed');
      if (r.A === 0 && flat(me, RELAY_A.x, RELAY_A.z) < 3.4) this.once('shards', 'a-fuse');
      if (flat(me, s.bag.x, s.bag.z) < 2.6) this.once('bag', 'a-bag');
      if (flat(me, s.scarf.x, s.scarf.z) < 2.5) this.once('scarf', 'a-scarf');
      if (r.A === 2 && g.items.can !== 'world' && !this.seen.has('rifle') && !this.seen.has('bridge') && flat(me, -54, -10) > 22) { this.seen.add('bridge'); this.postDev('bridge'); }
      if (this.seen.has('rifle') && !this.seen.has('f1') && !this.fight) this.firstFight();
      if (this.fight === 'f1' && this.late > 0 && (crew.alerted || crew.men.some((k) => !k.alive)) && (this.late -= dt) <= 0) {
        const { x, z } = RELAY_B; this.spawn([['a', x - 20, z + 3], ['b', x - 12, z - 24], ['c', x - 17, z + 20]], () => ({})); this.bark('c-side', new T.Vector3(x - 12, height(x - 12, z) + 1.6, z));
      }
      if (this.fight === 'f1' && r.B === 2 && flat(me, RELAY_B.x, RELAY_B.z) > 75) crew.clear();
      if (this.fight === 'f1' && crew.fighting === 0 && (this.late <= 0 || !crew.men.length)) { this.fight = ''; this.seen.add('f1'); g.checkpoint(true); }
      if (r.B === 2 && g.items.coil !== 'world' && !this.seen.has('f2') && !this.fight && this.seen.has('f1')) this.ridgeFight();
      if (this.fight === 'f2' && crew.fighting === 0) { this.fight = ''; this.seen.add('f2'); this.note('The ridge is clear. Relay C needs its cable, then the crank.', 4.5); g.checkpoint(true); }
      if (r.C === 1 && g.tuneProgress > .3 && this.seen.has('f2') && !this.seen.has('f2b')) { this.seen.add('f2b'); const { x, z } = RELAY_C; this.fight = 'f2b'; this.spawn([['a', x - 30, z + 14], ['b', x - 22, z + 27], ['c', x - 34, z + 3], ['a', x - 6, z + 34]], () => ({ torch: true })); this.bark('c-there', new T.Vector3(x - 24, height(x - 24, z + 18) + 1.6, z + 18)); }
      if (this.fight === 'f2b' && crew.fighting === 0) this.fight = '';
      if (g.done === 3 && g.tapes.size === 3 && !this.fight && !this.steps.length && this.wait <= 0) { this.stage = 'home'; this.postDev('cabin'); w.ui.card('Three bearings', 'Where the lines cross'); g.checkpoint(true); }
    } else if (this.stage === 'siege') { if (this.wave) this.siege(dt); }
    else if (this.stage === 'shaft') {
      const d = flat(me, SHAFT.x, s.shaft.mouth.z);
      if (d < 6) this.once('calling', 'a-shaft', .5, () => w.sound.play('whistle'), 5.5, () => this.note('Nothing answers.', 2.5));
    }
    if (this.urban) this.downtown(dt);
    // The last one standing loses his nerve
    const last = crew.fighting === 1 && crew.men.length > 2 ? crew.men.find((k) => k.state === 'fight' && k.kind !== 'rana') : undefined;
    this.alone = last && !this.burnerBusy ? this.alone + dt : 0;
    if (last && this.alone > 16) { this.alone = 0; const a = Math.atan2(last.at.x - me.x, last.at.z - me.z); crew.flee(last, clamp(last.at.x + Math.sin(a) * 34, -100, 100), clamp(last.at.z + Math.cos(a) * 34, -104, 104)); }
    // Bodies and backs within reach
    const dead = crew.men.find((k) => !k.alive && !k.searched && k.gone > 1.4 && k.at.distanceTo(me) < 2.3); this.bodyMan.man = dead ?? null; if (dead) this.body.copy(dead.look.hips.getWorldPosition(v)).y += .1; else this.body.y = -50;
    const back = crew.behind(); if (back) this.target.set(back.at.x, back.at.y + 1.25, back.at.z); else this.target.y = -50;
    this.ammo.visible = this.stage === 'siege';
  }
  /** Always, so that smoke, bodies and fades finish whatever else happens. */
  frame(dt: number): void {
    const { w, g, set: s } = this, playing = g.mode === 'play';
    if (this.cut) { w.input.pressed.clear(); if (this.drive.update(dt, w)) this.endRide(); }
    this.crew.update(dt, playing && !g.ranger.talking && this.health > 0); this.effects.update(dt, w.camera);
    const t = U.time.value; s.porch.flames.forEach((f, i) => { f.mesh.visible = this.fire > 0; f.level.value = Math.min(1, this.fire * (1.2 + i * .15)) * (.92 + Math.sin(t * 9 + i * 2) * .08); f.mesh.scale.setScalar(.3 + .7 * this.fire); });
    this.black += clamp(this.blackTo - this.black, -dt * 1.1, dt * 1.1); this.curtain.style.opacity = String(this.black);
    const p = w.player; this.hud.update(dt, { armed: playing && this.weapon.armed && !g.ranger.talking, aim: this.weapon.aim, rounds: this.weapon.rounds, spare: this.weapon.spare, loading: this.weapon.load > 0, health: this.health, notice: this.crew.suspicion, fight: this.crew.alerted, yaw: p.yaw, moving: Math.min(1, p.speed / 4) });
    void s;
  }
  /** The porch fire and gun flashes borrow the two lights the valley already has. */
  light(fire: T.PointLight, aux: T.PointLight): void {
    for (const o of this.hiddenThings) o.visible = false; // fireflies, mist and birds switch themselves on
    if (this.fire > 0 && this.w.camera.position.distanceTo(this.set.porch.at) < 26) { fire.position.copy(this.set.porch.at).setY(this.set.porch.at.y + .7); fire.distance = 14; fire.intensity = 34 * this.fire * (.85 + .15 * Math.sin(U.time.value * 13)); }
    if (this.effects.flash > .02) { aux.position.copy(this.effects.flashAt); aux.color.set(0xffc27a); aux.distance = 15; aux.intensity = 46 * this.effects.flash; } else aux.distance = 11;
    if (this.stage === 'shaft' && this.w.camera.position.distanceTo(this.set.shaft.lantern) < 16 && this.effects.flash <= .02) { fire.position.copy(this.set.shaft.lantern).add(v.set(0, .06, .25)); fire.distance = 9; fire.intensity = 7; }
  }
}
