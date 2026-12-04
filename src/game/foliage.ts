import * as THREE from 'three';
import { createSeededRng } from './terrain';
import { GLSL_COMMON, SharedShaderUniforms } from './shaders';

export interface TreeSpeciesDef {
  id: number;
  name: string;
  leafSlot: number; // 0..3 top row, 4..7 bottom row of 4x2 atlas
  height: number;
  trunk: number;
  leafSize: number;
  cardCount: number;
  hang?: boolean;
  blossom?: boolean;
  pal: [string, string, string];
  bark: string;
  balls: ReadonlyArray<readonly [number, number, number, number, number]>;
}

export const TREE_SPECIES: ReadonlyArray<TreeSpeciesDef> = [
  {
    id: 0,
    name: 'pine',
    leafSlot: 2,
    height: 14,
    trunk: 0.42,
    leafSize: 1.85,
    cardCount: 165,
    pal: ['#0d3f45', '#1f7050', '#7db554'],
    bark: '#7a4b34',
    balls: [
      [0.2, 13.0, 0, 1.45, 0.95],
      [1.2, 11.4, 0.5, 2.05, 0.82],
      [-1.4, 10.4, -0.5, 2.25, 0.85],
      [0.9, 8.9, -1.5, 2.45, 0.85],
      [-1.0, 8.2, 1.6, 2.55, 0.85],
      [2.1, 6.9, 0.6, 2.2, 0.75],
      [-2.2, 6.2, -0.6, 2.2, 0.75],
    ],
  },
  {
    id: 1,
    name: 'cherry',
    leafSlot: 1,
    height: 9.5,
    trunk: 0.46,
    leafSize: 2.05,
    cardCount: 190,
    blossom: true,
    pal: ['#c0608f', '#f7a8c0', '#fff0f2'],
    bark: '#5b3d43',
    balls: [
      [0, 6.5, 0, 3.1, 1.95],
      [3.0, 5.5, 0.8, 2.35, 1.55],
      [-3.1, 5.3, -0.5, 2.4, 1.55],
      [0.5, 5.0, 3.1, 2.25, 1.45],
      [-0.8, 5.2, -3.1, 2.3, 1.55],
      [1.7, 7.4, -1.6, 1.95, 1.35],
      [-1.7, 7.2, 1.5, 1.95, 1.35],
    ],
  },
  {
    id: 2,
    name: 'maple',
    leafSlot: 5,
    height: 10,
    trunk: 0.42,
    leafSize: 1.9,
    cardCount: 175,
    pal: ['#a3352c', '#ee7a2c', '#ffd067'],
    bark: '#5e4339',
    balls: [
      [0, 7.2, 0, 3.05, 2.05],
      [2.5, 6.0, 0.9, 2.15, 1.55],
      [-2.6, 5.9, -0.4, 2.2, 1.55],
      [0.3, 5.6, 2.7, 2.05, 1.45],
      [-0.6, 8.7, -1.0, 2.05, 1.55],
    ],
  },
  {
    id: 3,
    name: 'oak',
    leafSlot: 0,
    height: 11,
    trunk: 0.48,
    leafSize: 2.0,
    cardCount: 175,
    pal: ['#12533f', '#4fa336', '#bfdc4e'],
    bark: '#724d34',
    balls: [
      [0, 7.6, 0, 3.45, 2.5],
      [2.5, 6.4, 0.6, 2.35, 1.85],
      [-2.6, 6.2, 0.4, 2.45, 1.85],
      [0.4, 6.0, 2.6, 2.25, 1.65],
      [-0.4, 6.1, -2.6, 2.35, 1.75],
      [0.8, 9.2, -0.4, 2.15, 1.65],
    ],
  },
  {
    id: 4,
    name: 'azalea',
    leafSlot: 6,
    height: 1.8,
    trunk: 0,
    leafSize: 1.15,
    cardCount: 44,
    blossom: true,
    pal: ['#b5406f', '#f2789a', '#ffd9dd'],
    bark: '#5b4436',
    balls: [
      [0, 0.65, 0, 1.1, 0.78],
      [0.85, 0.45, 0.35, 0.8, 0.66],
      [-0.78, 0.48, -0.32, 0.8, 0.66],
    ],
  },
  {
    id: 5,
    name: 'elm',
    leafSlot: 0,
    height: 14,
    trunk: 0.44,
    leafSize: 1.9,
    cardCount: 185,
    pal: ['#0e4a48', '#2f8a4d', '#8fcf52'],
    bark: '#6a4c40',
    balls: [
      [0, 6.6, 0, 2.75, 2.05],
      [0.6, 9.0, 0.5, 2.95, 2.2],
      [-0.9, 11.2, -0.2, 2.35, 1.9],
      [1.9, 7.2, 1.4, 1.85, 1.45],
      [-2.0, 8.0, -1.0, 1.95, 1.55],
      [0.4, 12.9, 0, 1.45, 1.25],
    ],
  },
  {
    id: 6,
    name: 'bamboo',
    leafSlot: 3,
    height: 12,
    trunk: 0.11,
    leafSize: 2.0,
    cardCount: 140,
    pal: ['#2a7040', '#7fb83f', '#d9e66a'],
    bark: '#7fa548',
    balls: [
      [0, 9.4, 0, 2.05, 2.65],
      [1.5, 8.0, 0.9, 1.45, 2.45],
      [-1.5, 8.2, -0.7, 1.45, 2.45],
      [0.4, 11.4, -0.5, 1.35, 1.55],
      [-0.6, 6.2, 1.2, 1.35, 1.55],
    ],
  },
  {
    id: 7,
    name: 'willow',
    leafSlot: 4,
    height: 10,
    trunk: 0.5,
    leafSize: 2.85,
    cardCount: 135,
    hang: true,
    pal: ['#2b6b3c', '#86b83c', '#e2e878'],
    bark: '#7a5a44',
    balls: [
      [0, 7.4, 0, 3.2, 1.75],
      [2.8, 6.2, 0, 1.85, 1.65],
      [-2.8, 6.2, 0.5, 1.85, 1.65],
      [0, 6.2, 2.8, 1.85, 1.65],
      [0.4, 6.1, -2.8, 1.85, 1.65],
    ],
  },
  {
    id: 8,
    name: 'bush',
    leafSlot: 0,
    height: 2.4,
    trunk: 0,
    leafSize: 1.1,
    cardCount: 56,
    pal: ['#17604a', '#57a83c', '#c6de58'],
    bark: '#5b4436',
    balls: [
      [0, 0.95, 0, 1.35, 1.05],
      [1.05, 0.72, 0.42, 0.95, 0.85],
      [-0.95, 0.72, -0.32, 1.05, 0.85],
    ],
  },
];

function mergeGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;

  for (const g of geos) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (norm) normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      else normals.push(0, 1, 0);
      if (uv) uvs.push(uv.getX(i), uv.getY(i));
      else uvs.push(0, 0);
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) {
        indices.push(g.index.getX(i) + vertexOffset);
      }
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices.push(i + vertexOffset);
      }
    }
    vertexOffset += pos.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(indices);
  return out;
}

function buildTaperedTube(
  points: Array<[number, number, number]>,
  radiusFn: (t: number) => number,
  tubularSegs: number,
  radialSegs: number,
): THREE.BufferGeometry {
  const vecs = points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  const curve = new THREE.CatmullRomCurve3(vecs);
  const frames = curve.computeFrenetFrames(tubularSegs, false);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const pt = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r = Math.max(0.015, radiusFn(t));

    for (let j = 0; j <= radialSegs; j++) {
      const v = (j / radialSegs) * Math.PI * 2;
      const sin = Math.sin(v);
      const cos = Math.cos(v);
      const nx = cos * N.x + sin * B.x;
      const ny = cos * N.y + sin * B.y;
      const nz = cos * N.z + sin * B.z;
      positions.push(pt.x + r * nx, pt.y + r * ny, pt.z + r * nz);
      normals.push(nx, ny, nz);
      uvs.push(j / radialSegs, t * 4);
    }
  }

  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * (radialSegs + 1) + j;
      const b = (i + 1) * (radialSegs + 1) + j;
      const c = (i + 1) * (radialSegs + 1) + (j + 1);
      const d = i * (radialSegs + 1) + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function buildSpeciesTrunkGeometry(spec: TreeSpeciesDef, seed = 101): THREE.BufferGeometry {
  if (spec.trunk <= 0) {
    // Invisible tiny dummy for trunkless shrubs
    const g = new THREE.BoxGeometry(0.01, 0.01, 0.01);
    g.translate(0, -10, 0);
    return g;
  }

  const rng = createSeededRng(seed + spec.id * 37);
  const parts: THREE.BufferGeometry[] = [];

  if (spec.name === 'bamboo') {
    for (let i = 0; i < 9; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = 0.2 + rng() * 1.45;
      const cx = Math.cos(ang) * rad;
      const cz = Math.sin(ang) * rad;
      const h = 8.2 + rng() * 4.2;
      parts.push(
        buildTaperedTube(
          [
            [cx, -0.4, cz],
            [cx * 1.12, h * 0.5, cz * 1.12],
            [cx * 1.65, h, cz * 1.65],
          ],
          (t) => 0.115 * (1 - 0.58 * t),
          6,
          5,
        ),
      );
    }
    return mergeGeometries(parts);
  }

  const balls = spec.balls;
  const topBall = balls.reduce((best, b) => (b[1] > best[1] ? b : best), balls[0]);
  const baseRadius = spec.trunk;
  const leanX = (rng() - 0.5) * 1.1;
  const leanZ = (rng() - 0.5) * 0.8;
  const minLobeY = Math.min(...balls.map((b) => b[1] - b[4]));
  const fork = new THREE.Vector3(leanX * 0.7, minLobeY * 0.78, leanZ * 0.7);

  // Main trunk with organic taper & flare at roots
  parts.push(
    buildTaperedTube(
      [
        [0, -1.2, 0],
        [leanX * 0.25, minLobeY * 0.32, leanZ * 0.15],
        [fork.x, fork.y, fork.z],
        [topBall[0] * 0.6, (minLobeY + topBall[1]) * 0.5, topBall[2] * 0.6],
        [topBall[0], topBall[1] - 0.3, topBall[2]],
      ],
      (t) => baseRadius * (1.28 - 1.08 * t) * (1 + 0.85 * Math.max(0, 1 - t * 8)),
      8,
      7,
    ),
  );

  // 5 exposed splayed root buttresses
  for (let r = 0; r < 5; r++) {
    const a = r * ((Math.PI * 2) / 5) + rng() * 0.4;
    parts.push(
      buildTaperedTube(
        [
          [0, 0.55, 0],
          [Math.cos(a) * baseRadius * 1.45, 0.1, Math.sin(a) * baseRadius * 1.45],
          [Math.cos(a) * baseRadius * 2.9, -0.45, Math.sin(a) * baseRadius * 2.9],
        ],
        (t) => baseRadius * 0.42 * (1 - 0.72 * t),
        4,
        4,
      ),
    );
  }

  // Secondary limbs reaching out into each canopy lobe
  for (const b of balls) {
    if (b === topBall) continue;
    const startY = spec.name === 'pine' ? b[1] - 0.5 : THREE.MathUtils.lerp(fork.y, b[1], 0.15 + 0.2 * rng());
    const start =
      spec.name === 'pine'
        ? new THREE.Vector3(fork.x * 0.8, startY, fork.z * 0.8)
        : new THREE.Vector3(fork.x, startY, fork.z);
    parts.push(
      buildTaperedTube(
        [
          [start.x, start.y, start.z],
          [(start.x + b[0]) * 0.55, THREE.MathUtils.lerp(startY, b[1], 0.38), (start.z + b[2]) * 0.55],
          [b[0], b[1] - 0.1, b[2]],
        ],
        (t) => baseRadius * 0.48 * (1 - 0.7 * t),
        4,
        5,
      ),
    );
  }

  return mergeGeometries(parts);
}

