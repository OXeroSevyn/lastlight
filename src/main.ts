import { buildChapter } from './world/chapter';
import { buildCity } from './world/city';
import { Story } from './game/story';
import { buildTimberYard } from './world/timber-yard';
import * as THREE from 'three/webgpu';
import { Sound } from './audio/audio';
import { Game, type World } from './game/game';
import { Prologue } from './game/prologue';
import { Physics } from './game/physics';
import { Input, Player } from './game/player';
import { loadAll } from './gfx/assets';
import { Atmosphere } from './gfx/atmosphere';
import { LOOK, useCelLight, type Look } from './gfx/cel';
import { createRenderer, Pipeline, PRESETS, SCREEN } from './gfx/pipeline';
import { U } from './gfx/world-uniforms';
import { loadSettings, UI } from './ui/ui';
import { Builder } from './world/builder';
import { buildCabin } from './world/cabin';
import * as layout from './world/layout';
import { Detail } from './world/detail';
import { buildSites } from './world/sites';
import { buildTerrain, setShade } from './world/terrain';
import { Vegetation } from './world/vegetation';
import { buildLake, buildPier } from './world/lake';
import { buildStream } from './world/water';
import { BREATH, buildBreath, buildRain } from './world/weather';

/** Fixed cameras for comparing pictures: x, z, eye height, yaw and pitch in degrees, storm, lantern. */
const SHOTS: [number, number, number, number, number, number, boolean?][] = [
  [10, 14.5, 1.6, 40, 2, 0], [-2, 3.6, 2.0, 122, 0, 0], [0.6, 1.4, 1.98, 62, -6, 0], [-30, 4, 1.7, 75, -6, 0.1],
  [67.5, 41, 1.7, 22, 12, 0.36], [-72, -27, 1.7, 48, 8, 0.62], [73, -74, 1.7, -48, 6, 0.8, true], [6, 12, 1.7, 28, 1, 1, true],
];

const query = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>('canvas')!, root = document.querySelector<HTMLElement>('#ui')!;
const settings = loadSettings(), sound = new Sound();
// `?look=cel` or `?look=realistic` in the address wins over the saved choice
const asked = query.get('look'), look: Look = asked === 'cel' || asked === 'realistic' ? asked : settings.look;
LOOK.cel = look === 'cel';
if (LOOK.cel) useCelLight();
sound.setVolume(settings.volume);
let game: Game | null = null, pipe: Pipeline | null = null, input: Input | null = null, camera: THREE.PerspectiveCamera | null = null;

function applySettings(): void {
  sound.setVolume(settings.volume);
  if (camera) {
    // The slider uses the familiar 4:3 horizontal angle
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(settings.fov / 2)) * 0.75));
    camera.updateProjectionMatrix();
  }
  if (pipe && pipe.quality !== settings.quality) pipe.setQuality(settings.quality);
}

const play = () => { if (!input || !game) return; input.active = true; input.pressed.clear(); ui.show('play'); input.lock(); sound.resume(); };
const pause = () => {
  if (!game || game.mode !== 'play') return;
  game.checkpoint(true); game.ranger.pause(true); game.mode = 'pause'; input!.active = false; input!.release(); sound.suspend(); ui.show('pause');
};
let intro: Prologue | null = null;
function startIntro():void {
  if (!game || !input) return;
  void sound.start();
  input.active = false;
  input.release();
  game.reset();
  game.mode = 'intro';
  game.weather(.29);
  game.hands.lantern = true;
  intro = new Prologue();
  ui.storyFade(1,0);
  ui.show('intro');
}
function enterCabin():void {
  if (game?.story.skip()) return;
  if (!intro || !game || !input) return;
  const arrived=intro.shot===5;
  intro = null;
  SCREEN.focus.value = 0;
  input.dx = input.dy = 0;
  applySettings();
  game.begin();
  if(arrived)SCREEN.fade.value=0;
  play();
}
addEventListener('keydown',e=>{
  if ((intro || game?.story?.cut) && !e.repeat && (e.code==='Escape' || e.code==='Space')) {
    e.preventDefault();
    enterCabin();
  }
});
const ui = new UI(root, settings, look, {
  start: startIntro, skip: enterCabin,
  continueRun: () => { if(game) { void sound.start(); game.restore(); play(); } },
  resume: () => { if (game) {game.mode = 'play';game.ranger.pause(false);} play(); },
  retry: () => { if(game) { void sound.start(); game.restore(); play(); } },
  restart: () => { void sound.start(); game?.begin(); play(); },
  title: () => { if (!game) return; game.reset(); game.mode = 'title'; game.weather(.47); input!.active = false; sound.resume(); ui.show('title'); },
  change: (s) => { Object.assign(settings, s); applySettings(); },
  // From here on the choice counts, not the address, however the page is loaded again
  look: (chosen) => {
    const url = new URL(location.href);
    url.searchParams.delete('look');
    if (loadSettings().look !== chosen) url.searchParams.set('look', chosen); // the browser would not save it
    history.replaceState(history.state, '', url);
  },
});

