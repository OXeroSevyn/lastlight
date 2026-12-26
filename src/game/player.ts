import * as THREE from 'three/webgpu';
import { LEVEL, shore, height, rockiness, streamDistance, trailDistance, waterHeight } from '../world/layout';
import type { Surface } from '../audio/audio';
import type { Physics } from './physics';

const STEP = 1 / 60;

/** Keyboard and mouse. Falls back to dragging when the browser refuses to capture the pointer. */
export class Input {
  readonly down = new Set<string>();
  readonly pressed = new Set<string>();
  dx = 0;
  dy = 0;
  active = false;
  /** The browser will not capture the mouse. */
  onStuck: () => void = () => undefined;
  private dragging = false;
  /** This browser never captures the mouse, so clicks count although the pointer is free. */
  private refused = false;

  constructor(private readonly el: HTMLElement, private readonly onRelease: () => void) {
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (e.code === 'Escape' || e.code === 'KeyP') { this.onRelease(); return; }
      if (!e.repeat) { this.down.add(e.code); this.pressed.add(e.code); }
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    el.addEventListener('mousedown', (e) => {
      if (!this.active) return;
      this.dragging = true;
      const code = 'Mouse' + e.button;
      // The click that captures the mouse is not also a shot
      if (this.locked || this.refused) { this.down.add(code); this.pressed.add(code); }
      if (!this.locked) this.lock();
    });
    addEventListener('mouseup', (e) => { this.dragging = false; this.down.delete('Mouse' + e.button); });
    addEventListener('contextmenu', (e) => { if (this.active) e.preventDefault(); });
    addEventListener('mousemove', (e) => {
      if (!this.active || !(this.locked || this.dragging)) return;
      // Some browsers report one huge jump right after capture
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
      this.dx += e.movementX; this.dy += e.movementY;
    });
    document.addEventListener('pointerlockchange', () => { if (!this.locked && this.active) this.onRelease(); });
  }

  get locked(): boolean { return document.pointerLockElement === this.el; }

  /** Browsers refuse for about a second after Escape, so a refusal is tried once more before asking for a click. */
  lock(again = true): void {
    const refused = () => {
      if (!this.active || this.locked) return;
      if (again) setTimeout(() => { if (this.active && !this.locked) this.lock(false); }, 1300);
      else { this.refused = true; this.onStuck(); }
    };
    try { (this.el.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(refused); } catch { refused(); }
  }
  release(): void { this.down.clear(); this.pressed.clear(); this.dragging = false; if (this.locked) document.exitPointerLock(); }
  has(...codes: string[]): boolean { return codes.some((c) => this.down.has(c)); }
  took(code: string): boolean { return this.pressed.delete(code); }
}

export class Player {
  readonly feet = new THREE.Vector3();
  readonly eye = new THREE.Vector3();
  /** The rifle is in both hands, held steady, or at the eye (0 to 1). */
  armed = false;
  steady = false;
  aiming = 0;
  shoulder = false;
  third = false;
  private readonly boom = new THREE.Vector3();
  private distance = 0;
  yaw = 0;
  bodyYaw = 0;
  pitch = 0;
  /** 0 rested, 1 out of breath. */
  exertion = 0;
  speed = 0;
  bob = true;
  onStep: (s: Surface, loud: number) => void = () => undefined;
  onLand: (hard: number) => void = () => undefined;
  private readonly prev = new THREE.Vector3();
  private readonly now = new THREE.Vector3();
  private vx = 0;
  private vz = 0;
  private waterVelocity=0;
  private vy = 0;
  private acc = 0;
  private stride = 0;
  private lastFoot = 0;
  private low = false;
  get crouched() { return this.low; }
  get grounded() { return this.physics.grounded; }
  get airTime() { return this.air; }
  sprinting = false;
  traversal?:import('./traversal').Traversal;
  fastSprint = false;
  swimming=false;
  swimTime=0;
  immersion=0;
  cold=0;
  wet=0;
  mud=0;
  private pull=0;
  private bank=0;
  private shiftWindow = 0;
  backwards = false;
  strafe = 0;
  forward = 0;
  turnRate = 0;
  private yawVelocity=0;
  support(x:number,z:number){return this.physics.support(x,this.feet.y+.36,z)}
  private eyeH = 1.62;
  private dip = 0;
  private smoothY = 0;
  private air = 0;
  private bobAmount = 0;

