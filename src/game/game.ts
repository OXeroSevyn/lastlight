import { Ranger } from './ranger';
import { Tracks } from '../world/tracks';
import * as THREE from 'three/webgpu';
import type { Atmosphere } from '../gfx/atmosphere';
import { SCREEN } from '../gfx/pipeline';
import { U } from '../gfx/world-uniforms';
import type { Listening, P3, Sound } from '../audio/audio';
import type { Settings, UI } from '../ui/ui';
import type { Cabin } from '../world/cabin';
import type { Relay, Sites } from '../world/sites';
import { BREATH } from '../world/weather';
import { clamp, lerp, smooth } from '../world/noise';
import { LEVEL, shore, STREAM, STREAM_Y } from '../world/layout';
import { loadRun, saveRun, parts, relays, type RelayKey } from './checkpoint';
import { Valley } from '../world/valley';
import { Field } from '../ui/field';
import { Hands } from './hands';
import type { Story } from './story';
import type { Physics } from './physics';
import type { Input, Player } from './player';

type Mode = 'intro' | 'title' | 'play' | 'pause' | 'won' | 'lost';
type Item = 'fuse' | 'can' | 'coil';
export interface Use {
  item?: Item;
  at: THREE.Vector3;
  reach?: number;
  /** What the prompt says, or null when there is nothing to do here. */
  text(): string | null;
  /** Seconds the key must be held. */
  hold?: number;
  act(): void;
  /** Runs while the key is held, for actions that are not a simple timer. */
  during?(dt: number): number;
  start?(): void;
  /** The key was let go too early. */
  stop?(): void;
}

const NAMES: Record<Item, string> = { fuse: 'Fuse', can: 'Fuel can', coil: 'Cable' };
const GREEN = new THREE.Color(0x3dff6e), RED = new THREE.Color(0xff2a10);
const STORM = [0, 0.36, 0.64, 0.92];

export interface World { camera: THREE.PerspectiveCamera; scene: THREE.Scene; atmosphere: Atmosphere; cabin: Cabin; sites: Sites; physics: Physics; player: Player; input: Input; sound: Sound; ui: UI; settings: Settings; calm: boolean; lantern?: () => boolean }

export class Game {
  mode: Mode = 'title';
  /** Keeps the title camera where it was put, for fixed pictures. */
  still = false;
  preview = false;
  warmth = 1;
  time = 0;
  /** Progress of each relay: 0 needs its part, 1 part fitted, 2 running. */
  readonly relay = { A: 0, B: 0, C: 0 };
  readonly items: Record<Item, 'world' | 'held' | 'used'> = { fuse: 'world', can: 'world', coil: 'world' };
  readonly ranger:Ranger;
  readonly hands: Hands;
  story!: Story;
  /** What belongs to the player and stays in the picture wherever the story goes. */
  readonly own: THREE.Object3D[];
  private readonly uses: Use[];
  private target: Use | null = null;
  private held = 0;
  private readonly tracks:Tracks;
  private lastChapter=-1;
  private waterHint=false;
  private spent = false;
  private doorOpen = false;
  private doorAngle = 0;
  private lidOpen = 0;
  private lidWanted = 0;
  private readonly lidHome = new THREE.Vector3();
  private stove = 0.55;
  private camp = 0;
  private hz = 0;
  private tuned = 0;
  private crankTurn = 0;
  private cranking = 0;
  private pulls = 0;
  private pullT = 9;
  private leverT = 0;
  private lightning = 12;
  private engine = 0;
  private end = 0;
  private titleT = 0;
  private warned = false;
  private firstGust = false;
  private gust = 0;
  private sheltered = false;
  get shelter(){return this.sheltered;}
  get weatherFront(){return this.gust;}
  private readonly drunk = new Set<THREE.Object3D>();
  private readonly fireLight = new THREE.PointLight(0xff8a3c, 0, 13, 2);
  private readonly auxLight = new THREE.PointLight(0xffffff, 0, 11, 2);
  private readonly listening: Listening;
  private readonly tmp = new THREE.Vector3();
  private readonly homes = new Map<Item, {position:THREE.Vector3; rotation:THREE.Euler}>();
  private readonly look = new THREE.Vector3();

  private readonly field: Field;
  private readonly valley: Valley;
  get pullCount(){return this.pulls;}
  get frequency(){return this.hz;}
  get tuneProgress(){return this.tuned/3;}
  /** The crank is in reach and under the crosshair, so E will turn it. */
  get atCrank(){return !!this.target?.during;}
  get crateOpen(){return !!this.lidWanted;}
  get reading(){return this.field.open;}
  showMap(): void { this.field.showMap(); }
  closeDoor(): void { if (this.doorOpen) { this.doorOpen = false; this.w.sound.play('doorClose', this.w.cabin.doorPoint); } }
  attach(story: Story): void { this.story = story; this.uses.push(...story.uses); this.own.push(this.hands.actor.root, this.fireLight, this.auxLight, this.valley.porch); this.reset(); }

