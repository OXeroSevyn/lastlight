import * as THREE from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { T, type N } from './tsl';
import { U } from './world-uniforms';
import { celSky, LOOK } from './cel';
import { clamp, lerp, smooth } from '../world/noise';

(SunLight as unknown as { registerNode(n: unknown): void }).registerNode(SunLightNode);

/** Spatial penumbra with a stable sample pattern. */
const softShadow = T.Fn(({ depthTexture, shadowCoord, shadow, depthLayer }: N) => {
  const reach = T.reference('radius', 'float', shadow).div(T.reference('mapSize', 'vec2', shadow));
  const turn = T.interleavedGradientNoise(T.screenCoordinate.xy.add(U.dither)).mul(Math.PI * 2);
  let sum: N = T.float(0);
  for (let i = 0; i < 8; i++) {
    let depth = T.texture(depthTexture, shadowCoord.xy.add(T.vogelDiskSample(i, 8, turn).mul(reach)));
    if (depthTexture.isArrayTexture) depth = depth.depth(depthLayer);
    sum = sum.add(depth.compare(shadowCoord.z));
  }
  if (LOOK.cel) return T.smoothstep(0.3, 0.7, sum.div(8));
  // One sample in eight finding a gap between needles is a speck, not a patch of sun
  return sum.div(8).sub(0.125).div(0.875).max(0);
});

/** Fog colour for a view direction: cool away from the sun, warm around it. */
const haze = (dir: N): N => {
  const s = dir.dot(U.sunDir).max(0);
  return T.mix(U.fogColor, U.fogGlow, s.pow(7).mul(0.62).add(s.pow(60).mul(0.2)).clamp(0, 1)).add(U.fogColor.mul(U.flash).mul(3));
};

type Key = { s: number; elev: number; sun: number; sunColor: number; dim: number; grey: number; fog: number; glow: number; density: number; low: number; exposure: number; env: number };
/** The storm as a series of looks. Everything between two rows is blended. */
const LOOKS: Key[] = [
  { s: 0, elev: 5, sun: 2.6, sunColor: 0xffae78, dim: .49, grey: .08, fog: 0x786b80, glow: 0xed966b, density: .0011, low: .005, exposure: 1.22, env: 1.25 },
  { s: .22, elev: 3, sun: .62, sunColor: 0xff997a, dim: .26, grey: .19, fog: 0x484665, glow: 0xac6368, density: .00145, low: .007, exposure: 1.55, env: 1.5 },
  { s: .42, elev: 25, sun: .47, sunColor: 0x96b6ff, dim: .16, grey: .34, fog: 0x233353, glow: 0x374364, density: .0024, low: .009, exposure: 1.87, env: 1.5 },
  { s: .76, elev: 34, sun: .29, sunColor: 0x9bbcf5, dim: .11, grey: .73, fog: 0x1d2b41, glow: 0x283951, density: .0052, low: .013, exposure: 2.1, env: 1.3 },
  { s: 1, elev: 39, sun: .12, sunColor: 0x91aed5, dim: .07, grey: .95, fog: 0x152135, glow: 0x202d43, density: .009, low: .017, exposure: 2.35, env: 1.18 },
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

  private readonly phase = T.uniform(0);
  static async create(renderer: THREE.WebGPURenderer, scene: THREE.Scene) {
    const skies = await Promise.all(['9-1','11-0','12-0','12-1'].map(async id => {
      const response = await fetch(import.meta.env.BASE_URL+'assets/textures/sky-'+id+'.webp');
      const url = URL.createObjectURL(await response.blob());
      try {
        const tex = await new THREE.TextureLoader().loadAsync(url);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.minFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        return tex;
      } finally { URL.revokeObjectURL(url); }
    }));
    return new Atmosphere(renderer, scene, skies);
  }

  private constructor(private readonly renderer: THREE.WebGPURenderer, private readonly scene: THREE.Scene, private skies: THREE.Texture[]) {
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
      // Keep the luminous mist in the valley. Above it, leave some rock
      // shading visible even when the distance term saturates.
      const ridge = T.smoothstep(160, 470, dist).mul(T.smoothstep(.015, .29, dir.y)).toVar();
      const highMist = T.mix(.32, .14, T.smoothstep(.08, .4, this.phase));
      const tint = haze(dir).mul(T.mix(1, highMist, ridge));
      const opacity = T.exp(amount.max(0).negate()).oneMinus().mul(ridge.mul(.26).oneMinus());
      return T.fog(tint, opacity);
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
      // Patch Clouds baked projection spans -6 degrees to the zenith.
      const u = T.atan(dir.z,dir.x).div(2*Math.PI).add(.5);
      const v = T.asin(dir.y.clamp(-1,1)).add(Math.PI/30).div(Math.PI*96/180).clamp(.001,.999);
      const uv = T.vec2(u.add(U.time.mul(.00029).mul(v)),v);
      const [sunset, twilight, moon, overcast] = this.skies.map(tex => T.texture(tex,uv).rgb);
      const dusk = T.mix(sunset.mul(1.65), twilight.mul(1.45), T.smoothstep(0,.26,this.phase));
      const night = T.mix(moon,overcast,T.smoothstep(.46,1,this.phase)).mul(T.vec3(1.7,2.15,3.1));
      const skyLight = T.mix(dusk,night,T.smoothstep(.18,.43,this.phase));
      const lit = skyLight.add(U.flash.mul(skyLight.mul(6).add(.25)));
      return T.mix(haze(dir),lit,T.smoothstep(-.02,.16,dir.y));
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
    this.phase.value = storm;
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
    if(f>.001){
      this.sun.intensity+=f*3.8;
      this.sun.color.lerp(cb.setHex(0xc8deff),Math.min(1,f*3));
    }
  }
}
