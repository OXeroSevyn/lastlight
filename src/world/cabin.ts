import * as THREE from 'three/webgpu';

import { INTERIOR, plain, surface } from '../gfx/materials';
import { Builder } from './builder';
import { height, RELAY_A, RELAY_B, RELAY_C, SHED, CAMP, CACHE, STREAM, TRAILS } from './layout';
import { rng } from './noise';
import { decal, prop } from './props';

const HX = 3, HZ = 2.5, WALL = 2.45, T0 = 0.16, RIDGE = 1.4;

export interface Cabin {
  group: THREE.Group;
  /** Floor height. */
  floor: number;
  door: THREE.Group;
  doorPoint: THREE.Vector3;
  doorBody: { x: number; y: number; z: number; hx: number; hy: number; hz: number };
  radio: THREE.Vector3;
  stove: THREE.Vector3;
  lamp: THREE.Vector3;
  /** Seen from far off, to steer home by. */
  lampParts: THREE.Object3D[];
  porchBulb: THREE.MeshStandardNodeMaterial;
  note: THREE.Vector3;
  map: THREE.Vector3;
  thermos: THREE.Object3D;
  lamps: THREE.MeshStandardNodeMaterial[];
  start: { x: number; y: number; z: number; yaw: number };
  /** The windows, in the order front, back, west. */
  windows: { pane: THREE.Mesh; body: number; at: THREE.Vector3; out: THREE.Vector3; w: number; h: number }[];
}

interface Opening { a: number; b: number; y0: number; y1: number; door?: boolean }