  constructor(private readonly w: World) {
    this.field=new Field(this,w);
    this.tracks=new Tracks(w.scene);
    this.valley=new Valley(w.scene,w.cabin.floor,w.sites);
    const { cabin: c, sites: s, scene } = w;
    scene.add(this.fireLight, this.auxLight);
    const before = scene.children.length;
    this.hands = new Hands(scene, w.camera, { fuse: s.fuse, can: s.can, coil: s.coil });
    this.own = scene.children.slice(before);
    this.lidHome.copy(s.lid.position);
    this.listening = {
      eye: w.player.eye, yaw: 0, pitch: 0, wind: 0, rain: 0, indoors: 0, cold: 0, exertion: 0,
      fires: [{ x: c.stove.x, y: c.stove.y, z: c.stove.z, level: 0 }, { x: s.fire.at.x, y: s.fire.at.y, z: s.fire.at.z, level: 0 }],
      stream: { x: 0, y: 0, z: 0 }, generator: { x: s.B.cap.x, y: s.B.cap.y, z: s.B.cap.z, level: 0 },
      relays: [s.A, s.B, s.C].map((r) => ({ x: r.work.x, y: r.work.y, z: r.work.z, level: 0 })), crank: 0, crankAt: s.C.crank.position,
    };
    for (const item of Object.keys(this.items) as Item[]) {
      this.homes.set(item,{position:s[item].position.clone(),rotation:s[item].rotation.clone()});
    }
    this.ranger=new Ranger(w,this.relay);
    this.uses = this.makeUses();
    w.player.onStep = (surface, loud) => {
      w.sound.step(surface,loud,U.wet.value);
      if(surface==='grass'||surface==='gravel')this.tracks.stamp(w.player);
    };
    w.player.onLand = () => w.sound.play('land');
    this.reset();
  }

  get done(): number { return Number(this.relay.A === 2) + Number(this.relay.B === 2) + Number(this.relay.C === 2); }

  // ---------------------------------------------------------------- what can be used

  private makeUses(): Use[] {
    const { cabin: c, sites: s, ui, sound } = this.w;
    const say = (text: string, seconds = 5) => ui.caption(null, text, seconds, true);
    const drink = (o: THREE.Object3D): Use => ({
      at: o.position.clone().add(new THREE.Vector3(0, 0.15, 0)),
      text: () => (this.drunk.has(o) || this.warmth > 0.92 ? null : 'Drink from the flask'), hold: 1.6,
      act: () => { this.drunk.add(o); this.warmth = Math.min(1, this.warmth + 0.4); sound.play('drink'); say('Still warm. That helps.', 3); },
    });
    const live = (k: 'A' | 'B' | 'C', r: Relay) => {
      this.relay[k] = 2;
      this.paint(r, true);
      sound.play('static', r.work);
      const lines = [`Relay ${k} is on the air. Two to go, and the front is moving faster than forecast.`, `Relay ${k} is up. One left. You're losing the light, so keep that lantern close.`, `All three are holding. Get back to the station and send while you still can.`];
      ui.caption('Valley control', lines[this.done - 1], 7.5);
    };
    return [
      { at:this.ranger.at,reach:2.8,text:()=>this.story.devSpeaks?'Talk to Dev':null,act:()=>{ui.prompt(null);if(!this.story.talk())this.ranger.start(this.tapes.size);} },
      { at: c.doorPoint, reach: 2.1, text: () => (this.doorOpen ? 'Close the door' : 'Open the door'), act: () => { this.doorOpen = !this.doorOpen; sound.play(this.doorOpen ? 'doorOpen' : 'doorClose', c.doorPoint); } },
      { at: c.radio, text: () => (this.story.stage === 'search' ? 'Call valley control' : null), act: () => { sound.play('static', c.radio); ui.caption('Valley control', this.advice(), 7, true); } },
      { at: c.map, reach: 2.6, text: () => (this.story.stage === 'home' && !this.story.seen.has('cross') ? null : 'Study the map'), act: () => this.field.showMap() },
      { at: c.note, text: () => 'Read the note', act: () => { sound.play('paper', c.note); say('Relay A: fuse blown, spare in the tool shed. Relay B: tank dry, fuel at the old camp. Relay C: cable cut, spool at the north cache.', 10); } },
      { at: c.stove, text: () => (this.stove < 0.75 ? 'Add wood to the stove' : null), hold: 0.9, act: () => { this.stove = 1; sound.play('lid', c.stove); } },
      { at: s.fire.at, reach: 2.4, text: () => (this.camp < 0.25 ? 'Light the fire' : null), hold: 1.6, start: () => sound.play('match', s.fire.at), act: () => { this.camp = 1; } },
      drink(c.thermos), ...s.thermos.map((t) => drink(t.mesh)),

      { item: 'fuse', at: s.fuse.position, text: () => (this.items.fuse === 'world' ? 'Take the fuse' : null), act: () => this.take('fuse') },
      { item: 'can', at: s.can.position.clone().add(new THREE.Vector3(0, 0.3, 0)), text: () => (this.items.can === 'world' ? 'Take the fuel can' : null), act: () => this.take('can') },
      { at: s.crateAt, text: () => (this.lidWanted ? null : 'Open the crate'), act: () => { this.lidWanted = 1; sound.play('lid', s.crateAt); } },
      { item: 'coil', at: s.coil.position, text: () => (this.lidWanted && this.items.coil === 'world' ? 'Take the cable' : null), act: () => this.take('coil') },

      { at: s.A.slot, text: () => (this.relay.A > 0 ? null : this.items.fuse === 'held' ? 'Seat the fuse' : 'Check the fuse'), hold: 0.7, act: () => {
        if (this.items.fuse !== 'held') { say('Burnt through. There should be a spare in the tool shed, south of the station.', 6); return; }
        this.use('fuse'); this.relay.A = 1; s.A.fuse.visible = true; sound.play('fuse', s.A.slot); say('It clicks home. Now the switch.', 3.5);
      } },
      { at: s.A.lever.position, text: () => (this.relay.A === 1 ? 'Throw the switch' : null), act: () => { this.leverT = 0.0001; sound.play('lever', s.A.slot); live('A', s.A); } },

      { at: s.B.cap, text: () => (this.relay.B > 0 ? null : !this.story.gate('B') ? 'Look at the tank' : this.items.can === 'held' ? 'Pour the fuel' : 'Check the tank'), hold: this.items.can === 'held' ? 3.4 : 0.5, start: () => { if (this.items.can === 'held' && this.story.gate('B')) sound.playHeld('pour', s.B.cap); }, stop: () => sound.hush(), act: () => {
        if (!this.story.gate('B')) { say(this.story.why('B'), 4); return; }
        if (this.items.can !== 'held') { say('Bone dry. The old camp down the west trail kept a can of fuel.', 6); return; }
        this.use('can'); this.relay.B = 1; say('Full enough. Pull the starter until it catches.', 4);
      } },
      { at: s.B.starterAt, text: () => (this.relay.B === 1 && this.pullT > 0.75 && !this.story.danger ? 'Pull the starter' : null), act: () => {
        this.pullT = 0; this.pulls++; this.story.crew.hear(s.B.cap, 34);
        if (this.pulls >= 4) { sound.play('engineStart', s.B.cap); live('B', s.B); } else sound.play('pull', s.B.cap);
      } },

      { at: s.C.socket, text: () => (this.relay.C > 0 ? null : this.items.coil === 'held' && this.story.gate('C') ? 'Connect the cable' : 'Check the cable'), hold: 1, act: () => {
        if (!this.story.gate('C')) { say(this.story.why('C'), 4); return; }
        if (this.items.coil !== 'held') { say('Cut clean through. A spool is stored at the north cache.', 6); return; }
        this.use('coil'); this.relay.C = 1; s.C.cable.visible = true; sound.play('plug', s.C.socket); say('Now turn the crank and hold the needle in the green.', 5);
      } },
      { at: s.C.crank.position, reach: 2.4, text: () => (this.relay.C === 1 ? 'Turn the crank, keep the needle in the green' : null), act: () => undefined, during: () => {
        this.cranking = 1;
        return this.tuned / 3;
      } },
    ];
  }

