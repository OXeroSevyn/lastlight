# Build a realistic first-person browser game with Three.js r188 on WebGL 2

You are a senior graphics programmer and game designer. Build a complete, playable game that runs in a desktop browser and looks like a modern realistic PC game, not like a tech demo. Work until it is finished, running and checked by looking at it. Make routine decisions yourself.

## 1. The game

**Title:** Last Light Station

**Premise:** You are a lone technician at an abandoned weather station on a forested mountain ridge. A storm is coming. Restart three relay sites and send one transmission before it arrives.

**View:** First person, on foot. No visible human characters: realistic people are the hardest thing to fake, so the story is told through the place, notes and radio messages.

**Length:** One run takes 10 to 12 minutes.

**What the player does**
1. Leaves the cabin and follows a trail to each relay site.
2. Finds the missing part for that site: a fuse, a fuel can or a cable.
3. Carries it back, fits it by hand and starts the relay. Each site needs a different physical action: seat a fuse, pour fuel and pull a starter, or turn a crank to a target frequency.
4. Manages warmth. It falls in wind and rain and recovers near a fire or indoors. Low warmth blurs the edges of the view, slows walking and ends the run at zero.
5. Returns to the cabin and transmits. This is the win.

**How tension rises:** The run starts in low golden sun. Cloud, wind and rain build with each relay restarted, and the last walk back happens in near-darkness with a lantern. The weather is the timer: do not show a countdown.

**World:** One dense area of about 250 x 250 m, containing a cabin, a trail, a stream, a stand of conifers, a rocky ridge and three distinct relay sites. Surround it with distant mountains that cannot be reached. A small finished place is better than a large empty one.

**Controls:** WASD, mouse look, Shift to run, Space to jump, C to crouch, E to interact, F for the lantern, Esc to pause.

## 2. Technology

| Purpose | Use |
|---|---|
| Rendering | `three@0.188.0`, pinned exactly |
| Renderer | `WebGPURenderer` from `three/webgpu` with `forceWebGL: true` |
| Shaders | TSL from `three/tsl` |
| Physics | `@dimforge/rapier3d-compat@0.21.0`, used directly |
| Build | Vite and TypeScript in strict mode |
| Interface | Plain HTML and CSS over the canvas |

**Why this renderer:** in r188 the ambient occlusion, reflection and temporal anti-aliasing effects exist only for `WebGPURenderer`. With `forceWebGL: true` it draws through WebGL 2, so the game runs on WebGL and still gets those effects.

**Rules for r188. Older tutorials and your own memory will be wrong here.**
- Before using any import, confirm the file exists in `node_modules/three`. Read its doc comment for the current signature.
- `GTAOPass`, `SSAOPass`, `SAOPass`, `SSRPass` and `TAARenderPass` were removed. Do not use `EffectComposer`.
- Do not install the `postprocessing` package. Version 6.39.6 declares support only below three 0.188.
- Use `RenderPipeline`, not `PostProcessing`. Use `Timer`, not `Clock`. Use `HDRLoader`, not `RGBELoader`.
- Use `PCFShadowMap`. `PCFSoftShadowMap` only logs a warning and falls back to it.
- `LightProbe` no longer gives any light. For indoor bounce light use `LightProbeGrid`.
- Do not mix families. `SkyMesh`, `WaterMesh` and everything in `tsl/display` belong to this renderer. `Sky`, `Water`, `Reflector` and `CSM` belong to `WebGLRenderer` and will not work.
- Do not use Three's `RapierPhysics` addon. It downloads its engine from a CDN while the game runs.

## 3. Rendering setup

Start from this code. It has been run on r188 with the WebGL 2 backend. Split it into modules, then tune the values by eye.