export function buildCabin(b: Builder): Cabin {
  const group = new THREE.Group(), r = rng(9);
  const G = height(0, 0), F = G + 0.36;
  const siding = surface('weathered_planks', { scale: 1.7, tint: 0xd8cfc4 }), inner = surface('old_planks_02', { scale: 1.6, tint: 0xd8cbb8 });
  const trim = surface('wood_planks_grey', { scale: 1.4, tint: 0xe6e2da }), dark = surface('weathered_planks', { scale: 1.3, tint: 0x8d8378 });
  const roof = surface('worn_corrugated_iron', { scale: 1.15, tint: 0xa9a49c, metal: 0.55 }), iron = surface('rusty_metal_04', { scale: 0.9, tint: 0x6b625a, metal: 0.8 });
  const glass = new THREE.MeshStandardNodeMaterial({ color: 0x9fb0b0, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.16, depthWrite: false });
  b.origin(0, F, 0);

  // Floor, and boards that hide the gap beneath it
  for (let i = 0, z = -HZ; z < HZ - 0.01; i++, z += 0.156) b.box(inner, HX * 2, 0.03, 0.15, 0, -0.015 - r() * 0.003, z + 0.078, { bevel: 0.003 });
  b.solid(HX * 2 + 0.3, 0.4, HZ * 2 + 0.3, 0, -0.2, 0);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      b.box(dark, HX * 2 + 0.36, 0.2, 0.03, 0, -0.13 - k * 0.2, s * (HZ + T0));
      b.box(dark, 0.03, 0.2, HZ * 2 + 0.36, s * (HX + T0), -0.13 - k * 0.2, 0);
    }
  }

  const windows: Cabin['windows'] = [];
  // Walls: a solid core, lapped boards outside, smooth boards inside
  const wall = (cx: number, cz: number, ry: number, len: number, openings: Opening[]) => {
    const c = Math.cos(ry), s = Math.sin(ry);
    const at = (a: number, off: number): [number, number] => [cx + a * c + off * s, cz - a * s + off * c];
    const put = (m: THREE.Material, a0: number, a1: number, y: number, h: number, d: number, off: number, o = {}) => {
      if (a1 - a0 < 0.02) return;
      const [x, z] = at((a0 + a1) / 2, off);
      b.box(m, a1 - a0, h, d, x, y, z, { ry, grain: 0, ...o });
    };
    const spans = (y: number, half: number): [number, number][] => {
      let list: [number, number][] = [[-len / 2, len / 2]];
      for (const o of openings) if (y + half > o.y0 + 0.03 && y - half < o.y1 - 0.03) {
        list = list.flatMap(([p, q]) => (o.b <= p || o.a >= q ? [[p, q]] : [[p, o.a], [o.b, q]]) as [number, number][]);
      }
      return list;
    };
    for (let y = 0.09; y < WALL; y += 0.18) for (const [p, q] of spans(y, 0.05)) {
      put(siding, p, q, y, 0.2, 0.028, T0 / 2 + 0.012 + r() * 0.005, { rx: 0.05 });
      put(inner, p, q, y, 0.178, 0.02, -T0 / 2 + 0.004 + r() * 0.002, { bevel: 0.004 });
    }
    let glassBody = -1;
    // Core blocks around each opening also serve as the obstacle
    const cuts = [-len / 2, ...openings.flatMap((o) => [o.a, o.b]), len / 2].sort((p, q) => p - q);
    for (let i = 0; i < cuts.length - 1; i++) {
      const p = cuts[i], q = cuts[i + 1], o = openings.find((k) => k.a <= p + 0.001 && k.b >= q - 0.001);
      if (!o) put(dark, p, q, WALL / 2, WALL, T0 - 0.04, 0, { solid: true });
      else {
        if (o.y0 > 0) put(dark, p, q, o.y0 / 2, o.y0, T0 - 0.04, 0, { solid: true });
        put(dark, p, q, (o.y1 + WALL) / 2, WALL - o.y1, T0 - 0.04, 0, { solid: true });
        if (!o.door) { const [x, z] = at((p + q) / 2, 0); b.solid(q - p, o.y1 - o.y0, 0.05, x, (o.y0 + o.y1) / 2, z, { ry }); glassBody = b.bodies.length - 1; }
      }
    }
    for (const o of openings) {
      const w = o.b - o.a, h = o.y1 - o.y0, m = (o.a + o.b) / 2, ym = (o.y0 + o.y1) / 2;
      for (const off of [T0 / 2 + 0.035, -T0 / 2 - 0.012]) {
        put(trim, o.a - 0.09, o.a + 0.01, ym, h + 0.02, 0.03, off, { grain: 1 }); put(trim, o.b - 0.01, o.b + 0.09, ym, h + 0.02, 0.03, off, { grain: 1 });
        put(trim, o.a - 0.12, o.b + 0.12, o.y1 + 0.05, 0.11, 0.036, off);
        if (!o.door) put(trim, o.a - 0.13, o.b + 0.13, o.y0 - 0.02, 0.05, 0.11, off + Math.sign(off) * 0.03);
      }
      // Reveals
      put(trim, o.a - 0.002, o.a + 0.024, ym, h, T0 + 0.03, 0, { grain: 1 }); put(trim, o.b - 0.024, o.b + 0.002, ym, h, T0 + 0.03, 0, { grain: 1 });
      put(trim, o.a, o.b, o.y1 - 0.012, 0.024, T0 + 0.03, 0);
      if (o.door) { put(trim, o.a, o.b, 0.008, 0.02, T0 + 0.12, 0); continue; }
      put(trim, o.a, o.b, o.y0 + 0.012, 0.024, T0 + 0.03, 0);
      for (const x of [o.a + 0.045, m, o.b - 0.045]) put(trim, x - 0.02, x + 0.02, ym, h - 0.04, 0.035, 0.01, { grain: 1 });
      for (const y of [o.y0 + 0.05, ym, o.y1 - 0.05]) put(trim, o.a + 0.03, o.b - 0.03, y, 0.035, 0.03, 0.01);
      const [x, z] = at(m, 0.01), pane = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.06, h - 0.06), glass);
      pane.position.set(x, F + ym, z); pane.rotation.y = ry; pane.renderOrder = 2;
      group.add(pane);
      windows.push({ pane, body: glassBody, at: new THREE.Vector3(x, F + ym, z), out: new THREE.Vector3(s, 0, c), w, h });
    }
  };
  const door: Opening = { a: 0.72, b: 1.68, y0: 0, y1: 2.08, door: true };
  wall(0, HZ + T0 / 2, 0, HX * 2 + T0 * 2, [{ a: -2.0, b: -0.6, y0: 0.92, y1: 1.98 }, door]);
  wall(0, -HZ - T0 / 2, Math.PI, HX * 2 + T0 * 2, [{ a: -1.05, b: -0.1, y0: 1.1, y1: 1.95 }]);
  wall(-HX - T0 / 2, 0, -Math.PI / 2, HZ * 2, [{ a: -0.95, b: 0.85, y0: 0.98, y1: 1.98 }]);
  wall(HX + T0 / 2, 0, Math.PI / 2, HZ * 2, []);
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    b.box(trim, 0.1, WALL + 0.4, 0.1, x * (HX + T0 + 0.02), WALL / 2 - 0.2, z * (HZ + T0 + 0.02));
    b.box(inner, 0.06, WALL, 0.06, x * (HX - 0.03), WALL / 2, z * (HZ - 0.03));
  }
  for (const z of [-1, 1]) b.box(inner, HX * 2, 0.1, 0.025, 0, 0.05, z * (HZ - 0.02));

  // Gable ends
  for (const s of [-1, 1]) {
    const shape = new THREE.Shape([new THREE.Vector2(-HZ - T0, 0), new THREE.Vector2(HZ + T0, 0), new THREE.Vector2(0, RIDGE)]);
    const g = new THREE.ExtrudeGeometry(shape, { depth: 0.07, bevelEnabled: false });
    b.add(siding, g, s * (HX + T0 / 2) - 0.035, WALL, 0, { ry: Math.PI / 2, grain: 1 });
  }
  // Roof: boards below, iron sheets above, tie beams across the room
  const run = HZ + T0 + 0.5, pitch = Math.atan2(RIDGE, HZ + T0), slopeLen = run / Math.cos(pitch), W = HX * 2 + T0 * 2 + 0.9;
  for (const s of [-1, 1]) {
    const mid = run / 2, y = WALL + RIDGE - Math.tan(pitch) * mid;
    b.box(dark, W - 0.06, 0.03, slopeLen, 0, y + 0.03, s * mid, { rx: s * pitch, grain: 0 });
    for (let i = 0; i < 9; i++) {
      const w = W / 9;
      b.box(roof, w + 0.05, 0.012, slopeLen + 0.06, -W / 2 + (i + 0.5) * w, y + 0.075 + (i % 2) * 0.009 + r() * 0.004, s * (mid + 0.02), { rx: s * (pitch + (r() - 0.5) * 0.006), grain: 2, bevel: 0.002 });
    }
    for (let i = 0; i < 7; i++) b.box(dark, 0.06, 0.12, slopeLen - 0.05, -HX - 0.3 + (i / 6) * (HX * 2 + 0.6), y - 0.045, s * mid, { rx: s * pitch });
    for (const x of [-1, 1]) b.box(trim, 0.03, 0.17, slopeLen + 0.04, x * (W / 2 - 0.02), y + 0.01, s * mid, { rx: s * pitch });
    b.box(trim, W, 0.14, 0.03, 0, WALL + RIDGE - Math.tan(pitch) * run + 0.02, s * (run + 0.005));
  }
  b.box(roof, W + 0.02, 0.02, 0.34, 0, WALL + RIDGE + 0.09, 0, { grain: 2 });
  for (const x of [-1.6, 0.4, 2.2]) b.box(dark, 0.11, 0.15, HZ * 2, x, WALL + 0.06, 0);
  b.solid(W, 0.1, run * 2, 0, WALL + 0.9, 0);

  // Porch
  const P0 = HZ + T0, P1 = P0 + 2.05;
  for (let z = P0 + 0.09, i = 0; z < P1; z += 0.165, i++) b.box(trim, HX * 2 + 0.3, 0.035, 0.155, 0, -0.05 - r() * 0.006, z + 0.01, { rz: (r() - 0.5) * 0.002 });
  b.solid(HX * 2 + 0.3, 0.4, P1 - P0, 0, -0.232, (P0 + P1) / 2);
  for (let k = 0; k < 2; k++) b.box(dark, HX * 2 + 0.3, 0.2, 0.03, 0, -0.17 - k * 0.2, P1 - 0.02);
  for (const x of [-HX - 0.1, -1.0, 0.45, 1.95, HX + 0.1]) b.box(trim, 0.1, 2.3, 0.1, x, 1.08, P1 - 0.12, { solid: true });
  b.box(dark, HX * 2 + 0.5, 0.14, 0.09, 0, 2.22, P1 - 0.12);
  const pl = Math.hypot(P1 - P0 + 0.45, 0.4), pa = Math.atan2(0.4, P1 - P0 + 0.45);
  for (let i = 0; i < 8; i++) b.box(roof, 0.88, 0.012, pl, -HX - 0.08 + i * 0.88, 2.5 + (i % 2) * 0.009, (P0 + P1 + 0.45) / 2 - 0.04, { rx: pa, grain: 2, bevel: 0.002 });
  for (let i = 0; i < 6; i++) b.box(dark, 0.05, 0.09, pl - 0.05, -HX + (i / 5) * HX * 2, 2.44, (P0 + P1 + 0.45) / 2 - 0.05, { rx: pa });
  b.box(trim, HX * 2 + 0.7, 0.1, 0.03, 0, 2.31, P1 + 0.42);
  for (const [x0, x1] of [[-HX - 0.1, -1.0], [-1.0, 0.45], [1.95, HX + 0.1]]) {
    const w = x1 - x0 - 0.1, m = (x0 + x1) / 2;
    b.box(trim, w, 0.045, 0.1, m, 0.92, P1 - 0.12); b.box(trim, w, 0.06, 0.035, m, 0.5, P1 - 0.12); b.box(trim, w, 0.06, 0.035, m, 0.16, P1 - 0.12);
    b.solid(w, 0.95, 0.08, m, 0.45, P1 - 0.12);
  }
  // Steps down to the trail
  for (let k = 0; k < 2; k++) b.box(trim, 1.4, 0.05, 0.3, 1.2, -0.2 - k * 0.17, P1 + 0.13 + k * 0.29, { solid: true });
  for (const x of [0.52, 1.88]) b.box(dark, 0.04, 0.3, 0.75, x, -0.3, P1 + 0.24, { rx: 0.5 });
  b.solid(1.4, 0.1, 1.2, 1.2, -0.27, P1 + 0.42, { rx: 0.5 });

  // Ridge aerial and the two porcelain stand-offs that take the feed down to the desk.
  const porcelain=plain(0xe5d7bc,.34), wire=plain(0x25211c,.7,.35);
  b.rod(iron,.039,[-1.42,3.76,0],[-1.42,6.72,0],10,.019);
  for(let i=0;i<4;i++){
    const y=5.55+i*.32, span=1.06-i*.16;
    b.rod(iron,.017,[-1.42-span,y,.02],[-1.42+span,y,.02],7);
    b.rod(porcelain,.043,[-1.42,y-.042,0],[-1.42,y+.042,0]);
  }
  for(const x of [-3.28,.58]) b.rod(wire,.006,[x,3.96,0],[-1.42,5.3,0],4);
  for(const x of [-1.49,-1.36]){
    b.rod(wire,.009,[x,5.3,-.04],[x,4,-.07],5);
    b.rod(wire,.009,[x,4,-.07],[x,2.61,-2.77],5);
    b.rod(wire,.009,[x,2.61,-2.77],[x,1.4,-2.7],5);
  }
  // Sheltered hand-painted number board and hooded amber work light.
  b.box(iron,1.00,.47,.04,2.27,1.54,2.72,{bevel:.014});
  group.add(decal(.97,.44,[2.27,F+1.54,2.744],[0,0,0],(g,w,h)=>{
    g.fillStyle='#13292b';g.fillRect(0,0,w,h);g.strokeStyle='#e6d2ab';g.lineWidth=8;g.strokeRect(17,17,w-34,h-34);
    g.fillStyle='#e6d2ab';g.textAlign='center';g.font='bold 80px "B612 Mono"';g.fillText('LAST LIGHT',w/2,h*.34);
    g.font='bold 174px Georgia';g.fillText('07',w/2,h*.78);
    for(const x of [44,w-44])for(const y of [44,h-44]){g.beginPath();g.arc(x,y,9,0,7);g.fill()}
  }));
  b.rod(iron,.026,[2.46,2.27,2.64],[2.46,2.27,3.15]);
  b.rod(iron,.022,[2.46,2.27,3.15],[2.46,2.15,3.15]);
  b.rod(iron,.195,[2.46,2.09,3.15],[2.46,2.19,3.15],20,.05);
  b.rod(iron,.075,[2.46,1.95,3.15],[2.46,1.97,3.15],16);
  for(let i=0;i<6;i++){
    const x=2.46+.075*Math.cos(i*Math.PI/3),z=3.15+.075*Math.sin(i*Math.PI/3);
    b.rod(iron,.005,[x,1.96,z],[x,2.12,z],4);
  }
  const bulb=new THREE.MeshStandardNodeMaterial({color:0xfdde9c,emissive:0xffad42,emissiveIntensity:6});
  b.rod(bulb,.064,[2.46,1.96,3.15],[2.46,2.1,3.15],16);
  // Stove pipe
  b.rod(iron, 0.065, [2.38, 0.8, -1.95], [2.38, WALL + 1.75, -1.95], 16);
  b.add(iron, new THREE.ConeGeometry(0.16, 0.12, 16), 2.38, WALL + 1.86, -1.95);
  b.add(iron, new THREE.CylinderGeometry(0.12, 0.17, 0.08, 16), 2.38, WALL + 0.62, -1.95);
  b.box(surface('rock_face_04', { scale: 1.5, tint: 0x9a9a9a }), 1.05, 0.05, 1.0, 2.42, 0.02, -1.95, { solid: true });
  b.solid(0.6, 0.9, 0.6, 2.38, 0.45, -1.95);
  b.origin(0, 0, 0);

  // Furniture
  const place = (id: string, x: number, y: number, z: number, yaw: number, s = 1) => prop(group, id, x, F + y, z, yaw, s);
  const stove = place('barrel_stove', 2.38, 0.045, -1.95, -Math.PI / 2 - 0.35);
  stove.name = 'stove';
  stove.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardNodeMaterial | undefined; if (m?.color) m.color.setHex(0x55504a); });
  // Lid, and a fire door standing ajar on the side that faces the room
  const face = -0.885, out = (d: number, side = 0): [number, number] => [2.38 + Math.sin(face) * d + Math.cos(face) * side, -1.95 + Math.cos(face) * d - Math.sin(face) * side];
  b.origin(0, F, 0);
  const castIron = plain(0x1b1a19, 0.62, 0.55);
  b.rod(castIron, 0.306, [2.38, 0.885, -1.95], [2.38, 0.915, -1.95], 28);
  for (const [w, h, s, y] of [[0.32, 0.035, 0, 0.463], [0.32, 0.035, 0, 0.237], [0.035, 0.26, 0.142, 0.35], [0.035, 0.26, -0.142, 0.35]]) { const [x, z] = out(0.29, s); b.box(castIron, w, h, 0.07, x, y, z, { ry: face, bevel: 0.004 }); }
  for (const s of [-0.075, 0, 0.075]) { const [x, z] = out(0.318, s); b.rod(castIron, 0.0055, [x, 0.25, z], [x, 0.36, z], 8); }
  { const [x, z] = out(0.42, 0.205); b.box(castIron, 0.25, 0.21, 0.014, x, 0.35, z, { ry: face - 1.15, bevel: 0.003 }); }
  // Oil lamp in the front window, to steer home by
  const lamp = new THREE.Vector3(-1.2, F + 1.62, 2.12), shade = place('Lantern_01', lamp.x, 1.47, lamp.z, 0.4);
  shade.name = 'lamp';
  b.rod(castIron, 0.003, [lamp.x, 1.76, lamp.z], [lamp.x, 2.3, lamp.z], 6);
  const wick = new THREE.Mesh(new THREE.SphereGeometry(0.017, 12, 10).scale(1, 1.7, 1), new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(11, 5.4, 1.7), fog: false }));
  wick.position.set(lamp.x, F + 1.6, lamp.z);
  group.add(wick);
  b.origin(0, 0, 0);
  place('WoodenTable_01', -2.46, 0, 0.05, Math.PI / 2, 1.33);
  place('vintage_radio_transceiver', -2.62, 0.732, -0.12, Math.PI / 2 + 0.06, 1.05);
  place('painted_wooden_chair_02', -1.62, 0, 0.32, -Math.PI / 2 + 0.55, 0.82);
  place('wooden_bookshelf_worn', 2.72, 0, 0.55, -Math.PI / 2, 0.95);
  place('old_bed_frame', -1.72, 0, -1.98, Math.PI / 2, 0.98);
  place('barrel_03', -2.72, -0.05, 3.15, 0.6);
  place('wooden_axe', 2.6, 0.32, 2.98, 0.3, 1.1).rotation.set(0.28, 0.3, 0);
  const thermos = place('modified_thermos', -2.3, 0.732, 0.86, 1.2);
  b.origin(0, F, 0);
  // Mattress and blanket
  const cloth = plain(0x4a4438, 0.95), wool = plain(0x5a2f26, 1);
  b.box(cloth, 1.84, 0.13, 0.82, -1.72, 0.42, -1.98, { bevel: 0.05 });
  b.box(wool, 1.05, 0.05, 0.86, -1.42, 0.5, -1.98, { bevel: 0.022 }); b.box(wool, 1.05, 0.2, 0.03, -1.42, 0.42, -1.54, { bevel: 0.012, rx: -0.05 });
  b.box(plain(0x8d8676, 0.95), 0.36, 0.1, 0.55, -2.38, 0.53, -1.98, { bevel: 0.045, rz: 0.08 });
  b.solid(2.0, 0.55, 0.9, -1.72, 0.27, -1.98); b.solid(0.9, 0.75, 2.4, -2.46, 0.37, 0.05); b.solid(0.5, 2, 1.32, 2.72, 1, 0.55); b.solid(0.6, 0.95, 0.6, -2.72, 0.42, 3.15);
  // Firewood by the stove and on the porch
  const bark = surface('bark', { scale: 0.7 });
  const pile = (x: number, y: number, z: number, n: number, rows: number, len: number, ry: number) => {
    for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
      const rad = 0.045 + r() * 0.025, a = (i - n / 2) * 0.12 + (j % 2) * 0.06, d = new THREE.CylinderGeometry(rad, rad * 1.05, len * (0.9 + r() * 0.15), 9);
      d.rotateZ(Math.PI / 2);
      b.add(bark, d, x + Math.sin(ry) * a, y + 0.055 + j * 0.105, z + Math.cos(ry) * a, { ry, rx: r() * 6 });
    }
  };
  pile(2.62, 0, -1.1, 3, 3, 0.4, 0);
  pile(-1.75, -0.03, P0 + 0.32, 4, 6, 0.42, Math.PI / 2 * 0);
  // Relay board: three lamps with enamel labels
  const enamel = plain(0x5d6660, 0.42, 0.2), lamps: THREE.MeshStandardNodeMaterial[] = [];
  b.box(enamel, 0.07, 0.24, 0.44, -HX + 0.045, 1.5, 1.42, { bevel: 0.012 });
  for (let i = 0; i < 3; i++) {
    const m = new THREE.MeshStandardNodeMaterial({ color: 0x3a0d08, emissive: 0xff3a1c, emissiveIntensity: 2.2, roughness: 0.25 });
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.021, 20, 12), m);
    l.position.set(-HX + 0.083, F + 1.545, 1.55 - i * 0.13);
    b.add(iron, new THREE.TorusGeometry(0.024, 0.005, 8, 20), -HX + 0.081, 1.545, 1.55 - i * 0.13, { ry: Math.PI / 2 });
    group.add(l); lamps.push(m);
  }
  group.add(decal(0.4, 0.09, [-HX + 0.0815, F + 1.45, 1.42], [0, Math.PI / 2, 0], (g, w, h) => {
    g.fillStyle = '#d9d2bf'; g.fillRect(0, 0, w, h); g.fillStyle = '#22262a'; g.textAlign = 'center'; g.font = `700 ${h * 0.62}px "B612 Mono"`;
    ['A', 'B', 'C'].forEach((s, i) => g.fillText(s, w * (0.175 + i * 0.325), h * 0.74));
  }));
  b.origin(0, 0, 0);

  const map = new THREE.Vector3(-0.42 - 0.8, F + 1.52, -HZ + 0.02);
  group.add(decal(1.15, 0.86, map.toArray() as [number, number, number], [0, 0, 0.012], drawMap));
  const note = new THREE.Vector3(-2.18, F + 0.738, -0.72);
  group.add(decal(0.21, 0.29, note.toArray() as [number, number, number], [-Math.PI / 2, 0, 1.35], (g, w, h) => {
    paper(g, w, h, 3);
    g.fillStyle = '#26303c'; g.font = `${h * 0.05}px "B612 Mono"`;
    ['RELAYS DOWN', '', 'A  fuse blown', '   spare: tool shed', 'B  tank dry', '   can: old camp', 'C  cable cut', '   spool: north cache', '', 'Stay warm.', '            - K.'].forEach((s, i) => g.fillText(s, w * 0.1, h * (0.13 + i * 0.075)));
  }));

  // Door, on its own hinge
  const d = new Builder();
  const dw = 0.93;
  for (let i = 0; i < 6; i++) d.box(trim, dw / 6 - 0.004, 2.05, 0.04, (i + 0.5) * (dw / 6), 1.03, 0, { grain: 1 });
  for (const y of [0.32, 1.02, 1.74]) d.box(dark, dw - 0.06, 0.12, 0.028, dw / 2, y, -0.034);
  d.box(iron, 0.035, 0.2, 0.012, dw - 0.09, 1.02, 0.026);
  for (const s of [-1, 1]) { d.rod(iron, 0.009, [dw - 0.09, 1.02, 0], [dw - 0.09, 1.02, s * 0.075]); d.rod(iron, 0.011, [dw - 0.09, 1.02, s * 0.075], [dw - 0.2, 1.02, s * 0.075]); }
  for (const y of [0.32, 1.74]) d.box(iron, 0.36, 0.035, 0.006, 0.18, y, 0.023);
  const hinge = d.build();
  hinge.position.set(door.a + 0.015, F, HZ + T0 / 2);
  group.add(hinge);

  INTERIOR.inverse.value.makeTranslation(0, -(F + 1.5), 0);
  INTERIOR.half.value.set(HX + 0.02, 1.9, HZ + 0.02);
  return {
    group, floor: F, door: hinge, doorPoint: new THREE.Vector3(1.3, F + 1.05, HZ + 0.08),
    doorBody: { x: 1.2, y: F + 1.03, z: HZ + T0 / 2, hx: 0.48, hy: 1.03, hz: 0.03 },
    radio: new THREE.Vector3(-2.55, F + 0.9, -0.12), stove: new THREE.Vector3(out(0.33)[0], F + 0.35, out(0.33)[1]), lamp, lampParts: [shade, wick], porchBulb: bulb, note, map, thermos, lamps, windows,
    start: { x: 0.35, y: F, z: 0.55, yaw: 1.35 },
  };
}