  private advice(): string {
    const { A, B, C } = this.relay;
    if (this.done === 3) return 'All three relays are holding. Record the last of Mira’s call with your receiver.';
    if (A < 2) return A ? 'Fuse is in. Throw the switch on relay A.' : this.items.fuse === 'held' ? 'You have the fuse. Relay A is east, follow the signs.' : 'Start with relay A. The spare fuse is in the tool shed, down the south trail.';
    if (B < 2) return this.items.can === 'held' ? 'Take that fuel to relay B, west over the bridge.' : B ? 'Relay B has fuel. Pull the starter.' : 'Relay B needs fuel. Try the old camp, west over the bridge and south.';
    return this.items.coil === 'held' ? 'Take the cable up to relay C on the ridge.' : C ? 'Relay C is wired. Crank it up to fifty hertz and hold it there.' : 'Relay C needs its cable. The spool is at the north cache, on the way up.';
  }

  take(item: Item, preview = false): void {
    if (this.items[item] !== 'world') return;
    this.items[item] = 'held';
    this.field.track(item);
    this.w.sites[item].visible = false;
    if (preview && item==='coil') this.lidWanted = 1;
    if (!preview) this.w.sound.play('pickup');
    this.hands.show(item);
    this.carry();
  }

  private syncPickup(item: Item): void {
    const use = this.uses.find(u=>u.item===item)!;
    use.at.copy(this.w.sites[item].position);
    if (item==='can') use.at.y += .3;
  }

  private drop(item:Item): void {
    const {player,physics,sites,ui} = this.w;
    const prop = sites[item];
    // Prefer the ground in front of the player, then try either side in tight spaces.
    for (const angle of [0,.62,-.62,1.2,-1.2]) {
      const yaw = player.yaw + angle;
      const x = player.feet.x - Math.sin(yaw)*1.05, z = player.feet.z - Math.cos(yaw)*1.05;
      const y = physics.dropHeight(player.eye,x,z);
      if (y===null || Math.abs(y-player.feet.y)>.99) continue;
      const point = new THREE.Vector3(x,y+({can:.01,coil:.03,fuse:.035})[item],z);
      if ([...this.homes.keys()].some(k=>this.items[k]==='world' && sites[k].position.distanceTo(point)<.42)) continue;
      prop.position.copy(point);
      prop.rotation.set(0,player.yaw,item==='fuse'?Math.PI/2:0,'YXZ');
      prop.visible = true;
      this.syncPickup(item);
      this.items[item] = 'world';
      this.hands.hide(item);
      const next = [...this.homes.keys()].find(k=>this.items[k]==='held');
      if (next) this.hands.show(next);
      this.carry();
      return;
    }
    ui.caption(null,'Find a clear, dry spot to drop it.',2,true);
  }

  private use(item: Item): void { this.items[item] = 'used'; this.hands.hide(item); const left = (Object.keys(this.items) as Item[]).find((k) => this.items[k] === 'held'); if (left) this.hands.show(left); this.carry(); }
  private carry(): void { this.w.ui.carrying((Object.keys(this.items) as Item[]).filter((k) => this.items[k] === 'held').map((k) => NAMES[k]), this.hands.heldItem ? NAMES[this.hands.heldItem] : ''); }
  private paint(r: Relay, on: boolean): void {
    for (const m of [r.lamp, r.panel]) { m.emissive.copy(on ? GREEN : RED); m.color.setHex(on ? 0x062010 : 0x220806); }
    const i = [this.w.sites.A, this.w.sites.B, this.w.sites.C].indexOf(r as never);
    this.w.cabin.lamps[i].emissive.copy(on ? GREEN : RED);
  }

  // ---------------------------------------------------------------- run control

