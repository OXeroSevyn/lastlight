import * as T from 'three/webgpu';
import { model } from '../gfx/assets';
import { plain, surface } from '../gfx/materials';
import { SCREEN } from '../gfx/pipeline';
import { U } from '../gfx/world-uniforms';
import { Builder } from '../world/builder';
import { buildJeep } from '../world/chapter';
import { fbm, rng } from '../world/noise';
import { softDot } from './effects';
import type { World } from './game';

const ease = T.MathUtils.smoothstep;
/** Label, line, start and storm level of each shot. */
const SHOTS = [
  [0, 'The road down   /   06:50', '“Stay awake, Dev. Talk to me about anything.”', .1],
  [8.5, 'Beside the Teesta   /   08:15', 'Mira used to say the river always knew the way home.', .06],
  [16.5, 'Coronation Bridge, Sevoke', 'Behind us, the hills closed like a door.', .06],
  [24, 'Siliguri   /   18:05', 'The doctors took Dev. His hand was the last thing to let go. I went on alone.', .3],
] as const;
const END = 33;
const OX = 1400, OY = 60, OZ = 0;
/** The road's centre line: it runs towards -z and swings with the river. */
const bend = (z: number) => Math.sin(z * .021) * 9 + Math.sin(z * .0083 + 1) * 13;
const slope = (z: number) => z * .055;

export class Drive {
  readonly group = new T.Group();
  private readonly jeep = buildJeep();
  private t = 0;
  private shot = -1;
  private readonly plainSet = new T.Group();
  private readonly hills = new T.Group();
  private readonly beams: T.Mesh;

