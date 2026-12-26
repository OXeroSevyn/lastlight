import * as THREE from 'three/webgpu';
import { plain, surface } from '../gfx/materials';
import { T } from '../gfx/tsl';
import { Builder } from './builder';
import { STREET } from './layout';
import { rng } from './noise';
import { decal, prop } from './props';
import { softDot } from '../game/effects';
import { buildJeep } from './chapter';

type V3 = [number, number, number];
type Draw = (g: OffscreenCanvasRenderingContext2D, w: number, h: number) => void;
/** Where the street stands: far to the east of the valley, on its own level ground. */
export const CITY = new THREE.Vector3(1000, STREET, 0);
const F1 = 3.2;

export interface City {
  group: THREE.Group;
  start: { x: number; y: number; z: number; yaw: number };
  tea: THREE.Vector3; seller: THREE.Vector3; stair: THREE.Vector3; lock: THREE.Vector3; photo: THREE.Vector3; phone: THREE.Vector3; cassette: THREE.Object3D;
  door: THREE.Group; doorBody: number; picture: THREE.Group;
  car: { group: THREE.Group; lens: THREE.MeshStandardNodeMaterial; glow: THREE.Mesh };
  /** Places for the few real lights, with their colours. */
  lamps: { at: THREE.Vector3; color: number; power: number; reach: number }[];
  traffic: { group: THREE.Group; lane: number; speed: number; from: number; to: number; z: number; kind: 'toto' | 'scooter' }[];
  steam: THREE.Vector3[];
  shutter: THREE.Object3D;
  room: { x0: number; x1: number; z0: number; z1: number; y: number };
  inRoom(p: THREE.Vector3): boolean;
  covered(p: THREE.Vector3): boolean;
}

/** A painted board that also shines by itself. */
function sign(w: number, h: number, at: V3, rot: V3, glow: number, draw: Draw): THREE.Mesh {
  const k = Math.min(900 / Math.max(w, h), 700), c = new OffscreenCanvas(Math.round(w * k), Math.round(h * k)), g = c.getContext('2d')!; draw(g, c.width, c.height);
  const t = new THREE.CanvasTexture(c as unknown as HTMLCanvasElement); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: .5 }), s = T.texture(t); m.colorNode = s.rgb.mul(.7); m.emissiveNode = s.rgb.mul(glow);
  const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); o.position.set(...at); o.rotation.set(...rot, 'YXZ'); return o;
}

/** A battery rickshaw. Faces -Z. */
function toto(color: number): THREE.Group {
  const b = new Builder(), p = plain(color, .35, .2), dark = plain(0x17191c, .6), roof = plain(0x23272b, .8), seat = plain(0x6d2320, .8), chrome = plain(0xa5a7a6, .25, .9);
  b.box(p, 1.0, .5, 2.0, 0, .55, .28, { bevel: .06 }).box(p, .72, .75, .28, 0, .72, -1.02, { bevel: .1 }).box(roof, 1.1, .05, 2.5, 0, 1.86, .1, { bevel: .02 }).box(p, 1.1, .16, .04, 0, 1.76, -1.13, { bevel: .01 });
  for (const s of [-1, 1]) for (const z of [-1.05, -.1, 1.25]) b.rod(chrome, .017, [s * .5, .7, z], [s * .5, 1.85, z], 7);
  b.box(seat, .92, .12, .42, 0, .92, 1.0, { bevel: .04 }).box(seat, .92, .5, .1, 0, 1.2, 1.24, { bevel: .04 }).box(seat, .92, .12, .36, 0, .92, .2, { bevel: .04 }).box(seat, .5, .1, .34, 0, .88, -.42, { bevel: .04 });
  b.rod(chrome, .014, [-.3, 1.1, -.8], [.3, 1.1, -.8], 8);
  for (const [x, z] of [[0, -1.12], [-.46, .98], [.46, .98]]) b.add(dark, new THREE.TorusGeometry(.19, .055, 9, 24), x, .24, z, { ry: Math.PI / 2 });
  const g = b.build(), lens = new THREE.Mesh(new THREE.SphereGeometry(.07, 14, 10), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(7, 6.4, 5) })); lens.position.set(0, .86, -1.17); g.add(lens);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(.8, .035, .02), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(3.2, .16, .08) })); tail.position.set(0, .62, 1.3); g.add(tail);
  return g;
}
/** A scooter, with a rider when it is moving. */
function scooter(color: number, rider: boolean): THREE.Group {
  const b = new Builder(), p = plain(color, .3, .25), dark = plain(0x141518, .6), chrome = plain(0x9a9c9c, .25, .9), shirt = plain(0x3c4d63, .9), skin = plain(0x6e4630, .7);
  b.box(p, .3, .32, .62, 0, .58, .42, { bevel: .1 }).box(p, .4, .56, .1, 0, .68, -.38, { bevel: .05, rx: -.22 }).box(p, .3, .06, .56, 0, .32, -.02, { bevel: .02 }).box(dark, .25, .1, .66, 0, .79, .4, { bevel: .05 });
  b.rod(chrome, .02, [0, .3, -.62], [0, 1.02, -.36], 9).rod(dark, .015, [-.3, 1.04, -.32], [.3, 1.04, -.32], 8);
  for (const z of [-.64, .56]) b.add(dark, new THREE.TorusGeometry(.185, .055, 9, 24), 0, .24, z, { ry: Math.PI / 2 });
  if (rider) {
    b.add(shirt, new THREE.CapsuleGeometry(.17, .4, 6, 14), 0, 1.16, .32, { rx: .1 }).add(dark, new THREE.SphereGeometry(.145, 18, 14), 0, 1.62, .25);
    for (const s of [-1, 1]) b.rod(shirt, .05, [s * .19, 1.36, .28], [s * .28, 1.08, -.26], 8, .04).add(skin, new THREE.SphereGeometry(.045, 8, 6), s * .28, 1.07, -.3).rod(dark, .075, [s * .1, .86, .34], [s * .14, .8, -.1], 8, .06).rod(dark, .058, [s * .14, .8, -.1], [s * .14, .36, -.04], 8);
  } else b.rod(chrome, .012, [-.02, .3, .1], [-.2, .02, .16], 6);
  const g = b.build();
  if (rider) { const l = new THREE.Mesh(new THREE.SphereGeometry(.06, 12, 9), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(7, 6.4, 5) })); l.position.set(0, .93, -.47); g.add(l); const t = new THREE.Mesh(new THREE.BoxGeometry(.14, .05, .02), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(3.4, .16, .08) })); t.position.set(0, .66, .76); g.add(t); }
  else g.rotation.z = -.14;
  return g;
}

