import * as THREE from 'three/webgpu';
import { plain, surface } from '../gfx/materials';
import { COVER, LOOK } from '../gfx/cel';
import { T, type N } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { Builder } from './builder';
import { BRIDGE, CACHE, CAMP, height, RELAY_A, RELAY_B, RELAY_C, SHED, type Spot } from './layout';
import { rng } from './noise';
import { decal, part, prop } from './props';

type V3 = [number, number, number];
export interface Relay { base: THREE.Vector3; top: THREE.Vector3; lamp: THREE.MeshStandardNodeMaterial; panel: THREE.MeshStandardNodeMaterial; work: THREE.Vector3 }

export interface Sites {
  group: THREE.Group;
  A: Relay & { slot: THREE.Vector3; fuse: THREE.Object3D; lever: THREE.Object3D };
  B: Relay & { cap: THREE.Vector3; starter: THREE.Object3D; starterAt: THREE.Vector3; body: THREE.Object3D };
  C: Relay & { socket: THREE.Vector3; cable: THREE.Object3D; crank: THREE.Object3D; needle: THREE.Object3D };
  fuse: THREE.Object3D; can: THREE.Object3D; coil: THREE.Object3D;
  lid: THREE.Object3D; crateAt: THREE.Vector3;
  fire: { at: THREE.Vector3; flame: THREE.Mesh; level: N };
  stoveFlame: THREE.Mesh; stoveLevel: N;
  thermos: { mesh: THREE.Object3D; at: THREE.Vector3 }[];
}

/** Flickering flame on a card that always faces the viewer. */
export function makeFlame(w: number, h: number): { mesh: THREE.Mesh; level: N } {
  const level = T.uniform(0), m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  const at = T.modelWorldMatrix.mul(T.vec4(0, 0, 0, 1)).xyz;
  const to = T.normalize(T.vec3(U.eye.x.sub(at.x), 0, U.eye.z.sub(at.z)));
  m.positionNode = T.vec3(to.z.mul(T.positionGeometry.x), T.positionGeometry.y, to.x.negate().mul(T.positionGeometry.x));
  const p = T.uv(), t = U.time;
  const n = T.mx_fractal_noise_float(T.vec3(p.x.mul(3.4), p.y.mul(1.9).sub(t.mul(1.9)), t.mul(0.6)), 3);
  const x = p.x.sub(0.5).mul(2).add(n.mul(0.35).mul(p.y));
  const body = T.smoothstep(0, 0.55, T.float(1).sub(p.y).mul(T.float(1).sub(x.abs().mul(1.35))).add(n.mul(0.34)).sub(0.12)).mul(T.smoothstep(0, 0.09, p.y));
  const heat = body.mul(body).mul(T.float(1.25).sub(p.y));
  m.colorNode = T.mix(T.vec3(1.5, 0.22, 0.02), T.vec3(3.4, 1.75, 0.5), heat.clamp(0, 1)).mul(body).mul(level).mul(2.2);
  if (LOOK.cel) m.mrtNode = COVER(body.mul(level).clamp(0, 1), T.float(1));
  const g = new THREE.PlaneGeometry(w, h);
  g.translate(0, h / 2, 0);
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  return { mesh, level };
}