```js
import * as THREE from 'three/webgpu';
import { pass, mrt, normalView, velocity, screenUV, builtinAOContext } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';

SunLight.registerNode(SunLightNode); // required with this renderer

const renderer = new THREE.WebGPURenderer({ forceWebGL: true, antialias: false }); // TRAA replaces MSAA
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.AgXToneMapping; // the default is no tone mapping
renderer.toneMappingExposure = 0.5;
document.body.appendChild(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 2000);
camera.position.set(6, 1.7, 9);

// Sky, and the ambient light and reflections that come from it
const sunDir = new THREE.Vector3().setFromSphericalCoords(
  1, THREE.MathUtils.degToRad(68), THREE.MathUtils.degToRad(60));
const makeSky = (disc) => {
  const sky = new SkyMesh();
  sky.scale.setScalar(1000);
  sky.sunPosition.value.copy(sunDir);
  sky.showSunDisc.value = disc;
  return sky;
};
scene.add(makeSky(1));
const envScene = new THREE.Scene();
envScene.add(makeSky(0)); // no disc here, or the sun is counted twice
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(envScene, 0, 0.1, 2000).texture;
scene.environmentIntensity = 0.5;

// Sun with built-in cascaded shadows
const sun = new SunLight(0xfff2e3, 4);
sun.position.copy(sunDir); // direction only; this light has no target
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.far = 120; // furthest shadow distance
sun.shadow.normalBias = 0.05;
scene.add(sun);

// Normals, depth and motion first; then occlusion; then the lit image
const pre = pass(scene, camera);
pre.transparent = false;
pre.setMRT(mrt({ output: normalView, velocity }));
const depth = pre.getTextureNode('depth');
const aoPass = ao(depth, pre.getTextureNode(), camera);
aoPass.resolutionScale = 0.5;
aoPass.useTemporalFiltering = true;

const beauty = pass(scene, camera);
beauty.contextNode = builtinAOContext(aoPass.getTextureNode().sample(screenUV).r);
const smooth = traa(beauty.getTextureNode(), depth, pre.getTextureNode('velocity'), camera);

const pipeline = new THREE.RenderPipeline(renderer);
pipeline.outputNode = smooth.add(bloom(smooth, 0.15, 0.4, 4));
// Tone mapping and sRGB conversion are applied automatically at the end.

const timer = new THREE.Timer();
timer.connect(document);
renderer.setAnimationLoop(() => {
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.1);
  // update the game with dt here
  pipeline.render();
});
```

**Add after this works, one at a time.** Look at the result on the WebGL 2 backend after each. Drop any effect that fails, flickers or costs too much:
1. Height fog matched to the horizon colour, thicker in the valley and as the storm builds.
2. A gentle colour grade: slightly cool shadows, slightly warm highlights.
3. Very light film grain and vignette.
4. Light shafts through the trees, built from soft additive cards or fog. Do not use the `godrays` effect with this sun: it accepts only `PointLight` and `DirectionalLight` and throws an error for `SunLight`.
5. `ssr` for the wet cabin floor and puddles only.

No chromatic aberration, no constant depth of field, no heavy bloom.

## 4. Making it look real

Lighting and surface variation matter more than polygon count.

**Scale:** 1 unit is 1 metre. Eye height 1.7 m, doors 2.1 m, steps 0.18 m. Check every prop against these.

**Light**
- One clear main light at any moment: the sun, then the lantern and cabin fire at the end.
- The environment provides the fill. Do not add a `HemisphereLight` or `AmbientLight` on top: in r188 they also add reflections, so surfaces look doubled and washed out.
- As the weather changes, update the sun, sky, fog and exposure together. Rebuild the environment map every few seconds at most, never every frame, and dispose of the old one.
- Set lamp strength with `.power` in lumens. A lantern is roughly 400 to 800. Give flames a small irregular flicker.
- Inside the cabin, lower the outdoor ambient light. Rooms should be darker than outside, with light coming from windows and lamps.

**Materials**
- Every surface has colour, normal, roughness and occlusion maps. No single flat colours within 20 m of the camera.
- Mark colour maps as sRGB. Leave normal, roughness and occlusion maps linear.
- Keep natural colours muted. Real rock, soil and bark are darker and greyer than you expect.
- Hide tiling: mix two scales of the same texture and add slow colour variation across world space.
- Terrain blends grass, soil, rock and gravel by slope, height and a painted trail mask, using height-based blending instead of soft fades.
- Rain makes surfaces wet over time: darker colour, lower roughness, and puddles in hollows.

**Geometry and placement**
- No bare primitives. Bevel every man-made edge so it catches light.
- Nothing merely rests on the ground. Sink rocks and posts slightly, and add dirt, grass or stones at the base.
- Place things for a reason: grass thins on the trail, moss grows on shaded sides, fallen branches lie under trees. Avoid grids and even random scatter.
- Use `InstancedMesh` or `BatchedMesh` for grass, rocks and trees, with varied size, rotation and tint, and `LOD` for trees.
- Wind moves grass, branches and rain together, from one shared wind value. Check that moving plants do not smear under TRAA.

## 5. Assets

The game must be complete and good-looking without any download. Downloads only improve it.

**With internet access:** write `scripts/fetch-assets.mjs` to download from Poly Haven (`https://api.polyhaven.com`) into `public/assets/`. Everything there is CC0. Use one source so the style stays consistent.
- One outdoor HDRI at 1k for reference or lighting, 4 to 6 ground, rock, bark and wood materials at 2k, and 6 to 12 props such as a lantern, barrels, crates, tools and furniture.
- Check each model's `polycount` first. Some have millions of polygons. Prefer under 50,000.
- Use the `nor_gl` normal map, not `nor_dx`. The `arm` map holds occlusion, roughness and metalness in red, green and blue.
- Send a User-Agent that names only the game, with no personal details. Record every asset and licence in `CREDITS.md`.
- Compress models with Meshopt, and textures with KTX2 if the `ktx` tool is installed, otherwise WebP.

