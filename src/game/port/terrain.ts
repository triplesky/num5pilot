// @ts-nocheck
// Terrain. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: the polylines for rivers, the lake, the waterfall stream and the village roads ·
// rice-terrace elevation and mask · terrainHeight(), which composes the valley, the cliffs, the
// terraces, the village plateau and the shrine hill · the baked height (tH) and mask (tMask)
// textures that every shader samples.
import * as THREE from 'three';
import { clamp, fbm2D, lerp, sharedUniforms, smoothstep } from './core';
import { LANTERN_STREET, OVERLOOK } from './course';

/** Polynomial smooth minimum of two values with blend radius k. */
const smin2 = (i, t, e) => {
  let n = Math.max(e - Math.abs(i - t), 0) / e;
  return Math.min(i, t) - n * n * e * 0.25;
};

/** Smooth maximum. */
const smax2 = (i, t, e) => -smin2(-i, -t, e);

/** Distance from point (px, pz) to the segment a-b. */
const distToSegment2D = (i, t, e, n) => {
  let s = n[0] - e[0],
    r = n[1] - e[1],
    o = clamp(((i - e[0]) * s + (t - e[1]) * r) / (s * s + r * r));
  return Math.hypot(i - e[0] - s * o, t - e[1] - r * o);
};

/** Distance from (x, z) to a polyline given as [[x, z], ...]. */
export const distToPolyline = (i, t, e) => {
  let n = 1e9;
  for (let s = 1; s < e.length; s++) n = Math.min(n, distToSegment2D(i, t, e[s - 1], e[s]));
  return n;
};

/** The lower river: from the village (z = 20) north to z = -420. */
const RIVER_NORTH = [
  [-250, 20],
  [-185, -50],
  [-120, -104],
  [-70, -126],
  [-25, -129],
  [30, -132],
  [75, -160],
  [130, -186],
  [190, -190],
  [250, -225],
  [330, -300],
  [380, -420],
];

/** The upper river: from the lake (z = 470) down to the village (z = 205). */
export const RIVER_UPPER = [
  [-26, 470],
  [-30, 440],
  [-34, 410],
  [-46, 380],
  [-62, 340],
  [-70, 300],
  [-66, 262],
  [-60, 225],
  [-58, 205],
];

/** The upper lake under the waterfall: centre, radius and water level. */
export const LAKE = { x: -22, z: 488, r: 30, y: 13.4 };

/** The waterfall: where it falls, the height of the cliff top and its facing. */
export const WATERFALL = { x: -41, z: 492, top: 108, yaw: 0 };

/** The stream that feeds the waterfall across the plateau. */
export const WATERFALL_STREAM = [
  [-240, 640],
  [-170, 560],
  [-110, 510],
  [-70, 496],
  [-40, 492],
];

/** Roads as polylines: [0] the lantern street along the flight path, [1..8] village streets, the rest farm tracks. */
export const VILLAGE_ROADS = [
  LANTERN_STREET.filter((i, t) => t % 3 === 0).map((i) => [i.x, i.z]),
  [
    [-43, -44],
    [-95, -40],
    [-150, -25],
  ],
  [
    [-43, -44],
    [10, -36],
    [70, -22],
    [140, 0],
  ],
  [
    [-36, -88],
    [-90, -84],
    [-130, -60],
  ],
  [
    [-36, -88],
    [30, -84],
    [90, -95],
    [150, -120],
  ],
  [
    [-23, -170],
    [-80, -175],
    [-140, -160],
  ],
  [
    [-15, -202],
    [-60, -232],
    [-110, -262],
  ],
  [
    [41, -230],
    [40, -180],
    [60, -120],
    [70, -22],
  ],
  [
    [90, -232],
    [98, -262],
  ],
  [
    [60, 880],
    [54, 840],
    [40, 780],
    [18, 700],
    [-30, 660],
    [-100, 640],
  ],
  [
    [150, -120],
    [240, -100],
    [330, -60],
  ],
  [
    [130, 250],
    [170, 300],
    [190, 360],
    [150, 420],
  ],
  [
    [-110, -262],
    [-170, -330],
    [-260, -380],
  ],
];