async function boot(): Promise<void> {
  ui.show('loading');
  if (!document.createElement('canvas').getContext('webgl2')) { ui.show('unsupported'); return; }
  const breathe = () => new Promise((r) => setTimeout(r, 0));
  const renderer = await createRenderer(canvas);
  const physicsReady = Physics.create();
  await loadAll((n, total) => ui.loading((n / total) * 0.55, 'Unpacking the station'));
  const scene = new THREE.Scene(), cam = (camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.08, 4200));
  scene.add(cam);
  ui.loading(0.58, 'Reading the sky'); await breathe();
  const atmosphere = await Atmosphere.create(renderer, scene);
  ui.loading(0.62, 'Growing the forest'); await breathe();
  const vegetation = new Vegetation();
  vegetation.build(renderer);
  ui.loading(0.74, 'Laying the trails'); await breathe();
  setShade(vegetation.shade);
  const ground = buildTerrain();
  // After everything that stands on it: most of the ground is hidden by plants
  ground.traverse((o) => { o.renderOrder = 3; });
  scene.add(ground, vegetation.group, buildStream());
  ui.loading(0.82, 'Raising the masts'); await breathe();
  const b = new Builder(), cabin = buildCabin(b), sites = buildSites(b, cabin.stove);
  buildTimberYard(b);
  buildPier(b);
  const lake=buildLake(scene);
  const chapter = buildChapter(b, cabin.floor, vegetation.trees);
  scene.add(b.build(), cabin.group, sites.group, chapter.group);
  // The street stands far beyond the valley and is only shown when the story gets there
  const town = new Builder(), city = buildCity(town);
  city.group.add(town.build()); scene.add(city.group);
  city.doorBody += b.bodies.length;
  const indoors = (p: THREE.Vector3) => Math.abs(p.x) < 3 && Math.abs(p.z) < 2.45;
  const moving = [cabin.door, ...cabin.lampParts, sites.lid, sites.fuse, sites.can, sites.coil, sites.fire.flame, sites.stoveFlame, sites.A.lever, sites.A.fuse, sites.B.starter, sites.B.body, sites.C.crank, sites.C.needle, sites.C.cable];
  const beacons: THREE.Object3D[] = [];
  sites.group.traverse((o) => { const m = (o as THREE.Mesh).material; if (m === sites.A.lamp || m === sites.B.lamp || m === sites.C.lamp) beacons.push(o); });
  const detail = new Detail().add(cabin.group, (p) => (indoors(p) ? 26 : 60), moving).add(sites.group, () => 60, [...moving, ...beacons]);
  const physics = await physicsReady;
  physics.addBoxes(b.bodies); physics.addBoxes(town.bodies); cabin.windows.forEach((k, i) => physics.pane(k.body, i)); physics.addTrees(vegetation.trees); physics.addRocks(vegetation.rocks); physics.setDoor(cabin.doorBody);
  const player = new Player(physics, cam, { y: cabin.floor, hx: 3.2, z0: -2.7, z1: 4.8 });
  input = new Input(canvas, pause);
  input.onStuck = () => ui.caption(null, 'Click the picture to look around.', 4, true);
  const p = (pipe = new Pipeline(renderer, scene, cam, atmosphere.sun));
  p.onDepth = (depth) => {
    p.overlay.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    p.overlay.clear();
    p.overlay.add(buildRain({ x: 3.7, z0: -3.3, z1: 5.2, y: cabin.floor + 4.7 }, { depth, near: cam.near, far: cam.far }), buildBreath());
  };
  U.interiorAO.value = 0.42;
  const world: World = { camera: cam, scene, atmosphere, cabin, sites, physics, player, input, sound, ui, settings, calm: matchMedia('(prefers-reduced-motion: reduce)').matches };
  const g = (game = new Game(world));
  const story = new Story(world, g, vegetation.trees, chapter, city);
  await Promise.all([g.hands.actor.load(scene),g.ranger.load(),story.load()]);
  g.attach(story);
  story.onRide = (on) => { if (on) { input!.active = false; input!.release(); } else { input!.dx = input!.dy = 0; play(); } };
  player.traversal=g.hands.actor.traversal;
  p.setQuality(settings.quality);
  vegetation.density = PRESETS[settings.quality].density;
  applySettings();

  let lastShot = -1, drawn = 0, quality = settings.quality;
  const draw = (dt: number, force = false) => {
    if (quality !== settings.quality) { quality = settings.quality; vegetation.density = PRESETS[quality].density; force = true; }
    const fov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect);
    vegetation.update(cam.position.x, cam.position.z, cam.rotation.y, fov, force);
    // Refresh all props on the first frame after a cut.
    const shotIndex = intro?.shot ?? -1;
    detail.update(cam.position, force || lastShot !== shotIndex);
    lastShot = shotIndex;
    // Keep the moving character and cast shadow in sync.
    atmosphere.sun.shadow.autoUpdate = false;
    atmosphere.sun.shadow.needsUpdate = force || (atmosphere.sun.intensity > 0.01 && (!!intro || player.speed > .1 || (drawn & 1) === 0));
    drawn++;
    lake.update(cam,quality,player.feet);
    p.render();
    void dt;
  };

  // Draw every kind of scene once, so nothing has to be compiled during play
  ui.loading(0.9, 'Warming the valves'); await breathe();
  g.update(0.016); g.weather(1); g.hands.lantern = true; g.update(0.5); draw(0.016, true); await breathe();
  g.weather(0); g.hands.lantern = false; g.update(3); g.update(0.1); draw(0.016, true); await breathe();
  g.reset();
  // Then everything at once, near or far, hidden or not, so that arriving somewhere new never stutters
  ui.loading(0.96, 'Checking the relays'); await breathe();
  const kept: [THREE.Object3D, boolean, boolean, number][] = [];
  scene.traverse((o) => {
    if ((o as THREE.Light).isLight) return;
    kept.push([o, o.visible, o.frustumCulled, o.layers.mask]);
    o.visible = true; o.frustumCulled = false;
    if (!o.layers.mask) o.layers.mask = 1;
  });
  atmosphere.sun.shadow.needsUpdate = true;
  p.render();
  for (const [o, visible, culled, mask] of kept) { o.visible = visible; o.frustumCulled = culled; o.layers.mask = mask; }
  await breathe();

  const shot = Number(query.get('shot'));
  const frozen = shot >= 1 && shot <= SHOTS.length;
  const pose = (n: number) => {
    const [x, z, up, yaw, pitch, storm, lamp] = SHOTS[n - 1];
    g.mode = 'title'; g.weather(storm);
    const indoors = Math.abs(x) < 3 && Math.abs(z) < 4.7, base = indoors ? cabin.floor - 0.36 : layout.height(x, z);
    cam.position.set(x, base + up, z); cam.rotation.set(THREE.MathUtils.degToRad(pitch), THREE.MathUtils.degToRad(yaw), 0, 'YXZ');
    g.hands.lantern = !!lamp;
    g.still = true;
  };
  const preview = query.get('view');
  if (preview === 'intro') startIntro();
  else if (preview === 'face' || preview === 'shoulder' || preview === 'hand' || preview === 'first') {
    g.preview=true;
    g.mode = 'play';
    player.place(10, layout.height(10,14.5)+.04,14.5,.68);
    player.pitch = -.12;
    if (preview === 'face') player.yaw += Math.PI;
    const item = query.get('item');
    if (item === 'can' || item === 'coil' || item === 'fuse') g.take(item,true);
    player.shoulder = preview !== 'first';
    g.hands.lantern = true;
    g.weather(.32);
    input.active = true;
    ui.show('play');
  } else if (frozen) { pose(shot); g.update(3); g.update(1); draw(0.016, true); ui.show('play'); } else { g.mode = 'title'; g.weather(.47); ui.show('title'); }
  document.body.classList.add('ready');

  const debug = query.has('debug'), gl = (renderer.backend as unknown as { gl: WebGL2RenderingContext }).gl;
  const timer = new THREE.Timer();
  timer.connect(document);
  let average = 16, last = performance.now(), shown = 0;
  const simulate = (dt:number) => {
    if (intro && intro.update(dt,world)) enterCabin();
    g.update(dt);
  };
  const frame = () => {
    const now = performance.now(), ms = now - last;
    // Nothing moves behind the pause menu, so a few pictures a second are enough to show a changed setting
    if (g.mode === 'pause' && ms < 120) return;
    timer.update();
    const dt = Math.min(timer.getDelta(), 0.1);
    last = now;
    simulate(dt);
    if (preview === 'hand' && player.third) {
      cam.rotation.set(0, player.yaw, 0, 'YXZ');
      cam.position.copy(player.feet);
      cam.translateX(.30);
      cam.translateY(.83);
      cam.translateZ(.55);
    }
    // Leave the frozen backdrop in place while the player reads or tunes.
    if (!g.reading || g.mode==='pause' || quality!==settings.quality) draw(dt);
    if (!g.reading && (g.mode === 'play' || g.mode === 'title')) p.adapt(ms);
    average += (ms - average) * 0.05;
    if (debug && now - shown > 250) {
      shown = now;
      const i = renderer.info.render;
      ui.debug(`${average.toFixed(1)} ms  ${Math.round(1000 / average)} fps\n${i.drawCalls} draws  ${(i.triangles / 1e6).toFixed(2)}M triangles  scene ${Math.round(p.scale * 100)}%\n${g.mode}  storm ${atmosphere.storm.toFixed(2)}  warmth ${(g.warmth * 100).toFixed(0)}\n${cam.position.x.toFixed(1)}, ${cam.position.z.toFixed(1)}`);
    }
  };
  renderer.setAnimationLoop(frame);

  addEventListener('resize', () => p.resize());
  addEventListener('pagehide',()=>g.checkpoint(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (g.mode === 'play') pause(); else sound.suspend(); } else if (g.mode !== 'pause') sound.resume(); });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    renderer.setAnimationLoop(null);
    pause();
    ui.loading(1, 'The graphics card was reset. Reload the page to continue.'); ui.show('loading');
  });

  // Test hooks, only present with ?debug
  if (debug) {
    const nodeFrame = (renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes.nodeFrame, px = new Uint8Array(4);
    const run = (n: number, dt = 1 / 60) => { for (let i = 0; i < n; i++) { nodeFrame.update(); simulate(dt); draw(dt); if (i % 4 === 3 || i === n - 1) { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } } };
    Object.assign(window, { G: { THREE, scene, lake, camera: cam, atmosphere, vegetation, renderer, pipe: p, game: g, player, physics, input, cabin, sites, story, U, BREATH, SCREEN, ui, sound, pose, simulate, run, draw, layout, height: layout.height,
      stop: () => renderer.setAnimationLoop(null), go: () => renderer.setAnimationLoop(frame),
      bench: (n = 40) => { renderer.setAnimationLoop(null); run(8); const t = performance.now(); run(n); const ms = (performance.now() - t) / n; renderer.setAnimationLoop(frame); return +ms.toFixed(2); } } });
  }
}

boot().catch((e: unknown) => { console.error(e); ui.loading(1, `The station did not start: ${e instanceof Error ? e.message : String(e)}`); ui.show('loading'); });