  constructor(private readonly physics: Physics, private readonly camera: THREE.PerspectiveCamera, private readonly floor: { y: number; hx: number; z0: number; z1: number }) {}

  place(x: number, y: number, z: number, yaw: number): void {
    this.third = false; this.distance = 0;
    this.waterVelocity=0;
    this.swimming=false;
    this.swimTime=this.immersion=this.cold=this.wet=this.mud=this.pull=this.bank=0;
    this.traversal?.reset();
    this.physics.place(x, y, z);
    this.now.x = x; this.now.y = y; this.now.z = z;
    this.prev.set(x, y, z); this.feet.set(x, y, z);
    this.vx = this.vz = this.vy = this.acc = this.stride = this.lastFoot = this.dip = this.exertion = this.air = this.bobAmount = this.speed = this.strafe = this.forward = this.turnRate = 0;
    this.fastSprint = false; this.shiftWindow = 0;
    this.yawVelocity = 0; this.smoothY = y; this.bodyYaw = this.yaw = yaw; this.pitch = 0; this.low = false; this.eyeH = 1.62;
    this.apply();
  }

  surface(): Surface {
    const { x, z } = this.feet, f = this.floor;
    if (Math.abs(x) < f.hx && z > f.z0 && z < f.z1 && this.feet.y > f.y - 0.25) return 'wood';
    if (shore(x,z)<0 && this.feet.y<LEVEL-.08) return 'water';
    if (this.feet.y > height(x, z) + 0.22) return 'wood'; // bridge, steps and decks
    if (streamDistance(x, z) < 3.4 && this.feet.y < waterHeight(x, z) - 0.12) return 'water';
    if (trailDistance(x, z) < 1.2) return 'gravel';
    return rockiness(x, z) > 0.6 ? 'rock' : 'grass';
  }

