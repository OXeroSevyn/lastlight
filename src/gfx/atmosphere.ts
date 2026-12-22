import * as THREE from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { T, type N } from './tsl';
import { U } from './world-uniforms';
import { celSky, LOOK } from './cel';
import { clamp, lerp, smooth } from '../world/noise';

(SunLight as unknown as { registerNode(n: unknown): void }).registerNode(SunLightNode);

/**
 * Soft shadow edges, as three.js does them, except that the scattered samples turn a little every frame.
 * With a fixed pattern the same few pixels always miss the shadow and show as bright dots.
 */
const softShadow = T.Fn(({ depthTexture, shadowCoord, shadow, depthLayer }: N) => {
  const reach = T.reference('radius', 'float', shadow).div(T.reference('mapSize', 'vec2', shadow));
  const turn = T.interleavedGradientNoise(T.screenCoordinate.xy.add(U.dither)).mul(Math.PI * 2);
  let sum: N = T.float(0);
  for (let i = 0; i < 5; i++) {
    let depth = T.texture(depthTexture, shadowCoord.xy.add(T.vogelDiskSample(i, 5, turn).mul(reach)));
    if (depthTexture.isArrayTexture) depth = depth.depth(depthLayer);
    sum = sum.add(depth.compare(shadowCoord.z));
  }
  if (LOOK.cel) return T.smoothstep(0.3, 0.7, sum.div(5));
  // One sample in five finding a gap between needles is a speck, not a patch of sun
  return sum.div(5).sub(0.2).div(0.8).max(0);
});

/** Fog colour for a view direction: cool away from the sun, warm around it. */
const haze = (dir: N): N => {
  const s = dir.dot(U.sunDir).max(0);
  return T.mix(U.fogColor, U.fogGlow, s.pow(7).mul(0.62).add(s.pow(60).mul(0.2)).clamp(0, 1)).add(U.fogColor.mul(U.flash).mul(3));
};

type Key = { s: number; elev: number; sun: number; sunColor: number; dim: number; grey: number; cloud: number; cloudDensity: number; fog: number; glow: number; density: number; low: number; exposure: number; env: number };
/** The storm as a series of looks. Everything between two rows is blended. */
const LOOKS: Key[] = [
  { s: 0.0, elev: 12.5, sun: 6.2, sunColor: 0xffd0a0, dim: 1.0, grey: 0.0, cloud: 0.42, cloudDensity: 0.45, fog: 0x8fa3b4, glow: 0xf0c49a, density: 0.0006, low: 0.0032, exposure: 1.02, env: 0.62 },
  { s: 0.33, elev: 7.5, sun: 5.0, sunColor: 0xffb070, dim: 0.86, grey: 0.18, cloud: 0.6, cloudDensity: 0.62, fog: 0x8793a0, glow: 0xf0aa72, density: 0.0011, low: 0.0065, exposure: 1.18, env: 0.7 },
  { s: 0.6, elev: 4, sun: 1.1, sunColor: 0xff9a5c, dim: 0.42, grey: 0.62, cloud: 0.86, cloudDensity: 0.85, fog: 0x5c666f, glow: 0x7b6c60, density: 0.0034, low: 0.012, exposure: 1.8, env: 0.9 },
  { s: 0.85, elev: 2.5, sun: 0.0, sunColor: 0x8090a0, dim: 0.13, grey: 0.9, cloud: 0.97, cloudDensity: 1, fog: 0x373d43, glow: 0x394046, density: 0.0075, low: 0.015, exposure: 2.05, env: 1 },
  { s: 1.0, elev: 2, sun: 0.0, sunColor: 0x8090a0, dim: 0.06, grey: 1, cloud: 1, cloudDensity: 1, fog: 0x242a2f, glow: 0x242a2f, density: 0.0105, low: 0.018, exposure: 2.5, env: 1.1 },
];

const ca = new THREE.Color(), cb = new THREE.Color();

export class Atmosphere {
  readonly sun: InstanceType<typeof SunLight>;
  readonly sky: SkyMesh;
  /** Current storm strength, 0 calm to 1 full. */
  storm = 0;
  private readonly envScene = new THREE.Scene();
  private readonly envSky: SkyMesh;
  private readonly envGround = T.uniform(new THREE.Color());
  private readonly pmrem: THREE.PMREMGenerator;
  private env: ReturnType<THREE.PMREMGenerator['fromScene']> | null = null;
  private envStorm = -1;
  private envAge = 0;
  private flashes: { t: number; k: number }[] = [];
  exposure = 1;