function paper(g: OffscreenCanvasRenderingContext2D, w: number, h: number, seed: number): void {
  const r = rng(seed);
  g.fillStyle = '#cbbd9a'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${90 + r() * 60},${70 + r() * 40},40,${r() * 0.05})`; g.beginPath(); g.arc(r() * w, r() * h, r() * w * 0.09, 0, 7); g.fill(); }
  g.strokeStyle = 'rgba(80,60,30,.22)'; g.lineWidth = 1.5;
  for (const f of [0.333, 0.667]) { g.beginPath(); g.moveTo(w * f, 0); g.lineTo(w * f + 2, h); g.stroke(); }
}

/** The station's own survey sheet: contours, stream, trails and sites, drawn from the real terrain. */
function drawMap(g: OffscreenCanvasRenderingContext2D, w: number, h: number): void {
  paper(g, w, h, 8);
  const X = (x: number) => w * (0.5 + x / 300), Y = (z: number) => h * (0.52 + z / 232);
  g.lineWidth = 1.2;
  for (let py = 0; py < h; py += 3) for (let px = 0; px < w; px += 3) {
    const x = (px / w - 0.5) * 300, z = (py / h - 0.52) * 232, a = height(x, z), q = height(x + 1.1, z), s = height(x, z + 1.1);
    const lv = Math.floor(a / 3);
    if (lv !== Math.floor(q / 3) || lv !== Math.floor(s / 3)) { g.fillStyle = lv % 5 === 0 ? 'rgba(120,80,40,.6)' : 'rgba(120,80,40,.28)'; g.fillRect(px, py, 2.4, 2.4); }
  }
  const line = (pts: [number, number][], color: string, width: number, dash: number[] = []) => {
    g.strokeStyle = color; g.lineWidth = width; g.setLineDash(dash); g.beginPath();
    pts.forEach(([x, z], i) => (i ? g.lineTo(X(x), Y(z)) : g.moveTo(X(x), Y(z)))); g.stroke(); g.setLineDash([]);
  };
  line(STREAM, '#3c6a86', w * 0.006);
  for (const t of TRAILS) line(t, '#3a3026', w * 0.0035, [w * 0.012, w * 0.008]);
  const mark = (x: number, z: number, text: string, red = false, dx = 0.02, dy = 0) => {
    g.fillStyle = g.strokeStyle = red ? '#a8321c' : '#22282e';
    g.lineWidth = w * 0.004;
    g.beginPath(); g.arc(X(x), Y(z), w * (red ? 0.014 : 0.008), 0, 7);
    if (red) g.stroke(); else g.fill();
    g.font = `700 ${w * 0.024}px "B612 Mono"`; g.fillText(text, X(x) + w * dx, Y(z) + w * (0.008 + dy));
  };
  mark(0, 0, 'STATION'); mark(RELAY_A.x, RELAY_A.z, 'RELAY A', true); mark(RELAY_B.x, RELAY_B.z, 'RELAY B', true, -0.02, -0.03); mark(RELAY_C.x, RELAY_C.z, 'RELAY C', true, -0.05, -0.028);
  mark(SHED.x, SHED.z, 'tool shed'); mark(CAMP.x, CAMP.z, 'old camp'); mark(CACHE.x, CACHE.z, 'north cache', false, -0.06, 0.03);
  g.fillStyle = '#22282e'; g.font = `700 ${w * 0.03}px "B612"`; g.fillText('LAST LIGHT STATION  1:750', w * 0.04, h * 0.955);
  g.strokeStyle = '#22282e'; g.lineWidth = 3; g.strokeRect(w * 0.015, h * 0.02, w * 0.97, h * 0.96);
  const nx = w * 0.93, ny = h * 0.12;
  g.beginPath(); g.moveTo(nx, ny - h * 0.07); g.lineTo(nx - w * 0.014, ny); g.lineTo(nx + w * 0.014, ny); g.closePath(); g.fill(); g.fillText('N', nx - w * 0.011, ny + h * 0.045);
}