  reset(): void {
    const { cabin: c, sites: s, player, physics, atmosphere, ui, sound } = this.w;
    this.story?.reset();
    this.preview=false; this.gust=0; this.firstGust=false; this.sheltered=false;
    this.tapes.clear(); this.lastSave='';
    this.warmth = 1; this.time = 0; this.relay.A = this.relay.B = this.relay.C = 0;
    this.items.fuse = this.items.can = this.items.coil = 'world';
    for (const [item,home] of this.homes) {
      s[item].position.copy(home.position);
      s[item].rotation.copy(home.rotation);
      s[item].visible = true;
      this.syncPickup(item);
    }
    s.A.fuse.visible = s.C.cable.visible = false;
    this.doorOpen = false; this.doorAngle = 0; this.lidOpen = this.lidWanted = 0;
    this.stove = 0.55; this.camp = 0; this.hz = this.tuned = this.crankTurn = this.cranking = 0;
    this.pulls = 0; this.pullT = 9; this.leverT = 0; this.lightning = 12; this.engine = 0; this.end = 0;
    this.w.camera.zoom=1; this.w.camera.updateProjectionMatrix();
    this.field.reset(); this.warned = false; this.drunk.clear(); this.held = 0; this.spent = false; this.target = null;
    for (const r of [s.A, s.B, s.C]) this.paint(r, false);
    this.ranger.reset();
    this.hands.reset();
    this.hands.actor.resetAction();
    this.lastChapter=-1; this.waterHint=false; this.tracks.reset();
    atmosphere.storm = 0; U.wet.value = 0; U.rain.value = 0; SCREEN.fade.value = 0; SCREEN.cold.value = 0;
    physics.doorSolid(true);
    player.place(c.start.x, c.start.y, c.start.z, c.start.yaw);
    sound.reset(); ui.reset(); this.carry();
  }

  readonly tapes = new Set<RelayKey>();
  private lastSave = '';
  private flasks() { return [this.w.cabin.thermos,...this.w.sites.thermos.map(t=>t.mesh)]; }

  checkpoint(force=false): void {
    if(this.mode!=='play'||this.preview) return;
    const id = [JSON.stringify(this.ranger.patrol?.memory),this.done,...Object.values(this.relay),...Object.values(this.items),this.lidWanted,this.pulls,this.drunk.size,this.tapes.size,Math.floor(this.time/30),this.hands.lantern,this.story.stage,this.story.wave,this.story.seen.size].join('/');
    if(!force && id===this.lastSave) return;
    this.lastSave=id;
    const pos = (p:Item) => {
      const o=this.w.sites[p];
      return [...o.position.toArray(),o.rotation.x,o.rotation.y,o.rotation.z];
    };
    saveRun({story:this.story.save(),dev:this.ranger.patrol?.memory,relay:this.relay,carried:parts.filter(k=>this.items[k]==='held'),time:this.time,tapes:[...this.tapes],
      lantern:this.hands.lantern,storm:this.w.atmosphere.storm,crate:!!this.lidWanted,pulls:this.pulls,
      drinks:this.flasks().map((o,i)=>this.drunk.has(o)?i:-1).filter(i=>i>=0),
      pickups:{fuse:pos('fuse'),can:pos('can'),coil:pos('coil')}});
  }

  restore():void {
    const c=loadRun();
    if(!c){ this.begin(); return; }
    this.reset(); this.mode='play'; this.ranger.patrol.reset(c.dev);
    this.time=c.time; this.weather(c.storm); this.hands.lantern=c.lantern;
    this.pulls=c.pulls; this.lidOpen=this.lidWanted=Number(c.crate);
    const sites=this.w.sites;
    relays.forEach((k,i)=>{
      const p=parts[i], o=sites[p], a=c.pickups[p];
      this.relay[k]=c.relay[k]; this.paint(sites[k],c.relay[k]===2);
      o.position.fromArray(a); o.rotation.set(a[3],a[4],a[5],'YXZ'); this.syncPickup(p);
      if(c.relay[k]) { o.visible=false; this.items[p]='used'; }
      else if(c.carried.includes(p)) this.take(p,true);
    });
    this.flasks().forEach((o,i)=>{if(c.drinks.includes(i)) this.drunk.add(o);});
    c.tapes.forEach(k=>this.tapes.add(k));
    sites.A.fuse.visible=!!this.relay.A; sites.C.cable.visible=!!this.relay.C;
    this.leverT=Number(this.relay.A===2); this.hz=this.relay.C===2?50:0;
    this.lastChapter=this.done;
    this.story.resume(c.story);
    SCREEN.fade.value=1;
    this.w.ui.caption(null,'Back to your last checkpoint.',3);
  }

  begin(): void {
    this.reset();
    this.mode = 'play';
    SCREEN.fade.value = 1;
    this.w.ui.caption('Valley control', 'Arjun, we traced Mira’s call to three relays. They’re all down. Get them working before the storm hits.', 7.5);
    this.w.ui.caption('Valley control', 'Open the map with M. At each working relay, use R to recover part of Mira’s call.', 6.5);
  }

  /** The headlights come on, and the picture stays black. */
  finishChapter(): void {
    if (this.mode !== 'play') return;
    if(!this.preview)saveRun(null);
    SCREEN.fade.value = 1;
    this.mode = 'won'; this.end = 0;
    this.field.reset(); this.w.ui.prompt(null); this.w.input.release(); this.w.input.active = false;
  }

  private how: 'cold' | 'shot' = 'cold';
  /** Shot, or caught by the smoke. */
  fall(): void { if (this.mode === 'play') { this.lose(); this.how = 'shot'; } }
  private lose(): void {
    this.mode = 'lost'; this.how = 'cold'; this.end = 0; this.field.reset();
    this.w.ui.prompt(null); this.w.input.release(); this.w.input.active = false;
  }

  /** Sets a weather state directly, for the title, fixed cameras and tests. */
  weather(storm: number): void {
    this.w.atmosphere.storm = storm;
    U.rain.value = smooth(0.46, 0.8, storm);
    U.wet.value = smooth(0.45, 0.75, storm);
  }

  // ---------------------------------------------------------------- every frame

