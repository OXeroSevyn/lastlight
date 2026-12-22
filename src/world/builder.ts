import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './noise';

export interface BoxBody { x: number; y: number; z: number; hx: number; hy: number; hz: number; q: THREE.Quaternion }
export interface Place { rx?: number; ry?: number; rz?: number; /** Chamfer width. */ bevel?: number; solid?: boolean; /** Axis the wood grain follows; the longest by default. */ grain?: 0 | 1 | 2 }

const rand = rng(77);
const e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);

/** A box with chamfered edges, so every edge catches light. 24 vertices, 44 triangles. */
export function chamferBox(w: number, h: number, d: number, r = 0.006): THREE.BufferGeometry {
  const half = [w / 2, h / 2, d / 2], c = Math.min(r, half[0] * 0.8, half[1] * 0.8, half[2] * 0.8);
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const id = (a: number, s: number, sb: number, sc: number) => a * 8 + (s > 0 ? 4 : 0) + (sb > 0 ? 2 : 0) + (sc > 0 ? 1 : 0);
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) for (const sb of [-1, 1]) for (const sc of [-1, 1]) {
    const p = [0, 0, 0], n = [0, 0, 0], b = (a + 1) % 3, k = (a + 2) % 3;
    p[a] = s * half[a]; p[b] = sb * (half[b] - c); p[k] = sc * (half[k] - c); n[a] = s;
    pos.push(...p); nor.push(...n);
  }
  const at = (i: number) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  const tri = (i: number, j: number, k: number) => {
    const A = at(i), B = at(j), C = at(k), n = B.clone().sub(A).cross(C.clone().sub(A));
    if (n.dot(A.add(B).add(C)) < 0) idx.push(i, k, j); else idx.push(i, j, k);
  };
  const quad = (i: number, j: number, k: number, l: number) => { tri(i, j, k); tri(j, l, k); };
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
    quad(id(a, s, -1, -1), id(a, s, 1, -1), id(a, s, -1, 1), id(a, s, 1, 1));
    const b = (a + 1) % 3; // edges shared with the next axis, running along the third
    for (const t of [-1, 1]) quad(id(a, s, t, -1), id(a, s, t, 1), id(b, t, -1, s), id(b, t, 1, s));
  }
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) tri(id(0, x, y, z), id(1, y, z, x), id(2, z, x, y));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** Texture coordinates in metres, with V along the grain. */
function mapUV(g: THREE.BufferGeometry, grain?: 0 | 1 | 2): void {
  g.computeBoundingBox();
  const s = g.boundingBox!.getSize(new THREE.Vector3()).toArray();
  const along = grain ?? (s[0] >= s[1] && s[0] >= s[2] ? 0 : s[1] >= s[2] ? 1 : 2);
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = new Float32Array(p.count * 2), ou = rand() * 7, ov = rand() * 7;
  for (let i = 0; i < p.count; i++) {
    const c = [p.getX(i), p.getY(i), p.getZ(i)], m = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    const face = m[0] >= m[1] && m[0] >= m[2] ? 0 : m[1] >= m[2] ? 1 : 2;
    const v = along === face ? (face + 2) % 3 : along, u = 3 - face - v;
    uv[i * 2] = c[u] + ou; uv[i * 2 + 1] = c[v] + ov;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** Collects many small parts and merges them into one mesh per material. */
export class Builder {
  readonly bodies: BoxBody[] = [];
  private readonly lists = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly base = new THREE.Matrix4();

  /** Everything added next is placed relative to this point and heading. */
  origin(x: number, y: number, z: number, yaw = 0): this {
    this.base.makeRotationY(yaw).setPosition(x, y, z);
    return this;
  }

  world(x: number, y: number, z: number): THREE.Vector3 { return new THREE.Vector3(x, y, z).applyMatrix4(this.base); }

  add(mat: THREE.Material, g: THREE.BufferGeometry, x = 0, y = 0, z = 0, o: Place = {}): this {
    if (!g.index) g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
    mapUV(g, o.grain);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    const q = new THREE.Quaternion().setFromEuler(e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, 'YXZ'));
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, one).premultiply(this.base);
    g.applyMatrix4(m);
    let list = this.lists.get(mat);
    if (!list) this.lists.set(mat, (list = []));
    list.push(g);
    return this;
  }

  box(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, o: Place = {}): this {
    this.add(mat, chamferBox(w, h, d, o.bevel), x, y, z, o);
    if (o.solid) this.solid(w, h, d, x, y, z, o);
    return this;
  }

  /** An invisible obstacle. */
  solid(w: number, h: number, d: number, x: number, y: number, z: number, o: Place = {}): this {
    const q = new THREE.Quaternion().setFromEuler(e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, 'YXZ'));
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, one).premultiply(this.base);
    const p = new THREE.Vector3(), r = new THREE.Quaternion();
    m.decompose(p, r, new THREE.Vector3());
    this.bodies.push({ x: p.x, y: p.y, z: p.z, hx: w / 2, hy: h / 2, hz: d / 2, q: r });
    return this;
  }

  /** A round bar between two points. */
  rod(mat: THREE.Material, r: number, a: [number, number, number], b: [number, number, number], sides = 8, r2 = r): this {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), l = d.length();
    const g = new THREE.CylinderGeometry(r2, r, l, sides, 1);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    return this.add(mat, g, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  }

  build(): THREE.Group {
    const group = new THREE.Group();
    for (const [mat, list] of this.lists) {
      const mesh = new THREE.Mesh(mergeGeometries(list)!, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.lists.clear();
    return group;
  }
}