**Without internet access:** generate everything in code. For each material, build one height field from several layers of noise, then derive colour, normal, roughness and occlusion from that same field so they agree.

**Always**
- The running game loads files only from its own folder.
- A missing file falls back to its generated version and never crashes the game.
- Do not mix in low-poly or cartoon assets.

## 6. Movement, physics and feel

- Step physics at a fixed 60 Hz with an accumulator, at most 5 steps per frame, and interpolate what is drawn.
- Call `await RAPIER.init()` before anything else in Rapier, and import it dynamically behind the loading screen.
- Use a capsule with Rapier's `KinematicCharacterController`. Capsule arguments are half-height first, then radius. The controller offset must be above zero.
- Walk 1.8 m/s, run 4 m/s, with about 0.15 s to reach full speed. Falling gravity is slightly stronger than rising. Handle slopes and steps without jitter.
- Head movement is subtle, tied to footsteps, and can be turned off.
- The lantern lags slightly behind the camera. Carried parts have weight and are visible in view.
- Every action gets a sound, a small movement and a visible change in the world.

## 7. Sound

- Use the Web Audio API and start it on the first click.
- Layer wind, trees, stream, rain and thunder. Wind strength follows the same value that moves the trees.
- Footsteps change with the surface: gravel, grass, wood, wet ground.
- Use `PositionalAudio` for the stream, fire, relays and creaking wood. Muffle outdoor sound inside the cabin.
- Without recordings, synthesise these from filtered noise. No beeps and no looping music track.

## 8. Interface

- Keep the screen almost empty: a small dot that changes near usable objects, and a short prompt such as "E  Fit fuse".
- Show warmth through breath, frost at the screen edges and sound, with a thin bar only when it is low.
- Teach by doing. The first relay teaches interaction; do not open with an instructions pop-up.
- Title screen: the live scene with a slow camera move, the title, and Start.
- Pause menu: resume, restart, mouse sensitivity, volume, quality, field of view, head movement on or off.
- Choose type and colours that suit an old weather station. No emoji, purple gradients or glowing glass panels.

## 9. Performance

Target 60 fps at 1080p on a mid-range laptop graphics card such as an RTX 3050. The rendering setup above cost about 5 ms per frame there with an almost empty scene, so roughly 10 ms is left for the world and the game.

- Starting limits, to be measured and adjusted: under 500 draw calls, under 2 million triangles, textures 2k or smaller, one shadow-casting sun, and at most one shadow-casting lamp.
- Three quality levels that change pixel ratio, shadow size, occlusion resolution, grass density and view distance.
- Lower the pixel ratio automatically when frames stay slow, and raise it again gradually.
- Create no new objects inside the frame loop. Dispose of everything on restart.
- Compile shaders behind the loading screen so the first look around does not stutter.
- `?debug` shows frame time, draw calls, triangles and pixel ratio.
- First download under 15 MB, total under 40 MB.

## 10. How to work

Keep the game running after every step.
1. Project, renderer and lighting on a plain terrain. Get the light right before anything else.
2. Player movement and collision.
3. One relay site and its surroundings, finished to final quality. This sets the standard for the rest.
4. The remaining world, sites and cabin.
5. Full game loop: parts, warmth, storm, win and lose.
6. Sound, interface and menus.
7. Performance and polish.

**Look at your own work.** Add `?shot=1` to `?shot=8` to place the camera at fixed viewpoints: cabin exterior, cabin interior, trail, stream, each relay, and the ridge in the storm. After steps 3, 4 and 7, take a screenshot of each and answer honestly:
- Would someone take this for a commercial game at a glance? If not, what gives it away?
- Is there one clear light source, with detail in both shadows and highlights?
- Do objects sit in the ground, or float?
- Is any surface flat, plastic, visibly tiled or the wrong size?
- Do the horizon, fog and sky blend together?
- Is anything smearing, flickering or popping?

Fix the three worst problems, take the screenshots again, and repeat at least three times.

**If you cannot take screenshots, say so.** Do not claim the visuals were checked.

## 11. Finished means

- [ ] `npm install`, `npm run dev` and `npm run build` all work, and the built version runs from a subfolder.
- [ ] The game can be won and lost, and restarted several times without slowing down.
- [ ] There are no console errors or warnings, and no requests to other sites while playing.
- [ ] Window resizing, switching tabs, losing mouse capture and losing the graphics context are handled.
- [ ] A browser without WebGL 2 shows a clear message.
- [ ] The frame time was measured, and the figure and hardware are reported.
- [ ] `README.md` covers running, controls and structure. `CREDITS.md` lists all assets.

At the end, report what works, what you measured, and anything unfinished or untested. Do not describe planned features as done.
