export const U_MIN = -4;
export const U_MAX = 34;
export const U_FINISH = 30.8;
export const U_END = 35.2;

export const OVERLOOK = { x: 125, z: -278, y: 26 } as const;
export const WATERFALL = { x: -41, z: 492, top: 108 } as const;
export const LAKE_BASIN = { x: -22, z: 488, r: 30, y: 13.4 } as const;

export const clamp = (v: number, min = 0, max = 1): number =>
  Math.min(max, Math.max(min, v));

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

export function createKeyCurve(points: ReadonlyArray<readonly [number, number]>) {
  return (u: number): number => {
    if (u <= points[0][0]) return points[0][1];
    for (let i = 1; i < points.length; i++) {
      if (u < points[i][0]) {
        return lerp(
          points[i - 1][1],
          points[i][1],
          smoothstep(points[i - 1][0], points[i][0], u),
        );
      }
    }
    return points[points.length - 1][1];
  };
}

// Build the exact valley flight spline waypoints [u, x, y, z]
const RAW_WAYPOINTS: Array<[number, number, number, number]> = [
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

for (let u = 12.25; u <= 16.8; u += 0.25) {
  const t = (u - 12.2) / 4.7;
  const e = smoothstep(12.1, 12.9, u) * (1 - smoothstep(16.2, 17.2, u));
  RAW_WAYPOINTS.push([
    u,
    6 +
      24 * Math.sin(Math.PI * t * 0.92) -
      44 * t +
      10.5 * e * Math.sin(((u - 12.25) / 2.15) * Math.PI * 2),
    4 + 1.1 * Math.sin((u - 12.2) * 2.6) + (u > 16.4 ? 1.2 : 0),
    224 - 212 * t,
  ]);
}

RAW_WAYPOINTS.push(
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
  const t = i / 10;
  const u = 24.35 + t * 4.95;
  const angle = ((-22 + 332 * t) * Math.PI) / 180;
  const radius = lerp(52, 50, t);
  RAW_WAYPOINTS.push([
    u,
    OVERLOOK.x + radius * Math.sin(angle),
    lerp(22, 98, t * t * (3 - 2 * t) * 0.45 + t * 0.55),
    OVERLOOK.z + radius * Math.cos(angle),
  ]);
}

RAW_WAYPOINTS.push(
  [30, 126, 102, -214],
  [31, 168, 102, -190],
  [32, 210, 101, -176],
  [33, 254, 101, -168],
  [34, 298, 102, -164],
  [35, 342, 103, -162],
  [36, 386, 105, -162],
);

function buildNaturalCubicSpline(xs: number[], ys: number[]) {
  const n = xs.length;
  const m = new Float64Array(n);
  const sub = new Float64Array(n);
  const sup = new Float64Array(n);
  const rhs = new Float64Array(n);

  for (let i = 1; i < n - 1; i++) {
    const h0 = xs[i] - xs[i - 1];
    const h1 = xs[i + 1] - xs[i];
    const diag = 2 * (h0 + h1) - h0 * sup[i - 1];
    sub[i] = h0;
    sup[i] = h1 / diag;
    rhs[i] =
      (6 * ((ys[i + 1] - ys[i]) / h1 - (ys[i] - ys[i - 1]) / h0) - h0 * rhs[i - 1]) /
      diag;
  }

  for (let i = n - 2; i > 0; i--) {
    m[i] = rhs[i] - sup[i] * m[i + 1];
  }

  return (u: number, order: 0 | 1 | 2 = 0): number => {
    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (xs[mid] <= u) lo = mid;
      else hi = mid - 1;
    }
    const h = xs[lo + 1] - xs[lo];
    const a = (xs[lo + 1] - u) / h;
    const b = (u - xs[lo]) / h;

    if (order === 0) {
      return (
        a * ys[lo] +
        b * ys[lo + 1] +
        (((a ** 3 - a) * m[lo] + (b ** 3 - b) * m[lo + 1]) * h * h) / 6
      );
    }
    if (order === 1) {
      return (
        (ys[lo + 1] - ys[lo]) / h +
        ((-(3 * a * a - 1) * m[lo] + (3 * b * b - 1) * m[lo + 1]) * h) / 6
      );
    }
    return a * m[lo] + b * m[lo + 1];
  };
}

