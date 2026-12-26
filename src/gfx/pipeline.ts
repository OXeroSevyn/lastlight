import * as THREE from 'three/webgpu';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { T, type N } from './tsl';
import { U } from './world-uniforms';
import { U_outside } from './materials';
import { inked, LOOK } from './cel';
import type { SunLight } from 'three/addons/lights/SunLight.js';

export type Quality = 'low' | 'medium' | 'high';
/** `output` caps the finished picture and `scene` the 3D drawing behind it, both in pixels per CSS pixel. */
export const PRESETS: Record<Quality, { output: number; scene: number; shadow: number; ao: number; density: number }> = {
  low: { output: 1, scene: 0.62, shadow: 1024, ao: 0, density: 0.35 },
  medium: { output: 1.25, scene: 0.9, shadow: 1536, ao: 0.5, density: 0.6 },
  high: { output: 1.5, scene: 1.2, shadow: 2048, ao: 0.5, density: 0.85 },
};
const LOWEST = 0.62;

/** Screen-wide effects driven by the game. */
export const SCREEN = { water:T.uniform(0), sun:T.uniform(new THREE.Vector3()), focus: T.uniform(0), cold: T.uniform(0), fade: T.uniform(0) };
/** 0 leaves the picture alone, 1 is the strongest sharpening that makes no halos. */
export const SHARPEN = T.uniform(0.28);

