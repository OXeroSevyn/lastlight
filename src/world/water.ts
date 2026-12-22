import * as THREE from 'three/webgpu';
import { T } from '../gfx/tsl';
import { U } from '../gfx/world-uniforms';
import { COVER, LOOK } from '../gfx/cel';
import { height, STREAM, STREAM_Y } from './layout';

/** The stream: a ribbon that follows its bed, clear at the edges and broken into foam where it drops. */
export function buildStream(): THREE.Mesh {
  const pos: number[] = [], uv: number[] = [], data: number[] = [], idx: number[] = [], cols = 9, half = 3.4;
  let along = 0;
  STREAM.forEach(([x, z], i) => {
    const a = STREAM[Math.max(0, i - 1)], b = STREAM[Math.min(STREAM.length - 1, i + 1)];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l;
    if (i) along += Math.hypot(x - STREAM[i - 1][0], z - STREAM[i - 1][1]);
    // Average the level so the surface is not stepped
    let y = 0, n = 0;
    for (let k = -3; k <= 3; k++) { const v = STREAM_Y[i + k]; if (v !== undefined) { y += v; n++; } }
    y = y / n - 0.1;
    const drop = Math.max(0, (STREAM_Y[Math.max(0, i - 2)] - STREAM_Y[Math.min(STREAM_Y.length - 1, i + 2)]) / 4);
    for (let c = 0; c < cols; c++) {
      const s = (c / (cols - 1)) * 2 - 1, px = x + nx * s * half, pz = z + nz * s * half;
      pos.push(px, y, pz);
      uv.push(s * half, along);
      data.push(Math.max(0, y - height(px, pz)), drop);
    }
    if (i) for (let c = 0; c < cols - 1; c++) {
      const p = (i - 1) * cols + c, q = p + cols;
      idx.push(p, p + 1, q, p + 1, q + 1, q);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('flow', new THREE.Float32BufferAttribute(data, 2));
  g.setIndex(idx);
  g.computeVertexNormals();

  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const flow = T.varying(T.attribute('flow', 'vec2')), depth = flow.x, drop = flow.y;
  const st = T.uv(), t = U.time;
  const waves = T.Fn(() => {
    // One speed everywhere: a speed that varied along the stream would shear the pattern more every minute
    const speed = 1.2;
    const a = T.mx_noise_vec3(T.vec3(st.x.mul(1.6), st.y.mul(0.9).sub(t.mul(speed)), t.mul(0.35)));
    const b = T.mx_noise_vec3(T.vec3(st.x.mul(5.2), st.y.mul(3.1).sub(t.mul(speed).mul(3.2)), t.mul(0.9)));
    const rain = T.mx_noise_vec3(T.vec3(T.positionWorld.xz.mul(8), t.mul(6))).mul(U.rain).mul(0.5);
    return a.mul(0.6).add(b.mul(0.5)).mul(T.smoothstep(0, 0.3, drop).mul(0.7).add(0.8)).add(rain);
  })().toVar('waves');
  // Riffles alternate with calm pools; foam forms fine streaks along the flow
  const riffle = T.smoothstep(-0.1, 0.45, T.mx_noise_float(T.vec2(3, st.y.mul(0.11)))).mul(0.6).add(T.smoothstep(0.08, 0.3, drop).mul(0.5));
  const fine = T.mx_fractal_noise_float(T.vec3(st.x.mul(7), st.y.mul(1.5).sub(t.mul(2.6)), t.mul(0.5)), 3);
  const broad = T.mx_noise_float(T.vec3(st.x.mul(1.3), st.y.mul(0.5).sub(t.mul(0.5)), t.mul(0.2)));
  const foam = T.smoothstep(0.18, 0.6, fine.add(broad.mul(0.5)).add(riffle.mul(0.42)).sub(0.12)).mul(0.8);
  m.colorNode = T.mix(T.vec3(0.018, 0.026, 0.02), T.vec3(0.46, 0.5, 0.5), foam);
  m.roughnessNode = T.mix(0.07, 0.6, foam);
  m.metalness = 0;
  const n = T.normalWorldGeometry;
  m.normalNode = T.transformNormalToView(T.normalize(T.vec3(n.x.add(waves.x.mul(0.34)), n.y.abs(), n.z.add(waves.y.mul(0.34)))));
  // Shallow water is clear; looking along the surface it reflects more
  const facing = T.normalize(T.cameraPosition.sub(T.positionWorld)).y.abs();
  const body = T.smoothstep(0, 0.45, depth).mul(0.6).add(facing.oneMinus().pow(3).mul(0.4));
  m.opacityNode = T.max(body, foam).mul(T.smoothstep(0.0, 0.05, depth)).clamp(0, 0.96);
  if (LOOK.cel) {
    // Three flat tones that slide past each other: deep, light and foam
    const swirl = fine.add(broad.mul(0.8));
    m.colorNode = T.mix(T.mix(T.vec3(0.03, 0.17, 0.27), T.vec3(0.07, 0.32, 0.42), T.smoothstep(0.02, 0.05, swirl)), T.vec3(0.85, 0.93, 0.95), T.smoothstep(0.3, 0.34, foam));
    m.opacityNode = T.smoothstep(0, 0.04, depth).mul(0.94);
    m.normalNode = T.transformNormalToView(T.vec3(0, 1, 0)).normalize();
    m.mrtNode = COVER(T.float(1), T.output.a);
  }
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  mesh.name = 'stream';
  return mesh;
}
