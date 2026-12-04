import {
  LAKE_BASIN,
  LANTERN_STREET,
  OVERLOOK,
  clamp,
  lerp,
  smoothstep,
} from './spline';

// Deterministic PRNG (Mulberry32)
export function createSeededRng(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NOISE_TABLE = new Float32Array(65536);
{
  const rng = createSeededRng(77);
  for (let i = 0; i < NOISE_TABLE.length; i++) {
    NOISE_TABLE[i] = rng();
  }
}

export function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const sample = (a: number, b: number) => NOISE_TABLE[(a & 255) | ((b & 255) << 8)];
  return lerp(
    lerp(sample(ix, iz), sample(ix + 1, iz), fx),
    lerp(sample(ix, iz + 1), sample(ix + 1, iz + 1), fx),
    fz,
  );
}

export function fbm2(x: number, z: number, octaves = 4): number {
  let amp = 0.5;
  let sum = 0;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(px, pz);
    const nx = px * 1.6 + pz * 1.2 + 7.3;
    pz = pz * 1.6 - px * 1.2 + 3.1;
    px = nx;
    amp *= 0.5;
  }
  return sum;
}

const smoothMin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

const smoothMax = (a: number, b: number, k: number): number => -smoothMin(-a, -b, k);

function distToSegment(
  px: number,
  pz: number,
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = clamp(((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz));
  return Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t);
}

export function distToPolyline(
  x: number,
  z: number,
  pts: ReadonlyArray<readonly [number, number]>,
): number {
  let minD = 1e9;
  for (let i = 1; i < pts.length; i++) {
    minD = Math.min(minD, distToSegment(x, z, pts[i - 1], pts[i]));
  }
  return minD;
}

