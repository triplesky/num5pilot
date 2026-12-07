// @ts-nocheck
// The flight path. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: WAYPOINTS and the natural cubic spline through them · path position, tangent, yaw,
// pitch and bank · the torii gates, the lantern street, the island and the bridge · nearest-path
// lookup · the curves that drive the cat's pose along the course (look, duck, squint, wet).
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './core';

/** The overlook: the plateau that carries the shrine (centre and height). */
export const OVERLOOK = { x: 125, z: -278, y: 26 };

/** Height of one rice-terrace level, metres. */
export const TERRACE_STEP = 2.2;

/** The course parameter u: the spline is defined on [U_MIN, U_MAX]; one unit is roughly 40 m of flight. */
export const U_MIN = -4;

export const U_MAX = 34;

/** The nine torii gates start at this u and are spaced TORII_SPACING apart. */
const TORII_START_U = 12.75;

const TORII_COUNT = 9;

const TORII_SPACING = 0.49;

/**
 * Flight path control points [u, x, y, z], interpolated by a natural cubic spline:
 *   u -5..11.9    the start plateau, the dive into the valley and the low run over the river
 *   u 12.25..16.8 the winding climb along the upper river (generated)
 *   u 17.1..23.6  the bridge, the lantern street and the torii avenue
 *   u 24.35..29.3 a rising helix around the overlook (generated)
 *   u 30..36      the straight climb to the shrine gate
 */
export const WAYPOINTS = [
  [-5, 58, 123.2, 878],
  [-4, 57, 123.2, 862],
  [-3, 53, 123.3, 843],
  [-2, 48, 125, 815],
  [-1, 41, 130, 783],
  [0, 34, 134.5, 746],
  [1, 22, 135.5, 708],
  [2, 6, 137.5, 668],
  [3, -2, 143, 626],
  [4, 0, 142, 582],
  [5, -7, 119, 545],
  [6, -13, 76, 508],
  [7, -12, 34, 462],
  [7.6, -6, 21.5, 427],
  [8.1, 2, 17.6, 402],
  [9, 12, 14.4, 368],
  [9.6, 15, 11.8, 340],
  [10.1, 15, 9.6, 320],
  [10.5, 14, 7.95, 303],
  [11, 13, 7.92, 282],
  [11.45, 12, 8.15, 262],
  [11.9, 10, 6.6, 240],
];

for (let i = 12.25; i <= 16.8; i += 0.25) {
  let t = (i - 12.2) / 4.7,
    e = smoothstep(12.1, 12.9, i) * (1 - smoothstep(16.2, 17.2, i));
  WAYPOINTS.push([
    i,
    6 + 24 * Math.sin(Math.PI * t * 0.92) - 44 * t + 10.5 * e * Math.sin(((i - 12.25) / 2.15) * Math.PI * 2),
    4 + 1.1 * Math.sin((i - 12.2) * 2.6) + (i > 16.4 ? 1.2 : 0),
    224 - 212 * t,
  ]);
}

WAYPOINTS.push(
  [17.1, -40, 9, 1],
  [17.6, -43, 13, -22],
  [18.2, -43, 15.5, -49],
  [19, -37, 15.2, -86],
  [19.5, -30, 15.1, -109],
  [19.95, -25, 15.9, -129],
  [20.4, -23, 15.6, -149],
  [21, -23, 15.4, -175],
  [21.5, -18, 16, -197],
  [21.95, -4, 16.6, -215],
  [22.4, 15, 16.6, -225],
  [23, 41, 17.2, -230],
  [23.6, 68, 18.6, -231],
);

for (let i = 0; i <= 10; i++) {
  let t = i / 10,
    e = 24.35 + t * 4.95,
    n = ((-22 + 332 * t) * Math.PI) / 180,
    s = lerp(52, 50, t);
  WAYPOINTS.push([
    e,
    OVERLOOK.x + s * Math.sin(n),
    lerp(22, 98, t * t * (3 - 2 * t) * 0.45 + t * 0.55),
    OVERLOOK.z + s * Math.cos(n),
  ]);
}

