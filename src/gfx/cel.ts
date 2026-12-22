import * as THREE from 'three/webgpu';
import { T, type N } from './tsl';
import { U } from './world-uniforms';

export type Look = 'realistic' | 'cel';
/** Chosen before anything is built, because every surface is made for one look or the other. */
export const LOOK: { cel: boolean } = { cel: false };

const LUMA = T.vec3(0.2126, 0.7152, 0.0722);

/** Rounds brightness to a few steps and keeps the hue. */
export const flat = (c: N, steps: number, saturation = 1.2): N => {
  const l = c.dot(LUMA).max(1e-4), s = l.sqrt().mul(steps), q = s.floor().add(T.smoothstep(0.38, 0.62, s.fract())).max(0.6).div(steps), b = q.mul(q);
  return T.mix(T.vec3(b), c.mul(b.div(l)), saturation).max(0);
};

/**
 * A photographed surface as an illustrator would colour it: its average colour, with faint darker and lighter strokes
 * where the photograph has them. `read` samples the picture at a given blur.
 */
export const painted = (read: (blur: number) => N, blur: number): N => {
  const base = read(blur).toVar(), l = read(1).dot(LUMA).div(base.dot(LUMA).max(1e-4)).toVar();
  const body = base.mul(T.smoothstep(0.55, 0.66, l).mul(0.26).add(0.74)).mul(T.smoothstep(1.3, 1.42, l).mul(0.14).add(1));
  return T.mix(T.vec3(body.dot(LUMA)), body, 1.12).max(0);
};

/** Light in steps instead of a smooth roll-off. Shade is a cool colour, not black. */
class CelLight extends (THREE as N).LightingModel {
  direct({ lightDirection, lightColor, reflectedLight }: N): void {
    const d = T.normalView.dot(lightDirection);
    const ramp = T.smoothstep(0.02, 0.06, d).mul(0.62).add(T.smoothstep(0.46, 0.5, d).mul(0.38));
    reflectedLight.directDiffuse.addAssign(ramp.mul(lightColor).mul(T.diffuseColor.rgb).div(Math.PI));
  }
  indirect(builder: N): void {
    const { ambientOcclusion, irradiance, reflectedLight } = builder.context;
    const cool = T.mix(irradiance, irradiance.dot(T.vec3(1 / 3)).mul(T.vec3(0.86, 0.99, 1.25)), 0.65).mul(1.75);
    reflectedLight.indirectDiffuse.addAssign(cool.mul(ambientOcclusion).mul(T.diffuseColor.rgb).div(Math.PI));
  }
}

/** Switches every lit material to stepped light. Call once, before materials are compiled. */
export function useCelLight(): void {
  for (const M of [THREE.MeshStandardNodeMaterial, THREE.MeshPhysicalNodeMaterial, THREE.MeshSSSNodeMaterial]) (M.prototype as N).setupLightingModel = () => new (CelLight as N)();
}

/** Colours shared by the ground and what grows on it, so that a meadow reads as one shape. */
export const PALETTE = {
  /** Grassy soil, needle litter, moss, trail, stream bed, rock: each with a lighter partner. */
  ground: [
    [[0.085, 0.165, 0.045], [0.125, 0.215, 0.055]], [[0.15, 0.125, 0.06], [0.2, 0.16, 0.075]], [[0.055, 0.13, 0.045], [0.085, 0.17, 0.055]],
    [[0.27, 0.205, 0.14], [0.36, 0.29, 0.21]], [[0.13, 0.145, 0.16], [0.25, 0.27, 0.29]], [[0.13, 0.13, 0.145], [0.22, 0.215, 0.22]],
  ],
  blade: [[0.08, 0.16, 0.045], [0.19, 0.3, 0.075]], straw: [[0.14, 0.17, 0.048], [0.38, 0.35, 0.115]],
  stone: [[0.12, 0.125, 0.145], [0.25, 0.255, 0.27]], wood: [[0.13, 0.085, 0.05], [0.29, 0.2, 0.125]], moss: [0.11, 0.18, 0.055],
  needles: [[0.03, 0.115, 0.075], [0.085, 0.19, 0.055]],
} as const;
export const rgb = (c: readonly number[]): N => T.vec3(c[0], c[1], c[2]);

