import * as T from 'three/webgpu';

type V = { x: number; y: number; z: number };
interface Puff { mesh: T.Mesh; mat: T.MeshBasicNodeMaterial; age: number; life: number; v: T.Vector3; grow: number; size: number; alpha: number; fall: number; spin: number }
interface Bit { mesh: T.Mesh; v: T.Vector3; w: T.Vector3; age: number; life: number; floor: number }

function sheet(draw: (g: CanvasRenderingContext2D, n: number) => void): T.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  draw(c.getContext('2d')!, 128);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}
export const softDot = () => sheet((g, n) => {
  const f = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  f.addColorStop(0, '#fff'); f.addColorStop(.35, '#ffffff99'); f.addColorStop(1, '#fff0');
  g.fillStyle = f; g.fillRect(0, 0, n, n);
});
const star = () => sheet((g, n) => {
  g.translate(n / 2, n / 2);
  for (let i = 0; i < 9; i++) {
    g.save(); g.rotate(i * 2.4); g.scale(1, .16 + (i % 3) * .07);
    const l = n * (.3 + (i % 4) * .06), f = g.createRadialGradient(0, 0, 0, 0, 0, l);
    f.addColorStop(0, '#fff'); f.addColorStop(.4, '#ffd89acc'); f.addColorStop(1, '#ff7a1800');
    g.fillStyle = f; g.fillRect(-l, -l, l * 2, l * 2); g.restore();
  }
});

/** Everything short-lived in a gunfight. All of it is pooled, so nothing is built while shots are flying. */
export class Effects {
  readonly group = new T.Group();
  /** Where the last shot flashed, for the shared light. */
  readonly flashAt = new T.Vector3();
  flash = 0;
  private readonly puffs: Puff[] = [];
  private readonly glows: Puff[] = [];
  private readonly lines: Puff[] = [];
  private readonly shards: Bit[] = [];
  private readonly brass: Bit[] = [];
  private n = { puffs: 0, glows: 0, lines: 0, shards: 0, brass: 0 };
  private readonly tmp = new T.Vector3();
  private readonly q = new T.Quaternion();