export function buildSpeciesCanopyGeometry(spec: TreeSpeciesDef, seed = 202): THREE.BufferGeometry {
  const rng = createSeededRng(seed + spec.id * 71);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const aLeaf: number[] = []; // x = shade/height factor, y = leaf random, z = tip flutter weight
  const indices: number[] = [];

  const totalWeight = spec.balls.reduce((acc, b) => acc + b[3] * b[3], 0);
  const maxY = Math.max(...spec.balls.map((b) => b[1] + b[4]));
  const minY = Math.min(...spec.balls.map((b) => b[1] - b[4]));
  const col = spec.leafSlot % 4;
  const row = Math.floor(spec.leafSlot / 4);
  const u0 = col * 0.25;
  const v0 = 1 - (row + 1) * 0.5; // CanvasTexture flipY = true default in Three.js!

  const upTmp = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const center = new THREE.Vector3();
  const vPos = new THREE.Vector3();

  for (let bi = 0; bi < spec.balls.length; bi++) {
    const ball = spec.balls[bi];
    const [bx, by, bz, rx, ry] = ball;
    const count = Math.max(4, Math.round((spec.cardCount * rx * rx) / totalWeight));

    for (let i = 0; i < count; i++) {
      const s = (i + 0.5) / count;
      const yy = 1 - 2 * s * (spec.hang ? 0.8 : 0.93);
      const phi = i * 2.39996 + bi;
      const radXZ = Math.sqrt(Math.max(0, 1 - yy * yy));
      const m = new THREE.Vector3(Math.cos(phi) * radXZ, yy, Math.sin(phi) * radXZ);
      const rScale = 0.72 + 0.34 * rng();
      center.set(bx + m.x * rx * rScale, by + m.y * ry * rScale, bz + m.z * rx * rScale);

      // Cull buried interior cards overlapping adjacent lobes
      let overlap = 0;
      for (const other of spec.balls) {
        if (other === ball) continue;
        const d = Math.hypot(
          (center.x - other[0]) / other[3],
          (center.y - other[1]) / other[4],
          (center.z - other[2]) / other[3],
        );
        overlap = Math.max(overlap, 1 - d);
      }
      if (overlap > 0.32) continue;

      const cardSize = spec.leafSize * (0.76 + 0.48 * rng());
      dir
        .copy(m)
        .add(
          new THREE.Vector3(
            (rng() - 0.5) * 1.05,
            (rng() - 0.5) * 0.9 + (spec.hang ? 0 : 0.25),
            (rng() - 0.5) * 1.05,
          ),
        )
        .normalize();

      if (spec.hang) {
        dir.y *= 0.15;
        dir.normalize();
        upTmp.set(rng() - 0.5, 1, rng() - 0.5);
      } else {
        upTmp.set(rng() - 0.5, rng() - 0.5, rng() - 0.5);
      }
      if (upTmp.lengthSq() < 0.01) upTmp.set(0, 1, 0);
      right.crossVectors(upTmp, dir).normalize();
      up.crossVectors(dir, right).normalize();

      norm
        .set(m.x, m.y * 1.1 + 0.12, m.z)
        .multiplyScalar(0.75)
        .add(new THREE.Vector3(center.x / 5, (center.y - (maxY + minY) * 0.5) / 5, center.z / 5))
        .normalize();

      const hNorm = (center.y - minY) / Math.max(0.5, maxY - minY);
      const innerShadow = rScale < 0.82 ? (0.82 - rScale) * 3.0 : 0;
      const shadeVal = hNorm * 0.55 + 0.3 * Math.max(0, m.y) - innerShadow - overlap * 0.55 + (rng() - 0.5) * 0.22;
      const rndVal = rng();
      const baseVertex = positions.length / 3;

      const corners: ReadonlyArray<readonly [number, number]> = [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ];
      for (const [gx, gy] of corners) {
        const yOff = spec.hang ? gy - 0.28 : gy;
        vPos
          .copy(center)
          .addScaledVector(right, gx * cardSize)
          .addScaledVector(up, yOff * cardSize)
          .addScaledVector(dir, -Math.abs(gx * gy) * cardSize * 0.45);
        positions.push(vPos.x, vPos.y, vPos.z);
        normals.push(norm.x, norm.y, norm.z);
        uvs.push(
          u0 + (gx + 0.5) * 0.244 + 0.003,
          v0 + (gy + 0.5) * 0.488 + 0.006,
        );
        aLeaf.push(shadeVal, rndVal, spec.hang ? 0.3 - gy : 0.6 + 0.4 * Math.abs(gx + gy));
      }

      indices.push(baseVertex, baseVertex + 1, baseVertex + 2, baseVertex, baseVertex + 2, baseVertex + 3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aLeaf', new THREE.Float32BufferAttribute(aLeaf, 3));
  geo.setIndex(indices);
  return geo;
}

export function createTreeBarkMaterial(
  shared: SharedShaderUniforms,
  barkHex: string,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      uBarkCol: { value: new THREE.Color(barkHex) },
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute vec4 aInstMeta; // x = hue, y = tone, z = seed, w = scale
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying float vSeed;

      void main() {
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float g = gustAt(base.xz);
        float h = max(w.y - base.y, 0.0);
        float bend = h * h * 0.0028 * (g * 0.9 + 0.14 * sin(uTime * 1.7 + aInstMeta.z * 6.28));
        w.xz += vec2(0.83, 0.55) * bend;

        vW = w.xyz;
        vN = normalize(mat3(instanceMatrix) * normal);
        vU = uv;
        vSeed = aInstMeta.z;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform vec3 uBarkCol;
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying float vSeed;

      void main() {
        vec3 n = normalize(vN);
        float b = texture(tBrush, vec2(vU.y * 0.25, vU.x * 1.4 + vSeed)).r;
        float b2 = texture(tN, vec2(vU.x * 1.8, vU.y * 0.35 + vSeed)).b;
        vec3 col = uBarkCol * (0.65 + 0.65 * b) * (0.85 + 0.30 * b2);
        vec3 o = paintLit(col, n, 0.92, 0.72 + 0.28 * clamp(vU.y * 0.25, 0.0, 1.0));
        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createTreeLeafMaterial(
  shared: SharedShaderUniforms,
  spec: TreeSpeciesDef,
  leafAtlas: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaTest: 0.32,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      tLeaf: { value: leafAtlas },
      uPal0: { value: new THREE.Color(spec.pal[0]) },
      uPal1: { value: new THREE.Color(spec.pal[1]) },
      uPal2: { value: new THREE.Color(spec.pal[2]) },
      uBlossom: { value: spec.blossom ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute vec3 aLeaf;
      attribute vec4 aInstMeta; // x = hue, y = tone, z = seed, w = scale
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying vec4 vT;

      void main() {
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float g = gustAt(base.xz);
        float h = max(w.y - base.y, 0.0);
        float ph = aLeaf.y;
        float fl = aLeaf.z;

        // Trunk bend + leaf flutter + biplane slipstream wake
        float bend = h * h * 0.0028 * (g * 0.9 + 0.14 * sin(uTime * 1.7 + aInstMeta.z * 6.28));
        w.xz += vec2(0.83, 0.55) * bend;
        w.xz += vec2(sin(uTime * 4.8 + ph * 40.0), cos(uTime * 4.1 + ph * 31.0)) * (0.04 + 0.08 * g) * fl;
        w.y += sin(uTime * 5.8 + ph * 23.0) * (0.02 + 0.06 * g) * fl;

        vec3 hv = w.xyz - uHero.xyz;
        float hd = dot(hv, hv);
        w.xyz += normalize(hv + vec3(0.001)) * 1.15 * exp(-hd * 0.045) * fl * uHero.w;

        vW = w.xyz;
        vN = normalize(mat3(instanceMatrix) * normal);
        vU = uv;
        vT = vec4(aLeaf.x, aInstMeta.y, aInstMeta.x, ph);
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform sampler2D tLeaf;
      uniform vec3 uPal0;
      uniform vec3 uPal1;
      uniform vec3 uPal2;
      uniform float uBlossom;
      varying vec3 vW;
      varying vec3 vN;
      varying vec2 vU;
      varying vec4 vT;

      void main() {
        vec4 tex = texture(tLeaf, vU);
        if (tex.a < 0.36) discard;

        vec3 V = normalize(uCam - vW);
        vec3 n = normalize(vN);
        if (dot(n, V) < 0.0) n = -n;

        float t = clamp(tex.r * 0.72 + vT.x * 0.58 + (vT.y - 0.5) * 0.36, 0.0, 1.0);
        vec3 col = mix(uPal0, uPal1, smoothstep(0.04, 0.50, t));
        col = mix(col, uPal2, smoothstep(0.50, 0.98, t));
        col *= mix(vec3(0.90, 1.02, 1.10), vec3(1.12, 1.0, 0.82), clamp(tex.g * 0.45 + vT.z * 0.65, 0.0, 1.0));

        if (uBlossom < 0.5) {
          col = mix(col, vec3(0.16, 0.09, 0.07), tex.b * 0.78);
        } else {
          col = mix(col, vec3(0.24, 0.12, 0.14), smoothstep(0.55, 0.95, tex.b) * 0.65);
        }

        float ao = 0.48 + 0.60 * clamp(vT.x + 0.25, 0.0, 1.0);
        float vis = mix(0.65, 1.0, smoothstep(-0.1, 0.45, vT.x));
        vec3 o = paintLit(col, n, vis, ao);

        // Subsurface foliage sunlight transmission & rim glow
        float nd = dot(n, uSunDir);
        float trans = pow(max(dot(-V, uSunDir), 0.0), 2.5);
        o += col * uSunCol * vis * (trans * 0.78 + 0.16 * smoothstep(0.2, -0.6, nd));
        float rim = pow(1.0 - max(dot(n, V), 0.0), 2.5) * smoothstep(-0.1, 0.6, nd);
        o += uSunCol * (col * 0.42 + 0.04) * rim * vis * 0.55;

        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createRiceShootMaterial(
  shared: SharedShaderUniforms,
  leafAtlas: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaTest: 0.35,
    uniforms: {
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunCol: shared.uSunCol,
      uFillCol: shared.uFillCol,
      uBounceCol: shared.uBounceCol,
      uCam: shared.uCam,
      uHero: shared.uHero,
      uHeroF: shared.uHeroF,
      uSkim: shared.uSkim,
      tN: shared.tN,
      tBrush: shared.tBrush,
      tH: shared.tH,
      uHR: shared.uHR,
      tLeaf: { value: leafAtlas },
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      attribute vec4 aInstMeta;
      varying vec3 vW;
      varying vec2 vU;
      varying float vK;

      void main() {
        vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float g = gustAt(base.xz);
        float tip = clamp(position.y, 0.0, 1.0);
        float ph = aInstMeta.z * 40.0;
        w.xz += (vec2(0.83, 0.55) * (0.14 + 0.45 * g * g) + vec2(sin(uTime * 3.1 + ph), cos(uTime * 2.6 + ph)) * 0.08) * tip * tip;

        vW = w.xyz;
        vU = uv;
        vK = aInstMeta.z;
        gl_Position = projectionMatrix * viewMatrix * w;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform sampler2D tLeaf;
      varying vec3 vW;
      varying vec2 vU;
      varying float vK;

      void main() {
        // Sample slot (col 3, row 1 -> u: 0.75..1.0, v: 0.0..0.5)
        vec2 u = vec2(0.752 + vU.x * 0.244, 0.006 + vU.y * 0.488);
        vec4 t = texture(tLeaf, u);
        if (t.a < 0.36) discard;
        vec3 c = mix(vec3(0.16, 0.48, 0.06), vec3(0.52, 0.78, 0.12), vU.y * 0.72 + 0.28 * vK) * (0.72 + 0.58 * t.r);
        vec3 n = normalize(vec3(0.0, 1.0, 0.0) + 0.22 * uSunDir);
        vec3 V = normalize(vW - uCam);
        vec3 o = paintLit(c, n, 0.94, 0.55 + 0.45 * vU.y);
        o += c * uSunCol * vU.y * (0.12 + 0.65 * pow(max(dot(normalize(vec3(V.x, 0.0, V.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0), 3.0));
        gl_FragColor = vec4(applyAir(o, vW), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