const uKeys = RAW_WAYPOINTS.map((p) => p[0]);
const splineX = buildNaturalCubicSpline(uKeys, RAW_WAYPOINTS.map((p) => p[1]));
const splineY = buildNaturalCubicSpline(uKeys, RAW_WAYPOINTS.map((p) => p[2]));
const splineZ = buildNaturalCubicSpline(uKeys, RAW_WAYPOINTS.map((p) => p[3]));

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export function getPathPoint(u: number, out: Vec3Like = { x: 0, y: 0, z: 0 }): Vec3Like {
  out.x = splineX(u, 0);
  out.y = splineY(u, 0);
  out.z = splineZ(u, 0);
  return out;
}

export function getPathVelocity(u: number, out: Vec3Like = { x: 0, y: 0, z: 0 }): Vec3Like {
  out.x = splineX(u, 1);
  out.y = splineY(u, 1);
  out.z = splineZ(u, 1);
  return out;
}

export function getPathYaw(u: number): number {
  return Math.atan2(-splineX(u, 1), -splineZ(u, 1));
}

export function getPathPitch(u: number): number {
  return Math.atan2(splineY(u, 1), Math.hypot(splineX(u, 1), splineZ(u, 1)));
}

function getHorizontalCurvature(u: number): number {
  const vx = splineX(u, 1);
  const vz = splineZ(u, 1);
  const ax = splineX(u, 2);
  const az = splineZ(u, 2);
  const speed = Math.hypot(vx, vz) || 1;
  return (ax * vz - az * vx) / speed;
}

const BANK_SAMPLES = new Float32Array(1000);
for (let i = 0; i < 1000; i++) {
  const t = U_MIN + i / 25;
  let num = 0;
  let den = 0;
  for (let s = -5; s <= 5; s++) {
    const w = Math.exp((-s * s) / 9);
    num += w * getHorizontalCurvature(clamp(t + 0.1 + s * 0.05, U_MIN, U_MAX + 1.5));
    den += w;
  }
  BANK_SAMPLES[i] = Math.atan(num / den / 42) * 0.98;
}

export function getBankAngle(u: number): number {
  const idx = clamp((u - U_MIN) * 25, 0, 998);
  const i0 = Math.floor(idx);
  const base = lerp(BANK_SAMPLES[i0], BANK_SAMPLES[i0 + 1], idx - i0);
  return (
    base *
    (1 + 0.3 * Math.exp(-(((u - 21.8) / 0.7) ** 2))) *
    (1 - 0.62 * Math.exp(-(((u - 17.05) / 0.26) ** 2))) *
    (1 - 0.52 * smoothstep(24.4, 25.2, u) * smoothstep(29.4, 28.6, u))
  );
}

// 9 red Torii gates spanning the river valley (u = 12.75 .. 16.67)
export const TORII_GATES = Array.from({ length: 9 }, (_, i) => {
  const u = 12.75 + i * 0.49;
  const p = getPathPoint(u);
  return { u, x: p.x, y: p.y, z: p.z, yaw: getPathYaw(u) };
});

// Giant Crimson Shrine Gate at u = 8.1
export const SHRINE_GATE = (() => {
  const p = getPathPoint(8.1);
  return { u: 8.1, x: p.x, y: 24.5, z: p.z, yaw: getPathYaw(8.1), r: 14.5 };
})();

// Floating Lantern Street along the riverside village
export const LANTERN_STREET = Array.from({ length: 67 }, (_, idx) => {
  const u = 17.05 + idx * 0.1;
  const p = getPathPoint(u);
  return { u, x: p.x, y: p.y, z: p.z, yaw: getPathYaw(u) };
});

// Lake island center at u = 19.95
export const ISLAND_CENTER = (() => {
  const p = getPathPoint(19.95);
  return { x: p.x, z: p.z, yaw: getPathYaw(19.95) };
})();

// Pre-sampled spline spatial lookup for terrain/tree clearance
interface PathSample {
  x: number;
  y: number;
  z: number;
  u: number;
}

const PATH_SAMPLES: PathSample[] = [];
const PATH_CELLS = new Map<string, number[]>();
const PATH_CELL_SIZE = 40;