  update(dt: number): void {
    const { player, input, ui, sound, camera, atmosphere, settings } = this.w;
    if (this.mode === 'pause') return;
    if (this.mode==='play' && !this.ranger.talking && this.field.read(dt)) {
      if(this.held>0)this.target?.stop?.();
      this.held=0;this.target=null;ui.prompt(null);
      return;
    }
    const story=this.story;
    if (this.mode === 'title') this.titleView(dt);
    else if (this.mode !== 'intro') {
      const cold = smooth(0.42, 0.02, this.warmth), playing = this.mode === 'play';
      const burden = this.items.can === 'held' ? 0.82 : this.items.coil === 'held' ? 0.92 : 1;
      if(this.ranger.talking){
        if(input.took('KeyE'))this.ranger.skip();
        input.pressed.clear();
      }
      if (input.took('KeyF') && playing) { this.hands.lantern = !this.hands.lantern; sound.play('lantern'); }
      if (input.took('KeyV') && playing) player.shoulder = !player.shoulder;
      player.bob = settings.bob;
      player.update(dt, input, settings.sensitivity, lerp(1, 0.62, cold), burden, this.ranger.talking || !playing || (this.held > 0 && !!this.target?.hold));
      if (playing) { this.time += dt; if(!this.ranger.talking)this.interact(dt); if(!this.ranger.talking && this.mode==='play') {this.survive(dt, cold);if(this.mode==='play')story.update(dt);this.checkpoint();} }
      SCREEN.cold.value += (cold - SCREEN.cold.value) * Math.min(1, dt * 2);
      story.weapon.update(dt,playing && !this.ranger.talking && this.held===0 && !story.urban);
    }
    if(this.mode==='play'){
      this.field.update(dt);
      if(this.done!==this.lastChapter){
        this.lastChapter=this.done;
        ui.chapter(this.done);
      }
      const water=player.surface()==='water';
      player.wet=water?1:clamp(player.wet+dt*(this.inside()?-.083:U.rain.value*.46-.018),0,1);
      player.mud=water?0:clamp(player.mud+dt*(player.grounded && ['grass','gravel'].includes(player.surface())?player.speed*(.009+.13*U.wet.value):-.003),0,1);
      player.cold=smooth(.55,.04,this.warmth);
      this.tracks.update(dt,U.rain.value);
      if(player.swimming&&!this.waterHint){
        this.waterHint=true;
        ui.caption(null,'Hold C to dive. Release to float up or hold Space to ascend faster.',5,true);
      }
    }
    SCREEN.water.value=shore(camera.position.x,camera.position.z)<0 && camera.position.y<LEVEL?1:0;
    // Ease the lens into a close detail on a repair, then give control back without a cut.
    const focus=(!this.w.calm && this.mode==='play' && this.held>0)?1.095:this.mode==='play'?story.weapon.zoom:1;
    const zoom=THREE.MathUtils.damp(camera.zoom,focus,story.weapon.armed?14:5,dt);
    if(Math.abs(zoom-camera.zoom)>.00001){camera.zoom=zoom;camera.updateProjectionMatrix();}
    if(this.mode==='intro' && !story.cut && !player.third){
      this.hands.lantern=false;
      atmosphere.storm=0;
    }
    if(this.mode!=='play' && this.ranger.talking)this.ranger.stop();
    document.body.classList.toggle('dev-near',this.target?.at===this.ranger.at);
    this.ranger.update(dt,this.mode==='play');
    document.body.classList.toggle('dev-talk',this.ranger.talking);
    document.body.classList.toggle('run-over',this.mode==='won'||this.mode==='lost');
    this.hands.update(dt, player, !this.ranger.talking && this.mode !== 'title' && (this.mode!=='intro'||player.third) && !story.cut);
    story.frame(dt);
    this.world(dt);
    if (this.mode === 'won' || this.mode === 'lost') this.finish(dt);
    else SCREEN.fade.value = Math.max(0, SCREEN.fade.value - dt * 0.7);

    const l = this.listening, inside = this.inside() || (story.urban && story.city.inRoom(player.eye));
    l.eye = this.mode === 'title' || this.mode === 'intro' ? camera.position : player.eye; l.yaw = camera.rotation.y; l.pitch = camera.rotation.x;
    l.wind = U.wind.value; l.rain = U.rain.value; l.indoors += ((inside ? (this.doorOpen ? 0.62 : 1) : 0) - l.indoors) * Math.min(1, dt * 3.5);
    l.cold = SCREEN.cold.value * (this.mode === 'lost' ? Math.max(0, 1 - this.end / 4) : 1); l.exertion = this.mode === 'play' ? player.exertion : 0;
    l.fires[0].level = this.stove; l.fires[1].level = this.camp; l.generator.level = this.engine; l.crank = this.cranking ? clamp(this.hz / 50, 0.15, 1.2) : 0;
    l.relays[0].level = this.relay.A === 2 ? 1 : 0; l.relays[1].level = this.relay.B === 2 ? 1 : 0; l.relays[2].level = this.relay.C === 2 ? 1 : 0;
    this.nearestWater(l.stream);
    l.underwater=!!SCREEN.water.value;
    l.score=this.mode==='intro'?1:this.mode==='won'?3:this.mode==='play'?(player.swimming?4:story.danger?2:story.stage==='shaft'||story.stage==='room'?1:atmosphere.storm>.55||player.exertion>.65?2:5):0;
    sound.update(dt, l);
    this.cranking = 0;
    // Breath shows more the colder and more tired the player is, and hardly at all by the stove
    BREATH.age.value = (BREATH.age.value + dt / lerp(3.7, 1.55, Math.max(l.exertion, Math.min(1, player.speed / 5)))) % 1;
    BREATH.amount.value += ((this.mode !== 'play'||player.swimming ? 0 : inside ? 0.08 : 0.44 + 0.52 * l.cold + 0.33 * l.exertion) - BREATH.amount.value) * Math.min(1, dt * 2);
    ui.warmth(this.mode === 'title' || this.mode === 'won' ? 1 : this.warmth);
    // Eyes adjust to the darker room
    this.adapt += ((inside ? lerp(1.9, 1.35, atmosphere.storm) : 1) - this.adapt) * Math.min(1, dt * 1.6);
    atmosphere.update(dt, camera.position, this.adapt);
    U.fogDensity.value+=this.gust*.012;
    U.eye.value.copy(camera.position);
  }
  private adapt = 1;