  update(dt: number, input: Input, sensitivity: number, slow: number, burden: number, frozen: boolean): void {
    const travel=this.traversal;
    if(travel)travel.sampled=false;
    if (!frozen && !travel?.kind) {
      this.yaw -= input.dx * 0.0021 * sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch - input.dy * 0.0021 * sensitivity, -1.5, 1.5);
    }
    input.dx = input.dy = 0;
    const depth=shore(this.now.x,this.now.z)<0?LEVEL-this.now.y:0;
    this.swimming=!travel?.kind && depth>(this.swimming?1.02:1.19);
    this.immersion=THREE.MathUtils.damp(this.immersion,this.swimming?1:0,8,dt);
    if(this.swimming)this.swimTime+=dt*(3.5+this.speed*1.4);
    this.low = this.physics.crouch(travel?.kind || depth>.6 ? false : frozen ? this.low : input.has('KeyC') && !input.has('KeyG'));
    const f = frozen ? 0 : Number(input.has('KeyW', 'ArrowUp')) - Number(input.has('KeyS', 'ArrowDown'));
    const s = frozen ? 0 : Number(input.has('KeyD', 'ArrowRight')) - Number(input.has('KeyA', 'ArrowLeft'));
    const len = Math.hypot(f, s) || 1, running = input.has('ShiftLeft', 'ShiftRight') && (f > 0 || (f === 0 && s !== 0)) && !this.low && !this.steady && this.exertion < 0.98;
    this.shiftWindow = Math.max(0,this.shiftWindow-dt);
    if (input.took('ShiftLeft') || input.took('ShiftRight')) {
      this.fastSprint = this.shiftWindow>0;
      this.shiftWindow = this.fastSprint ? 0 : .34;
    }
    if (!running || f<=0) this.fastSprint=false;
    const prevBody = this.bodyYaw;
    // Allow small glances at rest. Beyond that, follow with a planted pivot.
    if (!this.shoulder) { this.bodyYaw = this.yaw; this.yawVelocity=0; }
    else {
      const delta = this.yaw - this.bodyYaw;
      const arc = Math.atan2(Math.sin(delta), Math.cos(delta));
      // Lead with the gaze. Ease the pelvis up to speed and brake before alignment.
      const square=this.armed && (this.steady || this.aiming>.1);
      const follow=square || f || s || Math.abs(arc)>.31 || Math.abs(this.yawVelocity)>.055;
      const limit=square ? 13 : f || s ? 6.2 : 2.65;
      const requested=follow ? THREE.MathUtils.clamp(arc*(square ? 16 : f || s ? 10 : 6),-limit,limit) : 0;
      this.yawVelocity=THREE.MathUtils.damp(this.yawVelocity,requested,16,dt);
      this.bodyYaw+=Math.sign(this.yawVelocity)*Math.min(Math.abs(arc),Math.abs(this.yawVelocity*dt));
    }
    const dBody = Math.atan2(Math.sin(this.bodyYaw - prevBody), Math.cos(this.bodyYaw - prevBody));
    this.turnRate += (dBody / Math.max(dt, 1e-4) - this.turnRate) * (1 - Math.exp(-dt * 12));
    this.sprinting = running && !this.swimming;
    this.backwards = f < 0;
    const ground = this.surface(), wade = ground === 'water' ? 0.55 : 1;
    const pace=this.steady ? 1.3 : this.fastSprint ? 6.35 : f===0 ? 2.45 : 4.1;
    const top = this.swimming ? (running?2.05:1.28)*burden : (this.low ? .98 : running ? pace * burden : this.steady ? 1.12 : 1.54) * slow * wade * (f < 0 ? 0.75 : 1);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const wx = ((-sin * f + cos * s) / len) * top, wz = ((-cos * f - sin * s) / len) * top;
    const jump = input.took('Space');
    if(!this.swimming && travel && !travel.kind && this.grounded && !this.low && !frozen){
      travel.probe(this.physics,this.now,this.yaw,input,f>0 && s===0,running,jump,dt);
    }
    if(travel?.kind){
      const drop=travel.kind==='drop';
      travel.advance(dt,this.now,this.physics);
      this.bodyYaw=this.yaw=travel.yaw;
      this.prev.copy(this.now); this.feet.copy(this.now);
      this.vx=this.vy=this.vz=this.air=this.stride=this.speed=this.strafe=this.forward=this.acc=this.bobAmount=0;
      this.eyeH=travel.kind==='crouch'?1.05:1.62;this.smoothY=this.now.y;
      if(!travel.kind&&drop){this.dip=.09;this.onLand(.55)}
      this.view(dt);
      return;
    }
    if (!this.swimming && jump && !travel?.buffered && !frozen && this.physics.grounded && !this.low) { this.vy = 3.7; this.physics.grounded = false; this.air = 0.01; }

    this.acc = Math.min(this.acc + dt, STEP * 5);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.prev.set(this.now.x, this.now.y, this.now.z);
      const k = 1 - Math.exp(-STEP / (this.physics.grounded ? (f||s ? .115 : .075) : .4));
      this.vx += (wx - this.vx) * k; this.vz += (wz - this.vz) * k;
      if (this.physics.grounded && !f && !s && Math.hypot(this.vx,this.vz)<.055) this.vx = this.vz = 0;
      if(this.swimming){
        const dive=!frozen && input.has('KeyC') && !input.has('Space');
        const target=LEVEL-1.34+.032*Math.sin(this.swimTime);
        const buoyancy=THREE.MathUtils.clamp((target-this.now.y)*6,-1.6,input.has('Space')?3.2:1.7);
        this.vy=THREE.MathUtils.damp(this.waterVelocity,dive?-1.44:buoyancy,9,STEP);
        this.waterVelocity=this.vy;
      }else{
        this.waterVelocity=0;
        this.vy = this.physics.grounded && this.vy <= 0 ? -1.2 : Math.max(-30, this.vy - (this.vy > 0 ? 9.8 : 14.5) * STEP);
      }
      const falling = this.vy, went = this.physics.step(this.vx * STEP, this.vy * STEP, this.vz * STEP, this.now);
      if(this.swimming){this.air=0;} else if (this.physics.grounded) {
        if (this.air > 0.25) { this.dip = Math.min(0.16, -falling * 0.02); this.onLand(Math.min(1, -falling / 8)); }
        this.air = 0;
        if (this.vy < 0) this.vy = 0;
        const length=this.low ? .41 : this.speed>2.6 ? 1.18 : f<0 ? .56 : s && !f ? .38 : .74;
        this.stride += went/length;
      } else {
        this.air += STEP;
        if (this.vy > 0 && this.now.y - this.prev.y < 0.001) this.vy = 0; // hit something overhead
      }
      this.speed += (went / STEP - this.speed) * 0.2;
    }
    this.feet.lerpVectors(this.prev, this.now, this.acc / STEP);
    const bSin = Math.sin(this.bodyYaw), bCos = Math.cos(this.bodyYaw);
    this.forward = -bSin * this.vx - bCos * this.vz;
    this.strafe = bCos * this.vx - bSin * this.vz;
    this.exertion = THREE.MathUtils.clamp(this.exertion + dt * (this.swimming ? (running?.09:this.speed>.2?.022:-.06) : running && this.speed > 2.5 ? (this.fastSprint ? .105 : .055) / burden : -0.11), 0, 1);