export function buildSites(b: Builder, stove: THREE.Vector3): Sites {
  const group = new THREE.Group(), r = rng(31);
  const steel = surface('rusty_metal_04', { scale: 0.8, tint: 0xb8b8b4, metal: 0.85, rough: 0.8 }), dark = surface('rusty_metal_04', { scale: 0.7, tint: 0x5b5650, metal: 0.8 });
  const slab = surface('rocky_trail', { scale: 1.3, tint: 0xb4b2ac }), timber = surface('wood_planks_grey', { scale: 1.3, tint: 0xdcd6cc }), boards = surface('weathered_planks', { scale: 1.6, tint: 0xb9aea2 });
  const roof = surface('worn_corrugated_iron', { scale: 1.1, tint: 0x9a958d, metal: 0.55 }), rubber = plain(0x16171a, 0.55), brass = plain(0xa98544, 0.32, 0.9), ceramic = plain(0xcfc8b6, 0.3);
  const canvasM = surface('forest_ground_04', { scale: 60, tint: 0x9aa08c, side: THREE.DoubleSide });
  const enamel = plain(0x59645c, 0.45, 0.25), red = plain(0x8f2a1a, 0.4, 0.2);

  const relay = (spot: Spot, yaw: number, letter: string): Relay => {
    const y = height(spot.x, spot.z);
    b.origin(spot.x, y, spot.z, yaw);
    b.box(slab, 3.6, 0.6, 3.6, 0, -0.17, 0, { bevel: 0.03, solid: true });
    const H = 14, w = (t: number) => 0.45 - 0.24 * t, Y0 = 0.13, mz = -0.75;
    const corner = (i: number, t: number): V3 => [(i === 0 || i === 3 ? -1 : 1) * w(t), Y0 + t * H, mz + (i < 2 ? -1 : 1) * w(t)];
    for (let i = 0; i < 4; i++) {
      b.rod(steel, 0.028, corner(i, 0), corner(i, 1), 6, 0.02);
      b.box(dark, 0.2, 0.03, 0.2, corner(i, 0)[0], Y0 + 0.012, corner(i, 0)[2]);
      for (let k = 0; k < 14; k++) {
        b.rod(steel, 0.011, corner(i, k / 14), corner((i + 1) % 4, (k + 1) / 14), 4);
        b.rod(steel, 0.011, corner(i, (k + 1) / 14), corner((i + 1) % 4, (k + 1) / 14), 4);
      }
    }
    b.rod(steel, 0.018, [0, Y0 + H, mz], [0, Y0 + H + 2.2, mz], 6);
    for (let k = 0; k < 3; k++) b.rod(steel, 0.008, [-0.5 + k * 0.08, Y0 + H + 0.7 + k * 0.5, mz], [0.5 - k * 0.08, Y0 + H + 0.7 + k * 0.5, mz], 5);
    b.solid(1.0, 8, 1.0, 0, 4, mz);
    // Guy wires to anchors
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5, gx = Math.cos(a) * 6.2, gz = mz + Math.sin(a) * 6.2, p = b.world(gx, 0, gz), gy = height(p.x, p.z) - y;
      b.rod(dark, 0.006, [Math.cos(a) * 0.2, Y0 + 11.2, mz + Math.sin(a) * 0.2], [gx, gy + 0.22, gz], 4);
      b.box(slab, 0.4, 0.45, 0.4, gx, gy, gz, { bevel: 0.03, ry: a });
      b.rod(dark, 0.015, [gx, gy + 0.18, gz], [gx * 0.985, gy + 0.36, gz * 0.985], 6);
    }
    const lamp = new THREE.MeshStandardNodeMaterial({ color: 0x220806, emissive: 0xff2a10, emissiveIntensity: 1, roughness: 0.3 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), lamp), top = b.world(0.0, Y0 + H + 0.15, mz);
    bulb.position.copy(top); group.add(bulb);
    const panel = new THREE.MeshStandardNodeMaterial({ color: 0x220806, emissive: 0xff2a10, emissiveIntensity: 2, roughness: 0.3 });
    const plate = b.world(0, Y0 + 2.05, mz + 0.47);
    group.add(decal(0.5, 0.32, plate.toArray() as V3, [0, yaw, 0], (g, W, h) => {
      g.fillStyle = '#d8cfb9'; g.fillRect(0, 0, W, h); g.strokeStyle = '#a8321c'; g.lineWidth = h * 0.05; g.strokeRect(h * 0.06, h * 0.06, W - h * 0.12, h * 0.88);
      g.fillStyle = '#20262b'; g.textAlign = 'center'; g.font = `700 ${h * 0.24}px "B612"`; g.fillText('RELAY', W / 2, h * 0.36);
      g.font = `700 ${h * 0.46}px "B612"`; g.fillText(letter, W / 2, h * 0.8);
    }));
    return { base: new THREE.Vector3(spot.x, y, spot.z), top, lamp, panel, work: b.world(0, 1.9, 1.0) };
  };
  const indicator = (m: THREE.Material, p: THREE.Vector3, size = 0.018) => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(size, 16, 12), m);
    s.position.copy(p); group.add(s);
  };
  const extra = (build: (k: Builder) => void): THREE.Group => { const k = new Builder(); build(k); const g = k.build(); group.add(g); return g; };

  // ---- Relay A: fuse box on a post
  const yawA = -2.0, a = relay(RELAY_A, yawA, 'A');
  b.box(timber, 0.13, 2.0, 0.13, 0.95, 0.9, 0.55, { solid: true }).box(timber, 0.5, 0.62, 0.03, 0.95, 1.34, 0.63);
  const boxAt = b.world(0.95, 1.34, 0.695), powerBox = prop(group, 'power_box_01', boxAt.x, boxAt.y, boxAt.z, yawA);
  if (!part(powerBox, /power_box_01_box/)) powerBox.position.y -= 0.25;
  b.rod(rubber, 0.018, [0.95, 1.08, 0.68], [0.95, 0.12, 0.68], 8).rod(rubber, 0.018, [0.95, 0.14, 0.68], [0.3, 0.14, -0.4], 8);
  const slot = b.world(0.93, 1.33, 0.74);
  const fuseShape = (k: Builder) => k.rod(ceramic, 0.021, [0, -0.042, 0], [0, 0.042, 0], 18).rod(brass, 0.024, [0, -0.062, 0], [0, -0.038, 0], 18).rod(brass, 0.024, [0, 0.038, 0], [0, 0.062, 0], 18);
  const fuseA = extra(fuseShape); fuseA.position.copy(slot); fuseA.rotation.y = yawA; fuseA.visible = false;
  for (const y of [-0.07, 0.07]) b.box(brass, 0.05, 0.02, 0.03, 0.93, 1.33 + y, 0.725);
  const lever = extra((k) => k.rod(dark, 0.011, [0, 0, 0], [0, 0.17, 0.02], 10).add(red, new THREE.SphereGeometry(0.026, 16, 12), 0, 0.18, 0.02));
  lever.position.copy(b.world(1.19, 1.32, 0.68)); lever.rotation.set(0.9, yawA, 0, 'YXZ');
  b.box(dark, 0.05, 0.1, 0.07, 1.185, 1.31, 0.665);
  indicator(a.panel, b.world(0.95, 1.64, 0.66)); b.box(dark, 0.07, 0.07, 0.03, 0.95, 1.64, 0.64);

  // ---- Relay B: generator
  const yawB = 0.95, bb = relay(RELAY_B, yawB, 'B');
  const genAt = b.world(0.75, 0.13, 0.95), body = prop(group, 'portable_generator', genAt.x, genAt.y, genAt.z, yawB, 1.12);
  b.solid(0.9, 0.75, 0.62, 0.75, 0.45, 0.95);
  b.box(enamel, 0.42, 0.62, 0.2, -0.75, 1.12, 0.6, { bevel: 0.012 }).box(timber, 0.1, 1.5, 0.1, -0.75, 0.68, 0.45, { solid: true });
  b.rod(rubber, 0.016, [-0.75, 0.83, 0.6], [-0.75, 0.15, 0.65], 8).rod(rubber, 0.016, [-0.75, 0.15, 0.65], [0.35, 0.15, 0.95], 8);
  indicator(bb.panel, b.world(-0.75, 1.32, 0.705));
  for (let i = 0; i < 3; i++) b.box(dark, 0.26, 0.012, 0.012, -0.75, 1.15 - i * 0.05, 0.703);
  const starter = extra((k) => k.rod(rubber, 0.014, [-0.055, 0, 0], [0.055, 0, 0], 12).rod(rubber, 0.004, [0, 0, 0], [0, 0.0, -0.1], 6));
  const starterAt = b.world(0.92, 0.42, 1.3); starter.position.copy(starterAt); starter.rotation.y = yawB;

  // ---- Relay C: cabinet with a crank and a frequency meter
  const yawC = -0.75, c = relay(RELAY_C, yawC, 'C');
  const cab = b.world(0.85, 0.13, 0.85); prop(group, 'utility_box_02', cab.x, cab.y, cab.z, yawC);
  b.solid(0.95, 1.15, 0.46, 0.85, 0.7, 0.85);
  b.box(enamel, 0.44, 0.34, 0.16, 0.85, 1.44, 0.86, { bevel: 0.012, rx: -0.12 });
  const face = b.world(0.85, 1.452, 0.948);
  group.add(decal(0.38, 0.27, face.toArray() as V3, [-0.12, yawC, 0], (g, w, h) => {
    g.fillStyle = '#ded5bf'; g.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h * 0.92, R = h * 0.7, ang = (hz: number) => Math.PI * (1.5 + ((hz - 40) / 40) * 0.75);
    g.lineWidth = h * 0.06; g.strokeStyle = '#4d7a4a'; g.beginPath(); g.arc(cx, cy, R * 0.98, ang(47), ang(53)); g.stroke();
    g.strokeStyle = g.fillStyle = '#20262b'; g.textAlign = 'center'; g.font = `700 ${h * 0.085}px "B612 Mono"`;
    for (let hz = 20; hz <= 60; hz += 2) {
      const q = ang(hz), long = hz % 10 === 0; g.lineWidth = long ? 4 : 2;
      g.beginPath(); g.moveTo(cx + Math.cos(q) * R, cy + Math.sin(q) * R); g.lineTo(cx + Math.cos(q) * R * (long ? 0.86 : 0.92), cy + Math.sin(q) * R * (long ? 0.86 : 0.92)); g.stroke();
      if (long) g.fillText(String(hz), cx + Math.cos(q) * R * 1.13, cy + Math.sin(q) * R * 1.13 + 6);
    }
    g.font = `700 ${h * 0.1}px "B612"`; g.fillText('Hz', cx, h * 0.62);
  }));
  const needle = extra((k) => k.box(red, 0.004, 0.17, 0.003, 0, 0.085, 0, { bevel: 0.0005 }));
  needle.position.copy(b.world(0.85, 1.341, 0.967)); needle.rotation.set(-0.12, yawC, 0.9, 'YXZ');
  indicator(c.panel, b.world(1.03, 1.57, 0.945), 0.012);
  const crank = extra((k) => k.rod(dark, 0.016, [-0.05, 0, 0], [0.06, 0, 0], 12).box(dark, 0.018, 0.22, 0.03, 0.06, 0.1, 0).rod(timber, 0.018, [0.06, 0.2, 0], [0.19, 0.2, 0], 12));
  crank.position.copy(b.world(1.35, 0.98, 0.85)); crank.rotation.order = 'YXZ'; crank.rotation.y = yawC;
  const socket = b.world(0.45, 0.62, 1.12);
  const curve = new THREE.CatmullRomCurve3([b.world(0.45, 0.62, 1.07), b.world(0.4, 0.5, 1.3), b.world(0.05, 0.17, 1.25), b.world(-0.5, 0.16, 0.7), b.world(-0.55, 0.16, -0.2), b.world(-0.43, 0.7, -0.4), b.world(-0.42, 1.5, -0.42)]);
  const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 60, 0.018, 10), rubber); cable.castShadow = true; cable.visible = false; group.add(cable);
  b.rod(dark, 0.035, [0.45, 0.62, 1.05], [0.45, 0.62, 1.09], 16);

  // ---- Tool shed: an open lean-to
  const ys = height(SHED.x, SHED.z), yawS = 2.95;
  b.origin(SHED.x, ys, SHED.z, yawS);
  for (const [x, z, h] of [[-1.6, -1, 1.9], [1.6, -1, 1.9], [-1.6, 1, 2.35], [1.6, 1, 2.35]]) b.box(timber, 0.12, h + 0.4, 0.12, x, h / 2 - 0.2, z, { solid: true });
  for (let y = 0.12; y < 1.85; y += 0.2) { b.box(boards, 3.3, 0.21, 0.025, 0, y, -1.07 + r() * 0.01, { rx: 0.05 }); if (y < 1.7) b.box(boards, 0.025, 0.21, 2.0, -1.67, y, 0, { rz: 0.03 }); }
  b.solid(3.3, 1.9, 0.08, 0, 0.95, -1.07).solid(0.08, 1.9, 2, -1.67, 0.95, 0);
  for (let i = 0; i < 5; i++) b.box(roof, 0.8, 0.012, 2.75, -1.52 + i * 0.76, 2.2 + (i % 2) * 0.009, 0.05, { rx: -0.22, grain: 2, bevel: 0.002 });
  for (const z of [-1, 0, 1]) b.box(timber, 3.7, 0.09, 0.07, 0, 2.13 + z * 0.225, z);
  b.box(timber, 2.3, 0.05, 0.62, 0.1, 0.86, -0.72, { grain: 0 }); for (const x of [-0.95, 1.15]) for (const z of [-0.98, -0.48]) b.box(timber, 0.07, 0.86, 0.07, x, 0.42, z);
  b.solid(2.3, 0.9, 0.62, 0.1, 0.45, -0.72);
  const tb = b.world(-0.15, 0.886, -0.7); prop(group, 'metal_toolbox', tb.x, tb.y, tb.z, yawS + 0.2);
  const br = b.world(1.35, -0.04, 0.35); prop(group, 'barrel_03', br.x, br.y, br.z, 1); b.solid(0.6, 0.95, 0.6, 1.35, 0.44, 0.35);
  const ax = b.world(-1.35, 0.02, -0.4); prop(group, 'wooden_axe', ax.x, ax.y, ax.z, yawS).rotation.set(0.2, yawS, 0.12);
  const fuse = extra(fuseShape); fuse.position.copy(b.world(0.33, 0.912, -0.56)); fuse.rotation.set(0, yawS, Math.PI / 2 - 0.0, 'YXZ');
  b.box(plain(0x6f6a52, 0.95), 0.26, 0.006, 0.2, 0.33, 0.888, -0.56, { ry: 0.25 });

  // ---- Old camp: fire ring, tarp and fuel
  const yc = height(CAMP.x, CAMP.z);
  b.origin(CAMP.x, yc, CAMP.z, 0.7);
  const fp = b.world(0, 0.03, 0.4); prop(group, 'stone_fire_pit', fp.x, height(fp.x, fp.z) + 0.05, fp.z, 0.4);
  const logM = surface('bark', { scale: 0.8 });
  for (let i = 0; i < 5; i++) { const q = i * 1.26; b.rod(logM, 0.045, [Math.cos(q) * 0.3, 0.06, 0.4 + Math.sin(q) * 0.3], [Math.cos(q) * 0.03, 0.34, 0.4 + Math.sin(q) * 0.03], 9, 0.035); }
  for (const [x, z, ry] of [[-1.45, 0.7, 1.3], [0.4, 1.95, 0.15]]) {
    const g = new THREE.CylinderGeometry(0.17, 0.19, 1.5, 14); g.rotateZ(Math.PI / 2);
    b.add(logM, g, x, 0.14, z, { ry }).solid(1.5, 0.34, 0.34, x, 0.14, z, { ry });
  }
  b.rod(timber, 0.035, [-1.2, -0.2, -2.9], [-1.2, 1.55, -2.9], 10).rod(timber, 0.035, [1.2, -0.2, -2.9], [1.2, 1.55, -2.9], 10).rod(timber, 0.03, [-1.4, 1.52, -2.9], [1.4, 1.52, -2.9], 10);
  for (const s of [-1, 1]) {
    const g = new THREE.PlaneGeometry(2.7, 1.95, 18, 12), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) { const u = p.getX(i) / 1.35, v = p.getY(i) / 0.975; p.setZ(i, -0.09 * (1 - u * u) * (1 - v * v) + Math.sin(p.getX(i) * 9) * 0.008); }
    g.computeVertexNormals();
    b.add(canvasM, g, 0, 0.8, -2.9 + s * 0.6, { rx: -s * 0.68 });
  }
  const cr = b.world(1.75, -0.02, -1.5); prop(group, 'old_military_crate', cr.x, cr.y, cr.z, 1.1);
  const canAt = b.world(-1.75, 0.0, -1.35); canAt.y = height(canAt.x, canAt.z) - 0.01;
  const can = prop(group, 'metal_jerrycan', canAt.x, canAt.y, canAt.z, 0.5);
  const fire = makeFlame(0.95, 1.15); fire.mesh.position.set(fp.x, height(fp.x, fp.z) + 0.08, fp.z); group.add(fire.mesh);
  const th1 = b.world(-1.35, 0.31, 0.62), thermosA = prop(group, 'modified_thermos', th1.x, th1.y, th1.z, 0.4);

  // ---- North cache: crates under a small roof
  const yn = height(CACHE.x, CACHE.z), yawN = 0.35;
  b.origin(CACHE.x, yn, CACHE.z, yawN);
  for (const x of [-1.1, 1.1]) for (const z of [-0.8, 0.8]) b.box(timber, 0.1, 2.1, 0.1, x, 0.8, z, { solid: true });
  for (let i = 0; i < 4; i++) b.box(roof, 0.76, 0.012, 2.3, -1.08 + i * 0.72, 1.86 + (i % 2) * 0.009, 0, { rx: 0.16, grain: 2, bevel: 0.002 });
  for (const z of [-0.8, 0.8]) b.box(timber, 2.7, 0.09, 0.07, 0, 1.79 - z * 0.16, z);
  for (let i = 0; i < 8; i++) b.box(boards, 0.24, 0.035, 1.8, -0.95 + i * 0.27, 0.06, 0, { grain: 2 });
  b.solid(2.2, 0.1, 1.8, 0, 0.03, 0);
  const wc = b.world(0.1, 0.08, -0.25), crate = prop(group, 'wooden_crate_02', wc.x, wc.y, wc.z, yawN + Math.PI / 2);
  b.solid(1.17, 0.46, 0.53, 0.1, 0.3, -0.25);
  let lid = part(crate, /lid/i);
  if (!lid) { lid = extra((k) => k.box(boards, 1.1, 0.04, 0.5, 0, 0, 0)); lid.position.set(wc.x, wc.y + 0.47, wc.z); lid.rotation.y = yawN; }
  const mc = b.world(-0.75, 0.08, 0.35); prop(group, 'old_military_crate', mc.x, mc.y, mc.z, yawN + 1.5, 0.95);
  const coil = extra((k) => { for (let i = 0; i < 5; i++) k.add(rubber, new THREE.TorusGeometry(0.15 + (i % 2) * 0.012, 0.016, 10, 40), 0, i * 0.026, 0, { rx: Math.PI / 2 }); k.box(red, 0.05, 0.15, 0.06, 0.155, 0.05, 0); });
  coil.position.copy(b.world(0.1, 0.36, -0.25));
  const th2 = b.world(0.62, 0.54, -0.2), thermosB = prop(group, 'modified_thermos', th2.x, th2.y, th2.z, 2);
  thermosB.visible = false; group.remove(thermosB);

  buildBridge(b, timber, boards);
  signs(b, group, timber);
  b.origin(0, 0, 0);

  const sf = makeFlame(0.24, 0.19); sf.mesh.position.set(stove.x + 0.01, stove.y - 0.1, stove.z - 0.008); group.add(sf.mesh);
  const coals = new THREE.MeshBasicNodeMaterial({ fog: false }), cn = T.mx_noise_float(T.vec3(T.uv().mul(T.vec2(9, 7)), U.time.mul(0.35))).mul(0.5).add(0.5);
  coals.colorNode = T.vec3(1.9, 0.36, 0.05).mul(T.smoothstep(0.25, 0.8, cn.add(T.uv().y.oneMinus().mul(0.45)).sub(0.1))).mul(T.uv().y.mul(0.75).oneMinus()).mul(sf.level).mul(1.5).add(0.004);
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(0.27, 0.21), coals); bed.position.set(stove.x + 0.031, stove.y, stove.z - 0.025); bed.rotation.y = -0.885; group.add(bed);
  return {
    group,
    A: { ...a, slot, fuse: fuseA, lever }, B: { ...bb, cap: genAt.clone().add(new THREE.Vector3(0, 0.66, 0)), starter, starterAt, body }, C: { ...c, socket, cable, crank, needle },
    fuse, can, coil, lid, crateAt: wc.clone().add(new THREE.Vector3(0, 0.45, 0)),
    fire: { at: fp.clone().add(new THREE.Vector3(0, 0.4, 0)), flame: fire.mesh, level: fire.level }, stoveFlame: sf.mesh, stoveLevel: sf.level,
    thermos: [{ mesh: thermosA, at: th1.clone().add(new THREE.Vector3(0, 0.15, 0)) }],
  };
}