  inside(): boolean {
    const p = this.mode === 'title' || this.mode === 'intro' ? this.w.camera.position : this.w.player.eye, f = this.w.cabin.floor;
    return Math.abs(p.x) < 3 && Math.abs(p.z) < 2.6 && p.y > f && p.y < f + 4;
  }

  private titleView(dt: number): void {
    if (this.still) return;
    this.titleT += dt;
    const t = this.w.calm?0:this.titleT * 0.035, cam = this.w.camera, f = this.w.cabin.floor;
    cam.position.set(4.35 + Math.sin(t)*.42, f + 1.18 + Math.sin(t*.7)*.12, 12 + Math.cos(t)*.55);
    cam.rotation.set(.066, Math.atan2(cam.position.x,cam.position.z)+Math.atan(Math.min(.38,cam.aspect*.21)), 0, 'YXZ');
  }

  private interact(dt: number): void {
    const { player, input, ui, physics, camera } = this.w;
    if(player.swimming){ui.dot(false);ui.prompt(null);this.target=null;this.held=0;return;}
    camera.getWorldDirection(this.look);
    let best: Use | null = null, score = 0;
    let nearby: Use | null = null, nearest = Infinity;
    for (const u of this.uses) {
      const d = this.tmp.copy(u.at).sub(player.eye).length();
      if (d > (u.reach ?? 2.3) || u.text() === null) continue;
      // Small dropped items are hard to aim at directly, especially over the shoulder.
      if (u.item && d<nearest && Math.hypot(u.at.x-player.feet.x,u.at.z-player.feet.z)<1.45 &&
          physics.clear(player.eye.x,player.eye.y,player.eye.z,u.at.x,u.at.y,u.at.z)) {
        nearby = u;
        nearest = d;
      }
      if (player.third) this.tmp.copy(u.at).sub(camera.position);
      const c = this.tmp.dot(this.look) / Math.max(player.third ? this.tmp.length() : d, 0.05), v = c + (d < 0.7 ? 0.05 : 0);
      // Close things take up more of the view, so they need less careful aim
      if (c > lerp(0.86, 0.955, smooth(0.6, 2, d)) && v > score && physics.clear(player.eye.x, player.eye.y, player.eye.z, u.at.x, u.at.y, u.at.z)) { best = u; score = v; }
    }
    const hand = this.hands.heldItem;
    const grab = best?.item ? best : nearby;
    if (input.took('KeyQ') && !this.held && !input.has('KeyE')) {
      if (hand) this.drop(hand);
      else if(grab){this.hands.actor.reach('pickup',grab.at.y-player.feet.y);grab.act();}
      input.pressed.delete('KeyE');
      ui.prompt(null);
      return;
    }
    if (!best && !hand) best = nearby;
    if (best !== this.target && !(this.held > 0 && this.target && this.target.text() !== null && input.has('KeyE') && this.tmp.copy(this.target.at).distanceTo(player.eye) < 2.7)) { if (this.held > 0) this.target?.stop?.(); this.target = best; this.held = 0; this.spent = true; }
    const t = this.target, key = input.has('KeyE');
    if (!key) { if (this.held > 0) t?.stop?.(); this.held = 0; this.spent = false; }
    ui.dot(!!t);
    const text = t?.text() ?? null;
    if (!t || text === null) { ui.prompt(null); input.pressed.delete('KeyE'); return; }
    if(input.pressed.has('KeyE') || (key && (t.hold || t.during) && !this.spent && Math.floor(this.time/.61)!==Math.floor((this.time-dt)/.61))){
      this.hands.actor.reach(t.item?'pickup':t.at===this.w.cabin.doorPoint?'door':'repair',t.at.y-player.feet.y);
    }
    if (t.during) {
      const p = key ? t.during(dt) : this.tuned / 3;
      ui.prompt('Hold E', text, p);
    } else if (t.hold) {
      const need = t.at === this.w.sites.B.cap && this.items.can === 'held' ? 3.4 : t.hold;
      if (key && !this.spent) {
        if (this.held === 0) t.start?.();
        this.held += dt;
        if (this.held >= need) { this.held = 0; this.spent = true; t.act(); if (this.mode !== 'play') return; }
      }
      ui.prompt('Hold E', text, this.held / need);
    } else {
      ui.prompt(t.item && !hand ? 'Q / E' : 'E', text);
      if (input.took('KeyE')) { this.spent = true; t.act(); }
    }
    input.pressed.delete('KeyE');
  }

  private survive(dt: number, cold: number): void {
    const { player, sites: s, ui, atmosphere } = this.w, storm = atmosphere.storm;
    let rate: number;
    if (this.story.urban) rate = .02;
    else if (this.inside()) rate = 0.004 + this.stove * 0.022 - (this.doorOpen ? 0.004 : 0) - this.story.draught;
    else {
      rate = -(0.0007 + 0.0031 * storm + 0.0013 * U.rain.value) * (player.speed > 3 ? 0.85 : 1);
      if (player.surface() === 'water') rate -= 0.006;
      const d = player.eye.distanceTo(s.fire.at);
      if (d < 4.2) rate += this.camp * 0.03 * smooth(4.2, 1.6, d);
    }
    // A live cabinet has a small heater. Resting there costs time as the front rolls in.
    const heated=relays.some(k=>this.relay[k]===2 && player.feet.distanceTo(s[k].base)<3.8);
    this.sheltered=this.story.urban||this.inside()||heated||(this.camp>.1 && player.eye.distanceTo(s.fire.at)<3.5);
    if(heated) rate=Math.max(rate,.012);
    if(!this.sheltered) rate-=.0045*this.gust;
    // Nobody notices the cold while being shot at
    if(rate<0 && (this.story.danger||this.story.stage==='siege')) rate*=.25;
    this.warmth = clamp(this.warmth + rate * dt, 0, 1);
    if (!this.warned && this.warmth < 0.4) { this.warned = true; ui.caption(null, 'Your hands are going numb. Find a fire, hot flask or working relay.', 5); }
    if (this.warmth > 0.7) this.warned = false;
    if (this.warmth <= 0 && cold > 0.9) this.lose();
  }

