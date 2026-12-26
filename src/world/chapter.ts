import * as THREE from 'three/webgpu';
import { plain, surface } from '../gfx/materials';
import { T } from '../gfx/tsl';
import { Builder } from './builder';
import { CACHE, CAMP, height, PIER, RELAY_A, SHAFT, SHED, TRAILS } from './layout';
import { fbm, rng } from './noise';
import { decal, prop } from './props';
import { makeFlame } from './sites';
import type { TreeBody } from './vegetation';

type V3 = [number, number, number];
export interface Pages { mesh: THREE.Object3D; text: string }
export interface ChapterSet {
  group: THREE.Group;
  coat: THREE.Vector3; notebook: THREE.Vector3; bag: THREE.Vector3; boots: THREE.Vector3; mess: THREE.Vector3; shards: THREE.Vector3;
  scarf: THREE.Vector3; blast: THREE.Vector3; mooring: THREE.Vector3;
  shaft: { floor: number; mouth: THREE.Vector3; lantern: THREE.Vector3; lines: THREE.Vector3; tracks: THREE.Vector3 };
  jeep: { group: THREE.Group; at: THREE.Vector3; yaw: number; dev: THREE.Vector3 };
  porch: { flames: { mesh: THREE.Mesh; level: ReturnType<typeof makeFlame>['level'] }[]; at: THREE.Vector3; scorch: THREE.Mesh };
  handset: THREE.Group;
  pages: Pages[];
}

/** A sheet with soft folds, for a coat, a scarf or a sleeping bag. */
function cloth(w: number, h: number, folds: number, depth: number, taper = 1, nx = 28, ny = 12): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, nx, ny), p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w, v = p.getY(i) / h + .5; // v is 1 at the top
    p.setX(i, p.getX(i) * THREE.MathUtils.lerp(taper, 1, 1 - v));
    p.setZ(i, Math.sin(u * folds * 6.283 + v * 1.3) * depth * (1.15 - v) + Math.sqrt(Math.max(0, .25 - u * u)) * w * .32);
  }
  g.computeVertexNormals();
  return g;
}

/** A tyre or boot track pressed into mud: a dark strip with a repeating tread. */
function print(w: number, l: number, at: V3, yaw: number, draw: (g: OffscreenCanvasRenderingContext2D, w: number, h: number) => void): THREE.Mesh {
  const c = new OffscreenCanvas(128, Math.min(2048, Math.round(128 * l / w))), g = c.getContext('2d')!; draw(g, c.width, c.height);
  const t = new THREE.CanvasTexture(c as unknown as HTMLCanvasElement); t.anisotropy = 8;
  const m = new THREE.MeshStandardNodeMaterial({ color: 0x0c0805, roughness: .72, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.opacityNode = T.texture(t).a.mul(.94);
  // Lies on the ground it was pressed into
  const n = Math.max(2, Math.ceil(l * 2)), geo = new THREE.PlaneGeometry(w, l, 2, n).rotateX(-Math.PI / 2), p = geo.getAttribute('position');
  const co = Math.cos(yaw), si = Math.sin(yaw);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), X = at[0] + x * co + z * si, Z = at[2] - x * si + z * co; p.setXYZ(i, X, height(X, Z) + .02, Z); }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, m); mesh.receiveShadow = true; mesh.renderOrder = 4;
  return mesh;
}
const boot = (g: OffscreenCanvasRenderingContext2D, w: number, h: number) => {
  g.fillStyle = '#000'; g.beginPath(); g.ellipse(w * .5, h * .31, w * .36, h * .27, 0, 0, 7); g.fill(); g.beginPath(); g.ellipse(w * .5, h * .8, w * .29, h * .15, 0, 0, 7); g.fill();
  g.globalCompositeOperation = 'destination-out'; g.lineWidth = h * .016; for (let i = 0; i < 9; i++) { g.beginPath(); g.moveTo(0, h * (.09 + i * .055)); g.lineTo(w * .5, h * (.06 + i * .055)); g.lineTo(w, h * (.09 + i * .055)); g.stroke(); } g.globalCompositeOperation = 'source-over';
};
const tread = (g: OffscreenCanvasRenderingContext2D, w: number, h: number) => {
  g.fillStyle = '#000'; g.fillRect(w * .08, 0, w * .84, h); g.globalCompositeOperation = 'destination-out'; g.lineWidth = 9;
  for (let y = -40; y < h; y += 34) { g.beginPath(); g.moveTo(w * .1, y); g.lineTo(w * .5, y + 26); g.lineTo(w * .9, y); g.stroke(); }
  g.fillStyle = '#000'; for (let i = 0; i < 40; i++) { g.globalAlpha = .25; g.fillRect(0, Math.random() * h, w, 5 + Math.random() * 26); } g.globalAlpha = 1;
};