export function buildCity(b: Builder): City {
  const group = new THREE.Group(), r = rng(4711), { x: X, y: Y, z: Z } = CITY, dot = softDot();
  const at = (x: number, y: number, z: number): V3 => [X + x, Y + y, Z + z];
  const tar = plain(0x1b1c1f, .55), kerb = plain(0x6a6761, .9), pave = plain(0x4c4a47, .85), iron = surface('worn_corrugated_iron', { scale: 1.1, tint: 0x8d959b, metal: .4 }), rust = surface('rusty_metal_04', { scale: 1, tint: 0x6d6259, metal: .6 });
  const wood = surface('old_planks_02', { scale: 1.3, tint: 0x9d7f60 }), black = plain(0x101113, .7), wire = plain(0x0c0d0e, .8), conc = plain(0x77736b, .92), steel = plain(0x9a9da0, .3, .85), floorT = surface('old_wood_floor', { scale: 1.4, tint: 0xa58a6c });
  const walls = [0x8f9a78, 0xb08a5e, 0x7c8fa0, 0xa8786a, 0xb3a784, 0x6f8b82, 0x9d8aa0, 0xb59a6a].map((c) => plain(c, .9));
  b.origin(X, Y, Z);
  // Road, footpaths and the drains between them
  b.box(tar, 7.6, .3, 84, 0, -.17, 0, { bevel: .02 }).solid(60, 1, 90, 0, -.52, 0);
  for (const s of [-1, 1]) b.box(pave, 2.6, .3, 84, s * 5.25, -.03, 0, { bevel: .01, solid: true }).box(kerb, .16, .34, 84, s * 3.9, -.03, 0, { bevel: .03 }).box(pave, 7, .3, 90, s * 9.9, -.045, 0, { bevel: .01 });
  for (let i = 0; i < 28; i++) b.box(conc, .9, .05, 1.3, (i % 2 ? 1 : -1) * 4.35, .125, -40 + i * 2.9, { ry: (r() - .5) * .04, bevel: .01 });
  for (let i = 0; i < 9; i++) b.box(plain(0xb9b4a4, .7), .12, .012, 2.2, 0, -.012, -38 + i * 9.4);

  const glow = (x: number, y: number, z: number, w: number, h: number, color: THREE.Color, rx = -Math.PI / 2, ry = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicNodeMaterial({ map: dot, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    m.position.set(...at(x, y, z)); m.rotation.set(rx, ry, 0, 'YXZ'); m.renderOrder = 5; group.add(m); return m;
  };
  // Light lying on the wet road under a sign
  const pool = (x: number, z: number, hex: number, k = .5, w = 4.6, l = 3.2) => glow(x, .02, z, w, l, new THREE.Color(hex).multiplyScalar(k * .34));

  const names: [string, string, string, string][] = [['MAA TARA', 'STATIONERS & XEROX', '#f2e6c4', '#7a1620'], ['HOTEL SNOW VIEW', 'ROOMS · HOT WATER', '#fdf6dc', '#12406b'], ['নিউ বেঙ্গল', 'SWEETS', '#fff1b8', '#0d5a3a'], ['KANCHEN MOBILE', 'RECHARGE · REPAIR', '#ffffff', '#5b1777'],
    ['DOOARS TEA', 'WHOLESALE', '#fbe9b0', '#1d4a22'], ['LAMA TAILORS', 'SINCE 1974', '#f8efdc', '#8a3b12'], ['शर्मा MEDICAL', '24 HOURS', '#ffffff', '#0b6b5b'], ['SILIGURI RADIO', 'TV · CASSETTE · REPAIR', '#ffe9a8', '#20242f'],
    ['HIMAL TRAVELS', 'GANGTOK · DARJEELING', '#ffffff', '#1b4a8a'], ['BISWAS & SONS', 'HARDWARE', '#f6e4b5', '#3a2a1c'], ['LUCKY BAKERY', 'CAKE · PATTIES', '#fff3da', '#9a2a4b'], ['TEESTA BOOKS', 'OLD & NEW', '#f3ead1', '#2e3b26']];
  let door!: THREE.Group, cassette!: THREE.Object3D, doorBody = -1; const photo = new THREE.Vector3(), phone = new THREE.Vector3(), lock = new THREE.Vector3(), stair = new THREE.Vector3(), picture = new THREE.Group();
  let n = 0, shutter!: THREE.Object3D;
  const lamps: City['lamps'] = [];
  const stairZ = -20;
  for (const s of [-1, 1]) for (let z = 40; z > -41;) {
    const wide = 6.2 + r() * 2.2; let z0 = z - wide;
    if (s > 0 && z > -14 && z0 < -14) z0 = -14; // hers starts here
    const w = z - z0, mid = (z + z0) / 2, hers = s > 0 && z <= -14 && z > -22, H = hers ? 9.6 : 6.6 + Math.floor(r() * 3) * 3.1, mat = walls[(n * 5 + (s > 0 ? 3 : 0)) % walls.length], face = s * 6.6;
    if (hers) { z0 = -22; hersBuilding(mat, H); z = z0; n++; continue; }
    if (w < 1.5) { b.box(mat, 5, 7, w, s * 9.1, 3.5, mid, { solid: true }); z = z0; continue; }
    b.box(mat, 5, H - 3.1, w - .06, s * 9.1, 3.1 + (H - 3.1) / 2, mid, { bevel: .02 }).solid(5, H, w, s * 9.1, H / 2, mid);
    b.box(mat, 4.2, 3.1, w - .06, s * 9.5, 1.55, mid, { bevel: .01 });
    b.box(conc, 1.5, .14, w, s * 6.35, 3.12, mid, { bevel: .02 }); // canopy
    for (const e of [-1, 1]) b.box(mat, .85, 3.1, .3, s * 7.0, 1.55, mid + e * (w / 2 - .18));
    const [title, sub, ink, ground] = names[n % names.length], open = r() < .55;
    const board = sign(w - .9, .74, at(face - s * .82, 3.62, mid), [0, -s * Math.PI / 2, 0], open ? 1.15 : .32, (g, W, h) => { g.fillStyle = ground; g.fillRect(0, 0, W, h); g.strokeStyle = ink; g.lineWidth = h * .035; g.strokeRect(h * .06, h * .06, W - h * .12, h * .88); g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 ${h * .42}px "Nirmala UI","Noto Sans Bengali","Noto Sans Devanagari",B612,sans-serif`; g.fillText(title, W / 2, h * .38, W * .9); g.font = `700 ${h * .19}px B612,sans-serif`; g.fillText(sub, W / 2, h * .76, W * .88); });
    group.add(board); b.box(black, .1, .84, w - .8, face - s * .76, 3.62, mid);
    if (open) {
      // A lit shop: shelves of goods behind a counter
      const back = sign(w - .8, 2.5, at(face + s * .78, 1.5, mid), [0, -s * Math.PI / 2, 0], .85, (g, W, h) => { const warm = n % 3; g.fillStyle = warm ? '#a8814a' : '#8fa6a8'; g.fillRect(0, 0, W, h); for (let y = 0; y < 6; y++) { g.fillStyle = '#3b2c1c'; g.fillRect(0, h * (.15 + y * .145), W, h * .014); for (let x = 0; x < W;) { const q = 9 + Math.random() * 26, t = h * (.05 + Math.random() * .08); g.fillStyle = `hsl(${Math.random() * 360} ${30 + Math.random() * 40}% ${28 + Math.random() * 38}%)`; g.fillRect(x, h * (.15 + y * .145) - t, q, t); x += q + 3; } } });
      group.add(back); b.box(wood, .5, .95, w - 1.9, face + s * .1, .58, mid + .4, { bevel: .01, solid: true });
      pool(s * 4.4, mid, n % 3 ? 0xffb868 : 0xbfe0ff, .55, 5, w); lamps.push({ at: new THREE.Vector3(...at(s * 5.7, 2.7, mid)), color: n % 3 ? 0xffb060 : 0xcfe4ff, power: 13, reach: 11 });
      const tube = new THREE.Mesh(new THREE.BoxGeometry(.05, .05, 1.2), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(5, 5, 4.6) })); tube.position.set(...at(face - s * .3, 2.98, mid)); group.add(tube);
    } else {
      const g = new Builder(); g.box(iron, .06, 2.75, w - .8, 0, 0, 0, { grain: 2 }); const door = g.build(); door.position.set(...at(face - s * .04, 1.5, mid)); group.add(door); if (!shutter && z < 26 && s < 0) shutter = door;
      b.solid(.2, 2.8, w - .8, face, 1.5, mid);
    }
    // Upper floors: windows, balconies, tanks and boxes
    for (let y = 3.9; y < H - 1.2; y += 3.05) {
      const k = Math.max(1, Math.round(w / 2.6));
      for (let i = 0; i < k; i++) {
        const wz = z0 + (i + .5) * w / k, lit = r() < .42, m = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.25), lit ? new THREE.MeshBasicNodeMaterial({ color: new THREE.Color().setHSL(.09 + r() * .06, .62, .3 + r() * .2).multiplyScalar(1.5) }) : plain(0x11151a, .12, .1));
        m.position.set(...at(face - s * .012, y + 1.0, wz)); m.rotation.y = -s * Math.PI / 2; group.add(m);
        b.box(conc, .22, .07, 1.35, face - s * .1, y + .33, wz).box(conc, .3, .06, 1.4, face - s * .14, y + 1.7, wz);
        for (let q = -2; q <= 2; q++) b.rod(black, .008, [face - s * .05, y + .38, wz + q * .21], [face - s * .05, y + 1.62, wz + q * .21], 4);
        if (r() < .3) b.box(plain(0xb9bab4, .6), .3, .5, .75, face - s * .26, y + .05, wz + .2, { bevel: .02 });
      }
      if (r() < .5) { b.box(conc, 1.0, .1, w * .6, face - s * .5, y + .02, mid); for (let q = 0; q < 12; q++) b.rod(rust, .009, [face - s * .96, y + .05, mid - w * .29 + q * w * .0527], [face - s * .96, y + .92, mid - w * .29 + q * w * .0527], 4); b.box(rust, .04, .04, w * .6, face - s * .96, y + .94, mid); if (r() < .6) for (let q = 0; q < 4; q++) b.box(walls[Math.floor(r() * 8)], .02, .6 + r() * .2, .4, face - s * .8, y + 1.35, mid - w * .2 + q * .5); }
    }
    b.add(black, new THREE.CylinderGeometry(.55, .6, 1.1, 18), s * 9.4, H + .55, mid + (r() - .5) * 2);
    z = z0; n++;
  }
  // Ends of the street: a cross wall of buildings and mist beyond
  for (const s of [-1, 1]) { b.box(walls[s > 0 ? 2 : 5], 30, 10, 3, 0, 5, s * 43.4, { solid: true }); for (let i = 0; i < 14; i++) if (r() < .5) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1.2), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(1.1, .7, .3).multiplyScalar(.5 + r()) })); m.position.set(...at(-6 + (i % 7) * 2, 4.6 + Math.floor(i / 7) * 2.8, s * 41.88)); m.rotation.y = s > 0 ? Math.PI : 0; group.add(m); } }

  // Poles, a tangle of cable, lamps
  for (let i = 0; i < 6; i++) {
    const z = 35 - i * 14, s = i % 2 ? 1 : -1; b.rod(conc, .13, [s * 4.05, 0, z], [s * 4.05, 7.4, z], 10, .09).solid(.26, 4, .26, s * 4.05, 2, z).box(rust, 1.3, .07, .07, s * 4.05, 6.8, z).rod(rust, .03, [s * 4.05, 6.1, z], [s * 2.4, 6.45, z], 8);
    const head = new THREE.Mesh(new THREE.BoxGeometry(.6, .08, .2), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(9, 5.4, 2) })); head.position.set(...at(s * 2.3, 6.4, z)); group.add(head);
    glow(s * 2.3, 6.35, z, 3.4, 3.4, new THREE.Color(.5, .27, .09), 0, 0); pool(s * 2.2, z, 0xffa04a, 1.1, 8, 8); lamps.push({ at: new THREE.Vector3(...at(s * 2.3, 5.9, z)), color: 0xffa14f, power: 46, reach: 19 });
    if (i < 5) for (let k = 0; k < 6; k++) { const a: V3 = [s * 4.05 + (k - 2.5) * .2, 6.85 - (k % 3) * .18, z], e: V3 = [-s * 4.05 + (k - 2.5) * .2, 6.85 - (k % 3) * .18, z - 14]; let prev = a; for (let q = 1; q <= 8; q++) { const u = q / 8, p: V3 = [a[0] + (e[0] - a[0]) * u, a[1] + (e[1] - a[1]) * u - Math.sin(u * Math.PI) * (.5 + k * .13), a[2] + (e[2] - a[2]) * u]; b.rod(wire, .009, prev, p, 4); prev = p; } }
  }
  // Prayer flags across the road
  for (const z of [22, -8]) for (let i = 0; i < 24; i++) { const u = i / 23, m = new THREE.Mesh(new THREE.PlaneGeometry(.24, .3), plain([0x2e5fa8, 0xd8d6cc, 0xa92f2a, 0x2e7a47, 0xc9a02f][i % 5], .95)); (m.material as THREE.Material).side = THREE.DoubleSide; m.position.set(...at(-6 + u * 12, 5.2 - Math.sin(u * Math.PI) * .8, z)); m.rotation.y = .1 * Math.sin(i); group.add(m); }

  // Tea stall, west side
  const teaZ = 6, tea = new THREE.Vector3(...at(-4.55, 1.15, teaZ)), seller = new THREE.Vector3(...at(-5.75, .12, teaZ));
  b.box(wood, .75, .9, 2.3, -4.9, .57, teaZ, { solid: true, bevel: .01 }).box(steel, .8, .03, 2.36, -4.9, 1.04, teaZ);
  for (const e of [-1, 1]) for (const x of [-4.6, -6.2]) b.rod(rust, .025, [x, .1, teaZ + e * 1.2], [x, 2.45, teaZ + e * 1.2], 7);
  b.box(plain(0x2a5fa0, .7), 2.2, .03, 2.9, -5.25, 2.5, teaZ, { rz: .07 });
  b.add(steel, new THREE.CylinderGeometry(.15, .17, .26, 22), -4.9, 1.2, teaZ - .6).add(steel, new THREE.SphereGeometry(.13, 18, 12), -4.9, 1.17, teaZ + .1).rod(steel, .015, [-4.8, 1.2, teaZ + .1], [-4.62, 1.28, teaZ + .1], 8);
  for (let i = 0; i < 9; i++) b.add(plain(0xb05a32, .8), new THREE.CylinderGeometry(.034, .024, .065, 12), -4.68 - (i % 3) * .1, 1.09, teaZ + .45 + Math.floor(i / 3) * .1);
  for (let i = 0; i < 4; i++) b.add(plain([0xb7863c, 0x9f6b2e, 0xc9b48a, 0x7c4a2a][i], .4), new THREE.CylinderGeometry(.075, .075, .2, 16), -5.08, 1.15, teaZ + .35 + i * .19);
  b.box(wood, .3, .05, 1.7, -3.55, .5, teaZ + .2).solid(.3, .5, 1.7, -3.55, .3, teaZ + .2); for (const e of [-.7, .9]) b.box(wood, .26, .4, .06, -3.55, .3, teaZ + e);
  group.add(sign(2.2, .4, at(-4.12, 2.28, teaZ), [0, Math.PI / 2, 0], .9, (g, w, h) => { g.fillStyle = '#7a1a16'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe9a6'; g.textAlign = 'center'; g.font = `700 ${h * .62}px "Nirmala UI","Noto Sans Bengali",B612`; g.fillText('চা  ·  TEA  ·  5/-', w / 2, h * .72); }));
  const bulb = (x: number, y: number, z: number) => { const m = new THREE.Mesh(new THREE.SphereGeometry(.05, 12, 9), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(12, 7.6, 3) })); m.position.set(...at(x, y, z)); group.add(m); glow(x + .06, y, z, 1.1, 1.1, new THREE.Color(.5, .3, .1), 0, x < 0 ? Math.PI / 2 : -Math.PI / 2); };
  bulb(-4.9, 2.2, teaZ); pool(-3.4, teaZ, 0xffb060, 1, 5, 4); lamps.push({ at: new THREE.Vector3(...at(-4.55, 2.1, teaZ)), color: 0xffb266, power: 12, reach: 8 });
  // Momo stall, east side
  const mz = 16; b.box(plain(0xa22a22, .5), .8, .85, 1.9, 4.85, .55, mz, { solid: true, bevel: .02 }).box(steel, .84, .03, 1.94, 4.85, 1.0, mz);
  for (let i = 0; i < 3; i++) b.add(steel, new THREE.CylinderGeometry(.25, .25, .13, 26), 4.85, 1.09 + i * .14, mz - .35); b.add(steel, new THREE.SphereGeometry(.24, 20, 10, 0, 6.3, 0, 1.5), 4.85, 1.42, mz - .35);
  for (const e of [-1, 1]) b.rod(rust, .022, [4.5, .1, mz + e * .95], [4.5, 2.4, mz + e * .95], 7); b.box(plain(0xc7ac3a, .7), 1.9, .03, 2.4, 5.1, 2.45, mz, { rz: -.07 });
  group.add(sign(1.9, .42, at(4.1, 2.2, mz), [0, -Math.PI / 2, 0], 1, (g, w, h) => { g.fillStyle = '#c9a51e'; g.fillRect(0, 0, w, h); g.fillStyle = '#7a120e'; g.textAlign = 'center'; g.font = `700 ${h * .66}px B612`; g.fillText('MOMO  मोमो', w / 2, h * .74); }));
  bulb(4.85, 2.12, mz + .3); pool(3.2, mz, 0xffb060, 1, 5, 4); lamps.push({ at: new THREE.Vector3(...at(4.5, 2.0, mz)), color: 0xffb266, power: 12, reach: 8 });
  const steam = [new THREE.Vector3(...at(4.85, 1.55, mz - .35)), new THREE.Vector3(...at(-4.9, 1.36, teaZ - .6))];
  // Parked scooters, crates and a cycle's worth of clutter
  for (const [x, z, a, c] of [[4.5, 26, 1.2, 0x2b4a7a], [4.5, 27, 1.35, 0x7a1f1f], [-4.5, -4, -1.3, 0x3a3d40], [-4.5, -12, -1.2, 0x8a7a2a], [4.5, 2, 1.25, 0x2f5d49]] as const) { const m = scooter(c, false); m.position.set(...at(x, .12, z)); m.rotation.y = a; group.add(m); b.solid(.6, 1.1, 1.5, x, .6, z, { ry: a }); }
  for (let i = 0; i < 16; i++) { const s = r() < .5 ? -1 : 1, z = 34 - r() * 66; if (Math.abs(z - stairZ) < 2.5 || Math.abs(z - teaZ) < 3 || Math.abs(z - mz) < 3) continue; b.box(wood, .42, .3, .52, s * 5.95, .28, z, { ry: r(), bevel: .01, solid: true }); if (r() < .5) b.box(plain(0x9a8a5a, 1), .4, .3, .5, s * 5.95, .6, z, { bevel: .1 }); }

  // ---- Mira's building: a shuttered shop, a narrow stair, one rented room
  const room = { x0: X + 6.85, x1: X + 11.2, z0: Z - 19.35, z1: Z - 14.2, y: Y + F1 };
  function hersBuilding(mat: THREE.Material, H: number): void {
    const inside = surface('old_planks_02', { scale: 1.7, tint: 0xa7a08c }), plaster = plain(0x8f8a72, .95), stairM = plain(0x6b675f, .92);
    // Ground floor beside the stair, upper storey above the room, back
    b.box(mat, 6.2, 3.0, 5.2, 9.7, 1.5, -16.6).solid(6.2, 3.0, 5.2, 9.7, 1.5, -16.6).box(mat, 6.4, H - 6.0, 8, 9.8, 6 + (H - 6) / 2, -18, { solid: true }).box(mat, 6.2, 6, 1.1, 9.7, 3, -21.45, { solid: true }).box(mat, .5, 6, 8, 13.0, 3, -18, { solid: true });
    { const g = new Builder(); g.box(iron, .06, 2.4, 3.6, 0, 0, 0, { grain: 2 }); const m = g.build(); m.position.set(...at(6.56, 1.35, -16.6)); group.add(m); }
    group.add(sign(3.7, .62, at(6.52, 2.86, -16.6), [0, -Math.PI / 2, 0], .3, (g, w, h) => { g.fillStyle = '#20242f'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffe9a8'; g.textAlign = 'center'; g.font = `700 ${h * .5}px "Nirmala UI",B612`; g.fillText('SEN RADIO  ·  মেরামত', w / 2, h * .66); }));
    // Front wall of the stair and of the room, with its window
    const fx = 6.7; b.box(mat, .2, 3.2, .7, fx, 4.6, -20.95, { solid: true }).box(mat, .2, .9, 1.35, fx, 2.75, -20.05).solid(.2, .9, 1.35, fx, 2.75, -20.05).box(mat, .2, 2.8, 1.35, fx, 4.6, -20.05, { solid: true });
    b.box(mat, .2, .95, 5.3, fx, 3.65, -16.75, { solid: true }).box(mat, .2, .85, 5.3, fx, 5.58, -16.75, { solid: true }).box(mat, .2, 1.05, 1.75, fx, 4.65, -18.55, { solid: true }).box(mat, .2, 1.05, 1.9, fx, 4.65, -15.05, { solid: true });
    b.solid(.06, 1.05, 1.7, fx, 4.65, -16.85); for (let q = -3; q <= 3; q++) b.rod(black, .009, [fx - .08, 4.1, -16.85 + q * .22], [fx - .08, 5.2, -16.85 + q * .22], 5);
    for (const e of [-1, 1]) b.box(wood, .12, 1.15, .07, fx, 4.65, -16.85 + e * .84); b.box(wood, .2, .06, 1.8, fx, 4.12, -16.85).box(wood, .14, .05, 1.7, fx, 5.18, -16.85).box(wood, .06, 1.05, .05, fx, 4.65, -16.85);
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.66, 1.05), new THREE.MeshStandardNodeMaterial({ color: 0x9fb0b0, roughness: .05, transparent: true, opacity: .13, depthWrite: false, side: THREE.DoubleSide })); pane.position.set(...at(fx + .02, 4.65, -16.85)); pane.rotation.y = Math.PI / 2; group.add(pane);
    // Stair
    const steps = 16, x0 = 6.75, x1 = 11.25; for (let i = 0; i < steps; i++) b.box(stairM, (x1 - x0) / steps + .02, .2 + i * .195, 1.3, x0 + (i + .5) * (x1 - x0) / steps, (i + 1) * F1 / steps - (.2 + i * .195) / 2, -20.05, { bevel: .01 });
    b.box(plaster, 6, 6, .1, 9.7, 3, -20.86).solid(6, 6, .2, 9.7, 3, -20.9).box(plaster, 4.5, 3.25, .1, 9.0, 1.6, -19.3).box(plaster, 4.55, 2.8, .16, 9.02, 4.6, -19.4, { solid: true }).solid(4.5, 3.1, .2, 9, 1.5, -19.2);
    b.box(rust, 4.6, .05, .05, 9.0, 2.6, -20.75, { rz: Math.atan2(F1, 4.5) });
    // Landing and room floor, walls, ceiling
    b.box(stairM, 1.55, .2, 6.6, 12.0, F1 - .1, -17.5, { solid: true }).box(floorT, 4.4, .06, 5.2, 9.05, F1 - .03, -16.8, { grain: 0 }).solid(4.5, .3, 5.4, 9.05, F1 - .15, -16.8).box(conc, 6.2, .15, 7, 9.8, 6.02, -17.6);
    b.box(plaster, 4.4, 2.8, .12, 9.05, 4.6, -14.14, { solid: true }); // south
    b.box(inside, .1, 2.8, .72, 11.27, 4.6, -18.98, { solid: true }).box(inside, .1, 2.8, 3.45, 11.27, 4.6, -15.93, { solid: true }).box(inside, .1, .75, .97, 11.27, 5.63, -18.14, { solid: true }).box(plaster, .1, 2.8, 6.6, 12.72, 4.6, -17.5).box(plaster, 1.5, 2.8, .1, 12, 4.6, -14.2, { solid: true });
    for (const e of [-1, 1]) b.box(wood, .16, 2.1, .06, 11.27, 4.25, -18.14 + e * .5); b.box(wood, .16, .07, 1.05, 11.27, 5.3, -18.14);
    const d = new Builder(); d.box(wood, .04, 2.04, .92, 0, 1.02, .46, { bevel: .01 }).box(black, .05, .1, .06, 0, 1.0, .85).box(plain(0xc9b48a, 1), .05, .3, .025, 0, 1.02, .9, { rx: .2 }); door = d.build(); door.position.set(...at(11.27, F1, -18.6)); group.add(door);
    b.solid(.07, 2.05, .95, 11.27, F1 + 1.02, -18.14); doorBody = b.bodies.length - 1; lock.set(...at(11.33, F1 + 1.05, -17.78)); stair.set(...at(6.4, 1.3, -20.05));
    // Everything she owned, on the floor
    const cloth = plain(0x6d3b52, 1), sheet = plain(0xb8b09a, 1), mattress = plain(0x8d8468, 1), paper = plain(0xd0c5a6, .95);
    b.box(wood, 1.9, .3, .95, 8.0, F1 + .16, -14.75).solid(1.9, .5, .95, 8, F1 + .25, -14.75).box(mattress, 1.85, .16, .92, 8.15, F1 + .48, -14.95, { rx: .34, ry: .16, bevel: .05 }).box(sheet, 1.1, .03, .8, 9.3, F1 + .03, -15.7, { ry: .7, bevel: .01 }).box(cloth, .6, .05, .4, 8.9, F1 + .04, -16.5, { ry: 1.9, bevel: .02 }).box(cloth, .4, .06, .5, 10.3, F1 + .04, -17.3, { ry: .4, bevel: .02 });
    b.box(wood, .5, .74, 1.15, 7.2, F1 + .37, -18.4, { solid: true, bevel: .01 }); // the desk with the phone
    for (let i = 0; i < 3; i++) b.box(wood, .42, .14, .34, 7.95 + i * .42, F1 + .08 + i * .01, -18.6 + (i % 2) * .4, { ry: i * 1.1 + .3, rz: i === 1 ? 2.9 : .1 });
    b.box(wood, .34, 1.6, 1.0, 10.95, F1 + .32, -16.0, { rz: 1.2, solid: true }); // bookcase, tipped over
    for (let i = 0; i < 46; i++) { const x = 7.5 + r() * 3.4, z = -18.9 + r() * 4.2; if (r() < .45) b.box(plain([0x6b2a26, 0x2c4460, 0x47603a, 0x8a6a2f, 0x4a3458][i % 5], .8), .13, .03, .19, x, F1 + .02 + r() * .015, z, { ry: r() * 6, bevel: .003 }); else b.box(paper, .2, .002, .28, x, F1 + .006 + i * .0004, z, { ry: r() * 6 }); }
    b.box(black, .2, .07, .22, 7.2, F1 + .79, -18.6, { bevel: .025 }).box(black, .07, .045, .24, 7.2, F1 + .85, -18.6, { bevel: .02 }).add(plain(0xc9c3b0, .5), new THREE.CylinderGeometry(.055, .055, .012, 20), 7.24, F1 + .83, -18.6, { rz: -.3 }); phone.set(...at(7.25, F1 + .9, -18.6));
    // The photograph, still straight on the wall: the one thing nobody turned over
    const px = 9.6, py = F1 + 1.5; photo.set(...at(px, py, -19.24));
    const frame = new Builder(); for (const [w, h, x, y] of [[.36, .03, 0, .14], [.36, .03, 0, -.14], [.03, .31, .165, 0], [.03, .31, -.165, 0]]) frame.box(wood, w, h, .025, x, y, 0, { bevel: .004 }); frame.box(paper, .33, .28, .006, 0, 0, -.006); picture.add(frame.build());
    picture.add(decal(.31, .26, [0, 0, .003], [0, 0, 0], drawPhoto)); picture.position.set(px + X, py + Y, Z - 19.3); group.add(picture);
    const tape = new Builder(); tape.box(black, .1, .064, .012, 0, 0, 0, { bevel: .002 }).box(paper, .08, .03, .013, 0, .006, 0, { bevel: .001 }); cassette = tape.build(); cassette.position.set(.01, -.01, -.017); cassette.rotation.set(0, Math.PI, .08); picture.add(cassette);
    const lampB = new THREE.Mesh(new THREE.SphereGeometry(.05, 12, 9), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(9, 5.6, 2.2) })); lampB.position.set(...at(9.2, F1 + 2.25, -16.9)); group.add(lampB); b.rod(black, .006, [9.2, F1 + 2.3, -16.9], [9.2, 6, -16.9], 5);
    lamps.push({ at: new THREE.Vector3(...at(9.2, F1 + 2.1, -16.9)), color: 0xffb878, power: 8.5, reach: 8 }, { at: new THREE.Vector3(...at(9.3, 3.9, -20.05)), color: 0xffa860, power: 5, reach: 6 });
    prop(group, 'painted_wooden_chair_02', ...(at(8.4, F1 + .18, -17.6)), 1, .82).rotation.set(1.45, .8, 0);
  }

  // The car that waits
  const car = new THREE.Group(); { const c = new Builder(), body = plain(0x0c0f14, .22, .5), glassM = plain(0x06080b, .06, .2);
    c.box(body, 1.7, .55, 4.1, 0, .58, 0, { bevel: .12 }).box(glassM, 1.44, .5, 2.1, 0, 1.06, .25, { bevel: .16 }).box(body, 1.4, .05, 1.7, 0, 1.31, .3, { bevel: .02 }).box(steel, 1.2, .12, .04, 0, .62, -2.06); for (const s of [-1, 1]) for (const z of [-1.3, 1.3]) c.add(black, new THREE.TorusGeometry(.23, .09, 10, 26), s * .78, .32, z, { ry: Math.PI / 2 }); car.add(c.build()); }
  const lens = new THREE.MeshStandardNodeMaterial({ color: 0x55585a, roughness: .1, emissive: 0xfff2d6, emissiveIntensity: 0 });
  for (const s of [-1, 1]) { const m = new THREE.Mesh(new THREE.SphereGeometry(.1, 16, 12).scale(1.4, .8, .5), lens); m.position.set(s * .6, .66, -2.05); car.add(m); }
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(6, 3.4), new THREE.MeshBasicNodeMaterial({ map: dot, color: new THREE.Color(2.6, 2.4, 2), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); beam.position.set(0, .7, -2.25); beam.rotation.y = Math.PI; beam.visible = false; car.add(beam);
  car.position.set(...at(-2.6, 0, -8.5)); car.rotation.y = Math.PI * -.0 + .62 - .0; group.add(car); b.solid(1.8, 1.4, 4.2, -2.6, .7, -8.5, { ry: .62 });

  const traffic: City['traffic'] = ([['toto', 0x2d6f4e, 1.75, 3.1, 0], ['scooter', 0x8a2a24, -1.6, 6.3, 20], ['toto', 0x24588a, -1.75, 2.8, 46], ['scooter', 0x2c2f38, 1.6, 5.4, 55]] as const).map(([kind, color, lane, speed, z]) => { const g = kind === 'toto' ? toto(color) : scooter(color, true); group.add(g); return { group: g, lane, speed, from: 41, to: -41, z, kind }; });
  void buildJeep; group.visible = false;
  return { group, start: { x: X - 1.2, y: Y + .02, z: Z + 33, yaw: 0 }, tea, seller, stair, lock, photo, phone, cassette, door, doorBody, picture, car: { group: car, lens, glow: beam }, lamps, traffic, steam, shutter, room,
    inRoom: (p) => p.x > room.x0 && p.x < room.x1 && p.z > room.z0 && p.z < room.z1 && p.y > room.y - .3,
    covered: (p) => p.x > X + 6.6 && p.z < Z - 14 && p.z > Z - 21.2 };
}

/** Two children on a flat roof, hills behind them. */
export function drawPhoto(g: OffscreenCanvasRenderingContext2D, w: number, h: number): void {
  const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#c9b58a'); sky.addColorStop(.6, '#e6d3a4'); g.fillStyle = sky; g.fillRect(0, 0, w, h);
  g.fillStyle = '#a89468'; g.beginPath(); g.moveTo(0, h * .55); for (let i = 0; i <= 20; i++) g.lineTo(w * i / 20, h * (.47 - Math.abs(Math.sin(i * .9)) * .1 - (i % 3) * .012)); g.lineTo(w, h); g.lineTo(0, h); g.fill();
  g.fillStyle = '#7d6a48'; g.fillRect(0, h * .68, w, h * .32); g.fillStyle = '#94805a'; g.fillRect(0, h * .6, w, h * .09); g.strokeStyle = '#5c4c33'; g.lineWidth = 2; g.beginPath(); g.moveTo(w * .05, h * .3); g.quadraticCurveTo(w * .5, h * .38, w * .97, h * .26); g.stroke();
  const child = (x: number, s: number, shirt: string, plait: boolean) => { const y = h * .93; g.fillStyle = '#4a3a2a'; g.fillRect(x - s * .1, y - s * .42, s * .085, s * .42); g.fillRect(x + s * .015, y - s * .42, s * .085, s * .42); g.fillStyle = shirt; g.beginPath(); g.roundRect(x - s * .15, y - s * .8, s * .3, s * .42, s * .06); g.fill(); g.fillStyle = '#7a5537'; g.beginPath(); g.arc(x, y - s * .92, s * .115, 0, 7); g.fill(); g.fillStyle = '#231a12'; g.beginPath(); g.arc(x, y - s * .955, s * .12, 3.1, 6.35); g.fill(); if (plait) { g.fillRect(x + s * .08, y - s * .95, s * .045, s * .34); g.fillRect(x - s * .125, y - s * .95, s * .045, s * .34); } };
  child(w * .43, h * .62, '#8c3a2e', true); child(w * .6, h * .47, '#46617a', false); g.strokeStyle = '#7a5537'; g.lineWidth = h * .022; g.beginPath(); g.moveTo(w * .5, h * .53); g.lineTo(w * .56, h * .62); g.stroke();
  g.fillStyle = 'rgba(120,70,20,.16)'; g.fillRect(0, 0, w, h); g.strokeStyle = '#efe6cf'; g.lineWidth = h * .06; g.strokeRect(0, 0, w, h);
}