  /** Weather, moving parts and lights. Also runs behind the title screen. */
  private world(dt: number): void {
    const { atmosphere: atm, cabin: c, sites: s, physics, player, sound, camera } = this.w;
    if (this.mode === 'play') {
      const goal = this.story.storm() ?? Math.min(1,Math.max(STORM[this.done],this.time/2400)+Math.min(.07,this.time/3800));
      const phase=(this.time+19)%102;
      this.gust=smooth(.4,.63,atm.storm)*smooth(62,71,phase)*(1-smooth(87,99,phase));
      if(!this.firstGust && this.gust>.15){
        this.firstGust=true;
        this.w.ui.caption('Valley control','Squall coming over the ridge. Stay close to a fire or a working relay to warm up.',6,true);
      }
      atm.storm += clamp(goal - atm.storm, -dt * 0.05, dt * 0.0085);
      U.rain.value = Math.min(1,smooth(.46,.8,atm.storm)+this.gust*.48);
      U.wet.value = clamp(U.wet.value + (U.rain.value > 0.02 ? U.rain.value / 50 : -1 / 150) * dt, 0, 1);
    }
    const t = (U.time.value += dt), gust = Math.sin(t * 0.31) * 0.5 + Math.sin(t * 0.83 + 1) * 0.3 + Math.sin(t * 2.1) * 0.12;
    U.windPrev.value = U.wind.value; U.windPhasePrev.value = U.windPhase.value;
    const wind = (lerp(0.2, 0.92, atm.storm)+.47*this.gust) * (1 + gust * 0.26);
    U.wind.value += (wind - U.wind.value) * Math.min(1, dt * 1.5);
    U.rainDrift.value += dt * U.wind.value * 5.5;
    U.windPhase.value += dt * (0.7 + U.wind.value * 1.5);

    if (atm.storm > 0.68 && this.mode !== 'title') {
      this.lightning -= dt;
      if (this.lightning <= 0) {
        const far = Math.random();
        this.lightning = lerp(11, 30, Math.random()) * lerp(1.3, 0.75, atm.storm);
        if(!this.w.calm)this.valley.strike(camera);
        atm.strike(lerp(0.75, 0.22, far) * (this.w.calm ? 0.3 : 1));
        sound.thunder(lerp(350, 3200, far));
      }
    }

    // Door and crate lid
    const want = this.doorOpen ? 1 : 0;
    this.doorAngle += clamp(want - this.doorAngle, -dt * 1.9, dt * 1.7);
    const ease = this.doorAngle * this.doorAngle * (3 - 2 * this.doorAngle);
    c.door.rotation.y = -ease * 1.75;
    physics.doorSolid(this.doorAngle < 0.35 && !(Math.abs(player.feet.x - c.doorBody.x) < 0.8 && Math.abs(player.feet.z - c.doorBody.z) < 0.33));
    this.lidOpen += (this.lidWanted - this.lidOpen) * Math.min(1, dt * 4);
    s.lid.position.copy(this.lidHome); s.lid.position.x += this.lidOpen * 0.33; s.lid.position.y += Math.sin(this.lidOpen * Math.PI) * 0.12 - this.lidOpen * 0.02;
    s.lid.rotation.z = this.lidOpen * 0.35;

    // Relay parts
    if (this.leverT > 0) this.leverT = Math.min(1, this.leverT + dt * 5);
    s.A.lever.rotation.x = lerp(0.9, -0.75, this.leverT);
    this.pullT += dt;
    const pull = this.pullT < 0.7 ? Math.sin(Math.min(1, this.pullT / 0.7) * Math.PI) : 0;
    s.B.starter.position.copy(s.B.starterAt); s.B.starter.translateZ(pull * 0.42);
    this.engine += ((this.relay.B === 2 ? 1 : 0) - this.engine) * Math.min(1, dt * 0.8);
    s.B.body.position.y = s.B.cap.y - 0.66 + (this.engine > 0.1 ? Math.sin(t * 71) * 0.0016 * this.engine : 0);
    if (this.relay.C === 1) {
      this.hz += this.cranking ? (66 - this.hz) * dt * 0.34 : -(4 + this.hz * 0.16) * dt;
      this.hz = Math.max(0, this.hz);
      const good = this.hz > 46.5 && this.hz < 53.5;
      this.tuned = clamp(this.tuned + (good ? dt : -dt * 0.7), 0, 3);
      if (this.tuned >= 3) {
        this.relay.C = 2; this.paint(s.C, true); sound.play('static', s.C.work);
        const lines = ['Relay C is on the air. Two to go, and the front is moving faster than forecast.', "Relay C is up. One left. You're losing the light, so keep that lantern close.", 'All three are holding. Get back to the station and send while you still can.'];
        this.w.ui.caption('Valley control', lines[this.done - 1], 7.5);
      }
    } else if (this.relay.C === 2) this.hz += (50 - this.hz) * Math.min(1, dt * 3);
    this.crankTurn += this.hz * dt * (this.relay.C === 2 ? 0 : 0.16);
    s.C.crank.rotation.x = this.crankTurn;
    s.C.needle.rotation.z = -((clamp(this.hz + Math.sin(t * 23) * 0.25, 18, 62) - 40) / 40) * 0.75 * Math.PI;

    // Fires burn down, faster in the rain
    if (this.mode === 'play') { this.stove = Math.max(0.18, this.stove - dt / 420); this.camp = Math.max(0, this.camp - (dt / 240) * (1 + U.rain.value)); }
    s.stoveLevel.value = this.stove * 0.8; s.fire.level.value = smooth(0, 0.3, this.camp); s.fire.flame.visible = this.camp > 0.01;
    s.fire.flame.scale.setScalar(0.55 + this.camp * 0.45);
    const flick = 0.82 + Math.sin(t * 11.3) * 0.07 + Math.sin(t * 17.9 + 2) * 0.06 + Math.sin(t * 5.1) * 0.05;
    const atCamp = camera.position.distanceToSquared(s.fire.at) < camera.position.distanceToSquared(c.stove);
    if (atCamp) { this.fireLight.position.set(s.fire.at.x, s.fire.at.y + 0.25, s.fire.at.z); this.fireLight.distance = 13; this.fireLight.intensity = this.camp * 26 * flick; }
    else if (this.inside()) { this.fireLight.position.set(c.stove.x - 0.27, c.stove.y + 0.08, c.stove.z + 0.22); this.fireLight.distance = 9; this.fireLight.intensity = this.stove * 5.5 * flick; }
    // The light has no shadow, so from outside it is kept clear of the walls and only shows through the glass
    else { this.fireLight.position.copy(c.lamp); this.fireLight.distance = 3.6; this.fireLight.intensity = 9 * flick; }

    // The second light is daylight at the cabin window, or the work lamp of a running relay
    const near = this.nearestRelay();
    if (this.mode === 'intro' && this.w.camera.position.distanceToSquared(c.radio)<2) {
      // Rake the receiver face with warm dial light and cool window fill.
      this.fireLight.position.set(-2.31,c.floor+1.04,-.38);
      this.fireLight.intensity=.38*flick;
      this.fireLight.distance=1.65;
      this.auxLight.position.set(-2.04,c.floor+1.58,.66);
      this.auxLight.color.setHex(0xb3d6ff);
      this.auxLight.intensity=1.48;
    } else if (near) { this.auxLight.position.copy(near.work); this.auxLight.color.setHex(0xffd9a6); this.auxLight.intensity = 9 * smooth(0.25, 0.6, atm.storm) + 1; }
    else {
      const day = smooth(0.15, 0.6, U.skyDim.value);
      this.auxLight.position.set(-1.9, c.floor + 1.55, 0.1).lerp(this.tmp.copy(c.lamp), 1 - day);
      this.auxLight.color.copy(U.fogColor.value).lerp(WHITE, 0.35).lerp(LAMPLIGHT, 1 - day);
      this.auxLight.intensity = this.inside() ? lerp(2.6 * flick, 1.7, day) : 0;
      if (!this.inside()) { this.auxLight.position.copy(this.hands.lightCenter); this.auxLight.color.copy(LAMPLIGHT); this.auxLight.intensity = this.hands.glow; }
    }
    this.valley.update(camera,dt,this.relay,this.camp,this.stove,atm.storm,this.w.calm);
    const lit = this.story.power > 0; this.valley.porchGlow.material.opacity = lit ? .64 : 0; c.porchBulb.emissiveIntensity = lit ? 6 : 0;
    if (!lit) { this.valley.porch.intensity = 0; if (!this.story.urban) this.valley.window.material.opacity *= .3; if (this.inside()) this.auxLight.intensity *= smooth(.15,.6,U.skyDim.value); }
    this.story.light(this.fireLight, this.auxLight);
    const blink = this.done === 3 ? 1 : 0.55 + 0.45 * Math.sign(Math.sin(t * 2.6));
    for (const [k, r] of [['A', s.A], ['B', s.B], ['C', s.C]] as const) r.lamp.emissiveIntensity = this.relay[k] === 2 ? 9 : 5 * blink + 0.4;
  }