function buildBridge(b: Builder, timber: THREE.Material, boards: THREE.Material): void {
  const dx = -8, dz = -4, l = Math.hypot(dx, dz), ux = dx / l, uz = dz / l, half = 5.6, r = rng(5);
  const y0 = height(BRIDGE.x - ux * half, BRIDGE.z - uz * half), y1 = height(BRIDGE.x + ux * half, BRIDGE.z + uz * half);
  const yaw = Math.atan2(-uz, ux), tilt = Math.atan2(y1 - y0, half * 2), len = Math.hypot(half * 2, y1 - y0);
  b.origin(BRIDGE.x, (y0 + y1) / 2 + 0.05, BRIDGE.z, yaw);
  for (let i = 0; i < 58; i++) {
    const s = -len / 2 + (i + 0.5) * (len / 58);
    b.box(boards, len / 58 - 0.012, 0.045, 1.55 + r() * 0.08, s, Math.sin(tilt) * s - r() * 0.008, (r() - 0.5) * 0.03, { rz: tilt + (r() - 0.5) * 0.012, ry: (r() - 0.5) * 0.02 });
  }
  b.solid(len + 0.3, 0.3, 1.6, 0, -0.13, 0, { rz: tilt });
  for (const z of [-0.58, 0.58]) b.box(timber, len + 0.2, 0.22, 0.14, 0, -0.14, z, { rz: tilt });
  for (const z of [-0.8, 0.8]) {
    for (let i = 0; i < 6; i++) { const s = -len / 2 + 0.4 + (i / 5) * (len - 0.8); b.box(timber, 0.08, 1.25, 0.08, s, Math.sin(tilt) * s + 0.4, z); }
    for (const y of [0.95, 0.52]) b.box(timber, len - 0.5, 0.09, 0.05, 0, y, z, { rz: tilt });
    b.solid(len - 0.4, 1.1, 0.08, 0, 0.5, z, { rz: tilt });
  }
}

