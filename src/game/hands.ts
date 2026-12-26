import * as THREE from 'three/webgpu';
import { Technician, type Item } from './technician';
import { T } from '../gfx/tsl';
import { model } from '../gfx/assets';
import { U } from '../gfx/world-uniforms';
import { LAMP, BREATH, buildBreath } from '../world/weather';
import type { Player } from './player';
import type { Held } from './weapon';

// Contact points in the original prop meshes, before scale and rotation.
const contact = {
  can: new THREE.Vector3(.026,.442,-.004),
  coil: new THREE.Vector3(0,0,-.155),
  fuse: new THREE.Vector3(),
};

/** What the player carries: the lantern on the left, a part on the right. Both trail behind the view a little. */
export class Hands {
  readonly actor = new Technician();
  lantern = false;
  /** The rifle, once Arjun has one. */
  held: Held | null = null;
  /** How strongly the lantern lights what is around the player, for the shared fill light. */
  glow = 0;
  readonly lightCenter = new THREE.Vector3();
  private readonly rig = new THREE.Group();
  private readonly lamp = new THREE.Group();
  private readonly spot = new THREE.SpotLight(0xffb469, 0, 38, 1.02, 0.95, 1.7);
  private readonly puff = buildBreath(true);
  private readonly chimney = new THREE.MeshBasicNodeMaterial({transparent:true, depthWrite:false, fog:false});
  private readonly flame: THREE.Mesh;
  private readonly carried: Record<Item, THREE.Object3D>;
  private readonly target = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private current: Item | null = null;
  private raise = 0;
  private swing=new THREE.Vector2();
  private angularSpeed=new THREE.Vector2();
  private velocity=new THREE.Vector2();
  private lit = 0;
  private itemUp = 0;