  constructor(scene: T.Scene) {
    const r = rng(88), b = new Builder(), tar = plain(0x25262a, .7), rock = surface('rock_face_04', { scale: 5, tint: 0x9a978c }), grass = surface('forest_ground_04', { scale: 4, tint: 0x7f8f63 }), stone = plain(0x9d978a, .9);
    this.group.position.set(OX, OY, OZ); this.group.visible = false; scene.add(this.group); this.group.add(this.hills, this.plainSet, this.jeep);
    const ribbon = (m: T.Material, a: (z: number) => [number, number], c: (z: number) => [number, number], n = 220, cols = 1, rough = 0) => {
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      for (let i = 0; i <= n; i++) { const z = 40 - i * 2.4, p = a(z), q = c(z); for (let k = 0; k <= cols; k++) { const u = k / cols, x = p[0] + (q[0] - p[0]) * u, y = p[1] + (q[1] - p[1]) * u, w = rough * Math.sin(u * Math.PI); pos.push(bend(z) + x + fbm(x * .11, z * .11, 3, 3) * w, slope(z) + y + fbm(x * .13, z * .13, 3, 8) * w, z); uv.push(x / 4, z / 4); } }
      for (let i = 0; i < n; i++) for (let k = 0; k < cols; k++) { const e = i * (cols + 1) + k, f = e + cols + 1; idx.push(e, e + 1, f, e + 1, f + 1, f); }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      (m as T.MeshStandardNodeMaterial).side = T.DoubleSide; const o = new T.Mesh(g, m); o.receiveShadow = true; o.castShadow = false; o.frustumCulled = false; this.hills.add(o); return o;
    };
    ribbon(tar, () => [-3.1, 0], () => [3.1, 0]);
    ribbon(plain(0x5c564a, 1), () => [-4.6, .02], () => [-3.05, -.01]); ribbon(plain(0x5c564a, 1), () => [3.05, -.01], () => [4.8, -.05]);
    ribbon(rock, () => [-4.5, 0], () => [-10, 8], 220, 7, 5); ribbon(grass, () => [-10, 8], () => [-70, 52], 220, 14, 14);
    ribbon(rock, () => [4.7, -.05], () => [19, -19], 220, 8, 4.5);
    ribbon(grass, () => [62, -20], () => [150, 58], 220, 16, 16); ribbon(plain(0x9c9484, 1), () => [18.5, -18.6], () => [64, -19.4], 220, 6, 1.1);
    const river = new T.MeshStandardNodeMaterial({ color: 0x3f8f8b, roughness: .16, metalness: .1 }); ribbon(river, () => [24, -18.6], () => [57, -18.6]);
    // White posts on the outer edge, and the centre line
    for (let i = 0; i < 90; i++) { const z = 34 - i * 5.6; b.box(stone, .16, .8, .16, bend(z) + 4.1, slope(z) + .35, z); if (i % 2) b.box(plain(0xc9c4b2, .7), .1, .01, 2.4, bend(z), slope(z) + .012, z, { rx: -.055, ry: Math.atan(-(bend(z + 1) - bend(z - 1)) / -2) }); }
    // Sevoke: one tall arch of pale stone from wall to wall, with the road along the top
    const bz = -300, by = slope(bz) - .4, x0 = bend(bz) + 4, W = 66; this.arch.set(x0 + W / 2, by, bz);
    b.box(stone, W + 8, .7, 5.6, x0 + W / 2, by, bz); for (const s of [-1, 1]) { b.box(stone, W + 8, .16, .22, x0 + W / 2, by + 1.25, bz + s * 2.6); for (let i = 0; i <= 44; i++) b.box(stone, .2, .95, .2, x0 + i * W / 44, by + .75, bz + s * 2.6); }
    for (const s of [-1, 1]) { let prev: [number, number, number] | null = null; for (let i = 0; i <= 26; i++) { const u = i / 26, p: [number, number, number] = [x0 + 3 + u * (W - 6), by - 17.5 + Math.sin(u * Math.PI) * 16.6, bz + s * 1.9]; if (prev) b.rod(stone, .75, prev, p, 8); prev = p; if (i % 2 === 0 && i) b.box(stone, .42, Math.max(.2, by - p[1]), .42, p[0], (by + p[1]) / 2, p[2]); } }
    for (const e of [0, 1]) for (const s of [-1, 1]) { const x = x0 + e * W; b.box(plain(0xd9b45c, .7), 1.3, 2.3, 1, x, by + 1.6, bz + s * 3.4, { bevel: .2 }); b.add(plain(0xd9b45c, .7), new T.SphereGeometry(.55, 14, 10), x, by + 3.1, bz + s * 3.4); }
    this.hills.add(b.build());
    this.forest(r);
    // The plain at dusk: a long straight road and a spread of lights
    const land = new T.Mesh(new T.PlaneGeometry(2400, 1500).rotateX(-Math.PI / 2), new T.MeshStandardNodeMaterial({ color: 0x232b26, roughness: 1 })); land.position.set(0, -122, -760); this.plainSet.add(land);
    const n = 5200, lamps = new T.InstancedMesh(new T.PlaneGeometry(1, 1), new T.MeshBasicNodeMaterial({ map: softDot(), transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false }), n), d = new T.Object3D(), c = new T.Color();
    for (let i = 0; i < n; i++) { const road = i % 4 === 0, a = r() * 6.283, l = Math.pow(r(), .62) * 330; let x = Math.cos(a) * l * 1.7, z = -760 + Math.sin(a) * l; if (road) { const k = i % 7, u = r(); x = (u - .5) * 1000 * Math.cos(k * .9) + (k - 3) * 34; z = -760 + (u - .5) * 620 * Math.sin(k * .9 + .4); } d.position.set(x, -120 + r() * 7, z); d.scale.setScalar((1.2 + r() * 1.9) * (.8 + -z / 900)); d.updateMatrix(); lamps.setMatrixAt(i, d.matrix); const h = r(); c.setHSL(h < .72 ? .085 + r() * .04 : h < .9 ? .55 : .98, h < .72 ? .85 : .4, .5).multiplyScalar(.9 + r() * 1.5); lamps.setColorAt(i, c); }
    lamps.frustumCulled = false; lamps.renderOrder = 5; this.plainSet.add(lamps);
    const ledge = new Builder(); ledge.box(tar, 6.2, .3, 60, 0, -.15, 12).box(rock, 14, 9, 60, -10, 0, 12, { bevel: .6 }); for (let i = 0; i < 8; i++) ledge.box(stone, .16, .8, .16, 3.6, .3, 8 - i * 4); ledge.box(rock, 5, 12, 60, 6, -6.2, 12); this.plainSet.add(ledge.build());
    const beam = new T.MeshBasicNodeMaterial({ map: softDot(), color: new T.Color(1.6, 1.25, .8), transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false });
    this.beams = new T.Mesh(new T.PlaneGeometry(5, 11).rotateX(-Math.PI / 2), beam); this.beams.position.set(0, .06, -7.4); this.jeep.add(this.beams);
    // Arjun at the wheel, Dev beside him
    const p = new Builder(); for (const [x, m] of [[.34, plain(0x3b4a55, .95)], [-.34, plain(0x4b5238, .95)]] as const) p.add(m, new T.CapsuleGeometry(.19, .34, 6, 14), x, 1.3, .16, { rx: x < 0 ? .3 : .05, rz: x < 0 ? .22 : 0 }).add(plain(0x7a5237, .7), new T.SphereGeometry(.11, 16, 12), x + (x < 0 ? -.08 : 0), 1.67, x < 0 ? .22 : .12).add(plain(0x17120e, .9), new T.SphereGeometry(.118, 16, 12, 0, 6.3, 0, 1.5), x + (x < 0 ? -.08 : 0), 1.69, x < 0 ? .235 : .135);
    p.rod(plain(0x3b4a55, .95), .05, [.5, 1.46, .1], [.42, 1.36, -.16], 8); this.jeep.add(p.build());
  }
  private readonly arch = new T.Vector3();