for (let u = U_MIN - 0.9; u <= U_MAX + 1; u += 0.05) {
  const p = getPathPoint(Math.max(u, U_MIN - 0.9));
  const idx = PATH_SAMPLES.length;
  PATH_SAMPLES.push({ x: p.x, y: p.y, z: p.z, u });
  const key = `${Math.floor(p.x / PATH_CELL_SIZE)},${Math.floor(p.z / PATH_CELL_SIZE)}`;
  let list = PATH_CELLS.get(key);
  if (!list) {
    list = [];
    PATH_CELLS.set(key, list);
  }
  list.push(idx);
}

export function nearestPathSample(
  x: number,
  z: number,
  y: number | null = null,
): { d: number; u: number; y: number } {
  let bestDist = 1e9;
  let bestIdx = 0;
  const cx = Math.floor(x / PATH_CELL_SIZE);
  const cz = Math.floor(z / PATH_CELL_SIZE);
  for (let gx = cx - 1; gx <= cx + 1; gx++) {
    for (let gz = cz - 1; gz <= cz + 1; gz++) {
      const list = PATH_CELLS.get(`${gx},${gz}`);
      if (!list) continue;
      for (const idx of list) {
        const s = PATH_SAMPLES[idx];
        const d =
          y === null ? Math.hypot(s.x - x, s.z - z) : Math.hypot(s.x - x, s.y - y, s.z - z);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = idx;
        }
      }
    }
  }
  return { d: bestDist, u: PATH_SAMPLES[bestIdx].u, y: PATH_SAMPLES[bestIdx].y };
}

// Flight corridor half-width & ceiling envelopes
export const corridorWidth = createKeyCurve([
  [-4, 2],
  [-2, 9],
  [0, 13],
  [3, 14],
  [6, 13],
  [7.5, 8],
  [8.7, 8],
  [9.6, 17],
  [12, 17],
  [16.6, 15],
  [17.6, 6.2],
  [23.4, 6.2],
  [24.6, 11],
  [29, 11],
  [30.4, 3],
  [31, 0],
]);

export const corridorCeiling = createKeyCurve([
  [-4, 3],
  [0, 13],
  [7, 12],
  [8, 8],
  [9, 13],
  [17, 12],
  [23, 9],
  [29, 12],
  [30.6, 2],
  [31, 0],
]);

// All 26 Golden Bells: [u, lateralOffset, heightOffset]
export const BELL_DEFS: ReadonlyArray<readonly [number, number, number]> = [
  [-1.2, 0, 0.5],
  [-0.2, 5, 1.5],
  [0.8, -7, 1],
  [2, 7, 2.5],
  [4.3, -5, 2],
  [5.2, -7, 1],
  [6, -8, 3],
  [6.9, 6, -4],
  [8.1, 0, -3],
  [9.2, 9, 1],
  [10.3, -8, 0.8],
  [11.2, 8, 1.5],
  [12.75, -4, 0],
  [13.73, 4, 1.2],
  [14.71, -4, 3],
  [15.69, 4, 0.2],
  [16.67, -4, 2.5],
  [18.05, 4.5, -2],
  [18.95, -5, 3],
  [19.95, 3.5, 4.5],
  [20.9, -5, -2.5],
  [21.9, 5, 1.5],
  [23, -5.5, 3.5],
  [25, -7, 3],
  [26.5, 7, 4],
  [28.1, -7, -2],
];

export const TOTAL_BELLS = BELL_DEFS.length; // 26

export interface BellItem {
  index: number;
  u: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  got: boolean;
  scale: number;
  dx: number;
  dy: number;
  dz: number;
}

export function createInitialBells(): BellItem[] {
  return BELL_DEFS.map(([u, sideOffset, yOffset], index) => {
    const p = getPathPoint(u);
    const yaw = getPathYaw(u);
    return {
      index,
      u,
      x: p.x + Math.cos(yaw) * sideOffset,
      y: p.y + yOffset + 0.4,
      z: p.z - Math.sin(yaw) * sideOffset,
      yaw,
      got: false,
      scale: 1,
      dx: 0,
      dy: 0,
      dz: 0,
    };
  });
}

export function formatFlightTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function getFinishHeadline(collected: number, total: number = TOTAL_BELLS): string {
  if (collected === total) return 'Every single bell';
  if (collected > total * 0.7) return 'A fine morning flight';
  return 'Home with the sun';
}