  constructor(scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, source: Record<Item, THREE.Object3D>) {
    const body = model('Lantern_01');
    body.traverse((o) => {
      o.castShadow = false;
      if ((o as THREE.Mesh).isMesh && /glass/i.test(o.name)) (o as THREE.Mesh).material = this.chimney;
    });
    // A bright wick behind tinted glass with a darker rim.
    const edge = T.normalView.z.abs().clamp(0,1);
    this.chimney.colorNode = T.mix(T.vec3(.65,.14,.018),T.vec3(3.8,1.18,.16),edge.pow(2)).mul(LAMP);
    scene.add(this.puff);
    body.position.y = -0.29;
    this.flame = new THREE.Mesh(new THREE.SphereGeometry(0.013, 12, 10).scale(1, 1.9, 1), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(9, 4.6, 1.5), fog: false }));
    this.flame.position.y = -0.195;
    this.lamp.add(body, this.flame);
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(1024, 1024);
    this.spot.shadow.camera.near = 0.35;
    this.spot.shadow.camera.far = 30;
    this.spot.shadow.normalBias = 0.05;
    this.spot.shadow.bias = -0.0006;
    this.spot.shadow.autoUpdate = false;
    this.spot.shadow.needsUpdate = true;
    this.spot.position.set(-0.24, -0.12, -0.5);
    this.spot.target.position.set(-0.05, -0.55, -6);
    this.rig.add(this.lamp, this.spot, this.spot.target);
    this.carried = {} as Record<Item, THREE.Object3D>;
    for (const k of ['fuse', 'can', 'coil'] as const) {
      const o = source[k].clone(true);
      o.traverse((c) => { c.castShadow = false; });
      o.rotation.set(k === 'coil' ? Math.PI/2 : 0, 0, k === 'fuse' ? Math.PI/2 : 0);
      o.scale.multiplyScalar(k === 'coil' ? .9 : k === 'can' ? .95 : 1);
      o.visible = false;
      this.rig.add(o); this.carried[k] = o;
    }
    scene.add(this.rig);
  }

  get heldItem() { return this.current; }
  show(item: Item): void { if (this.current) this.carried[this.current].visible = false; this.current = item; this.carried[item].visible = true; this.itemUp = 0; }
  hide(item: Item): void { this.carried[item].visible = false; if (this.current === item) this.current = null; }
  reset(): void { this.swing.set(0,0); this.angularSpeed.set(0,0); this.velocity.set(0,0); this.lantern = false; this.raise = this.lit = 0; for (const k of ['fuse', 'can', 'coil'] as const) this.carried[k].visible = false; this.current = null; this.rig.quaternion.copy(this.camera.quaternion); }

  update(dt: number, player: Player, active:boolean): void {
    const t = U.time.value, a = player.sway;
    this.rig.position.copy(active ? player.eye : this.camera.position);
    if (active && player.third) this.rig.rotation.set(0,player.bodyYaw,0);
    else {
      if (this.rig.quaternion.angleTo(this.camera.quaternion) > 0.5) this.rig.quaternion.slerp(this.camera.quaternion, 0.6);
      this.rig.quaternion.slerp(this.camera.quaternion, 1 - Math.exp(-dt * 15));
    }
    // Both hands on the rifle: the lantern hangs from the belt and still burns
    const armed=player.armed || (this.held?.raise ?? 0)>.05;
    const stowed=player.swimming || !!player.traversal?.handsBusy || armed;
    const belt=armed && !player.swimming;
    this.raise += ((this.lantern && !stowed ? 1 : 0) - this.raise) * (1 - Math.exp(-dt * 6));
    this.lit += ((this.lantern && (belt || this.raise > 0.4) ? 1 : 0) - this.lit) * (1 - Math.exp(-dt * 5));
    const flick = 0.93 + Math.sin(t * 12.7) * 0.035 + Math.sin(t * 7.3 + 1) * 0.035;
    this.lamp.visible = active && !stowed && this.raise > 0.01;
    // On a narrow screen both hands move in, so they stay in the picture
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect;
    this.lamp.position.set(-Math.min(0.34, half * 0.42) + Math.sin(player.phase) * 0.012 * a, -0.18 - (1 - this.raise) * 0.5 + Math.sin(player.phase * 2) * 0.009 * a, -0.81);
    // Damped pendulum around the actual handle. Sudden stops and turns
    // continue to move the lamp without separating it from the grip.
    const h=THREE.MathUtils.clamp(dt,.001,.06);
    const ax=THREE.MathUtils.clamp((player.strafe-this.velocity.x)/h-player.turnRate*player.forward,-9,9);
    const az=THREE.MathUtils.clamp((player.forward-this.velocity.y)/h+player.turnRate*player.strafe,-9,9);
    this.velocity.set(player.strafe,player.forward);
    const sub=Math.ceil(h*100),step=h/sub;
    for(let i=0;i<sub;i++){
      this.angularSpeed.x+=step*(-48*this.swing.x-6.5*this.angularSpeed.x-az*1.9+Math.sin(player.phase*2)*a*3);
      this.angularSpeed.y+=step*(-48*this.swing.y-6.5*this.angularSpeed.y-ax*1.9+Math.sin(player.phase)*a*3.8);
      this.swing.addScaledVector(this.angularSpeed,step).clampLength(0,.33);
    }
    this.lamp.rotation.set(this.swing.x,player.third ? .43 : -.09,this.swing.y+Math.sin(t*1.3)*.012);
    const breath = Math.sin(BREATH.age.value*Math.PI*2);
    this.lamp.position.y += breath*.007*(1+player.exertion);
    this.itemUp += (1 - this.itemUp) * (1 - Math.exp(-dt * 6));
    const depth = this.current === 'fuse' ? .46 : .64;
    const handY = this.current==='can' ? -.315 : this.current==='fuse' ? -.145 : -.21;
    this.target.set(Math.min(.30, half*.62*depth), handY-(1-this.itemUp)*.4 + Math.sin(player.phase*2+.5)*.011*a, -depth);
    this.actor.update(dt,player,player.third,active,stowed?0:this.raise,this.rig,this.lamp,stowed?null:this.current,this.target,this.held);
    if(belt && active){
      this.lamp.visible=this.lantern && player.third;
      this.lamp.position.set(-.21,(player.crouched?-.33:-.62),.02);
      this.lamp.rotation.set(this.swing.x,.43,this.swing.y);
    }
    if (this.current) {
      const o = this.carried[this.current];
      o.visible=active && !stowed;
      if(this.current==='can') o.rotation.y = player.third && !player.crouched ? Math.PI/2 : 0;
      this.offset.copy(contact[this.current]).multiply(o.scale).applyQuaternion(o.quaternion);
      o.position.copy(this.target).sub(this.offset);
    }
    BREATH.third.value = active && player.third ? 1 : 0;
    this.puff.visible = !!BREATH.third.value && !player.swimming;
    if(this.puff.visible) {
      this.actor.mouth.getWorldPosition(this.puff.position);
      const grow = Math.pow(BREATH.age.value,.65), distance = .06+grow*.55;
      this.puff.position.x -= Math.sin(player.bodyYaw)*distance;
      this.puff.position.z -= Math.cos(player.bodyYaw)*distance;
      this.puff.position.y += grow*.14;
      this.puff.scale.setScalar(.055+grow*.29);
      this.puff.quaternion.copy(this.camera.quaternion);
    }
    this.chimney.opacity = .14+.45*this.lit*flick;

    this.spot.position.set(0,-.14,0).applyQuaternion(this.lamp.quaternion).add(this.lamp.position);
    if(belt && !player.third)this.spot.position.set(-.2,-.34,-.12);
    this.flame.visible = this.lit > 0.05;
    this.flame.scale.setScalar(0.7 + this.lit * 0.3 * flick);
    this.flame.getWorldPosition(this.lightCenter);
    this.spot.intensity = 30 * this.lit * flick;
    this.glow = this.lit * flick;
    LAMP.value = this.lit;
    // A moving lamp needs the current pose in its shadow map.
    this.spot.shadow.needsUpdate = this.lit > 0.02;
  }
}