WAYPOINTS.push(
  [30, 126, 102, -214],
  [31, 168, 102, -190],
  [32, 210, 101, -176],
  [33, 254, 101, -168],
  [34, 298, 102, -164],
  [35, 342, 103, -162],
  [36, 386, 105, -162],
);

/** Natural cubic spline through (xs, ys); returns (x, order = 0) => value, or its 1st / 2nd derivative. */
function naturalCubicSpline(i, t) {
  let e = i.length,
    n = new Float64Array(e),
    s = new Float64Array(e),
    r = new Float64Array(e),
    o = new Float64Array(e);
  for (let a = 1; a < e - 1; a++) {
    let c = i[a] - i[a - 1],
      l = i[a + 1] - i[a],
      h = 2 * (c + l) - c * r[a - 1];
    ((s[a] = c),
      (r[a] = l / h),
      (o[a] = (6 * ((t[a + 1] - t[a]) / l - (t[a] - t[a - 1]) / c) - c * o[a - 1]) / h));
  }
  for (let a = e - 2; a > 0; a--) n[a] = o[a] - r[a] * n[a + 1];
  return (a, c = 0) => {
    let l = 0,
      h = e - 2;
    for (; l < h;) {
      let g = (l + h + 1) >> 1;
      i[g] <= a ? (l = g) : (h = g - 1);
    }
    let u = i[l + 1] - i[l],
      d = (i[l + 1] - a) / u,
      f = (a - i[l]) / u;
    return c === 0
      ? d * t[l] + f * t[l + 1] + (((d ** 3 - d) * n[l] + (f ** 3 - f) * n[l + 1]) * u * u) / 6
      : c === 1
        ? (t[l + 1] - t[l]) / u + ((-(3 * d * d - 1) * n[l] + (3 * f * f - 1) * n[l + 1]) * u) / 6
        : d * n[l] + f * n[l + 1];
  };
}

const WAYPOINT_US = WAYPOINTS.map((i) => i[0]);

const splineX = naturalCubicSpline(
  WAYPOINT_US,
  WAYPOINTS.map((i) => i[1]),
);

const splineY = naturalCubicSpline(
  WAYPOINT_US,
  WAYPOINTS.map((i) => i[2]),
);

const splineZ = naturalCubicSpline(
  WAYPOINT_US,
  WAYPOINTS.map((i) => i[3]),
);

/** Position on the path at u. */
export const pathPoint = (i, t = new THREE.Vector3()) => t.set(splineX(i), splineY(i), splineZ(i));

/** Unnormalised tangent dP/du at u. */
export const pathTangent = (i, t = new THREE.Vector3()) => t.set(splineX(i, 1), splineY(i, 1), splineZ(i, 1));

/** Builds a curve from [[u, value], ...] keys, smoothstep-interpolated between keys: `keyCurve(keys)(u)`. */
export const keyCurve = (i) => (t) => {
  if (t <= i[0][0]) return i[0][1];
  for (let e = 1; e < i.length; e++)
    if (t < i[e][0]) return lerp(i[e - 1][1], i[e][1], smoothstep(i[e - 1][0], i[e][0], t));
  return i[i.length - 1][1];
};

/** Signed horizontal curvature of the path at u (positive = turning left). */
const pathCurvature = (i) => {
  let t = splineX(i, 1),
    e = splineZ(i, 1),
    n = splineX(i, 2),
    s = splineZ(i, 2),
    r = Math.hypot(t, e) || 1;
  return (n * e - s * t) / r;
};

/** Pre-smoothed bank angle samples, one per 1/25 of a u unit. */
const BANK_SAMPLES = new Float32Array(1e3);