function signs(b: Builder, group: THREE.Group, timber: THREE.Material): void {
  const post = (x: number, z: number, list: [string, Spot][]) => {
    const y = height(x, z);
    b.origin(x, y, z).box(timber, 0.1, 2.3, 0.1, 0, 0.85, 0, { solid: true, ry: 0.3 });
    list.forEach(([text, to], i) => {
      const yaw = Math.atan2(-(to.z - z), to.x - x), h = 1.82 - i * 0.24, shape = new THREE.Shape([[-0.12, -0.09], [0.62, -0.09], [0.74, 0], [0.62, 0.09], [-0.12, 0.09]].map(([p, q]) => new THREE.Vector2(p, q)));
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.022, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 1 });
      b.origin(x, y, z, yaw).add(timber, g, 0, h, 0.055, { grain: 0 });
      for (const back of [false, true]) {
        const p = b.world(0.25, h, back ? 0.048 : 0.0835);
        group.add(decal(0.68, 0.13, p.toArray() as V3, [0, yaw + (back ? Math.PI : 0), 0], (c, w, H) => {
          c.fillStyle = '#6f6a60'; c.fillRect(0, 0, w, H);
          for (let k = 0; k < 90; k++) { c.fillStyle = `rgba(${k % 2 ? 40 : 150},${k % 2 ? 36 : 145},${k % 2 ? 30 : 130},.12)`; c.fillRect(0, Math.random() * H, w, 1 + Math.random() * 3); }
          c.fillStyle = '#ece5d2'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 ${H * 0.62}px "B612"`; c.fillText(text, w / 2, H * 0.54);
        }));
      }
    });
  };
  const station: Spot = { x: 0, z: 0, r: 0 };
  post(10.6, 11.2, [['RELAY A', { x: 30, z: 16, r: 0 }], ['TOOL SHED', { x: 12, z: 30, r: 0 }], ['STATION', station]]);
  post(-14.8, 10.6, [['RELAY B', { x: -30, z: 2, r: 0 }], ['NORTH CACHE', { x: -15, z: -14, r: 0 }], ['STATION', station]]);
  post(-51.5, -8.6, [['RELAY B', RELAY_B], ['OLD CAMP', { x: -63, z: 6, r: 0 }], ['STATION', station]]);
  post(20.5, -82.2, [['RELAY C', { x: 40, z: -84, r: 0 }], ['STATION', { x: 9, z: -60, r: 0 }]]);
  post(66, 29.5, [['RELAY C', { x: 74, z: 10, r: 0 }], ['STATION', { x: 50, z: 26, r: 0 }]]);
}
