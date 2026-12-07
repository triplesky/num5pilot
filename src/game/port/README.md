# `src/game/port` — the game, ported 1:1 from the original

These modules are a faithful port of the original single-file game
(*Number Five Over the Valley*, three.js r170, custom painterly renderer).
The original shipped as one minified classic script; here the same code is split
into ES modules with readable top-level names.

Two things to know before editing:

- **Local names are short** (`i`, `t`, `e`, `n`, `s`, `r`, `o`, `a` …) because they come
  straight from the minified original. Top-level names (functions, classes, constants,
  shader chunks) are readable, and every top-level declaration and method carries a doc comment
  saying what it does and what its positional parameters mean. Use this file for the big picture.
- **The files are untyped** (`// @ts-nocheck`): they are JavaScript-style TypeScript.
  `../engine.ts` is the typed wrapper that mounts them.

The port runs unchanged on three.js 0.187 (the version in `package.json`).

## Module map

| Module        | What lives there |
| ------------- | ---------------- |
| `core.ts`     | Shared uniforms, GLSL chunks (noise, wind, lighting, post), procedural textures, the post-processing pipeline (SSAO, light shafts, bloom, painterly filter, motion blur), the three shadow maps, and `GeoBuilder` — the procedural modelling API. |
| `course.ts`   | The flight path: waypoints, natural cubic spline, yaw/pitch/bank, torii gates, lantern street, island, bridge, nearest-path lookup, and the curves that drive the cat's pose along the course. |
| `terrain.ts`  | The terrain height function (valley, rivers, lake, waterfall cliff, rice terraces, village plateau, shrine hill) and the baked height / mask textures every shader samples. |
| `sky.ts`      | Cloud panorama, sky dome and the ring of distant mountains. |
| `land.ts`     | Terrain tiles and shader, rice terraces (water polygons + earthen banks), planar mirror, water shader and the three water bodies. |
| `village.ts`  | Instanced prop shader, `Instancer`, the building parts, ten house types, the vermilion shrine gate, the torii, the island, the bridge, street props, the waterfall cliff, the shrine hill and all placement code. |
| `flora.ts`    | Grass, rice shoots, nine tree species (leaf cards, trunks, impostor atlas), forest placement and the `Forest` class. |
| `fx.ts`       | Waterfall sheets, mist and smoke sprites, rainbow, particle system (petals, leaves, spray, mist, sparks), wing-tip trails, water level lookup. |
| `wildlife.ts` | Cranes, village cats, ducks, dogs and koi carp. |
| `hero.ts`     | The red biplane (airframe, engine, struts, wheels, propeller, control surfaces) and the cat pilot (signed-distance model, fur shells, eyes, goggles, scarf). |
| `flight.ts`   | Camera rig, keyboard input, flight controller, collision, the 26 bells, story cues and the HUD state. |
| `audio.ts`    | Procedural music sequencer and every sound effect (Web Audio). |
| `world.ts`    | `buildWorld()` — assembles everything above with progress reporting. |

Dependency order (no cycles): `core` → `course` → `terrain` → `sky` → `land` → `village` →
`flora` / `fx` / `wildlife` → `world`; `hero` and `flight` sit on top of `core`/`course`.

## Conventions

- **Units**: metres. **Y** is up. The course parameter `u` runs from `U_MIN` (-4) to `U_END` (35.2);
  the playable part ends at 30.8. The plane flies toward **-Z** in its own model space
  (the propeller is at `z ≈ -1.94`, the tail at `z ≈ +2.2`).
- **Vertex format** produced by `GeoBuilder`: `position`, `normal`, `color` (linear RGB),
  `aM` = `[material id, ambient occlusion]`, `uv`.
- **Render layers**: `0` main scene · `1` planar mirror · `2` transparent things excluded from the
  mirror (propeller disc, sprites, rainbow) · `3` near shadow casters · `4` static shadow casters ·
  `5` hero shadow casters · `6` drawn after motion blur (particles, wing trails).
- **Shadows**: three depth maps sampled in the shaders with `sampler2DShadow` — hero (1024²),
  near (2048², follows the plane) and static (4096², baked once at start-up).
- **Frame**: scene → HDR target (half float, 4× MSAA, depth texture) → SSAO + light shafts + bloom →
  composite/grade → painterly filter → depth-reprojected motion blur → layer 6 overlay → edge-aware
  final pass. All shaders share `sharedUniforms` (sun, fill, camera, time, noise textures, shadows).

## `GeoBuilder` — the modelling API (`core.ts`)

Every model in the game is built with these calls. Arguments are positional.