export const RIVER_NORTH: ReadonlyArray<readonly [number, number]> = [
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

export const RIVER_UPPER: ReadonlyArray<readonly [number, number]> = [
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

export const WATERFALL_STREAM: ReadonlyArray<readonly [number, number]> = [
  [-240, 640],
  [-170, 560],
  [-110, 510],
  [-70, 496],
  [-40, 492],
];

export const VILLAGE_ROADS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  LANTERN_STREET.filter((_, i) => i % 3 === 0).map((p) => [p.x, p.z] as const),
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

export const lakeProfile = (x: number, z: number): number => {
  const n = fbm2(x * 0.011 + 3, z * 0.011, 3) * 56 - 26;
  const r = Math.hypot((x - 4) / 225, (z - 106) / 110);
  return (
    (r - 1) * 112 +
    n * smoothstep(0.4, 0.9, r) -
    6 * smoothstep(60, 0, Math.hypot(x + 40, z - 2))
  );
};

const RICE_LEVELS: ReadonlyArray<readonly [number, number]> = [
  [214, 0],
  [224, 2.2],
  [236, 4.4],
  [250, 6.6],
  [322, 8.8],
  [352, 11],
  [384, 13.2],
  [420, 17],
];

export const riceElevation = (x: number, z: number): number => {
  const zz = z + (fbm2(x * 0.018, 4.2, 2) - 0.44) * 34 * smoothstep(8, 50, Math.abs(x - 12));
  let idx = 0;
  while (idx < RICE_LEVELS.length - 2 && zz > RICE_LEVELS[idx + 1][0]) idx++;
  const t = (zz - RICE_LEVELS[idx][0]) / (RICE_LEVELS[idx + 1][0] - RICE_LEVELS[idx][0]);
  let y = lerp(RICE_LEVELS[idx][1], RICE_LEVELS[idx + 1][1], t);
  const dx = Math.abs(x - 12);
  y +=
    Math.max(0, dx - 22 - 12 * fbm2(x * 0.02, z * 0.02, 2)) * 0.135 +
    Math.max(0, dx - 90) * 0.1 +
    (fbm2(x * 0.017 + 5, z * 0.017, 2) - 0.44) * 5.6 * smoothstep(15, 60, dx);
  return y;
};

export const riceMask = (x: number, z: number): number => {
  const band =
    smoothstep(0, 14, z - 221 - 10 * (fbm2(x * 0.02, 1, 2) - 0.4)) *
    smoothstep(0, 12, 388 - z - 26 * fbm2(x * 0.025, 7, 2) * smoothstep(20, 70, Math.abs(x - 10)));
  const side =
    x < 12
      ? smoothstep(-172, -150, x + 20 * fbm2(z * 0.03, 2, 2)) *
        smoothstep(6, 14, distToPolyline(x, z, RIVER_UPPER))
      : smoothstep(208, 184, x - 20 * fbm2(z * 0.03, 2, 2));
  return band * side;
};

export const waterSurfaceY = (z: number): number => {
  if (z > 450) return LAKE_BASIN.y;
  if (z > 195 && z < 480) return lerp(0, LAKE_BASIN.y, smoothstep(215, 450, z));
  return 0;
};

export const roadClearance = (x: number, z: number): number => {
  let d = 1e9;
  VILLAGE_ROADS.forEach((pts, idx) => {
    d = Math.min(d, distToPolyline(x, z, pts) - (idx === 0 ? 5.2 : idx < 9 ? 3.2 : 1.6));
  });
  return d;
};

export const riverNorthDist = (x: number, z: number): number =>
  distToPolyline(x, z, RIVER_NORTH);

export const upperRiverDist = (x: number, z: number): number =>
  distToPolyline(x, z, RIVER_UPPER);

export const villageMeadowMask = (x: number, z: number): number =>
  smoothstep(12, -14, Math.hypot((x - 18) / 1.28, z + 122) - 118) * smoothstep(6, -8, z);

export const TERRAIN_STEP = 2.2;

export function groundHeightAt(x: number, z: number): number {
  const nLarge = fbm2(x * 0.006 + 11, z * 0.006, 4);
  const nSmall = fbm2(x * 0.022, z * 0.022 + 5, 3);
  const valleyCenter = 8 + 30 * Math.sin(z * 0.005);
  const valleyHalfW = 205 + 60 * (nLarge - 0.4) + 55 * smoothstep(250, 0, z) * smoothstep(-420, -200, z);
  const wallDist = Math.abs(x - valleyCenter) - valleyHalfW;
  let y = 4.2 + 3 * (nSmall - 0.45) + smoothstep(-40, -330, z) * 4;
  const wallRise = Math.max(0, wallDist + 14 * (nSmall - 0.5));
  y += 118 * (1 - Math.exp(-(wallRise * wallRise) / 26000)) * (0.62 + 0.9 * nLarge) + wallRise * 0.05;

  const northRim = Math.max(0, -(z + 365) + 50 * (nLarge - 0.5));
  y += 95 * (1 - Math.exp(-(northRim * northRim) / 42000)) * (0.5 + nLarge);

  // Southern mountain ridge backdrop behind the launch plateau (z > 925)
  const southRidge = Math.max(0, z - 925 + 45 * (nLarge - 0.5));
  y += 88 * (1 - Math.exp(-(southRidge * southRidge) / 52000)) * (0.45 + 0.9 * nLarge);

  // Eastern hill / overlook mountain mound
  const eastPeak =
    4 +
    80 *
      Math.exp(-(((x - 300) / 115) ** 2 + ((z + 215) / 120) ** 2)) *
      (0.78 + 0.5 * nLarge);
  y = smoothMax(y, eastPeak, 14);

  // Terraced rice paddies slope
  const rm = riceMask(x, z);
  const ry = riceElevation(x, z);
  if (z > 190 && z < 440) {
    y = lerp(y, smoothMin(y, ry + 1.2, 8), smoothstep(205, 235, z) * smoothstep(430, 385, z));
  }
  if (rm > 0.3) {
    y = lerp(y, ry - 2.8, smoothstep(0.36, 0.8, rm));
  }

  // Southern mountain plateau & waterfall cliff
  const cliffZ = 600 + 16 * (fbm2(x * 0.02, 3, 3) - 0.45) * 2;
  const chute =
    smoothstep(-30, -44, x + 9 * (fbm2(z * 0.035, 9, 3) - 0.45)) *
    smoothstep(440, 466, z + 0.25 * x + 12 * nSmall);
  const eastCliff = smoothstep(60, 190, x + 30 * nSmall);
  let plateauMask = smoothstep(-64, 0, z - cliffZ) ** 2.2;
  plateauMask = Math.max(plateauMask, chute);

  const plateauH = 119 + 9 * (nLarge - 0.45) + 2.2 * (nSmall - 0.45);
  const cliffBlend = plateauH - Math.max(0, cliffZ + 10 - z) * 0.6 + 16 * (nSmall - 0.5);
  let highY = lerp(Math.min(y, 60), plateauH - chute * 6 * smoothstep(590, 500, z), clamp(plateauMask));
  highY = lerp(highY, Math.max(highY, cliffBlend), eastCliff);
  if (z > 395) {
    const t =
      smoothstep(395, 440, z) + chute > 0 ? Math.max(smoothstep(395, 470, z), chute) : 0;
    y = lerp(y, Math.max(highY, smoothMax(y, 13.5, 4) * (1 - plateauMask)), t);
  }

  // Upper waterfall stream channel
  if (x < -44) {
    const wsDist = distToPolyline(x, z, WATERFALL_STREAM);
    y = lerp(y, Math.min(y, 106.5), smoothstep(16, 7, wsDist) * smoothstep(440, 470, z));
  }

  // Waterfall plunge pool basin
  const poolEdge = Math.hypot(x - LAKE_BASIN.x, (z - LAKE_BASIN.z) * 0.62) - LAKE_BASIN.r;
  if (chute < 0.5 && z > 400 && z < 575) {
    y = lerp(y, Math.min(y, LAKE_BASIN.y - 3), smoothstep(8, -4, poolEdge));
  }

  // Upper river cascade
  const urDist = distToPolyline(x, z, RIVER_UPPER);
  if (z > 195 && z < 480) {
    const bed = lerp(-1.5, LAKE_BASIN.y - 2, smoothstep(215, 450, z));
    y = lerp(y, Math.min(y, bed), smoothstep(9, 4, urDist));
  }

  // Central valley lake
  const lake = lakeProfile(x, z);
  if (lake < 34 && z < 232) {
    y = lake < 0 ? Math.max(-7, lake * 0.3) : Math.min(y, Math.max(lake * 0.2, y * smoothstep(0, 34, lake)) + 0.02);
  }

  // Village islands / mounds
  const mounds = Math.max(
    1 - Math.hypot(x + 118, z - 78) / 22,
    1 - Math.hypot(x - 128, z - 128) / 27,
    1 - Math.hypot(x - 78, z - 42) / 14,
    1 - Math.hypot(x + 150, z - 150) / 13,
  );
  if (mounds > -0.5) {
    y = Math.max(y, mounds * 9 + 3 * (nSmall - 0.5));
  }

  // North river channel
  if (z < 30) {
    const rd = distToPolyline(x, z, RIVER_NORTH);
    if (rd < 16) {
      y = lerp(y, -2.4, smoothstep(7.6, 6.2, rd));
    }
  }

  // Overlook summit flat pad at (125, -278, y=26)
  const overlookDist = Math.hypot(x - OVERLOOK.x, z - OVERLOOK.z);
  y = lerp(y, OVERLOOK.y, smoothstep(47, 30, overlookDist + 5 * (nSmall - 0.5)));

  return y;
}

export function waterLevelAt(x: number, z: number): number {
  if (z > 222 && z < 392 && riceMask(x, z) > 0.5) {
    return Math.floor(riceElevation(x, z) / TERRAIN_STEP) * TERRAIN_STEP;
  }
  if (z < 232 && Math.min(lakeProfile(x, z), riverNorthDist(x, z) - 6.6) < -1) {
    return 0;
  }
  return -99;
}