  constructor(scene: T.Scene, private readonly ground: (x: number, z: number) => number) {
    const dot = softDot(), flare = star(), plane = new T.PlaneGeometry(1, 1);
    const make = (count: number, list: Puff[], map: T.Texture, add: boolean, geo: T.BufferGeometry = plane) => {
      for (let i = 0; i < count; i++) {
        const mat = new T.MeshBasicNodeMaterial({ map, transparent: true, depthWrite: false, opacity: 0, side: T.DoubleSide });
        if (add) { mat.blending = T.AdditiveBlending; mat.fog = false; }
        const mesh = new T.Mesh(geo, mat); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 6;
        this.group.add(mesh);
        list.push({ mesh, mat, age: 1, life: 0, v: new T.Vector3(), grow: 0, size: 1, alpha: 1, fall: 0, spin: 0 });
      }
    };
    make(40, this.puffs, dot, false); make(10, this.glows, flare, true);
    make(14, this.lines, dot, true, new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    const glass = new T.MeshStandardNodeMaterial({ color: 0xc4d6d4, roughness: .08, transparent: true, opacity: .5, side: T.DoubleSide });
    const tri = new T.BufferGeometry(); tri.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, .07, .012, 0, .022, .09, 0], 3)); tri.computeVertexNormals();
    const metal = new T.MeshStandardNodeMaterial({ color: 0xc39a4c, roughness: .3, metalness: .9 });
    const shell = new T.CylinderGeometry(.0052, .0058, .052, 8).rotateX(Math.PI / 2);
    const bits = (count: number, list: Bit[], geo: T.BufferGeometry, mat: T.Material) => {
      for (let i = 0; i < count; i++) { const mesh = new T.Mesh(geo, mat); mesh.visible = false; this.group.add(mesh); list.push({ mesh, v: new T.Vector3(), w: new T.Vector3(), age: 9, life: 0, floor: 0 }); }
    };
    bits(60, this.shards, tri, glass); bits(10, this.brass, shell, metal);
    scene.add(this.group);
  }

  private take(kind: 'puffs' | 'glows' | 'lines'): Puff { const list = this[kind], p = list[this.n[kind]++ % list.length]; p.age = 0; p.mesh.visible = true; p.spin = Math.random() * 6; return p; }
  puff(at: V, color: number, size: number, life: number, v: V, alpha = .5, grow = 2, fall = 0): void {
    const p = this.take('puffs'); p.mesh.position.set(at.x, at.y, at.z); p.mat.color.setHex(color); p.size = size; p.life = life; p.v.set(v.x, v.y, v.z); p.alpha = alpha; p.grow = grow; p.fall = fall;
  }
  muzzle(at: T.Vector3, dir: T.Vector3, heavy = false, own = false): void {
    const g = this.take('glows'); g.mesh.position.copy(at).addScaledVector(dir, .06); g.size = (heavy ? .8 : .52) * (own ? .5 : 1); g.life = .055; g.alpha = own ? .8 : 1; g.grow = .5; g.mat.color.setRGB(5, 3.1, 1.3); g.v.set(0, 0, 0);
    for (let i = 0; i < 3; i++) this.puff(this.tmp.copy(at).addScaledVector(dir, .1 + i * .14), 0x9a9c9e, .1 + i * .05, .5 + i * .22, { x: dir.x * (2.2 - i * .5), y: dir.y * 2 + .32, z: dir.z * (2.2 - i * .5) }, own ? .13 : .22, 4);
    this.flashAt.copy(at).addScaledVector(dir, .25); this.flash = 1;
  }
  tracer(from: T.Vector3, to: T.Vector3): void {
    const p = this.take('lines'), l = from.distanceTo(to); if (l < 3) { p.mesh.visible = false; p.age = 1; p.life = 0; return; }
    p.v.subVectors(to, from).divideScalar(l); p.size = l; p.life = Math.min(.16, l / 340); p.alpha = .55; p.mat.color.setRGB(3.4, 2.3, 1.1);
    p.mesh.position.copy(from); p.grow = 0; p.fall = 0;
    p.mesh.quaternion.setFromUnitVectors(this.tmp.set(0, 0, 1), p.v);
  }
  impact(at: V, n: V | null, dark = false): void {
    const d = n ?? { x: 0, y: 1, z: 0 };
    for (let i = 0; i < 4; i++) this.puff(at, dark ? 0x3a3129 : 0x8c8273, .1 + i * .05, .4 + i * .16, { x: d.x * (1.3 + i * .5) + (Math.random() - .5), y: d.y * 1.4 + .6 + Math.random() * .6, z: d.z * (1.3 + i * .5) + (Math.random() - .5) }, .42, 4.4, 2.6);
  }
  blood(at: V, dir: V): void {
    for (let i = 0; i < 4; i++) this.puff(at, 0x3f0907, .07 + i * .03, .26 + i * .07, { x: dir.x * (1.5 + i) + (Math.random() - .5) * .8, y: .5 + Math.random() * .7, z: dir.z * (1.5 + i) + (Math.random() - .5) * .8 }, .62, 3.2, 5);
  }
  private toss(kind: 'shards' | 'brass', at: V, v: V, life: number, floor: number): void {
    const list = this[kind], b = list[this.n[kind]++ % list.length];
    b.mesh.visible = true; b.mesh.position.set(at.x, at.y, at.z); b.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); b.mesh.scale.setScalar(kind === 'shards' ? .5 + Math.random() * 1.3 : 1);
    b.v.set(v.x, v.y, v.z); b.w.set(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(24); b.age = 0; b.life = life; b.floor = floor;
  }
  shatter(at: T.Vector3, out: T.Vector3, w: number, h: number, push: number, floor: number): void {
    const side = this.tmp.set(out.z, 0, -out.x).clone();
    for (let i = 0; i < 30; i++) {
      const a = (Math.random() - .5) * w, b = (Math.random() - .5) * h, k = push * (.4 + Math.random() * 2.2);
      this.toss('shards', { x: at.x + side.x * a, y: at.y + b, z: at.z + side.z * a }, { x: out.x * k + (Math.random() - .5), y: Math.random() * 1.2, z: out.z * k + (Math.random() - .5) }, 7, floor + .012);
    }
  }
  casing(at: T.Vector3, right: T.Vector3): void { this.toss('brass', at, { x: right.x * 1.7, y: 1.8, z: right.z * 1.7 }, 6, this.ground(at.x, at.z) + .01); }

  clear(): void {
    for (const p of [...this.puffs, ...this.glows, ...this.lines]) { p.mesh.visible = false; p.life = 0; }
    for (const b of [...this.shards, ...this.brass]) { b.mesh.visible = false; b.life = 0; }
    this.flash = 0;
  }
  update(dt: number, camera: T.Camera): void {
    this.flash = Math.max(0, this.flash - dt * 15);
    for (const p of [...this.puffs, ...this.glows]) {
      if (!p.mesh.visible) continue;
      p.age += dt; const u = p.age / p.life;
      if (u >= 1) { p.mesh.visible = false; continue; }
      p.v.y -= p.fall * dt; p.mesh.position.addScaledVector(p.v, dt); p.v.multiplyScalar(1 - Math.min(.9, dt * 3.2));
      p.mesh.quaternion.copy(camera.quaternion).multiply(this.q.setFromAxisAngle(this.tmp.set(0, 0, 1), p.spin));
      p.mesh.scale.setScalar(p.size * (1 + p.grow * u)); p.mat.opacity = p.alpha * (1 - u) * (1 - u * .4);
    }
    for (const p of this.lines) {
      if (!p.mesh.visible) continue;
      p.age += dt; const u = p.age / Math.max(p.life, .001);
      if (u >= 1) { p.mesh.visible = false; continue; }
      const len = Math.min(p.size, 7), at = Math.min(p.size - len / 2, u * p.size);
      p.mesh.position.addScaledVector(p.v, at - p.grow); p.grow = at;
      const wide = .012 + camera.position.distanceTo(p.mesh.position) * .0011;
      p.mesh.scale.set(wide, 1, len); p.mat.opacity = p.alpha;
    }
    for (const b of [...this.shards, ...this.brass]) {
      if (!b.mesh.visible) continue;
      b.age += dt; if (b.age > b.life) { b.mesh.visible = false; continue; }
      if (b.mesh.position.y <= b.floor && b.v.y <= 0) { b.v.set(0, 0, 0); b.mesh.position.y = b.floor; b.mesh.rotation.x = Math.PI / 2; b.mesh.rotation.y = 0; continue; }
      b.v.y -= 9.8 * dt; b.mesh.position.addScaledVector(b.v, dt);
      b.mesh.rotation.x += b.w.x * dt; b.mesh.rotation.y += b.w.y * dt; b.mesh.rotation.z += b.w.z * dt;
    }
  }
}
