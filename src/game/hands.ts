import * as THREE from 'three/webgpu';
import { model } from '../gfx/assets';
import { U } from '../gfx/world-uniforms';
import { LAMP } from '../world/weather';
import type { Player } from './player';

type Item = 'fuse' | 'can' | 'coil';

/** What the player carries: the lantern on the left, a part on the right. Both trail behind the view a little. */
export class Hands {
  lantern = false;
  /** How strongly the lantern lights what is around the player, for the shared fill light. */
  glow = 0;
  private readonly rig = new THREE.Group();
  private readonly lamp = new THREE.Group();
  private readonly spot = new THREE.SpotLight(0xffb469, 0, 38, 1.02, 0.95, 1.7);
  private readonly flame: THREE.Mesh;
  private readonly carried: Record<Item, THREE.Object3D>;
  private current: Item | null = null;
  private raise = 0;
  private lit = 0;
  private itemUp = 0;
  private frame = 0;

  constructor(scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, source: Record<Item, THREE.Object3D>) {
    const body = model('Lantern_01');
    body.traverse((o) => { o.castShadow = false; });
    body.position.y = -0.29;
    this.flame = new THREE.Mesh(new THREE.SphereGeometry(0.013, 12, 10).scale(1, 1.9, 1), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(9, 4.6, 1.5), fog: false }));
    this.flame.position.y = -0.165;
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
    const pose: Record<Item, [number, number, number, number, number]> = { fuse: [0.21, -0.19, -0.42, 0.5, 1], can: [0.36, -0.62, -0.62, 1.35, 0.95], coil: [0.32, -0.36, -0.58, 0.4, 0.9] };
    this.carried = {} as Record<Item, THREE.Object3D>;
    for (const k of ['fuse', 'can', 'coil'] as const) {
      const o = source[k].clone(true), [x, y, z, ry, s] = pose[k];
      o.traverse((c) => { c.castShadow = false; });
      o.position.set(x, y, z); o.rotation.set(k === 'coil' ? 1.1 : k === 'fuse' ? 0.4 : 0, ry, k === 'fuse' ? 0.6 : 0); o.scale.multiplyScalar(s);
      o.userData.y = y; o.userData.x = x; o.visible = false;
      this.rig.add(o); this.carried[k] = o;
    }
    scene.add(this.rig);
  }

  show(item: Item): void { if (this.current) this.carried[this.current].visible = false; this.current = item; this.carried[item].visible = true; this.itemUp = 0; }
  hide(item: Item): void { this.carried[item].visible = false; if (this.current === item) this.current = null; }
  reset(): void { this.lantern = false; this.raise = this.lit = 0; for (const k of ['fuse', 'can', 'coil'] as const) this.carried[k].visible = false; this.current = null; this.rig.quaternion.copy(this.camera.quaternion); }

  update(dt: number, player: Player): void {
    const t = U.time.value, a = player.sway;
    this.rig.position.copy(this.camera.position);
    if (this.rig.quaternion.angleTo(this.camera.quaternion) > 0.5) this.rig.quaternion.slerp(this.camera.quaternion, 0.6);
    this.rig.quaternion.slerp(this.camera.quaternion, 1 - Math.exp(-dt * 15));
    this.raise += ((this.lantern ? 1 : 0) - this.raise) * (1 - Math.exp(-dt * 6));
    this.lit += ((this.lantern && this.raise > 0.4 ? 1 : 0) - this.lit) * (1 - Math.exp(-dt * 5));
    const flick = 0.93 + Math.sin(t * 12.7) * 0.035 + Math.sin(t * 7.3 + 1) * 0.035;
    this.lamp.visible = this.raise > 0.01;
    // On a narrow screen both hands move in, so they stay in the picture
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect;
    this.lamp.position.set(-Math.min(0.36, half * 0.4) + Math.sin(player.phase) * 0.012 * a, -0.2 - (1 - this.raise) * 0.5 + Math.sin(player.phase * 2) * 0.009 * a, -0.62);
    this.lamp.rotation.set(Math.sin(player.phase * 2) * 0.05 * a, 0.5, Math.sin(player.phase) * 0.09 * a + Math.sin(t * 1.3) * 0.012);
    this.flame.visible = this.lit > 0.05;
    this.flame.scale.setScalar(0.7 + this.lit * 0.3 * flick);
    this.spot.intensity = 30 * this.lit * flick;
    this.glow = this.lit * flick;
    LAMP.value = this.lit;
    // The lamp's shadow is redrawn every other frame, and not at all while it is out
    this.spot.shadow.needsUpdate = this.lit > 0.02 && (this.frame++ & 1) === 1;
    this.itemUp += (1 - this.itemUp) * (1 - Math.exp(-dt * 6));
    if (this.current) {
      const o = this.carried[this.current];
      o.position.x = Math.min(o.userData.x as number, half * 0.62 * -o.position.z);
      o.position.y = (o.userData.y as number) - (1 - this.itemUp) * 0.4 + Math.sin(player.phase * 2 + 0.5) * 0.011 * a;
    }
  }
}