for (let i = 0; i < 1e3; i++) {
  let t = U_MIN + i / 25,
    e = 0,
    n = 0;
  for (let s = -5; s <= 5; s++) {
    let r = Math.exp((-s * s) / 9);
    ((e += r * pathCurvature(clamp(t + 0.1 + s * 0.05, U_MIN, U_MAX + 1.5))), (n += r));
  }
  BANK_SAMPLES[i] = Math.atan(e / n / 42) * 0.98;
}

/** Bank (roll) angle the plane holds in the turns at u, radians; flattened before the bridge and through the helix. */
export const bankAngle = (i) => {
  let t = clamp((i - U_MIN) * 25, 0, 998),
    e = Math.floor(t);
  return (
    lerp(BANK_SAMPLES[e], BANK_SAMPLES[e + 1], t - e) *
    (1 + 0.3 * Math.exp(-(((i - 21.8) / 0.7) ** 2))) *
    (1 - 0.62 * Math.exp(-(((i - 17.05) / 0.26) ** 2))) *
    (1 - 0.52 * smoothstep(24.4, 25.2, i) * smoothstep(29.4, 28.6, i))
  );
};

/** Heading at u: 0 when flying toward -Z, positive when turning left (toward -X). */
export const pathYaw = (i) => Math.atan2(-splineX(i, 1), -splineZ(i, 1));

/** Climb angle at u, radians. */
export const pathPitch = (i) => Math.atan2(splineY(i, 1), Math.hypot(splineX(i, 1), splineZ(i, 1)));

/** The torii gates on the avenue: [{ u, x, y, z, yaw }]. */
export const TORII_GATES = Array.from({ length: TORII_COUNT }, (i, t) => {
  let e = TORII_START_U + t * TORII_SPACING,
    n = pathPoint(e);
  return { u: e, x: n.x, z: n.z, y: n.y, yaw: pathYaw(e) };
});

/** The lake island the path circles at u = 8.1: { x, y, z, yaw, r }. */
export const ISLAND = (() => {
  let i = pathPoint(8.1);
  return { x: i.x, y: 17.2, z: i.z, yaw: pathYaw(8.1), r: 9.5 };
})();

/** Samples along the lantern street (u 17.05..23.65, every 0.1): [{ u, x, y, z, yaw }]. */
export const LANTERN_STREET = [];

for (let i = 17.05; i <= 23.65; i += 0.1) {
  let t = pathPoint(i),
    e = pathYaw(i);
  LANTERN_STREET.push({ u: i, x: t.x, z: t.z, y: t.y, yaw: e });
}

/** The arched bridge the path crosses at u = 19.95: { x, z, yaw }. */
export const BRIDGE = (() => {
  let t = pathPoint(19.95);
  return { x: t.x, z: t.z, yaw: pathYaw(19.95) };
})();

/** Dense samples of the path [x, y, z, u] and a spatial hash of them, for nearest-path queries. */
const PATH_SAMPLES = [];

for (let i = U_MIN - 0.9; i <= U_MAX + 1; i += 0.05) {
  let t = pathPoint(Math.max(i, U_MIN - 0.9));
  PATH_SAMPLES.push([t.x, t.y, t.z, i]);
}

const PATH_CELLS = new Map();

const PATH_CELL_SIZE = 40;

PATH_SAMPLES.forEach((i, t) => {
  let e = `${Math.floor(i[0] / PATH_CELL_SIZE)},${Math.floor(i[2] / PATH_CELL_SIZE)}`;
  (PATH_CELLS.get(e) || PATH_CELLS.set(e, []).get(e)).push(t);
});