/** The forest department jeep: green paint, canvas top, one spare wheel. Faces -Z. */
export function buildJeep(): THREE.Group {
  const b = new Builder(), root = new THREE.Group();
  const green = plain(0x35493a, .42, .3), dark = plain(0x15171a, .6, .3), rubber = plain(0x121212, .92), canvas = plain(0x5b5940, .98), chrome = plain(0x9b9d9c, .25, .9), seat = plain(0x3a2c21, .8);
  b.box(green, 1.5, .5, 3.35, 0, .83, .05, { bevel: .05 }).box(green, 1.26, .27, 1.12, 0, 1.17, -1.1, { bevel: .06 }).box(green, 1.5, .34, .06, 0, 1.22, -.5, { bevel: .02 });
  b.box(dark, 1.3, .16, 3.5, 0, .55, 0).box(chrome, 1.56, .13, .08, 0, .6, -1.76, { bevel: .03 }).box(dark, 1.5, .12, .07, 0, .6, 1.78);
  for (let i = -3; i <= 3; i++) b.box(dark, .055, .3, .02, i * .105, .98, -1.655);
  for (const s of [-1, 1]) {
    b.box(green, .36, .07, .86, s * .72, 1.03, -1.12, { bevel: .03 }).box(green, .34, .06, .9, s * .72, 1.02, 1.05, { bevel: .03 }); // mudguards
    b.box(green, .05, .52, .05, s * .7, 1.62, -.5).box(green, .05, .8, .05, s * .7, 1.5, 1.6).box(green, .05, .8, .05, s * .7, 1.5, .5);
    b.box(seat, .5, .14, .5, s * .34, 1.12, .12, { bevel: .04 }).box(seat, .5, .5, .12, s * .34, 1.38, .4, { bevel: .04, rx: .12 });
    b.box(canvas, .025, .5, 1.1, s * .74, 1.6, 1.06);
  }
  b.box(green, 1.44, .05, .05, 0, 1.89, -.5).box(canvas, 1.56, .035, 2.2, 0, 1.93, .57, { bevel: .015 }).box(canvas, 1.5, .5, .03, 0, 1.62, 1.66).box(dark, 1.3, .12, .3, 0, 1.24, -.33);
  b.rod(dark, .012, [.36, 1.28, -.2], [.36, 1.4, -.06], 6).add(dark, new THREE.TorusGeometry(.18, .014, 8, 26), .36, 1.41, -.05, { rx: -.55 });
  const wheel = (x: number, z: number, y = .37, flat = false) => {
    b.add(rubber, new THREE.TorusGeometry(.27, .105, 12, 30), x, y, z, flat ? {} : { ry: Math.PI / 2 });
    b.add(green, new THREE.CylinderGeometry(.18, .18, .12, 18).rotateZ(flat ? 0 : Math.PI / 2).rotateX(flat ? Math.PI / 2 : 0), x, y, z);
  };
  for (const s of [-1, 1]) for (const z of [-1.12, 1.08]) wheel(s * .73, z);
  wheel(0, 1.86, 1.1, true);
  root.add(b.build());
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.36, .56), new THREE.MeshStandardNodeMaterial({ color: 0x9fb0b0, roughness: .05, transparent: true, opacity: .14, depthWrite: false, side: THREE.DoubleSide }));
  glass.position.set(0, 1.62, -.5); root.add(glass);
  const lens = new THREE.MeshStandardNodeMaterial({ color: 0xd8d8cc, roughness: .15, emissive: 0xffe2ae, emissiveIntensity: 0 });
  for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.CylinderGeometry(.1, .1, .05, 22).rotateX(Math.PI / 2), lens); m.position.set(s * .53, 1.0, -1.66); root.add(m); }
  root.userData.lens = lens;
  root.add(decal(.5, .13, [0, .77, -1.807], [0, Math.PI, 0], (g, w, h) => { g.fillStyle = '#e8e4d2'; g.fillRect(0, 0, w, h); g.fillStyle = '#1a1c1c'; g.font = `700 ${h * .72}px "B612 Mono"`; g.textAlign = 'center'; g.fillText('WB 73 7061', w / 2, h * .76); }));
  root.add(decal(.62, .16, [.752, .86, -.1], [0, Math.PI / 2, 0], (g, w, h) => { g.fillStyle = '#35493a'; g.fillRect(0, 0, w, h); g.fillStyle = '#e4dcba'; g.font = `700 ${h * .56}px "B612"`; g.textAlign = 'center'; g.fillText('FOREST DEPT', w / 2, h * .7); }));
  return root;
}

