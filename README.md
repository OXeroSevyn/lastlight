# Last Light Station

A first-person browser game made with three.js and WebGL 2. You are the only technician at a mountain radio
station. Three relays are down and a storm is due by nightfall. Get them running, then send one message to the
valley from the station radio before the cold gets to you.

A scripted player that knows the way and runs all the time needs about 5 minutes; a first run at a walk should take
roughly twice that. There is no timer: the storm grows with each relay you restart.

## Play

```
npm install
npm run dev
```

Open http://localhost:5210. You need a browser with WebGL 2.

| Key | Action |
|---|---|
| W A S D, mouse | Move, look |
| Shift, Space, C | Run, jump, crouch |
| E | Use (some actions need the key held) |
| F | Lantern |
| Esc | Pause |

If the browser will not capture the mouse, hold a mouse button and drag to look.

**Stuck?** The note on the cabin table says what each relay needs. "Call valley control" at the radio tells you
the next step. The stove, the camp fire and the two flasks bring your warmth back.

## Build

`npm run build` writes `dist/`. It uses relative paths, so it can be served from any folder, but it has to be
served over HTTP; opening `index.html` from disk does not work. The game makes no requests to other sites.

`npm run assets` downloads the source assets again from Poly Haven and shrinks them into `public/assets/`.
You only need it to change them. Every asset has a generated stand-in, so a missing file never stops the game.

## Web address options

| Option | Effect |
|---|---|
| `?debug` | Shows frame time, draw calls, resolution, storm and warmth, and exposes `G` in the console |
| `?shot=1` … `?shot=8` | Fixed cameras, for comparing pictures between changes |
| `?offline` | Acts as if no asset could be loaded |

## How it is put together

| Folder | Contents |
|---|---|
| `src/gfx` | Renderer and passes, sky, fog and light, materials, asset loading |
| `src/world` | Land, forest, stream, cabin, relays, rain |
| `src/game` | Rules, player, physics, carried things |
| `src/audio` | All sound, made in code |
| `src/ui` | Menus, prompts, radio captions, frost |

One number, `storm` (0 to 1), drives the sky, light, fog, wind, rain, wetness and sound. `LOOKS` in
`src/gfx/atmosphere.ts` holds its five stages.

The picture goes through a depth and motion pass, ambient occlusion, the lit scene, temporal anti-aliasing, then
bloom and colour grading. Rain and breath are drawn last, so the anti-aliasing does not smear them.

## Performance

Measured on 22 December 2026 in the Claude desktop app's built-in browser, at 1920 x 1080 on an RTX 3050 Laptop GPU
with an i5-12450H:

| Quality | Time per frame at full resolution |
|---|---|
| High | 16 to 23 ms, depending on the view |
| Medium | 16 to 21 ms |
| Low | 12 to 15 ms |

60 frames a second needs 16.7 ms, so High and Medium do not hold it at full resolution on that card. The game lowers its
resolution by itself when frames are slow (down to 55 %) and raises it again later. At 70 % resolution High took
12 to 17 ms. A typical view takes about 280 draw calls and 2.8 million triangles, counting shadows and the depth pass.

Three things cost the most: trees and grass, the blended ground, and sun shadows. To make it faster, start with
`PRESETS` in `src/gfx/pipeline.ts`.

The first download is about 14 MB with gzip and 17 MB without.

Asset credits are in [CREDITS.md](CREDITS.md).