  private nearestRelay(): Relay | null {
    const p = this.w.camera.position, s = this.w.sites;
    if (this.relay.A === 2 && p.distanceTo(s.A.work) < 32) return s.A;
    if (this.relay.B === 2 && p.distanceTo(s.B.work) < 32) return s.B;
    if (this.relay.C === 2 && p.distanceTo(s.C.work) < 32) return s.C;
    return null;
  }

  private nearestWater(out: P3): void {
    const p = this.w.camera.position;
    let best = Infinity, at = 0;
    for (let i = 0; i < STREAM.length; i += 3) { const d = (STREAM[i][0] - p.x) ** 2 + (STREAM[i][1] - p.z) ** 2; if (d < best) { best = d; at = i; } }
    out.x = STREAM[at][0]; out.y = STREAM_Y[at]; out.z = STREAM[at][1];
  }

  private finish(dt: number): void {
    const before = this.end;
    this.end += dt;
    SCREEN.fade.value=this.mode==='won'?1:smooth(.3,this.how==='shot'?2:4,this.end)*.93;
    const show = this.mode === 'won' ? 2.5 : this.how === 'shot' ? 2.6 : 5;
    if (before < show && this.end >= show) {
      const m = Math.floor(this.time / 60), sec = Math.floor(this.time % 60).toString().padStart(2, '0');
      this.w.ui.end(this.mode as 'won' | 'lost', this.mode === 'won'
        ? ['End of Chapter One.', 'Mira is alive. Rana knows where Arjun is, and Arjun has a cassette and a photograph.', `Your time: ${m} min ${sec} s`]
        : [this.how === 'shot' ? 'You can start again from the last checkpoint.' : 'Keep near fires, hot flasks and working relays. You can start again from the last checkpoint.'], this.mode==='lost' && this.how==='cold'?'The cold got there first':'');
      this.w.ui.show(this.mode as 'won' | 'lost');
    }
  }
}
const WHITE = new THREE.Color(1, 1, 1), LAMPLIGHT = new THREE.Color(1, 0.62, 0.28);