    const foot = this.swimming ? Math.floor(this.swimTime/Math.PI) : Math.floor(this.stride);
    if (foot !== this.lastFoot) { this.lastFoot = foot; if (this.speed > 0.4) this.onStep(ground, Math.min(1, 0.32 + this.speed * 0.16) * (this.low ? 0.4 : 1)); }
    this.eyeH += ((this.low ? 1.0 : 1.62) - this.eyeH) * (1 - Math.exp(-dt * 11));
    this.dip *= Math.exp(-dt * 7);
    // Steps and bumps are eased, but a fall is not
    this.smoothY += (this.feet.y - this.smoothY) * (this.air > 0.12 ? 1 : 1 - Math.exp(-dt * 16));
    this.bobAmount += ((this.bob && this.physics.grounded ? Math.min(1, this.speed / 4) : 0) - this.bobAmount) * (1 - Math.exp(-dt * 8));
    this.phase = this.stride * Math.PI;
    this.view(dt);
  }

  private view(dt:number){
    this.apply();
    this.third = false;
    if (this.shoulder) {
      const rear = .5 + .5 * Math.cos(this.yaw - this.bodyYaw);
      this.pull=THREE.MathUtils.damp(this.pull,this.swimming?.72:this.crouched?-.12:Math.min(.48,this.speed*.09),5,dt);
      this.bank=THREE.MathUtils.damp(this.bank,this.bob?THREE.MathUtils.clamp(this.turnRate*.028,-.12,.12):0,7,dt);
      const near=this.aiming;
      const boom = this.boom.set(.10 + .42 * rear+this.bank+near*.06,-.20 + .11 * rear+this.pull*.56+near*.07,(1.28 + .54 * rear+this.pull)*(1-.36*near)).applyQuaternion(this.camera.quaternion);
      const length = boom.length();
      const limit = this.physics.cameraDistance(this.eye,boom.normalize(),length);
      this.distance = Math.min(limit,this.distance+dt*5);
      this.third = this.distance>.64;
      if(this.third) this.camera.position.addScaledVector(boom,this.distance);
    } else this.distance=0;
    if(this.swimming){
      const level=this.eye.y-LEVEL;
      const eased=THREE.MathUtils.smoothstep(level,-.92,.12);
      this.camera.position.y=THREE.MathUtils.lerp(Math.min(LEVEL-.06,this.camera.position.y),Math.max(LEVEL+.08,this.camera.position.y),eased);
    }
  }

  /** Walking rhythm: one half-turn per step. */
  phase = 0;
  get sway(): number { return this.bobAmount; }

  private apply(): void {
    const a = this.bobAmount, up = Math.sin(this.phase * 2) * 0.026 * a, side = Math.sin(this.phase) * 0.02 * a;
    this.eye.set(this.feet.x + Math.cos(this.yaw) * side, this.smoothY + this.eyeH + up - this.dip, this.feet.z - Math.sin(this.yaw) * side);
    this.camera.position.copy(this.eye);
    this.camera.rotation.set(this.pitch - this.dip * 0.25, this.yaw, Math.sin(this.phase) * 0.0028 * a, 'YXZ');
  }
}