  /** Real trees near the road, thinned out up the slope. */
  private forest(r: () => number): void {
    const spots: [number, number, number, number][] = [];
    for (let i = 0; i < 330; i++) { const z = 36 - r() * 500, left = r() < .7, u = r(), x = left ? -11 - u * u * 52 : 66 + r() * 70; const y = left ? 8 + (-x - 10) * .733 : -20 + (x - 62) * .886; spots.push([bend(z) + x, slope(z) + y - .8, z, .75 + r() * .75]); }
    const pine = model('norfolk_pine'); pine.updateMatrixWorld(true); const box = new T.Box3().setFromObject(pine), tall = box.max.y - box.min.y, d = new T.Object3D(), m = new T.Matrix4();
    pine.traverse((o) => { if (!(o instanceof T.Mesh)) return; const k = new T.InstancedMesh(o.geometry, o.material, spots.length); k.frustumCulled = false; spots.forEach(([x, y, z, s], i) => { d.position.set(x, y, z); d.rotation.y = i * 2.4; d.scale.setScalar(13 / tall * s); d.updateMatrix(); k.setMatrixAt(i, m.multiplyMatrices(d.matrix, o.matrixWorld)); }); this.hills.add(k); });
  }

  start(): void { this.t = 0; this.shot = -1; this.group.visible = true; }
  stop(w: World): void { this.group.visible = false; w.camera.fov = T.MathUtils.radToDeg(2 * Math.atan(Math.tan(T.MathUtils.degToRad(w.settings.fov / 2)) * .75)); w.camera.updateProjectionMatrix(); SCREEN.fade.value = 1; }

  /** Returns true when the ride is over. */
  update(dt: number, w: World): boolean {
    const t = this.t += dt, cam = w.camera; if (t >= END) return true;
    let i = 0; while (i + 1 < SHOTS.length && SHOTS[i + 1][0] <= t) i++;
    const [start, label, line, storm] = SHOTS[i], end = SHOTS[i + 1]?.[0] ?? END, u = (t - start) / (end - start), move = w.calm ? .5 : u;
    if (i !== this.shot) { this.shot = i; w.ui.story(label, line); w.atmosphere.storm = storm; U.rain.value = 0; U.wet.value = .3; this.hills.visible = i < 3; this.plainSet.visible = i === 3; if (i === 3) w.sound.play('horn'); }
    w.ui.storyFade(Math.max(1 - ease(t, 0, 1), 1 - ease(t - start, 0, .35), ease(t, end - .4, end)), ease(u, .04, .16) * (1 - ease(u, .88, .98)));
    const j = this.jeep, bump = Math.sin(t * 9.1) * .012 + Math.sin(t * 14.7) * .007; this.beams.visible = i === 3; (j.userData.lens as T.MeshStandardNodeMaterial).emissiveIntensity = i === 3 ? 7 : 2.5;
    const road = (z: number) => { j.position.set(bend(z) - 1.2, slope(z) + bump, z); j.rotation.set(-Math.atan(.055) + Math.sin(t * 7) * .006, Math.atan2(bend(z + 1) - bend(z - 1), 2), Math.sin(t * 5.3) * .009, 'YXZ'); };
    const O = this.group.position, at = (x: number, y: number, z: number) => cam.position.set(O.x + x, O.y + y, O.z + z), look = (x: number, y: number, z: number) => cam.lookAt(O.x + x, O.y + y, O.z + z); let fov = 42;
    if (i === 0) { const z = 12 - (t - start) * 9.4; road(z); const p = j.position; at(p.x + 1.9 - move * .8, p.y + 2.5 + move * .8, z + 7.6 - move * 1.2); look(p.x - .4, p.y + 1.3, z - 5); }
    else if (i === 1) { const z = -110 - (t - start) * 9.6; road(z); const p = j.position; at(p.x + .9, p.y + 6.2 - move * 1.6, z + 10.4 - move * 4); look(p.x + 6.5, p.y - 3.4, z - 13); fov = 48; }
    else if (i === 2) { const a = this.arch, x = a.x - 30 + (t - start) * 7.6; j.position.set(x, a.y + .36 + bump, a.z - 1); j.rotation.set(0, -Math.PI / 2, 0, 'YXZ'); at(a.x - 14 + move * 7, a.y - 9 + move * 3, a.z + 44 - move * 3); look(a.x + 1, a.y - 5, a.z); fov = 50; }
    else { const z = 14 - (t - start) * 1.35; j.position.set(-.9, .02 + bump * .4, z); j.rotation.set(0, 0, 0); at(1.3 + move * .5, 2.7 + move * .7, 24 - move * 1.8); look(-1.4, .6, -20); fov = 40; }
    fov += Math.max(0, 1 - cam.aspect) * 26; if (Math.abs(cam.fov - fov) > .01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    return false;
  }
}
