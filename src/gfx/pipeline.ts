import * as THREE from 'three/webgpu';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { T, type N } from './tsl';
import { U } from './world-uniforms';
import { U_outside } from './materials';
import type { SunLight } from 'three/addons/lights/SunLight.js';

export type Quality = 'low' | 'medium' | 'high';
export const PRESETS: Record<Quality, { ratio: number; shadow: number; ao: number; density: number }> = {
  low: { ratio: 0.75, shadow: 1024, ao: 0, density: 0.35 },
  medium: { ratio: 0.85, shadow: 1536, ao: 0.5, density: 0.6 },
  high: { ratio: 1.5, shadow: 2048, ao: 0.5, density: 0.85 },
};

/** Screen-wide effects driven by the game. */
export const SCREEN = { cold: T.uniform(0), fade: T.uniform(0) };

export async function createRenderer(canvas: HTMLCanvasElement): Promise<THREE.WebGPURenderer> {
  const renderer = new THREE.WebGPURenderer({ canvas, forceWebGL: true, antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  await renderer.init();
  return renderer;
}

export class Pipeline {
  readonly post: THREE.RenderPipeline;
  /** Rain and breath: drawn over the smoothed picture. */
  readonly overlay = new THREE.Scene();
  /** Called with the scene's depth each time the passes are built. */
  onDepth: ((depth: N) => void) | null = null;
  quality: Quality = 'high';
  /** Automatic resolution, as a share of the quality level's own. */
  auto = 1;
  private slow = 0;
  private fast = 0;
  private built: number | null = null;
  private average = 16;
  private before = 0;
  private from = 1;
  /** Set once lowering the resolution turned out not to help. */
  private pointless = false;
  private old: { dispose(): void }[] = [];

  constructor(readonly renderer: THREE.WebGPURenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, private readonly sun: InstanceType<typeof SunLight>) {
    this.post = new THREE.RenderPipeline(renderer);
  }

  private build(aoScale: number): void {
    if (this.built === aoScale) return;
    this.built = aoScale;
    for (const o of this.old) o.dispose();
    this.old = [];
    const { scene, camera } = this;
    // Normals, depth and motion first; then occlusion; then the lit image
    const pre = T.pass(scene, camera);
    pre.transparent = false;
    pre.setLayers(new THREE.Layers());
    camera.layers.enable(1);
    pre.setMRT(T.mrt({ output: T.normalView, velocity: T.velocity }));
    const depth = pre.getTextureNode('depth');
    const beauty = T.pass(scene, camera);
    // The cabin's walls keep most sky light out; this scales it indoors
    const indoor = T.mix(U.interiorAO, T.float(1), U_outside());
    if (aoScale > 0) {
      const pass = ao(depth, pre.getTextureNode(), camera);
      pass.resolutionScale = aoScale;
      pass.useTemporalFiltering = true;
      (pass.radius as N).value = 0.6;
      (pass.samples as N).value = 10;
      this.old.push(pass);
      beauty.contextNode = T.builtinAOContext((pass.getTextureNode() as N).sample(T.screenUV).r.mul(indoor));
    } else beauty.contextNode = T.builtinAOContext(indoor);

    const smooth = traa(beauty.getTextureNode(), depth, pre.getTextureNode('velocity'), camera) as N;
    this.onDepth?.(depth);
    const top = T.pass(this.overlay, camera), over = top.getTextureNode();
    const image = T.Fn(() => {
      const c = smooth.toVar(), from = T.screenUV.sub(0.5), r = from.length().toVar();
      // Cold: sight narrows and the edges lose focus
      const k = SCREEN.cold.mul(T.smoothstep(0.22, 0.7, r)).toVar();
      const tex = smooth.getTextureNode ? smooth.getTextureNode() : smooth;
      const rgb = c.rgb.toVar();
      T.If(k.greaterThan(0.004), () => {
        const blur = T.vec3(0).toVar();
        for (let i = 0; i < 8; i++) {
          const a = i * 2.399, d = 0.004 + 0.0021 * i;
          blur.addAssign(tex.sample(T.screenUV.add(T.vec2(Math.cos(a) * d, Math.sin(a) * d * 1.7).mul(k)), 0).rgb);
        }
        rgb.assign(T.mix(rgb, blur.div(8), k.min(1)));
      });
      const l = rgb.dot(T.vec3(0.2126, 0.7152, 0.0722)).toVar();
      rgb.assign(T.mix(rgb, T.vec3(l), k.mul(0.55)));
      const o = over.toVar();
      rgb.assign(rgb.mul(o.a.oneMinus()).add(o.rgb));
      // Grade: cool shadows, warm highlights
      const t = T.smoothstep(0.02, 0.9, l);
      rgb.mulAssign(T.mix(T.vec3(0.95, 1.0, 1.075), T.vec3(1.035, 1.0, 0.955), t));
      // A little more contrast and colour than the tone curve gives by itself
      rgb.assign(rgb.max(0).div(0.18).pow(1.13).mul(0.18));
      rgb.assign(T.mix(T.vec3(rgb.dot(T.vec3(0.2126, 0.7152, 0.0722))), rgb, 1.12).max(0));
      const grain = T.fract(T.sin(T.screenCoordinate.xy.add(U.time.mul(61).fract().mul(97)).dot(T.vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
      rgb.mulAssign(grain.mul(0.045).add(1));
      rgb.mulAssign(T.smoothstep(0.35, 0.95, r).mul(0.38).oneMinus());
      return T.vec4(rgb.mul(SCREEN.fade.oneMinus()), 1);
    })();
    const glow = bloom(smooth, 0.12, 0.45, 3.2);
    this.old.push(pre, beauty, smooth, top, glow);
    this.post.outputNode = image.add(glow.mul(SCREEN.fade.oneMinus()));
    this.post.needsUpdate = true;
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.auto = 1; this.before = 0; this.pointless = false; this.slow = this.fast = 0;
    const p = PRESETS[q];
    if (this.sun.shadow.mapSize.x !== p.shadow) {
      this.sun.shadow.mapSize.set(p.shadow, p.shadow);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.build(p.ao);
    this.resize();
  }

  get ratio(): number { return Math.min(devicePixelRatio, PRESETS[this.quality].ratio) * this.auto; }

  resize(): void {
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  /** Lowers resolution after a run of slow frames, and restores it slowly. */
  adapt(ms: number): void {
    if (ms > 200) return; // a hidden tab or a pause, not a slow graphics card
    // Judged on the average: just short of 60 fps, frames alternate between one and two screen refreshes
    this.average += (ms - this.average) * 0.05;
    this.slow = this.average > 18 ? this.slow + 1 : Math.max(0, this.slow - 2);
    this.fast = this.average < 17.5 ? this.fast + 1 : 0;
    if (this.slow > 45 && !this.pointless) {
      this.slow = 0;
      if (this.auto > 0.56) {
        if (!this.before) { this.before = this.average; this.from = this.auto; }
        this.auto = Math.max(0.55, this.auto - 0.1); this.resize();
      } else if (this.before && this.average > this.before * 0.9) {
        // The screen or the browser sets the pace, not the graphics card: give the sharpness back
        this.auto = this.from; this.pointless = true; this.resize();
      }
    }
    if (this.fast > 900 && this.auto < 1) { this.auto = Math.min(1, this.auto + 0.05); this.fast = 0; this.before = 0; this.resize(); }
  }

  render(): void { this.post.render(); }
}