/** A painted sky: a clean sweep of blue, and clouds cut into two tones. */
export const celSky = (dir: N, haze: N): N => {
  const y = dir.y.max(0).toVar();
  const blue = T.mix(T.vec3(0.62, 0.83, 0.95), T.vec3(0.1, 0.36, 0.82), T.smoothstep(0.02, 0.62, y));
  const grey = T.mix(T.vec3(0.36, 0.42, 0.5), T.vec3(0.2, 0.25, 0.33), T.smoothstep(0, 0.6, y));
  const q = dir.xz.div(y.add(0.16)).mul(0.62).add(U.windPhase.mul(0.012)).toVar();
  const mass = T.mx_noise_float(T.vec3(q.mul(0.45), 4)).mul(0.6).toVar();
  const puff = T.mx_fractal_noise_float(T.vec3(q, 1.7), 6).add(mass).toVar();
  // The same cloud read a little nearer the sun gives its shaded side
  const under = T.mx_fractal_noise_float(T.vec3(q.add(dir.xz.sub(U.sunDir.xz).mul(0.09)), 1.7), 4).add(mass).toVar();
  const cut = T.mix(0.17, -0.25, U.skyGrey).toVar();
  const edge = (n: N, at: N): N => T.smoothstep(at, at.add(n.fwidth().mul(1.2).max(0.002)), n);
  const top = edge(under, cut.add(0.13));
  const cloud = T.mix(T.mix(T.vec3(1.02, 0.98, 0.92), T.vec3(0.72, 0.8, 0.94), top), T.mix(T.vec3(0.42, 0.47, 0.54), T.vec3(0.3, 0.35, 0.42), top), U.skyGrey);
  const s = dir.dot(U.sunDir), clear = U.skyGrey.oneMinus();
  const rings = T.vec3(0.5, 0.32, 0.12).mul(T.smoothstep(0.86, 0.87, s).mul(0.25).add(T.smoothstep(0.95, 0.957, s).mul(0.35))).mul(clear);
  const open = T.mix(T.mix(blue, grey, U.skyGrey).add(rings), T.vec3(3.2, 2.7, 1.8), T.smoothstep(0.9965, 0.9972, s).mul(clear));
  const sky = T.mix(open, cloud, edge(puff, cut).mul(T.smoothstep(0.03, 0.12, y)));
  return T.mix(sky.mul(U.skyDim.mul(0.94).add(0.06)).add(U.flash.mul(0.8)), haze, T.smoothstep(0.1, 0, dir.y));
};

/** Ink lines where the depth or the facing of a surface breaks. Width is in pixels of a 1080-line picture. */
export const INK = { width: T.uniform(1.35), amount: T.uniform(0.9) };

/** What a surface tells the ink pass. Plants are never outlined; water and flames hide the lines of what is behind them. */
export const PLANT = (): N => T.mrt({ plants: T.vec4(1, 0, 0, 1) });
export const COVER = (amount: N, alpha: N): N => T.mrt({ plants: T.vec4(0, amount, 0, alpha) });

export const inked = (beauty: N, plants: N, depth: N, normal: N, near: number, far: number): N => T.Fn(() => {
  const size = T.vec2(beauty.size()).toVar(), px = T.vec2(1).div(size).mul(INK.width.mul(size.y.div(1080)).max(1)).toVar(), at = T.screenUV;
  const tap = (x: number, y: number): N => at.add(px.mul(T.vec2(x, y)));
  const inverse = (x: number, y: number): N => T.float(far).sub(depth.sample(tap(x, y)).r.mul(far - near)).div(near * far).max(1e-5);
  const facing = (x: number, y: number): N => normal.sample(tap(x, y)).xyz;
  const c = inverse(0, 0).toVar(), dist = T.float(1).div(c).toVar();
  // One over the distance changes evenly across any flat surface, so only real breaks are left
  const h = inverse(-1, 0).add(inverse(1, 0)).sub(c.mul(2)).abs(), v = inverse(0, -1).add(inverse(0, 1)).sub(c.mul(2)).abs();
  const cut = T.mix(0.035, 0.16, T.smoothstep(3, 60, dist)).toVar();
  const outline = T.smoothstep(cut, cut.mul(1.9), T.max(h, v).div(c)).mul(T.mix(1, 0.32, T.smoothstep(40, 420, dist)));
  const nx = facing(-1, 0).sub(facing(1, 0)).toVar(), ny = facing(0, -1).sub(facing(0, 1)).toVar();
  const crease = T.smoothstep(0.42, 0.75, T.sqrt(nx.dot(nx).add(ny.dot(ny)))).mul(T.smoothstep(26, 60, dist).oneMinus()).mul(0.85);
  // Blades of grass are drawn by colour alone: outlined, a meadow turns black
  const mask = plants.sample(at).toVar();
  let grass: N = mask.r;
  for (const [x, y] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) grass = T.max(grass, plants.sample(tap(x, y)).r);
  const ink = T.max(outline, crease).mul(INK.amount).mul(T.smoothstep(0.1, 0.4, grass).mul(0.9).oneMinus()).mul(mask.g.clamp(0, 1).oneMinus());
  const color = beauty.sample(at).rgb.toVar();
  return T.vec4(T.mix(color, color.mul(T.vec3(0.1, 0.11, 0.17)), ink), 1);
})();
