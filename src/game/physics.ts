import type * as Rapier from '@dimforge/rapier3d-compat';
import type { BoxBody } from '../world/builder';
import type { RockBody, TreeBody } from '../world/vegetation';
import { LEVEL, shore, height, physicsGrid, PLAY, streamDistance, waterHeight } from '../world/layout';

type R = typeof Rapier;
export const RADIUS = 0.3, STAND = 0.55, CROUCH = 0.22;

/** Everything solid, and the capsule that walks among it. */
export class Physics {
  private readonly world: Rapier.World;
  private readonly body: Rapier.RigidBody;
  private readonly capsule: Rapier.Collider;
  private readonly control: Rapier.KinematicCharacterController;
  private door: Rapier.Collider | null = null;
  private readonly move = { x: 0, y: 0, z: 0 };
  private half = STAND;
  grounded = false;

  static async create(): Promise<Physics> {
    const r = await import('@dimforge/rapier3d-compat');
    await r.init();
    return new Physics(r);
  }

  private constructor(private readonly r: R) {
    this.world = new r.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
    const g = physicsGrid();
    this.world.createCollider(r.ColliderDesc.heightfield(g.cells, g.cells, g.data, { x: g.size, y: 1, z: g.size }));
    // Invisible limits just inside the dense trees
    for (const s of [-1, 1]) {
      this.world.createCollider(r.ColliderDesc.cuboid(1, 120, PLAY + 4).setTranslation(s * (PLAY + 1), 60, 0));
      this.world.createCollider(r.ColliderDesc.cuboid(PLAY + 4, 120, 1).setTranslation(0, 60, s * (PLAY + 1)));
    }
    this.body = this.world.createRigidBody(r.RigidBodyDesc.kinematicPositionBased());
    this.capsule = this.world.createCollider(r.ColliderDesc.capsule(STAND, RADIUS), this.body);
    const c = this.world.createCharacterController(0.02);
    c.enableAutostep(0.32, 0.12, false);
    c.enableSnapToGround(0.3);
    c.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    c.setMinSlopeSlideAngle((56 * Math.PI) / 180);
    this.control = c;
  }

  private readonly solids: Rapier.Collider[] = [];
  /** Window panes: they stop a person, but not a look or a bullet. */
  private readonly panes = new Map<number, number>();
  addBoxes(list: BoxBody[]): void {
    for (const b of list) this.solids[this.solids.length] = this.world.createCollider(this.r.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setTranslation(b.x, b.y, b.z).setRotation(b.q));
  }

  /** Marks one box, by its number in the builder's list, as glass. */
  pane(index: number, id: number): void { const c = this.solids[index]; if (c) this.panes.set(c.handle, id); }
  paneSolid(index: number, on: boolean): void { this.solids[index]?.setEnabled(on); }
  private readonly through = (c: Rapier.Collider) => !this.panes.has(c.handle) && c.handle !== this.ranger?.handle;