| Call | Meaning |
| ---- | ------- |
| `push(x, y, z, rx, ry, rz, scale)` / `pop()` | Transform stack: translate, rotate (YXZ euler), scale. |
| `in([x, y, z, rx, ry, rz, s], fn)` | `push(...args)`, run `fn()`, `pop()`. |
| `v(pos, normal, color, mat, u, v, ao)` | Add one vertex (transformed by the current matrix); returns its index. |
| `tri(a, b, c)` | Index triple. |
| `quad(a, b, c, d, color, mat, uvs, ao)` | Planar quad from four corners; `a→b` is the u direction, `a→d` the v direction. |
| `box(w, h, d, x, y, z, color, mat = 1, bevel = 0.04, yaw = 0)` | Rounded box; `(x, y, z)` is the **centre of its base**, so it grows upward by `h`. |
| `cyl(rBottom, rTop, height, x, y, z, color, mat = 1, seg = 10, caps = 3, radiusScale = 1)` | Tapered cylinder standing on `(x, y, z)`. `caps` is a bitmask: 1 = top, 2 = bottom. |
| `bar(from, to, radius, color, mat = 1, seg = 6, rTop = radius)` | Cylinder between two points. |
| `surf(fn, segU, segV, color, mat = 0, opts)` | Parametric surface; `fn(u, v)` returns a position for `u, v ∈ [0, 1]`. Options: `flip`, `uv(u, v, pos)`, `ao(u, v)`, `close` (treat u as periodic when computing normals), `cf(u, v)` (per-vertex colour). |
| `lathe(profile, x, y, z, color, mat = 0, seg = 14, scale = 1)` | Surface of revolution about the vertical axis through `(x, y, z)`; `profile` is `[[radius, height], …]` bottom to top. |
| `ball(radius, x, y, z, color, mat = 0, seg = 12, sy = 1, sx = 1, sz = 1)` | Ellipsoid centred at `(x, y, z)`. |
| `tube(points, radius, color, mat = 1, radial = 6, steps = 24, closed = false)` | Tube along a Catmull-Rom curve; `radius` may be a function of `t ∈ [0, 1]`. |
| `geo()` | Finish: returns the `BufferGeometry`. |

`color` is a hex string (cached and converted to linear RGB) or an `[r, g, b]` array.
`mat` is the **material id** read by the shader the geometry is drawn with.

## Material ids

### Props, buildings, shrine, torii — `PROP_FRAGMENT` in `village.ts`

| id | Surface | Procedural detail |
| -- | ------- | ----------------- |
| 0  | Plaster wall | Per-building tint from the instance seed, weathering |
| 1  | Wood | Grain along the uv, plank seams near the camera |
| 2  | Roof tiles | Round ribs and lapped rows; slate / orange / green / brown picked per instance |
| 3  | Stone | Coursed blocks with mortar and moss |
| 4  | Paper lantern / window | Emissive glow with a lattice |
| 5  | Cloth (awnings, noren) | Woven stripes |
| 6  | Lacquered vermilion | Shrine and torii paint with worn edges |
| 7  | Gold | Glossy, reflects the sky gradient |
| 8  | Thatch | Layered straw with moss |
| 9  | Foliage | Bushes and planters |
| 10 | Window glass | Dark, with a sky reflection |

### The biplane — `PLANE_FRAGMENT` in `hero.ts`

| id | Part |
| -- | ---- |
| 10 | Upper wing (red, cream tips and leading edge, ribs, a stitched repair patch) |
| 11 | Lower wing |
| 12 | Fuselage (red with a cream stripe and a cream nose) |
| 13 | Red fairing with a cream band at `y ≈ 1.02` |
| 14 | Red fairing with cream bands at `|x| ≈ 0.84` |
| 15 | Tail surfaces: cream with the red number 5 |
| 1  | Wood (struts, propeller) |
| 2  | Metal (engine, exhausts, wires) |
| 3  | Rubber (tyres) |
| 4  | Fabric |
| 5  | High gloss (spinner) |
| 6  | Windscreen (alpha 0.32) |

### Creatures — `creatureMaterial` in `wildlife.ts`

The per-vertex `aM.x` is the **part id**; each animal's vertex snippet poses its parts
(wings, neck, tail …) and its fragment snippet paints them.

## Things worth knowing when you change a model

- **Instanced props** (`Instancer` in `village.ts`) upload one `iA`/`iB` pair per visible instance
  every frame; `near`/`far` distances select the detailed or simplified geometry.
- **Tree impostors** are baked once at start-up into an atlas (`bakeTreeImpostors` in `flora.ts`);
  changing a species means re-baking, which happens automatically on reload.
- **Rice terraces** (`createRiceTerraces` in `land.ts`) clip each grid cell to the band between two
  terrace levels to get the water polygons, and chain the level contours into loops to extrude the
  earthen banks.
- **The cat** is a signed-distance model meshed with marching cubes (`buildCatGeometry` in `hero.ts`)
  and covered by 18 instanced fur shells; its pose comes from 12 bones.