  constructor(private readonly renderer: THREE.WebGPURenderer, private readonly scene: THREE.Scene) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.sky = this.makeSky(true);
    this.envSky = this.makeSky(false);
    // Drawn last, so only the sky that can really be seen is worked out
    this.sky.renderOrder = 4;
    scene.add(this.sky);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicNodeMaterial());
    (ground.material as THREE.MeshBasicNodeMaterial).colorNode = this.envGround;
    ground.position.y = -6;
    this.envScene.add(this.envSky, ground);

    this.sun = new SunLight(0xffffff, 5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.far = 130;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.radius = 1.6;
    (this.sun.shadow as unknown as { filterNode: N }).filterNode = softShadow;
    scene.add(this.sun);

    scene.fogNode = T.Fn(() => {
      const to = T.positionWorld.sub(T.cameraPosition).toVar(), dist = to.length().toVar(), dir = to.div(dist.max(0.001)).toVar();
      // Height fog, integrated along the view ray, over a thin even haze
      const b = T.float(0.055), dy = to.y.mul(b).toVar();
      const start = T.exp(T.cameraPosition.y.sub(U.fogBase).mul(b).negate()).min(4);
      const along = T.select(dy.abs().lessThan(0.001), T.float(1), T.exp(dy.negate().min(20)).oneMinus().div(dy));
      const amount = U.fogDensity.add(U.fogHeight.mul(start).mul(along)).mul(dist).sub(U.fogDensity.mul(6));
      return T.fog(haze(dir), T.exp(amount.max(0).negate()).oneMinus());
    })();
    this.apply(0, true);
  }

  private makeSky(disc: boolean): SkyMesh {
    const sky = new SkyMesh();
    sky.scale.setScalar(1000);
    const s = sky as unknown as Record<string, { value: number }> & { sunPosition: { value: THREE.Vector3 }; skyNode: N; material: THREE.NodeMaterial };
    s.showSunDisc.value = disc ? 1 : 0;
    s.rayleigh.value = 1.15;
    s.mieDirectionalG.value = 0.8;
    s.cloudElevation.value = 0.5;
    const dir = T.normalize(T.positionWorld.sub(T.cameraPosition));
    if (disc && LOOK.cel) { s.material.colorNode = T.Fn(() => celSky(dir.toVar(), haze(dir)))(); return sky; }
    s.material.colorNode = T.Fn(() => {
      const c = T.vec3(s.skyNode.rgb).min(26).toVar();
      const l = c.dot(T.vec3(0.25, 0.6, 0.15));
      // Storm cloud: grey, uneven and low
      const drift = U.windPhase.mul(0.012), q = dir.xz.div(dir.y.max(0.03).add(0.12)).mul(0.7);
      const lumps = T.mx_fractal_noise_float(T.vec3(q.add(drift), drift.mul(0.4)), 4).mul(0.5).add(0.5);
      const cover = T.mix(T.vec3(0.36, 0.4, 0.45), T.vec3(0.92, 0.95, 1.0), lumps.mul(lumps)).mul(l.min(1.1).mul(0.3).add(T.mix(0.55, 0.95, U.skyGrey)));
      const base = T.mix(c, cover, U.skyGrey).mul(U.skyDim);
      const lit = base.add(cover.mul(U.flash).mul(lumps).mul(1.2));
      const band = T.exp(dir.y.max(0).mul(T.mix(13, 2.6, U.skyGrey)).negate()).mul(T.mix(0.72, 1, U.skyGrey));
      return T.mix(lit, haze(dir), T.select(dir.y.lessThan(0), T.float(1), band));
    })();
    return sky;
  }

  /** Lightning: two or three quick flickers. */
  strike(strength: number): void {
    this.flashes.push({ t: 0, k: strength }, { t: -0.09, k: strength * 0.5 }, { t: -0.2, k: strength * 0.8 });
  }

  private apply(storm: number, force = false): void {
    let i = 0;
    while (i < LOOKS.length - 2 && storm > LOOKS[i + 1].s) i++;
    const a = LOOKS[i], b = LOOKS[i + 1], t = smooth(a.s, b.s, storm);
    const mix = (k: keyof Key) => lerp(a[k], b[k], t);
    const color = (k: 'fog' | 'glow' | 'sunColor') => ca.setHex(a[k]).lerp(cb.setHex(b[k]), t);

    const elev = THREE.MathUtils.degToRad(mix('elev'));
    const dir = U.sunDir.value as THREE.Vector3;
    dir.set(-0.82 * Math.cos(elev), Math.sin(elev), 0.572 * Math.cos(elev)).normalize();
    for (const s of [this.sky, this.envSky] as unknown as Record<string, { value: number } & { value: THREE.Vector3 }>[]) {
      (s.sunPosition.value as unknown as THREE.Vector3).copy(dir);
      (s.cloudCoverage as { value: number }).value = mix('cloud');
      (s.cloudDensity as { value: number }).value = mix('cloudDensity');
    }
    this.sun.position.copy(dir);
    this.sun.color.copy(color('sunColor'));
    this.sun.intensity = mix('sun');
    U.sunColor.value.copy(this.sun.color).multiplyScalar(this.sun.intensity);
    U.fogColor.value.copy(color('fog'));
    U.fogGlow.value.copy(color('glow'));
    U.fogDensity.value = mix('density');
    U.fogHeight.value = mix('low');
    U.skyDim.value = mix('dim');
    U.skyGrey.value = mix('grey');
    this.exposure = mix('exposure');
    this.scene.environmentIntensity = mix('env');
    // Light bounced up from forest ground, which is dark
    this.envGround.value.copy(U.fogColor.value).multiplyScalar(0.16).multiply(cb.setRGB(1, 0.95, 0.7));
    if (force || (Math.abs(storm - this.envStorm) > 0.012 && this.envAge > 2.5 && U.flash.value < 0.01)) this.bake(storm);
  }

  private bake(storm: number): void {
    this.envStorm = storm;
    this.envAge = 0;
    const options = this.env ? { renderTarget: this.env } : {};
    this.env = this.pmrem.fromScene(this.envScene, 0, 0.1, 2000, options as never);
    this.scene.environment = this.env.texture;
  }

  update(dt: number, camera: THREE.Vector3, eyeAdapt = 1): void {
    this.envAge += dt;
    this.sky.position.copy(camera);
    let f = 0;
    for (const s of this.flashes) { s.t += dt; if (s.t > 0) f += s.k * Math.exp(-s.t * 14); }
    this.flashes = this.flashes.filter((s) => s.t < 0.6);
    U.flash.value = clamp(f, 0, 1);
    this.apply(this.storm);
    this.renderer.toneMappingExposure = this.exposure * eyeAdapt;
    this.scene.environmentIntensity *= 1 + f * 12;
  }
}