/** Nearest point of the flight path to (x, z) (or to (x, y, z) when `y` is given): { d: distance, u, y }. */
export function nearestPath(i, t, e = null) {
  let n = 1e9,
    s = 0,
    r = Math.floor(i / PATH_CELL_SIZE),
    o = Math.floor(t / PATH_CELL_SIZE);
  for (let a = r - 1; a <= r + 1; a++)
    for (let c = o - 1; c <= o + 1; c++)
      for (let l of PATH_CELLS.get(`${a},${c}`) || []) {
        let h = PATH_SAMPLES[l],
          u = e == null ? Math.hypot(h[0] - i, h[2] - t) : Math.hypot(h[0] - i, h[1] - e, h[2] - t);
        u < n && ((n = u), (s = l));
      }
  return { d: n, u: PATH_SAMPLES[s][3], y: PATH_SAMPLES[s][1] };
}

// Curves that choreograph the cat along the course (all functions of u).

/** Head yaw offset from the plane's heading, radians: looks into the turns and around the island. */
export const HEAD_YAW = keyCurve([
  [0, 0],
  [0.7, 0.5],
  [1.4, -0.45],
  [2.6, -0.1],
  [3.4, 0.35],
  [4.2, 0],
  [5.3, 0.75],
  [6.3, 0.7],
  [7.2, 0],
  [8.6, -0.5],
  [9.3, 0.4],
  [10.2, -0.65],
  [11, 0.65],
  [11.8, 0],
  [13, 0.35],
  [14, -0.35],
  [15, 0.35],
  [16, -0.3],
  [16.6, 0.1],
  [17.1, 1.1],
  [17.7, 0.85],
  [18.5, 0.8],
  [18.9, 0.1],
  [19.4, -0.4],
  [20.4, 0.7],
  [21.1, -0.3],
  [22.1, -0.5],
  [23, 0.6],
  [23.8, 0.2],
  [25, 0.6],
  [25.7, 0.2],
  [26.3, 0.3],
  [26.9, 1.1],
  [27.9, 1],
  [28.5, 0.15],
  [29.1, 0.2],
  [29.6, 0.45],
  [30.2, -0.05],
  [30.7, -0.7],
  [31.1, -1.15],
  [32.9, -1.32],
  [33.5, -0.15],
  [34, 0],
]);

/** Head tilt, radians. */
export const HEAD_ROLL = keyCurve([
  [0, 0],
  [5, 0.1],
  [6, 0],
  [10, 0.12],
  [11, -0.12],
  [18, 0.14],
  [19, -0.12],
  [25, 0.1],
  [30.5, 0],
  [31.2, 0.2],
  [32.4, 0.16],
  [33, 0],
]);

/** Head pitch, radians. */
export const HEAD_PITCH = keyCurve([
  [0, 0],
  [3, 0.05],
  [4.4, -0.14],
  [6.5, -0.1],
  [8, 0],
  [10.5, -0.16],
  [12, 0],
  [17.5, 0.12],
  [19, 0],
  [25, 0.28],
  [28, 0.2],
  [30, 0],
  [34, 0],
]);

/** 0..1: the cat ducks under the torii and the bridge. */
export const DUCK = keyCurve([
  [7.6, 0],
  [7.95, 1],
  [8.2, 1],
  [8.6, 0],
  [13.9, 0],
  [14.15, 0.5],
  [14.5, 0],
  [16.5, 0],
  [16.75, 0.6],
  [17.1, 0],
  [17.9, 0],
  [18.15, 0.6],
  [18.5, 0],
]);

/** 0..1: how firmly the paws hold the control stick (reacts to boosting too). */
export const HOLD = keyCurve([
  [4.1, 0],
  [4.7, 1],
  [7.1, 1],
  [7.7, 0],
  [29.2, 0],
]);

/** 0..1: extra squint (flying through spray). */
export const SQUINT = keyCurve([
  [11.7, 0],
  [11.9, 1],
  [12.35, 1],
  [12.6, 0],
]);

/** 0..1: how wet the fur is after skimming the lake. */
export const WET = keyCurve([
  [10.6, 0],
  [11.4, 1],
  [12.6, 0.5],
  [14, 0],
]);