/** Valley-floor measure: negative inside the meadow ellipse (centre (4, 106), radii 225 x 110), growing outside. */
export const villageMeadow = (i, t) => {
  let e = fbm2D(i * 0.011 + 3, t * 0.011, 3) * 56 - 26,
    n = Math.hypot((i - 4) / 225, (t - 106) / 110);
  return (n - 1) * 112 + e * smoothstep(0.4, 0.9, n) - 6 * smoothstep(60, 0, Math.hypot(i + 40, t - 2));
};

/** Terrace level against z: the paddies step up from the village (level 0) toward the lake (level 17). */
const RICE_LEVELS = [
  [214, 0],
  [224, 2.2],
  [236, 4.4],
  [250, 6.6],
  [322, 8.8],
  [352, 11],
  [384, 13.2],
  [420, 17],
];

/** Terrace surface height in metres at (x, z): the level profile along z plus a gentle cross-valley rise. */
export const riceElevation = (i, t) => {
  let e = t + (fbm2D(i * 0.018, 4.2, 2) - 0.44) * 34 * smoothstep(8, 50, Math.abs(i - 12)),
    n = 0;
  for (; n < RICE_LEVELS.length - 2 && e > RICE_LEVELS[n + 1][0];) n++;
  let s = (e - RICE_LEVELS[n][0]) / (RICE_LEVELS[n + 1][0] - RICE_LEVELS[n][0]),
    r = lerp(RICE_LEVELS[n][1], RICE_LEVELS[n + 1][1], s),
    o = Math.abs(i - 12);
  return (
    (r +=
      Math.max(0, o - 22 - 12 * fbm2D(i * 0.02, t * 0.02, 2)) * 0.135 +
      Math.max(0, o - 90) * 0.1 +
      (fbm2D(i * 0.017 + 5, t * 0.017, 2) - 0.44) * 5.6 * smoothstep(15, 60, o)),
    r
  );
};

/** 0..1: where the rice terraces are (a band between the village and the lake, with ragged edges). */
export const riceMask = (i, t) => {
  let e =
      smoothstep(0, 14, t - 221 - 10 * (fbm2D(i * 0.02, 1, 2) - 0.4)) *
      smoothstep(0, 12, 388 - t - 26 * fbm2D(i * 0.025, 7, 2) * smoothstep(20, 70, Math.abs(i - 10))),
    n =
      i < 12
        ? smoothstep(-172, -150, i + 20 * fbm2D(t * 0.03, 2, 2)) *
          smoothstep(6, 14, distToPolyline(i, t, RIVER_UPPER))
        : smoothstep(208, 184, i - 20 * fbm2D(t * 0.03, 2, 2));
  return e * n;
};

/**
 * Terrain height in metres at (x, z). Features are applied in this order:
 *   1. the valley floor and its two walls (about 118 m high)
 *   2. the rising ground to the south
 *   3. the hill east of the village
 *   4. the rice terraces (the ground sits 2.8 m below each paddy level)
 *   5. the high plateau around the lake, with the valley mouth closing toward it
 *   6. the waterfall cliff (top at 106.5 m) beside the stream
 *   7. the lake basin and the upper river channel
 *   8. the village plateau and its four small mounds
 *   9. the lower river bed
 *  10. the overlook plateau at OVERLOOK.y
 */