export function buildChapter(b: Builder, floor: number, trees: TreeBody[]): ChapterSet {
  const group = new THREE.Group(), r = rng(713);
  const iron = plain(0x2a2826, .6, .7), paper = plain(0xcfc3a2, .95), timber = surface('wood_planks_grey', { scale: 1.3, tint: 0xb7aa97 }), old = surface('old_planks_02', { scale: 1.2, tint: 0x8a7a66 });
  const rock = surface('rock_face_04', { scale: 2.6, tint: 0xa9a49a }), earth = surface('forest_ground_04', { scale: 2.4, tint: 0x9d9584, side: THREE.DoubleSide }), rubber = plain(0x16171a, .55), ceramic = plain(0xd6cfbd, .3);
  const mesh = (g: THREE.BufferGeometry, color: number, at: V3, rot: V3 = [0, 0, 0], rough = .95) => {
    const m = new THREE.Mesh(g, new THREE.MeshStandardNodeMaterial({ color, roughness: rough, side: THREE.DoubleSide })); m.position.set(...at); m.rotation.set(...rot, 'YXZ'); m.castShadow = m.receiveShadow = true; group.add(m); return m;
  };

  // ---- Her room: the coat on its hook, the made bed, the notebook
  const coat = new THREE.Vector3(2.32, floor + 1.32, 2.36);
  b.origin(0, floor, 0).box(timber, .7, .09, .03, 2.32, 1.74, 2.46).rod(iron, .007, [2.32, 1.75, 2.46], [2.32, 1.72, 2.37], 8).rod(iron, .007, [2.1, 1.75, 2.46], [2.1, 1.72, 2.39], 8);
  mesh(cloth(.52, .98, 3, .02, .62), 0x8e5a1f, [2.32, floor + 1.2, 2.37], [0, Math.PI, 0]);
  for (const s of [-1, 1]) mesh(cloth(.15, .66, 1, .012, .9, 10, 8), 0x84521c, [2.32 + s * .21, floor + 1.32, 2.33], [0, Math.PI, s * .1]);
  mesh(new THREE.TorusGeometry(.075, .03, 8, 20, Math.PI * 1.4), 0x5f3a14, [2.32, floor + 1.67, 2.35], [.5, Math.PI, .9]);
  const notebook = new THREE.Vector3(-2.02, floor + .57, -1.84);
  b.origin(-2.02, floor + .53, -1.84, .4).box(plain(0x3f2a45, .7), .17, .02, .23, 0, .012, 0, { bevel: .003 }).box(paper, .16, .012, .22, 0, .026, 0, { bevel: .002 });
  const cover = decal(.16, .22, [-2.02, floor + .5635, -1.84], [-Math.PI / 2, 0, .4], (g, w, h) => {
    g.fillStyle = '#d9cda9'; g.fillRect(0, 0, w, h); g.fillStyle = '#2b3445'; g.textAlign = 'center'; g.font = `italic 700 ${h * .09}px Georgia`; g.fillText('M. Sen', w / 2, h * .2); g.font = `${h * .05}px Georgia`; g.fillText('field notes', w / 2, h * .28);
    g.strokeStyle = '#2b3445'; g.lineWidth = 3; g.beginPath(); for (let i = 0; i < 30; i++) g.lineTo(w * (.15 + i * .024), h * (.6 - Math.sin(i * .33) * .1 - (i % 5) * .008)); g.stroke(); g.fillRect(w * .4, h * .72, 5, h * .1); g.fillRect(w * .52, h * .72, 5, h * .1);
  });
  group.add(cover);

  // ---- The shed, already searched; the fuse, smashed on the slab of relay A
  const sy = height(SHED.x, SHED.z), mess = new THREE.Vector3();
  b.origin(SHED.x, sy, SHED.z, 2.95);
  for (let i = 0; i < 9; i++) { const x = -1 + r() * 2.1, z = -.1 + r() * 1.5; b.rod(i % 2 ? iron : timber, .008 + r() * .012, [x, .02, z], [x + .24 * Math.cos(i * 2.1), .02 + r() * .02, z + .24 * Math.sin(i * 2.1)], 7); }
  b.box(old, .5, .16, .36, -.7, .1, .35, { rx: .2, ry: .7, rz: 1.35 }).box(old, .44, .14, .32, .55, .07, .72, { ry: -.6, rx: Math.PI }).box(paper, .21, .003, .29, .1, .012, .55, { ry: .8 }).box(paper, .21, .003, .29, -.25, .015, .9, { ry: 2.3 });
  mess.copy(b.world(-.1, .3, .6));
  const ay = height(RELAY_A.x, RELAY_A.z), shards = new THREE.Vector3();
  b.origin(RELAY_A.x, ay + .135, RELAY_A.z, -2.0);
  for (let i = 0; i < 13; i++) b.box(ceramic, .012 + r() * .02, .008, .01 + r() * .018, .95 + (r() - .5) * .42, .004, 1.12 + (r() - .5) * .34, { ry: r() * 6, bevel: .002 });
  b.rod(plain(0xa98544, .32, .9), .012, [.8, .012, 1.12], [.83, .012, 1.14], 10); shards.copy(b.world(.95, .12, 1.12));

  // ---- Her camp: the bag cut open, and the boots that came for it
  const cy = height(CAMP.x, CAMP.z), bag = new THREE.Vector3(), boots = new THREE.Vector3();
  b.origin(CAMP.x, cy, CAMP.z, .7);
  bag.copy(b.world(.15, .22, -2.75));
  {
    const at = b.world(.1, 0, -2.8), g = new THREE.CapsuleGeometry(.33, 1.25, 8, 26).rotateZ(Math.PI / 2).scale(1, .32, 1), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + Math.sin(p.getX(i) * 16) * .014 + fbm(p.getX(i) * 3, p.getZ(i) * 4, 2, 5) * .05);
    g.computeVertexNormals(); mesh(g, 0xa2471f, [at.x, height(at.x, at.z) + .1, at.z], [0, .82, .04], .8);
    // The cut: a dark mouth with white filling pushed out of it
    const white = plain(0xddd6c6, 1);
    for (let i = 0; i < 26; i++) { const u = i / 25 - .5, q = b.world(.1 + u * 1.15, 0, -2.8 + Math.sin(i * 1.9) * .08 + u * .16); const s = .035 + r() * .045; b.origin(0, 0, 0).add(white, new THREE.IcosahedronGeometry(s, 1).scale(1.5, .7, 1), q.x + (r() - .5) * .1, height(q.x, q.z) + .19 - Math.abs(u) * .1, q.z + (r() - .5) * .12); b.origin(CAMP.x, cy, CAMP.z, .7); }
  }
  for (let k = 0; k < 3; k++) for (let i = 0; i < 9; i++) {
    const q = b.world(1.6 + k * .62 - i * .17 + (i % 2 ? .1 : -.1), 0, 2.9 - i * .58 + k * .3), yaw = .7 + .28;
    group.add(print(.115, .3, [q.x, 0, q.z], yaw + (i % 2 ? .08 : -.08), boot));
    if (k === 1 && i === 3) boots.set(q.x, height(q.x, q.z) + .1, q.z);
  }

  // ---- Her scarf, on the tree nearest the climb
  const trail = TRAILS[5], half = trail[Math.floor(trail.length * .45)];
  const tree = trees.filter((t) => t.h > 5 && t.r > .1).sort((p, q) => Math.hypot(p.x - half[0], p.z - half[1]) - Math.hypot(q.x - half[0], q.z - half[1]))[0];
  const side = Math.atan2(half[0] - tree.x, half[1] - tree.z), sx = Math.sin(side), sz = Math.cos(side), ty = height(tree.x, tree.z), rad = Math.min(.3, tree.r * .8);
  const scarf = new THREE.Vector3(tree.x + sx * (rad + .12), ty + 1.42, tree.z + sz * (rad + .12));
  mesh(new THREE.TorusGeometry(rad + .02, .035, 9, 30).rotateX(Math.PI / 2), 0xb01f2a, [tree.x, ty + 1.5, tree.z], [.12, 0, .08]);
  mesh(cloth(.15, .62, 2, .02, .8, 12, 14), 0xb01f2a, [scarf.x, ty + 1.17, scarf.z], [-.12, side + .15, .1]);
  mesh(cloth(.14, .46, 2, .02, .8, 12, 14), 0x9b1822, [scarf.x + sz * .1, ty + 1.24, scarf.z - sx * .1], [-.2, side - .2, -.16]);
  mesh(new THREE.SphereGeometry(.052, 12, 9), 0xa81c27, [tree.x + sx * (rad + .05), ty + 1.49, tree.z + sz * (rad + .05)]);

  // ---- An abandoned blasting site, east of relay A
  const bx = 101, bz = 47, by = height(bx, bz), blast = new THREE.Vector3(bx, by + .9, bz);
  b.origin(bx, by, bz, .4);
  for (let i = 0; i < 6; i++) { const x = -2.4 + i * .95, z = -1.8 + (i % 2) * .5, q = b.world(x, 0, z), h = height(q.x, q.z) - by; b.rod(iron, .055, [x, h - .1, z], [x, h + .07, z], 12).rod(rubber, .006, [x, h + .05, z], [0, .4, 1.1], 5); }
  b.add(plain(0x8c2f1c, .6), new THREE.CylinderGeometry(.24, .24, .34, 20).rotateZ(Math.PI / 2), 0, .3, 1.1).box(old, .1, 1.7, .1, 1.7, .75, .5, { solid: true }).box(old, .1, 1.7, .1, 2.6, .75, .5, { solid: true });
  { const p = b.world(2.15, 1.35, .57); group.add(decal(1.15, .62, p.toArray() as V3, [0, .4, 0], (g, w, h) => { g.fillStyle = '#c9a227'; g.fillRect(0, 0, w, h); g.fillStyle = '#1b1a16'; g.textAlign = 'center'; g.font = `700 ${h * .3}px "B612"`; g.fillText('DANGER', w / 2, h * .38); g.font = `700 ${h * .16}px "B612"`; g.fillText('BLASTING', w / 2, h * .6); g.fillText('KEEP OUT', w / 2, h * .8); })); }
  prop(group, 'old_military_crate', b.world(-1.4, 0, 1.3).x, height(b.world(-1.4, 0, 1.3).x, b.world(-1.4, 0, 1.3).z), b.world(-1.4, 0, 1.3).z, .8);

  // ---- The pier, and the ring her boat is no longer tied to
  const mooring = new THREE.Vector3(PIER.x + .6, Math.max(height(PIER.x, PIER.z), 0) + .95, PIER.z + 1.2);

  // ---- The old north shaft
  const f = height(SHAFT.x, SHAFT.z), zm = SHAFT.z - 6, L = 12.6;
  b.origin(SHAFT.x, f, zm);
  b.box(rock, 3.5, .1, L + .5, 0, -.055, -L / 2 + .15, { bevel: .01 }).solid(4.4, .3, L + 2.4, 0, -.155, -L / 2 + 1.1);
  const wall = (x: number, ry: number) => {
    const g = new THREE.PlaneGeometry(L, 3, 44, 12), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setZ(i, fbm(p.getX(i) * 1.1 + x * 7, p.getY(i) * 1.4, 3, 44) * .34);
    g.computeVertexNormals(); b.add(rock, g, x, 1.35, -L / 2, { ry }).solid(.5, 3, L, x + Math.sign(x) * .2, 1.4, -L / 2);
  };
  wall(-1.62, Math.PI / 2); wall(1.62, -Math.PI / 2);
  { const g = new THREE.PlaneGeometry(3.6, L, 14, 44), p = g.getAttribute('position'); for (let i = 0; i < p.count; i++) p.setZ(i, fbm(p.getX(i) * 1.3, p.getY(i) * 1.1, 3, 47) * .3); g.rotateX(Math.PI / 2); g.computeVertexNormals(); b.add(rock, g, 0, 2.5, -L / 2).solid(4, .3, L, 0, 2.75, -L / 2); }
  for (let i = 0; i < 7; i++) { // timber sets, some of them tired
    const z = -.12 - i * 1.9, t = (r() - .5) * .07;
    for (const s of [-1, 1]) b.box(timber, .2, 2.3, .2, s * 1.3, 1.12, z, { rz: s * .05 + t * .5, bevel: .02 }).solid(.24, 2.3, .24, s * 1.3, 1.12, z);
    b.box(timber, 3.05, .24, .24, 0, 2.32, z, { rz: t, bevel: .02 });
  }
  for (const s of [-1, 1]) b.rod(iron, .035, [s * .42, .05, 1.8], [s * .42, .05, -L + 1.4], 6); // rails
  for (let i = 0; i < 14; i++) b.box(old, 1.25, .07, .17, 0, .015, 1.5 - i * .98, { ry: (r() - .5) * .12 });
  for (let i = 0; i < 34; i++) { const s = .22 + r() * .5, g = new THREE.IcosahedronGeometry(s, 1), p = g.getAttribute('position'); for (let k = 0; k < p.count; k++) { const q = 1 + fbm(p.getX(k) * 3 + i, p.getZ(k) * 3 + p.getY(k), 2, 9) * .5; p.setXYZ(k, p.getX(k) * q, p.getY(k) * q * .8, p.getZ(k) * q); } g.computeVertexNormals(); b.add(rock, g, (r() - .5) * 2.9, r() * 2.3, -L + .5 - r() * .8 + (r() < .3 ? .7 : 0), { ry: r() * 6 }); }
  b.solid(3.6, 3, 1.2, 0, 1.4, -L + .2);
  // The brow: rock over the first timber, turf above
  for (let i = 0; i < 24; i++) { const u = i / 23 * 2 - 1, s = .5 + r() * .55, g = new THREE.IcosahedronGeometry(s, 1), p = g.getAttribute('position'); for (let k = 0; k < p.count; k++) { const q = 1 + fbm(p.getX(k) * 2 + i * 3, p.getZ(k) * 2 + p.getY(k), 2, 19) * .45; p.setXYZ(k, p.getX(k) * q, p.getY(k) * q * .85, p.getZ(k) * q); } g.computeVertexNormals(); const a = u * 1.75; b.add(rock, g, Math.sin(a) * 2.25, 1.15 + Math.cos(a) * 1.85, -.35 - r() * .7, { ry: r() * 6 }); }
  { const nx = 22, nz = 24, W = 6.4, D = 17, g = new THREE.PlaneGeometry(W, D, nx, nz).rotateX(-Math.PI / 2), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i) - D / 2 - .5, l = height(SHAFT.x - W / 2 - .3, zm + z), q = height(SHAFT.x + W / 2 + .3, zm + z), u = x / W + .5; p.setXYZ(i, x, Math.max(l + (q - l) * u - f, 2.95 * Math.min(1, (1 - Math.abs(u * 2 - 1)) * 4)) + Math.sin(u * Math.PI) * .7 + fbm(x, z, 2, 6) * .3 - .12, z); }
    g.computeVertexNormals(); b.add(earth, g); }
  { const p = b.world(0, 2.33, .03); group.add(decal(1.5, .2, p.toArray() as V3, [0, 0, 0], (g, w, h) => { g.fillStyle = '#5d5344'; g.fillRect(0, 0, w, h); g.fillStyle = '#d5c9a8'; g.textAlign = 'center'; g.font = `700 ${h * .62}px "B612"`; g.fillText('NORTH  SHAFT  1931', w / 2, h * .72); })); }
  const lantern = b.world(.55, .5, -L + 2.0), lines = b.world(1.48, 1.32, -L + 2.4);
  b.box(old, .5, .36, .4, .55, .18, -L + 2.0, { ry: .3, solid: true });
  prop(group, 'Lantern_01', lantern.x, lantern.y - .14, lantern.z, 1.1);
  const wick = new THREE.Mesh(new THREE.SphereGeometry(.014, 12, 10).scale(1, 1.8, 1), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(8, 3.6, 1.1), fog: false })); wick.position.set(lantern.x, lantern.y - .01, lantern.z); group.add(wick);
  // Two scratches, pale where the rock is fresh
  const scratch = new THREE.MeshStandardNodeMaterial({ color: 0xe6dfcd, roughness: 1, emissive: 0x9a8a70, emissiveIntensity: .12 });
  for (const s of [-1, 1]) { const g = new THREE.BoxGeometry(.012, .17, .016); const m = new THREE.Mesh(g, scratch); m.position.set(lines.x - .06, lines.y, lines.z + s * .035); m.rotation.x = s * .05; group.add(m); }
  b.box(rock, .14, .5, .5, 1.52, 1.32, -L + 2.4, { bevel: .06 });
  // Blanket, tin plate and cut rope: someone was kept here
  mesh(cloth(.9, .6, 3, .03, 1), 0x4b4f46, [SHAFT.x - .7, f + .05, zm - L + 2.3], [-Math.PI / 2 + .06, .5, 0]);
  b.add(plain(0x8f9290, .3, .8), new THREE.CylinderGeometry(.1, .075, .02, 20), .2, .03, -L + 2.7).add(plain(0xa98f5c, 1), new THREE.TorusGeometry(.09, .011, 7, 22, 5), -.15, .02, -L + 2.55, { rx: Math.PI / 2 });
  const tracks = new THREE.Vector3(SHAFT.x + 1.6, f + .15, SHAFT.z + 1.2);
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { const a = .9 + i * .1; group.add(print(.3, 3.1, [SHAFT.x + .4 + s * .72 * Math.cos(a) + i * 2.3, 0, SHAFT.z + 1.4 - s * .72 * Math.sin(a) * -1 + i * 1.75], a, tread)); }

  // ---- The jeep, parked below the station
  const jx = 2.4, jz = 17.6, jeep = buildJeep(), jy = (height(jx, jz - 1) + height(jx, jz + 1)) / 2, yaw = 2.5;
  jeep.position.set(jx, jy - .03, jz); jeep.rotation.set(Math.atan2(height(jx - Math.sin(yaw), jz - Math.cos(yaw)) - height(jx + Math.sin(yaw), jz + Math.cos(yaw)), 2), yaw, 0, 'YXZ'); group.add(jeep);
  b.origin(jx, jy, jz, yaw).solid(1.6, 1.9, 3.6, 0, .95, 0);
  const dv = b.world(-1.35, 0, .55); dv.y = height(dv.x, dv.z);

  // ---- Fire on the porch, unlit
  const flames = ([[.15, 3.05, 1.5], [1.2, 3.9, 1.8], [2.2, 3.3, 1.35]] as const).map(([x, z, s]) => { const k = makeFlame(1.1 * s * .7, 1.35 * s * .8); k.mesh.position.set(x, floor - .02, z); k.mesh.visible = false; group.add(k.mesh); return k; });
  const scorch = decal(3, 1.7, [1.2, floor + .004, 3.55], [-Math.PI / 2, 0, 0], (g, w, h) => { g.clearRect(0, 0, w, h); }); scorch.visible = false;
  (scorch.material as THREE.MeshStandardNodeMaterial).colorNode = T.vec3(.012, .01, .008); (scorch.material as THREE.MeshStandardNodeMaterial).transparent = true; (scorch.material as THREE.MeshStandardNodeMaterial).depthWrite = false;
  (scorch.material as THREE.MeshStandardNodeMaterial).opacityNode = T.smoothstep(.5, .12, T.uv().sub(.5).length().add(T.mx_noise_float(T.uv().mul(9)).mul(.09))).mul(.9); scorch.renderOrder = 3; group.add(scorch);

  // ---- Rana's radio
  const hs = new Builder(); hs.box(plain(0x20252a, .6, .1), .062, .13, .036, 0, .018, 0, { rx: Math.PI / 2, bevel: .006 }).rod(plain(0x111315, .5), .005, [.018, .02, -.06], [.018, .025, -.19], 7);
  const handset = hs.build(), led = new THREE.Mesh(new THREE.SphereGeometry(.007, 10, 8), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(6, .6, .2), fog: false })); led.position.set(-.018, .04, -.05); handset.add(led); handset.visible = false; group.add(handset);

  // ---- Three torn pages
  const pages: Pages[] = ([[SHED.x + 3.2, SHED.z + 5.5, 'Arjun is six and afraid of the dark stair. I told him: one whistle, stay still. Two, come to me. He came down laughing.'],
    [CACHE.x - 4.6, CACHE.z + 3.4, 'He fixed the neighbour’s radio with a hairpin. Nine years old. I told everybody in the lane he was my brother, twice.'],
    [PIER.x + 1.8, PIER.z - 4.5, 'I left for the station and he did not come to the bus. I waited until it moved. I should have whistled.']] as const).map(([x, z, text]) => {
    const m = decal(.2, .28, [x, height(x, z) + .1, z], [-Math.PI / 2 + .18, 0, x], (g, w, h) => { g.fillStyle = '#d9cda9'; g.fillRect(0, 0, w, h); g.fillStyle = '#2b3445'; for (let i = 0; i < 15; i++) g.fillRect(w * .12, h * (.12 + i * .052), w * (.5 + Math.random() * .27), h * .008); });
    group.add(m); return { mesh: m, text };
  });
  b.origin(0, 0, 0);
  return { group, coat, notebook, bag, boots, mess, shards, scarf, blast, mooring, shaft: { floor: f, mouth: new THREE.Vector3(SHAFT.x, f + 1.4, zm + .4), lantern, lines, tracks },
    jeep: { group: jeep, at: new THREE.Vector3(jx, jy + 1, jz), yaw, dev: dv }, porch: { flames, at: new THREE.Vector3(1.2, floor + .5, 3.9), scorch }, handset, pages };
}