  /** The first thing a bullet meets, with the panes it went through on the way. */
  shot(from: Rapier.Vector, dir: Rapier.Vector, max: number): { t: number; normal: Rapier.Vector | null; panes: number[] } {
    const ray = new this.r.Ray(from, dir), hit = this.world.castRayAndGetNormal(ray, max, true, undefined, undefined, this.capsule, undefined, this.through);
    const t = hit ? hit.timeOfImpact : max, panes: number[] = [];
    this.world.intersectionsWithRay(ray, t, true, (k) => { const id = this.panes.get(k.collider.handle); if (id !== undefined) panes.push(id); return true; });
    return { t, normal: hit ? hit.normal : null, panes };
  }
  /** True when nothing but glass stands between two points. */
  sight(a: Rapier.Vector, b: Rapier.Vector): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l = Math.hypot(dx, dy, dz);
    return l < .3 || !this.world.castRay(new this.r.Ray(a, { x: dx / l, y: dy / l, z: dz / l }), l - .12, true, undefined, undefined, this.capsule, undefined, this.through);
  }

  private ranger?:Rapier.Collider;
  rangerClear(x:number,y:number,z:number){
    return !this.world.intersectionWithShape({x,y:y+1.05,z},{x:0,y:0,z:0,w:1},new this.r.Capsule(.45,.48),
      undefined,undefined,this.ranger,this.body);
  }
  /** The ground under one of Dev's boots, or null where there is none within a step. */
  tread(x:number,y:number,z:number):number|null {
    const hit=this.world.castRay(new this.r.Ray({x,y:y+.5,z},{x:0,y:-1,z:0}),1,true,undefined,undefined,this.ranger,this.body);
    return hit?y+.5-hit.timeOfImpact:null;
  }
  moveRanger(p:Rapier.Vector){this.ranger?.setTranslation({x:p.x,y:p.y+.83,z:p.z})}
  addRanger(p:Rapier.Vector){
    this.ranger=this.world.createCollider(this.r.ColliderDesc.cylinder(.81,.235).setTranslation(p.x,p.y+.83,p.z));
  }

  addTrees(list: TreeBody[]): void {
    for (const t of list) this.world.createCollider(this.r.ColliderDesc.cylinder(t.h > 1 ? 2 : t.h, t.r).setTranslation(t.x, t.y + (t.h > 1 ? 1.7 : 0), t.z));
  }

  addRocks(list: RockBody[]): void {
    for (const k of list) {
      const p = k.geometry.getAttribute('position'), stride = Math.max(1, Math.floor(p.count / 260)), pts: number[] = [];
      const c = Math.cos(k.yaw), s = Math.sin(k.yaw), side = Math.sin(k.phase * 5);
      for (let i = 0; i < p.count; i += stride) { // same placement as the shader in scatter.ts
        const x = p.getX(i) * k.s, y = p.getY(i) * k.s, z = p.getZ(i) * k.s, lean = y * k.lean;
        pts.push(x * c + z * s + lean + k.x, y + k.y, z * c - x * s + lean * side + k.z);
      }
      const hull = this.r.ColliderDesc.convexHull(new Float32Array(pts));
      if (hull) this.world.createCollider(hull);
    }
  }

  setDoor(b: { x: number; y: number; z: number; hx: number; hy: number; hz: number }): void {
    this.door = this.world.createCollider(this.r.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setTranslation(b.x, b.y, b.z));
  }
  doorSolid(on: boolean): void { this.door?.setEnabled(on); }

  /** Feet position to capsule centre. */
  private get lift(): number { return this.half + RADIUS + 0.02; }

  place(x: number, feet: number, z: number): void {
    this.half = STAND;
    this.capsule.setHalfHeight(STAND);
    this.body.setTranslation({ x, y: feet + this.lift, z }, true);
    this.body.setNextKinematicTranslation({ x, y: feet + this.lift, z });
    this.world.step();
    this.grounded = true;
  }

  /** Changes height with the feet staying put. Refuses to stand up under something low. */
  crouch(on: boolean): boolean {
    const want = on ? CROUCH : STAND;
    if (want === this.half) return on;
    const t = this.body.translation(), feet = t.y - this.lift;
    if (!on) {
      const ray = new this.r.Ray({ x: t.x, y: t.y, z: t.z }, { x: 0, y: 1, z: 0 });
      if (this.world.castRay(ray, STAND * 2 + RADIUS + 0.05, true, undefined, undefined, this.capsule)) return true;
    }
    this.half = want;
    this.capsule.setHalfHeight(want);
    this.body.setTranslation({ x: t.x, y: feet + this.lift, z: t.z }, true);
    return on;
  }

  // Sample the actual solid under a proposed footfall, ignoring the player.
  support(x:number, ceiling:number, z:number) {
    const hit=this.world.castRayAndGetNormal(new this.r.Ray({x,y:ceiling,z},{x:0,y:-1,z:0}),
      4.4,true,undefined,undefined,this.capsule);
    if(!hit || hit.normal.y<.74) return null;
    if(ceiling-hit.timeOfImpact<LEVEL-.7 && shore(x,z)<0)return null;
    return {y:ceiling-hit.timeOfImpact,normal:hit.normal,box:hit.collider.shapeType()===this.r.ShapeType.Cuboid};
  }

  room(x:number,y:number,z:number) {
    return !this.world.intersectionWithShape({x,y:y+.9,z},{x:0,y:0,z:0,w:1},
      this.capsule.shape,undefined,undefined,this.capsule);
  }

  /** One fixed step. Writes the new feet position into `out` and returns how far it really went. */
  step(dx: number, dy: number, dz: number, out: { x: number; y: number; z: number }): number {
    this.move.x = dx; this.move.y = dy; this.move.z = dz;
    this.control.computeColliderMovement(this.capsule, this.move);
    const m = this.control.computedMovement(), t = this.body.translation();
    this.grounded = this.control.computedGrounded();
    // Ignore the sideways component of the downward ground probe at rest.
    if (this.grounded && dx === 0 && dz === 0) { m.x = 0; m.z = 0; }
    let y = t.y + m.y;
    // Never fall through the ground, whatever else goes wrong
    const floor = height(t.x + m.x, t.z + m.z) + this.lift - 0.06;
    if (y < floor) { y = floor; this.grounded = true; }
    this.body.setNextKinematicTranslation({ x: t.x + m.x, y, z: t.z + m.z });
    this.world.step();
    out.x = t.x + m.x; out.y = y - this.lift; out.z = t.z + m.z;
    return Math.hypot(m.x, m.z);
  }

  // Find a reachable support surface on terrain, floors, bridges or furniture.
  dropHeight(eye: Rapier.Vector, x:number, z:number): number | null {
    const ray = new this.r.Ray({x,y:eye.y,z},{x:0,y:-1,z:0});
    const hit = this.world.castRayAndGetNormal(ray,2.08,true,undefined,undefined,this.capsule);
    if (!hit || hit.normal.y < .78 || hit.timeOfImpact < .55) return null;
    const y = eye.y-hit.timeOfImpact;
    if (streamDistance(x,z)<3.4 && y<waterHeight(x,z)) return null;
    return this.clear(eye.x,eye.y,eye.z,x,y+.10,z) ? y : null;
  }

  cameraDistance(a: Rapier.Vector, dir: Rapier.Vector, distance:number):number {
    const hit = this.world.castRay(new this.r.Ray(a,dir),distance+.2,true,undefined,undefined,this.capsule);
    return hit ? Math.max(0,hit.timeOfImpact-.2) : distance;
  }

  /** True when nothing solid stands between two points. */
  clear(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.hypot(dx, dy, dz);
    if (l < 0.5) return true;
    const ray = new this.r.Ray({ x: ax, y: ay, z: az }, { x: dx / l, y: dy / l, z: dz / l });
    return !this.world.castRay(ray, l - 0.45, false, undefined, undefined, this.capsule);
  }
}