export async function createRenderer(canvas: HTMLCanvasElement): Promise<THREE.WebGPURenderer> {
  const renderer = new THREE.WebGPURenderer({ canvas, forceWebGL: true, antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = LOOK.cel ? THREE.NeutralToneMapping : THREE.AgXToneMapping; // AgX would wash out flat colours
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
  /** Frames to wait before lowering the resolution again, after it turned out not to help. */
  private wait = 0;
  private patience = 3600;
  private old: { dispose(): void }[] = [];
  private scaled: { setResolutionScale(s: number): unknown; setSize(w: number, h: number): void }[] = [];
  private occlusion: { resolutionScale: number } | null = null;
  constructor(readonly renderer: THREE.WebGPURenderer, private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera, private readonly sun: InstanceType<typeof SunLight>) {
    this.post = new THREE.RenderPipeline(renderer);
  }

  private build(aoScale: number): void {
    if (LOOK.cel) aoScale = 0; // soft corner shading has no place among flat colours
    if (this.built === aoScale) return;
    this.built = aoScale;
    for (const o of this.old) o.dispose();
    this.old = [];
    this.occlusion = null;
    const { scene, camera } = this;
    // Normals and depth first; then occlusion; then the lit image
    const pre = T.pass(scene, camera);
    pre.transparent = false;
    pre.setLayers(new THREE.Layers());
    camera.layers.enable(1);
    pre.setMRT(T.mrt({ output: T.normalView }));
    const depth = pre.getTextureNode('depth');
    // The lit pass starts from the depth found above, so hidden surfaces are never lit. Only grass and small plants still have to be sorted
    const beauty = T.pass(scene, camera, { depthTexture: pre.renderTarget.depthTexture, autoClearDepth: false });
    this.nudge(pre);
    // The cabin's walls keep most sky light out; this scales it indoors
    const indoor = T.mix(U.interiorAO, T.float(1), U_outside());
    if (aoScale > 0) {
      const pass = ao(depth, pre.getTextureNode(), camera);
      this.occlusion = pass as unknown as { resolutionScale: number };
      pass.useTemporalFiltering = false;
      (pass.radius as N).value = 0.6;
      (pass.samples as N).value = 10;
      this.old.push(pass);
      beauty.contextNode = T.builtinAOContext((pass.getTextureNode() as N).sample(T.screenUV).r.mul(indoor));
    } else beauty.contextNode = T.builtinAOContext(indoor);

    this.scaled = [pre, beauty] as never;
    let lit: N = beauty.getTextureNode();
    if (LOOK.cel) {
      // Antialias the outlines with the scene.
      const targets = T.mrt({ output: T.output, plants: T.vec4(0, 0, 0, T.output.a) });
      targets.setBlendMode('plants', new THREE.BlendMode(THREE.MaterialBlending)); // glass and flames must not wipe out what is behind them
      beauty.setMRT(targets);
      lit = T.rtt(inked(lit, beauty.getTextureNode('plants'), depth, pre.getTextureNode(), camera.near, camera.far));
      this.scaled.push(lit);
      this.old.push(lit);
    }
    // Spatial AA keeps moving silhouettes and hard camera cuts independent of history.
    const smooth = T.rtt(fxaa(lit)) as N;
    this.onDepth?.(depth);
    const top = T.pass(this.overlay, camera), over = top.getTextureNode();
    const image = T.Fn(() => {
      const from = T.screenUV.sub(0.5), r = from.length().toVar();
      // Cold: sight narrows and the edges lose focus
      const k = SCREEN.cold.mul(T.smoothstep(0.22, 0.7, r)).toVar();
      const tex = smooth.getTextureNode ? smooth.getTextureNode() : smooth;
      // Gentle contrast-adaptive sharpening after spatial filtering.
      const px = T.vec2(1).div(T.vec2(tex.size()));
      const tap = (x: number, y: number): N => {
        const s = tex.sample(T.screenUV.add(px.mul(T.vec2(x, y)))).rgb.max(0).toVar();
        return s.div(T.max(s.r, T.max(s.g, s.b)).add(1)).toVar();
      };
      const e = tap(0, 0), n = tap(0, -1), w = tap(-1, 0), x = tap(1, 0), s = tap(0, 1);
      const lo = T.min(T.min(n, w), T.min(x, s)).toVar(), hi = T.max(T.max(n, w), T.max(x, s)).toVar();
      const down = T.min(lo, e).div(hi.mul(4).max(1e-5)), up = T.max(hi, e).oneMinus().div(lo.mul(4).sub(4).min(-1e-5));
      const lobes = T.max(down.negate(), up).toVar();
      const lobe = T.max(-0.1875, T.max(lobes.r, T.max(lobes.g, lobes.b)).min(0)).mul(SHARPEN).toVar();
      const crisp = n.add(w).add(x).add(s).mul(lobe).add(e).div(lobe.mul(4).add(1)).clamp(0, 0.995).toVar();
      const rgb = crisp.div(T.max(crisp.r, T.max(crisp.g, crisp.b)).oneMinus()).toVar();
      // Focus falloff behind the subject only. Reject taps from the silhouette.
      if (!LOOK.cel) T.If(SCREEN.focus.greaterThan(0), () => {
        const farMask = (uv:N) => {
          const distance = T.perspectiveDepthToViewZ(depth.sample(uv).x, camera.near, camera.far).negate();
          return T.smoothstep(SCREEN.focus, SCREEN.focus.mul(1.8), distance);
        };
        const coc = farMask(T.screenUV).toVar();
        T.If(coc.greaterThan(.02), () => {
          const sum = T.vec3(rgb).toVar(), weight = T.float(1).toVar();
          const radius = px.mul(T.float(tex.size().y).mul(.0048)).mul(coc).toVar();
          for (let i=0;i<12;i++) {
            const uv = T.screenUV.add(T.vogelDiskSample(i,12,T.float(0)).mul(radius)).toVar();
            const a = farMask(uv).toVar();
            sum.addAssign(tex.sample(uv,0).rgb.mul(a));
            weight.addAssign(a);
          }
          rgb.assign(T.mix(rgb,sum.div(weight),coc));
        });
      });
      T.If(k.greaterThan(0.004), () => {
        const blur = T.vec3(0).toVar();
        for (let i = 0; i < 8; i++) {
          const a = i * 2.399, d = 0.004 + 0.0021 * i;
          blur.addAssign(tex.sample(T.screenUV.add(T.vec2(Math.cos(a) * d, Math.sin(a) * d * 1.7).mul(k)), 0).rgb);
        }
        rgb.assign(T.mix(rgb, blur.div(8), k.min(1)));
      });
      // Integrate sky visibility along the projected sun ray. Foreground depth
      // shortens the illuminated air column and masks out nearby silhouettes.
      if(!LOOK.cel) T.If(SCREEN.sun.z.greaterThan(.01),()=>{
        const toSun=SCREEN.sun.xy.sub(T.screenUV).toVar();
        const scatter=T.float(0).toVar();
        const jitter=T.interleavedGradientNoise(T.screenCoordinate.xy);
        for(let i=0;i<14;i++){
          const uv=T.screenUV.add(toSun.mul(jitter.add(i).mul(.032))).toVar();
          const sky=T.smoothstep(.99985,1,depth.sample(uv).x);
          scatter.addAssign(sky.mul(1-i/18));
        }
        const range=T.perspectiveDepthToViewZ(depth.sample(T.screenUV).x,camera.near,camera.far).negate();
        const air=T.smoothstep(1,24,range).mul(T.smoothstep(.12,.95,toSun.length()).oneMinus());
        rgb.addAssign(U.sunColor.mul(scatter).mul(.0027).mul(air).mul(SCREEN.sun.z));
      });
      T.If(SCREEN.water.greaterThan(0),()=>{
        const metres=T.perspectiveDepthToViewZ(depth.sample(T.screenUV).x,camera.near,camera.far).negate();
        const fog=T.exp(metres.mul(-.185));
        const water=T.vec3(.009,.107,.127).mul(U.skyDim.add(.12)).mul(T.screenUV.y.mul(-.65).add(1.22));
        rgb.assign(T.mix(water,rgb.mul(T.vec3(.29,.74,.83)),fog));
      });
      const l = rgb.dot(T.vec3(0.2126, 0.7152, 0.0722)).toVar();
      rgb.assign(T.mix(rgb, T.vec3(l), k.mul(0.55)));
      const o = over.toVar();
      rgb.assign(rgb.mul(o.a.oneMinus()).add(o.rgb));
      // Grade: cool shadows, warm highlights
      const t = T.smoothstep(0.02, 0.9, l);
      if (LOOK.cel) rgb.mulAssign(T.mix(T.vec3(0.97, 1.0, 1.05), T.vec3(1.02, 1.0, 0.97), t));
      else rgb.mulAssign(T.mix(T.vec3(0.95, 1.0, 1.075), T.vec3(1.035, 1.0, 0.955), t));
      // A little more contrast and colour than the tone curve gives by itself
      rgb.assign(rgb.max(0).div(0.18).pow(1.075).mul(0.18));
      rgb.assign(T.mix(T.vec3(rgb.dot(T.vec3(0.2126, 0.7152, 0.0722))), rgb, 1.045).max(0));
      if (LOOK.cel) {
        // Close to a lamp, colours hold their hue instead of bleaching to pink. Flames still burn white.
        const peak = T.max(rgb.r, rgb.g, rgb.b).mul(T.toneMappingExposure).max(1e-4).toVar(), above = peak.sub(0.7).max(0);
        rgb.mulAssign(T.mix(T.min(peak, above.mul(0.3).div(above.add(0.3)).add(0.7)).div(peak), 1, T.smoothstep(24, 60, peak)));
      } else {
        const grain = T.fract(T.sin(T.screenCoordinate.xy.add(U.time.mul(61).fract().mul(97)).dot(T.vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
        rgb.mulAssign(grain.mul(0.021).add(1));
      }
      rgb.mulAssign(T.smoothstep(0.35, 0.95, r).mul(LOOK.cel ? 0.14 : 0.30).oneMinus());
      return T.vec4(rgb.mul(SCREEN.fade.oneMinus()), 1);
    })();
    const glow = bloom(smooth, 0.14, 0.58, 2.7);
    this.old.push(pre, beauty, smooth, top, glow);
    this.post.outputNode = image.add(glow.mul(SCREEN.fade.oneMinus()));
    this.post.needsUpdate = true;
  }

  /** Sets the first pass a hair further back, so that rounding never makes a surface hide itself in the second. */
  private nudge(pass: { updateBefore(f: unknown): void }): void {
    const gl = (this.renderer.backend as unknown as { gl: WebGL2RenderingContext }).gl, draw = pass.updateBefore.bind(pass);
    pass.updateBefore = (f) => {
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(0.5, 4);
      draw(f);
      gl.polygonOffset(0, 0); gl.disable(gl.POLYGON_OFFSET_FILL);
    };
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.auto = 1; this.before = 0; this.wait = 0; this.patience = 3600; this.slow = this.fast = 0;
    const p = PRESETS[q];
    if (this.sun.shadow.mapSize.x !== p.shadow) {
      this.sun.shadow.mapSize.set(p.shadow, p.shadow);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.build(p.ao);
    this.resize();
  }

  /** Pixels per CSS pixel in the finished picture. Never lowered during play: stretching the picture is what blurs it. */
  get ratio(): number { return Math.min(devicePixelRatio, PRESETS[this.quality].output); }
  /** Size of the 3D drawing, as a share of the finished picture. */
  get scale(): number { return Math.min(1, PRESETS[this.quality].scene / this.ratio) * this.auto; }

  private rescale(): void {
    const s = this.scale;
    // Both at once: they share one depth buffer, which a later resize would throw away half way through a frame
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    for (const p of this.scaled) { p.setResolutionScale(s); p.setSize(size.x, size.y); }
    if (this.occlusion) this.occlusion.resolutionScale = PRESETS[this.quality].ao * s;
    U.mip.value = Math.log2(s) - 0.1;
  }

  resize(): void {
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.rescale();
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }

  /** Draws the 3D scene smaller after a run of slow frames, and restores it slowly. */
  adapt(ms: number): void {
    if (ms > 200) return; // a hidden tab or a pause, not a slow graphics card
    // Judged on the average: just short of 60 fps, frames alternate between one and two screen refreshes
    this.average += (ms - this.average) * 0.05;
    this.slow = this.average > 18 ? this.slow + 1 : Math.max(0, this.slow - 2);
    this.fast = this.average < 17.5 ? this.fast + 1 : 0;
    if (this.wait > 0) this.wait--;
    if (this.slow > 45 && !this.wait) {
      this.slow = 0;
      if (this.auto > LOWEST + 0.01) {
        if (!this.before) { this.before = this.average; this.from = this.auto; }
        this.auto = Math.max(LOWEST, this.auto - 0.1); this.rescale();
      } else if (this.before && this.average > this.before * 0.9) {
        // Something other than the graphics card sets the pace: give the sharpness back. It may only be a busy
        // moment on the computer, so this is tried again later, less often each time
        this.auto = this.from; this.before = 0; this.wait = this.patience; this.patience *= 2; this.rescale();
      }
    }
    if (this.fast > 900 && this.auto < 1) { this.auto = Math.min(1, this.auto + 0.05); this.fast = 0; this.before = 0; this.rescale(); }
  }

  private inv=new THREE.Quaternion();
  render(): void {
    const dir=SCREEN.sun.value as THREE.Vector3;
    dir.copy(U.sunDir.value).applyQuaternion(this.inv.copy(this.camera.quaternion).invert());
    const fade=THREE.MathUtils.smoothstep(-dir.z,.52,.91);
    if(fade>0)dir.applyMatrix4(this.camera.projectionMatrix);
    dir.set(dir.x*.5+.5,.5-dir.y*.5,this.quality==='low'||SCREEN.water.value?0:fade);
    this.post.render();
  }
}