export function terrainHeight(i, t) {
  let e = fbm2D(i * 0.006 + 11, t * 0.006, 4),
    n = fbm2D(i * 0.022, t * 0.022 + 5, 3),
    s = 8 + 30 * Math.sin(t * 0.005),
    r = 205 + 60 * (e - 0.4) + 55 * smoothstep(250, 0, t) * smoothstep(-420, -200, t),
    o = Math.abs(i - s) - r,
    a = 4.2 + 3 * (n - 0.45) + smoothstep(-40, -330, t) * 4,
    c = Math.max(0, o + 14 * (n - 0.5));
  a += 118 * (1 - Math.exp((-c * c) / 26e3)) * (0.62 + 0.9 * e) + c * 0.05;
  let l = Math.max(0, -(t + 365) + 50 * (e - 0.5));
  ((a += 95 * (1 - Math.exp((-l * l) / 42e3)) * (0.5 + e)),
    (a = smax2(
      a,
      4 + 80 * Math.exp(-(((i - 300) / 115) ** 2 + ((t + 215) / 120) ** 2)) * (0.78 + 0.5 * e),
      14,
    )));
  let h = riceMask(i, t),
    u = riceElevation(i, t);
  (t > 190 &&
    t < 440 &&
    (a = lerp(a, smin2(a, u + 1.2, 8), smoothstep(205, 235, t) * smoothstep(430, 385, t))),
    h > 0.3 && (a = lerp(a, u - 2.8, smoothstep(0.36, 0.8, h))));
  let d = 600 + 16 * (fbm2D(i * 0.02, 3, 3) - 0.45) * 2,
    f =
      smoothstep(-30, -44, i + 9 * (fbm2D(t * 0.035, 9, 3) - 0.45)) *
      smoothstep(440, 466, t + 0.25 * i + 12 * n),
    g = smoothstep(60, 190, i + 30 * n),
    v = smoothstep(-64, 0, t - d) ** 2.2;
  v = Math.max(v, f);
  let m = 119 + 9 * (e - 0.45) + 2.2 * (n - 0.45),
    p = m - Math.max(0, d + 10 - t) * 0.6 + 16 * (n - 0.5),
    x = lerp(Math.min(a, 60), m - f * 6 * smoothstep(590, 500, t), clamp(v));
  if (
    ((x = lerp(x, Math.max(x, p), g)),
    t > 395 &&
      (a = lerp(
        a,
        Math.max(x, smax2(a, 13.5, 4) * (1 - v)),
        smoothstep(395, 440, t) + f > 0 ? Math.max(smoothstep(395, 470, t), f) : 0,
      )),
    i < -44)
  ) {
    let A = distToPolyline(i, t, WATERFALL_STREAM);
    a = lerp(a, Math.min(a, 106.5), smoothstep(16, 7, A) * smoothstep(440, 470, t));
  }
  let _ = Math.hypot(i - LAKE.x, (t - LAKE.z) * 0.62) - LAKE.r;
  f < 0.5 && t > 400 && t < 575 && (a = lerp(a, Math.min(a, LAKE.y - 3), smoothstep(8, -4, _)));
  let y = distToPolyline(i, t, RIVER_UPPER);
  if (t > 195 && t < 480) {
    let A = lerp(-1.5, LAKE.y - 2, smoothstep(215, 450, t));
    a = lerp(a, Math.min(a, A), smoothstep(9, 4, y));
  }
  let S = villageMeadow(i, t);
  S < 34 &&
    t < 232 &&
    (a = S < 0 ? Math.max(-7, S * 0.3) : Math.min(a, Math.max(S * 0.2, a * smoothstep(0, 34, S)) + 0.02));
  let E = Math.max(
    1 - Math.hypot(i + 118, t - 78) / 22,
    1 - Math.hypot(i - 128, t - 128) / 27,
    1 - Math.hypot(i - 78, t - 42) / 14,
    1 - Math.hypot(i + 150, t - 150) / 13,
  );
  if ((E > -0.5 && (a = Math.max(a, E * 9 + 3 * (n - 0.5))), t < 30)) {
    let A = distToPolyline(i, t, RIVER_NORTH);
    A < 16 && (a = lerp(a, -2.4, smoothstep(7.6, 6.2, A)));
  }
  let w = Math.hypot(i - OVERLOOK.x, t - OVERLOOK.z);
  return ((a = lerp(a, OVERLOOK.y, smoothstep(47, 30, w + 5 * (n - 0.5)))), a);
}

/** Distance from (x, z) to the nearest road edge (negative on the road); very large outside the village. */
export const roadClearance = (i, t) => {
  let e = 1e9;
  return (
    VILLAGE_ROADS.forEach((n, s) => {
      e = Math.min(e, distToPolyline(i, t, n) - (s === 0 ? 5.2 : s < 9 ? 3.2 : 1.6));
    }),
    e
  );
};

/** Distance to the lower river. */
export const riverNorthDist = (i, t) => distToPolyline(i, t, RIVER_NORTH);

/** Distance to the upper river. */
export const upperRiverDist = (i, t) => distToPolyline(i, t, RIVER_UPPER);

/** 1 in the village core, fading to 0 at its edge. */
export const villageMask = (i, t) =>
  smoothstep(12, -14, Math.hypot((i - 18) / 1.28, t + 122) - 118) * smoothstep(6, -8, t);

/** Water level of the upper river at a given z: rises from sea level (z = 215) to the lake level (z = 450). */
export const waterSurfaceY = (i) => (i > 450 ? LAKE.y : lerp(0, LAKE.y, smoothstep(215, 450, i)));

