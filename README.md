# Last Light Station

A first-person browser game made with three.js and WebGL 2. You are the only technician at a mountain radio
station. Your sister Mira vanished three nights ago, and at 05:12 she called. Get the three relays running, find out
where she called from, and hold the station against the men who came for her.

This is Chapter One, "Two whistles": the relays, the siege, the old north shaft, and the road down to Siliguri. The
script is in `story/chapter-1-two-whistles.md`. The game saves at each step, and a death goes back to the last save.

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
| V | Switch first-person / over-the-shoulder view |
| F | Lantern |
| Left mouse, right mouse | Fire, aim (once Dev gives you the rifle) |
| R | Reload with the rifle out, radio otherwise |
| 4 | Take out or put away the rifle |
| Esc | Pause |

If the browser will not capture the mouse, hold a mouse button and drag to look.

**Look.** Settings has two looks: Realistic, and Cel shaded with flat colours and ink lines. Changing it reloads the page,
so change it from the title screen: a reload ends the current run.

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
| `?look=cel`, `?look=realistic` | Starts in that look, whatever the settings say |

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

The picture goes through a depth and motion pass, ambient occlusion, the lit scene, temporal upscaling (TAAU), then
bloom, sharpening and colour grading. The lit scene reuses the depth of the first pass, so hidden surfaces are never lit.
The finished picture is always full size; only the 3D scene is drawn smaller when needed. Rain and breath are drawn last,
so the upscaling does not smear them.

The cel shaded look is made of the same scene. `src/gfx/cel.ts` holds its stepped light, colours, sky and ink lines, and each
material asks `LOOK.cel` once, when it is built, which of the two it should be. In that look there is no ambient occlusion;
a pass that draws ink lines where depth or direction breaks takes its place, before the upscaling so that the lines are smooth.

## Performance

Graphics card time per frame, measured on 22 December 2026 in the Claude desktop app's built-in browser, in one view of the
cabin at 1906 x 878 on an RTX 3050 Laptop GPU:

| Quality | 3D scene size | Time per frame |
|---|---|---|
| High | 100 % | 13 to 27 ms |
| Medium | 80 % | 13 to 14 ms |
| Low | 62 % | 12 to 17 ms |

The ranges are wide because that card slows itself down when it is hot. 60 frames a second needs 16.7 ms. When frames are
slow the game draws the 3D scene smaller by itself, down to half of the sizes above, and raises it again later.

Three things cost the most: trees and grass, the blended ground, and sun shadows. To make it faster, start with
`PRESETS` in `src/gfx/pipeline.ts`.

The first download is about 14 MB with gzip and 17 MB without.

Asset credits are in [CREDITS.md](CREDITS.md).
