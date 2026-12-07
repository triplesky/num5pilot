# Number Five Over the Valley

A cat, a red biplane and 26 golden bells. Fly through the sunlit valley in your browser.

This is a 1:1 replica of the original web game
(<https://cat-over-the-valley.vercel.app/>): the same course, the same models, the same
custom painterly shaders and post-processing, rebuilt as a Vite + React + three.js project.

## Run it

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # production bundle in dist/
npm run lint     # tsc --noEmit
```

The game needs WebGL 2. On a phone or tablet (iPad included) it shows an on-screen
flight stick and a boost button instead of asking for a keyboard.

## Controls

| Key | Action |
| --- | ------ |
| `W` / `S` or `↑` / `↓` | Climb / dive |
| `A` / `D` or `←` / `→` | Turn |
| `Space` | Boost |
| `C` | Camera: Normal / Wide / Close |
| `R` | Start again |
| `P` or `Esc` | Pause |
| `M` | Mute |

Press any flight key or click to take off from the title screen.

### Touch

On touch devices a frosted-glass flight stick appears in the bottom-left corner and a
hold-to-boost button in the bottom-right:

| Gesture | Action |
| ------- | ------ |
| Drag the stick up / down | Climb / dive |
| Drag the stick left / right | Turn |
| Hold the bolt button | Boost |
| Tap anywhere | Take off |

The small buttons in the top-left corner (mute, camera, pause, restart, fullscreen) are
always visible on touch devices.

## URL parameters

The original's debug parameters are supported, plus a few conveniences:

| Parameter | Effect |
| --------- | ------ |
| `?auto=1` | Film mode: the autopilot flies the whole course in a loop (no HUD). |
| `?t=<u>` | Film mode starting at course position `u` (see `U_MIN`…`U_END` in `src/game/port/course.ts`). |
| `?hold=1` | Freeze the film at that position. |
| `?shot=valley` / `?shot=cat` | The original's two beauty shots (fixed camera, frozen). `orbit`, `dist`, `high`, `y`, `fov` tune the cat shot. |
| `?scale=<0.55–1>` | Internal render resolution. It also drops automatically when frames are slow. |
| `?perf` | Log GPU/CPU frame times and draw statistics to the console. |
| `?u=<u>` | Start the playable flight at course position `u`. |
| `?autostart=1` | Skip the title hover and take off immediately. |
| `?touch=1` / `?touch=0` | Force the touch / desktop UI, e.g. to preview the stick on a desktop browser. |

`window.__game` exposes the running game (`F` flight, `W` world, `rig`, `hero`, `camera`,
`renderer`, `post`, `frame(dt)` …), as in the original.

## Project layout

```
src/
  main.tsx, App.tsx        React entry point
  index.css                HUD / loading-screen styles (same as the original)
  components/GameShell.tsx Canvas mount, loading bar, HUD, small utility buttons
  components/TouchStick.tsx Glass flight stick and boost button for touch devices
  game/engine.ts           ValleyEngine: bootstrap, frame loop, pause/mute, stick input, window.__game
  game/device.ts           Phone / tablet detection (including iPadOS)
  game/port/               The game itself, ported 1:1 from the original (see game/port/README.md)
    core.ts      uniforms, GLSL chunks, textures, post-processing, shadows, GeoBuilder
    course.ts    flight path, gates, pose curves
    terrain.ts   terrain height function, baked height/mask textures
    sky.ts       clouds, sky dome, distant mountains
    land.ts      terrain mesh, rice terraces, planar mirror, water
    village.ts   houses, shrine gate, torii, island, bridge, props, placement
    flora.ts     grass, rice shoots, trees
    fx.ts        waterfall, mist, rainbow, particles, wing trails
    wildlife.ts  cranes, cats, ducks, dogs, koi
    hero.ts      the biplane and the cat pilot
    flight.ts    camera rig, input, flight, bells, HUD state
    audio.ts     music and sound effects
    world.ts     world assembly
```

`src/game/port/README.md` documents the conventions (units, axes, render layers, the
`GeoBuilder` modelling API and the material ids used by the shaders) — start there when you
want to change a model.

## Notes

- The ported modules keep the original's short local variable names and carry
  `// @ts-nocheck`; top-level names are readable. `engine.ts` and the React shell are fully typed.
- The HUD, the title and the result screen match the original. The small buttons in the top-left
  corner (mute, camera, pause, restart, fullscreen) are additions; on desktop they only appear when
  the pointer moves.
- Mobile: the page disables pinch zoom, scrolling and long-press menus, honours the safe-area
  insets, unlocks audio on the first tap, and lowers the internal resolution faster when frames
  are slow. The flight model is digital (as with a keyboard), so the stick presses the arrow keys
  past a threshold.
- three.js 0.187 is used as-is; the original was built against r170.