/** Baked maps: 1024 x 1024 texels covering the square from -900 to +900 m on both axes. */
const HEIGHTMAP_SIZE = 1024;

const HEIGHTMAP_WORLD = 1800;

const HEIGHTMAP_ORIGIN = -900;

/**
 * Bakes the two float textures every shader samples and returns a bilinear height lookup (x, z) => y:
 *   tH     r = height, g = dh/dx, b = dh/dz
 *   tMask  r = road clearance (-8..40), g = shore proximity (village meadow / river distance),
 *          b = flower noise, a = village mask
 */
export function bakeHeightTextures() {
  let i = new Float32Array(HEIGHTMAP_SIZE * HEIGHTMAP_SIZE * 4),
    t = new Float32Array(HEIGHTMAP_SIZE * HEIGHTMAP_SIZE * 4),
    e = new Float32Array(HEIGHTMAP_SIZE * HEIGHTMAP_SIZE),
    n = (o) => HEIGHTMAP_ORIGIN + ((o + 0.5) / HEIGHTMAP_SIZE) * HEIGHTMAP_WORLD;
  for (let o = 0; o < HEIGHTMAP_SIZE; o++)
    for (let a = 0; a < HEIGHTMAP_SIZE; a++) e[o * HEIGHTMAP_SIZE + a] = terrainHeight(n(a), n(o));
  let s = HEIGHTMAP_WORLD / HEIGHTMAP_SIZE;
  for (let o = 0; o < HEIGHTMAP_SIZE; o++)
    for (let a = 0; a < HEIGHTMAP_SIZE; a++) {
      let c = (o * HEIGHTMAP_SIZE + a) * 4,
        l = n(a),
        h = n(o),
        u = e[o * HEIGHTMAP_SIZE + Math.max(0, a - 1)],
        d = e[o * HEIGHTMAP_SIZE + Math.min(HEIGHTMAP_SIZE - 1, a + 1)],
        f = e[Math.max(0, o - 1) * HEIGHTMAP_SIZE + a],
        g = e[Math.min(HEIGHTMAP_SIZE - 1, o + 1) * HEIGHTMAP_SIZE + a];
      ((i[c] = e[o * HEIGHTMAP_SIZE + a]),
        (i[c + 1] = (u - d) / (2 * s)),
        (i[c + 2] = (f - g) / (2 * s)),
        (i[c + 3] = 1));
      let v = l > -300 && l < 420 && h > -440 && h < 900;
      ((t[c] = v ? clamp(roadClearance(l, h), -8, 40) : 40),
        (t[c + 1] = h < 260 ? clamp(Math.min(villageMeadow(l, h), riverNorthDist(l, h) - 6.6), -60, 60) : 60),
        (t[c + 2] = smoothstep(0.5, 0.66, fbm2D(l * 0.016 + 40, h * 0.016 + 9, 4))),
        (t[c + 3] = Math.max(villageMask(l, h) * smoothstep(50, 46, 0), 0)));
    }
  let r = (o) => {
    let a = new THREE.DataTexture(o, HEIGHTMAP_SIZE, HEIGHTMAP_SIZE, THREE.RGBAFormat, THREE.FloatType);
    return ((a.minFilter = a.magFilter = THREE.LinearFilter), (a.needsUpdate = !0), a);
  };
  return (
    (sharedUniforms.tH.value = r(i)),
    (sharedUniforms.tMask.value = r(t)),
    sharedUniforms.uHR.value.set(
      HEIGHTMAP_ORIGIN,
      HEIGHTMAP_ORIGIN,
      1 / HEIGHTMAP_WORLD,
      1 / HEIGHTMAP_WORLD,
    ),
    (o, a) => {
      let c = clamp((o - HEIGHTMAP_ORIGIN) / s - 0.5, 0, HEIGHTMAP_SIZE - 1.001),
        l = clamp((a - HEIGHTMAP_ORIGIN) / s - 0.5, 0, HEIGHTMAP_SIZE - 1.001),
        h = Math.floor(c),
        u = Math.floor(l),
        d = c - h,
        f = l - u,
        g = u * HEIGHTMAP_SIZE + h;
      return lerp(lerp(e[g], e[g + 1], d), lerp(e[g + HEIGHTMAP_SIZE], e[g + HEIGHTMAP_SIZE + 1], d), f);
    }
  );
}
