import * as THREE from 'three';
import {
  BellItem,
  ISLAND_CENTER,
  LAKE_BASIN,
  LANTERN_STREET,
  OVERLOOK,
  SHRINE_GATE,
  TORII_GATES,
  WATERFALL,
  clamp,
  lerp,
  nearestPathSample,
  smoothstep,
} from './spline';
import {
  TERRAIN_STEP,
  createSeededRng,
  fbm2,
  groundHeightAt,
  lakeProfile,
  riceElevation,
  riceMask,
  riverNorthDist,
  roadClearance,
  upperRiverDist,
  villageMeadowMask,
} from './terrain';
import type { FlightSnapshot, TreeHitResult } from './flight';
import type { ProceduralTextures } from './textures';
import {
  SharedShaderUniforms,
  createAquaticReedMaterial,
  createCliffRockMaterial,
  createCloudClusterMaterial,
  createGrassFieldMaterial,
  createMistMaterial,
  createRainbowMaterial,
  createSharedShaderUniforms,
  createSkyMaterial,
  createSplashMaterial,
  createTerrainMaterial,
  createToriiShaderMaterial,
  createVillageHouseMaterial,
  createWaterShaderMaterial,
  createWaterfallMaterial,
} from './shaders';
import {
  TREE_SPECIES,
  buildSpeciesCanopyGeometry,
  buildSpeciesTrunkGeometry,
  createRiceShootMaterial,
  createTreeBarkMaterial,
  createTreeLeafMaterial,
} from './foliage';

interface TreeEntry {
  kind: number;
  x: number;
  y: number;
  z: number;
  s: number;
  rot: number;
  radius: number;
  height: number;
  pink: number;
  hue: number;
  tone: number;
  seed: number;
}

interface ParticleSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  size: number;
  r: number;
  g: number;
  b: number;
}

const POOL_SIZE = 384;
const FOAM_POOL_SIZE = 160;

export class ParticlePool {
  private readonly mesh: THREE.InstancedMesh;
  private readonly foamMesh: THREE.InstancedMesh;
  private readonly slots: ParticleSlot[] = [];
  private readonly foamSlots: ParticleSlot[] = [];
  private cursor = 0;
  private foamCursor = 0;
  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene, glowTex: THREE.Texture, splashTex: THREE.Texture) {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      map: glowTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, POOL_SIZE);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < POOL_SIZE; i++) {
      this.slots.push({
        active: false,
        age: 0,
        life: 1,
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        size: 0,
        r: 1,
        g: 1,
        b: 1,
      });
      this.dummy.position.set(0, -9999, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.tmpColor.setRGB(1, 1, 1));
    }
    scene.add(this.mesh);

    const foamMat = new THREE.MeshBasicMaterial({
      map: splashTex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.foamMesh = new THREE.InstancedMesh(geo, foamMat, FOAM_POOL_SIZE);
    this.foamMesh.frustumCulled = false;
    this.foamMesh.renderOrder = 21;
    this.foamMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < FOAM_POOL_SIZE; i++) {
      this.foamSlots.push({
        active: false,
        age: 0,
        life: 1,
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        size: 0,
        r: 1,
        g: 1,
        b: 1,
      });
      this.dummy.position.set(0, -9999, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.foamMesh.setMatrixAt(i, this.dummy.matrix);
      this.foamMesh.setColorAt(i, this.tmpColor.setRGB(0.92, 0.98, 1));
    }
    scene.add(this.foamMesh);
  }

  private spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    gravity: number,
    r: number,
    g: number,
    b: number,
  ) {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % POOL_SIZE;
    slot.active = true;
    slot.age = 0;
    slot.life = life;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.gravity = gravity;
    slot.size = size;
    slot.r = r;
    slot.g = g;
    slot.b = b;
  }

  private spawnFoam(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    gravity: number,
    r: number,
    g: number,
    b: number,
  ) {
    const slot = this.foamSlots[this.foamCursor];
    this.foamCursor = (this.foamCursor + 1) % FOAM_POOL_SIZE;
    slot.active = true;
    slot.age = 0;
    slot.life = life;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.gravity = gravity;
    slot.size = size;
    slot.r = r;
    slot.g = g;
    slot.b = b;
  }

  burstBell(x: number, y: number, z: number) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + Math.random() * 0.3;
      const up = (Math.random() - 0.25) * 14;
      const spd = 6 + Math.random() * 12;
      const isGold = i % 3 !== 0;
      this.spawn(
        x,
        y,
        z,
        Math.cos(a) * spd,
        up,
        Math.sin(a) * spd,
        0.55 + Math.random() * 0.45,
        0.7 + Math.random() * 0.9,
        -6,
        1.0,
        isGold ? 0.82 : 0.96,
        isGold ? 0.28 : 0.78,
      );
    }
  }

  burstLeaves(x: number, y: number, z: number, pink: boolean) {
    for (let i = 0; i < 12; i++) {
      this.spawn(
        x + (Math.random() - 0.5) * 2,
        y + (Math.random() - 0.5) * 1.5,
        z + (Math.random() - 0.5) * 2,
        (Math.random() - 0.5) * 9,
        2 + Math.random() * 6,
        (Math.random() - 0.5) * 9,
        0.8 + Math.random() * 0.6,
        0.55 + Math.random() * 0.45,
        -4,
        pink ? 1.0 : 0.38,
        pink ? 0.64 : 0.74,
        pink ? 0.76 : 0.22,
      );
    }
  }

  burstSplash(x: number, y: number, z: number) {
    for (let i = 0; i < 12; i++) {
      this.spawnFoam(
        x + (Math.random() - 0.5) * 2.0,
        Math.max(0.15, y),
        z + (Math.random() - 0.5) * 2.0,
        (Math.random() - 0.5) * 9,
        3.5 + Math.random() * 7.5,
        (Math.random() - 0.5) * 9,
        0.5 + Math.random() * 0.38,
        0.95 + Math.random() * 1.15,
        -13,
        0.88,
        0.96,
        1.0,
      );
    }
  }

  emitWingTrail(state: FlightSnapshot) {
    if (state.skim > 0.22) {
      this.spawnFoam(
        state.p.x + (Math.random() - 0.5) * 1.2,
        Math.max(0.18, state.p.y - 0.7),
        state.p.z + (Math.random() - 0.5) * 1.2,
        (Math.random() - 0.5) * 3.8,
        2.2 + Math.random() * 3.5,
        (Math.random() - 0.5) * 3.8,
        0.48,
        0.85 + state.skim * 1.2,
        -8,
        0.9,
        0.97,
        1.0,
      );
    }
    if (state.boost < 0.25 && state.skim < 0.2) return;
    const cos = Math.cos(state.yaw);
    const sin = Math.sin(state.yaw);
    for (const side of [-1, 1]) {
      const wx = state.p.x + cos * side * 3.1;
      const wy = state.p.y + 1.45 - Math.sin(state.roll) * side * 3.1;
      const wz = state.p.z - sin * side * 3.1;
      this.spawn(
        wx,
        wy,
        wz,
        (Math.random() - 0.5) * 0.4,
        0.1,
        (Math.random() - 0.5) * 0.4,
        0.42,
        0.38 + state.boost * 0.35,
        0,
        1.0,
        0.97,
        0.9,
      );
    }
  }

  update(dt: number, camera: THREE.Camera) {
    const updatePool = (
      slots: ParticleSlot[],
      mesh: THREE.InstancedMesh,
      count: number,
      fadeColor: boolean,
    ) => {
      for (let i = 0; i < count; i++) {
        const s = slots[i];
        if (!s.active) continue;
        s.age += dt;
        if (s.age >= s.life) {
          s.active = false;
          this.dummy.position.set(0, -9999, 0);
          this.dummy.scale.setScalar(0.001);
          this.dummy.updateMatrix();
          mesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        s.vy += s.gravity * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.z += s.vz * dt;
        const t = s.age / s.life;
        const fade = Math.sin(Math.min(1, t) * Math.PI);
        this.dummy.position.set(s.x, s.y, s.z);
        this.dummy.quaternion.copy(camera.quaternion);
        this.dummy.scale.setScalar(Math.max(0.01, s.size * (fadeColor ? fade : 0.55 + 0.65 * fade)));
        this.dummy.updateMatrix();
        mesh.setMatrixAt(i, this.dummy.matrix);
        const mult = fadeColor ? fade : 0.78 + 0.22 * fade;
        this.tmpColor.setRGB(s.r * mult, s.g * mult, s.b * mult);
        mesh.setColorAt(i, this.tmpColor);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };

    updatePool(this.slots, this.mesh, POOL_SIZE, true);
    updatePool(this.foamSlots, this.foamMesh, FOAM_POOL_SIZE, false);
  }
}

export class ValleyWorld {
  readonly fx: ParticlePool;
  readonly shared: SharedShaderUniforms;
  private readonly bellsBody: THREE.InstancedMesh;
  private readonly bellsRing: THREE.InstancedMesh;
  private readonly bellsRibbon: THREE.InstancedMesh;
  private readonly clouds: THREE.InstancedMesh;
  private readonly cloudData: Array<{
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    rot: number;
    spd: number;
  }>;
  private readonly cranes: THREE.InstancedMesh;
  private readonly craneData: Array<{ cx: number; cy: number; cz: number; r: number; spd: number; phase: number }>;
  private readonly lanterns: THREE.InstancedMesh;
  private readonly lanternData: Array<{ x: number; y: number; z: number; phase: number }>;
  private readonly treeCells = new Map<string, TreeEntry[]>();
  private readonly cellSize = 32;
  private readonly dummy = new THREE.Object3D();
  private trailTimer = 0;

  constructor(scene: THREE.Scene, textures: ProceduralTextures) {
    this.shared = createSharedShaderUniforms(textures);
    this.fx = new ParticlePool(scene, textures.softGlow, textures.splashTex);

    // 1. Sky dome + panoramic Ghibli cumulus horizon + morning sun
    this.buildSky(scene, textures.softGlow);

    // 2. Terrain mesh with custom stratified rock, shore, road, & wildflower shader
    this.buildTerrain(scene);

    // 3. Lake, Rivers, & Rice Terrace Water (depth-tinted reflective GLSL water shader)
    this.buildWater(scene);

    // 4. Stratified Mossy Rock Gorge + Multi-Layer Waterfall + Rising Mist + Splashes + Rainbow
    this.buildWaterfallFeature(scene);
    this.buildPlungeSplashes(scene, textures.splashTex);

    // 5. Towering Giant Crimson Shrine Gate (u=8.1), 9 Sculpted Torii Gates, Bridge, & Overlook Pavilion
    this.buildLandmarks(scene);

    // 6. Sculpted Multi-Part Village Houses, Animated Rice Shoots, Aquatic Reeds & Meadow Grass
    const houseBlocks = this.buildVillage(scene);
    this.buildRiceShoots(scene, textures.leafAtlas);
    this.buildAquaticReeds(scene, textures.leafAtlas);
    this.buildGrassField(scene, textures.leafAtlas);

    // 7. Multi-Species Forest (sculpted trunks/roots/branches + painterly alpha leaf-card canopies)
    this.buildForest(scene, houseBlocks, textures.leafAtlas);

    // 8. Floating Lantern Street
    const { lanterns, lanternData } = this.buildLanterns(scene);
    this.lanterns = lanterns;
    this.lanternData = lanternData;

    // 9. Volumetric Drifting Ghibli Cumulus Cloud Clusters
    const { clouds, cloudData } = this.buildClouds(scene);
    this.clouds = clouds;
    this.cloudData = cloudData;

    // 10. Soaring White Cranes & Lake Ducks
    const { cranes, craneData } = this.buildWildlife(scene);
    this.cranes = cranes;
    this.craneData = craneData;

    // 11. 26 Golden Bells
    const { bellsBody, bellsRing, bellsRibbon } = this.buildBellsMesh(scene);
    this.bellsBody = bellsBody;
    this.bellsRing = bellsRing;
    this.bellsRibbon = bellsRibbon;
  }

  private buildSky(scene: THREE.Scene, glowTex: THREE.Texture) {
    const skyGeo = new THREE.SphereGeometry(2800, 48, 28);
    const skyMat = createSkyMaterial(this.shared);
    const sky = new THREE.Mesh(skyGeo, skyMat);
    scene.add(sky);

    // Warm sun glow halo
    const sunSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffe4b2,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      }),
    );
    sunSprite.position.set(1100, 720, -1500);
    sunSprite.scale.set(440, 440, 1);
    scene.add(sunSprite);
  }

  private buildTerrain(scene: THREE.Scene) {
    const width = 2100;
    const depth = 2250;
    const segX = 180;
    const segZ = 192;
    const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geo.rotateX(-Math.PI / 2);
    geo.translate(20, 0, 320);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const tmpCol = new THREE.Color();

    const cMeadow = new THREE.Color(0x5c9e3c);
    const cLush = new THREE.Color(0x3a762d);
    const cDrySlope = new THREE.Color(0x839452);
    const cRock = new THREE.Color(0x6d635c);
    const cHighPeak = new THREE.Color(0x4b6254);
    const cSand = new THREE.Color(0xcab68a);
    const cRoad = new THREE.Color(0xc4a272);
    const cRiceWall = new THREE.Color(0x4d7e2a);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = groundHeightAt(x, z);
      pos.setY(i, y);

      const hL = groundHeightAt(x - 2, z);
      const hR = groundHeightAt(x + 2, z);
      const hD = groundHeightAt(x, z - 2);
      const hU = groundHeightAt(x, z + 2);
      const slope = Math.hypot(hR - hL, hU - hD) / 4;

      const noise = fbm2(x * 0.015, z * 0.015, 3);
      tmpCol.copy(cLush).lerp(cMeadow, clamp(noise * 1.4 - 0.1));

      const meadow = villageMeadowMask(x, z);
      if (meadow > 0.05) {
        tmpCol.lerp(cMeadow, meadow * 0.55);
      }

      const rm = riceMask(x, z);
      if (rm > 0.2) {
        tmpCol.lerp(cRiceWall, rm * 0.78);
      }

      const rockMix = smoothstep(0.42, 0.95, slope + (noise - 0.5) * 0.22);
      tmpCol.lerp(cDrySlope, smoothstep(0.22, 0.5, slope) * 0.5);
      tmpCol.lerp(cRock, rockMix);
      if (y > 80) {
        tmpCol.lerp(cHighPeak, smoothstep(80, 145, y) * 0.45);
      }

      const rd = Math.min(riverNorthDist(x, z), upperRiverDist(x, z));
      const lakeD = Math.abs(lakeProfile(x, z));
      if (y < 1.8 || rd < 9 || lakeD < 8) {
        const shore = Math.max(smoothstep(2.2, 0.2, y), smoothstep(9, 4, rd));
        tmpCol.lerp(cSand, shore * 0.72);
      }

      const roadD = roadClearance(x, z);
      if (roadD < 1.2 && y > 0.3) {
        tmpCol.lerp(cRoad, smoothstep(1.2, -0.4, roadD) * 0.78);
      }

      colors[i * 3] = tmpCol.r;
      colors[i * 3 + 1] = tmpCol.g;
      colors[i * 3 + 2] = tmpCol.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainMat = createTerrainMaterial(this.shared);
    const terrain = new THREE.Mesh(geo, terrainMat);
    terrain.receiveShadow = true;
    scene.add(terrain);
  }

  private createWaterMesh(
    positions: number[],
    aFValues: number[],
    indices: number[],
    mat: THREE.Material,
    renderOrder = 9,
  ) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('aF', new THREE.Float32BufferAttribute(aFValues, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = renderOrder;
    return mesh;
  }

  private buildWater(scene: THREE.Scene) {
    const waterMat = createWaterShaderMaterial(this.shared);

    // 1. Main Valley Lake & North River grid (y = 0)
    {
      const pos: number[] = [];
      const aF: number[] = [];
      const idx: number[] = [];
      const nx = 14;
      const nz = 14;
      for (let iz = 0; iz <= nz; iz++) {
        for (let ix = 0; ix <= nx; ix++) {
          pos.push(-350 + ix * 55, 0.04, -460 + iz * 52);
          aF.push(-1, 0);
        }
      }
      for (let iz = 0; iz < nz; iz++) {
        for (let ix = 0; ix < nx; ix++) {
          const h = iz * (nx + 1) + ix;
          idx.push(h, h + nx + 1, h + 1, h + 1, h + nx + 1, h + nx + 2);
        }
      }
      scene.add(this.createWaterMesh(pos, aF, idx, waterMat, 9));
    }

    // 2. Plunge Pool Basin at base of waterfall (x: -22, z: 488, y: 13.4)
    {
      const pos: number[] = [LAKE_BASIN.x, LAKE_BASIN.y, LAKE_BASIN.z];
      const aF: number[] = [-1, 0];
      const idx: number[] = [];
      const segs = 40;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pos.push(LAKE_BASIN.x + Math.cos(a) * 44, LAKE_BASIN.y, LAKE_BASIN.z + Math.sin(a) * 62);
        aF.push(-1, 0);
        if (i > 0) idx.push(0, i + 1, i);
      }
      scene.add(this.createWaterMesh(pos, aF, idx, waterMat, 9));
    }

    // 3. Upper River Cascade connecting Plunge Pool (z=460, y=13.4) to Lake (z=205, y=0)
    {
      const curvePts = [
        new THREE.Vector3(-26, 0, 470),
        new THREE.Vector3(-30, 0, 440),
        new THREE.Vector3(-34, 0, 410),
        new THREE.Vector3(-46, 0, 380),
        new THREE.Vector3(-62, 0, 340),
        new THREE.Vector3(-70, 0, 300),
        new THREE.Vector3(-66, 0, 262),
        new THREE.Vector3(-60, 0, 225),
        new THREE.Vector3(-58, 0, 205),
      ];
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const len = curve.getLength();
      const segs = 72;
      const pos: number[] = [];
      const aF: number[] = [];
      const idx: number[] = [];

      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const p = curve.getPointAt(t);
        const tan = curve.getTangentAt(t);
        const y = lerp(LAKE_BASIN.y - 0.15, 0.04, smoothstep(450, 215, p.z));
        for (let k = 0; k < 5; k++) {
          const w = (k / 2 - 1) * 9.5;
          pos.push(p.x - tan.z * w, y, p.z + tan.x * w);
          aF.push(-2, t * len);
        }
        if (i > 0) {
          for (let k = 0; k < 4; k++) {
            const base = (i - 1) * 5 + k;
            idx.push(base, base + 5, base + 1, base + 1, base + 5, base + 6);
          }
        }
      }
      scene.add(this.createWaterMesh(pos, aF, idx, waterMat, 9));
    }

    // 4. Terraced Rice Paddy Water Pools (stepped pools nestled inside terraced rice dikes)
    {
      const pos: number[] = [];
      const aF: number[] = [];
      const idx: number[] = [];
      const nx = 72;
      const nz = 56;
      const w = 236;
      const d = 165;
      const cellWater: boolean[] = [];

      for (let iz = 0; iz <= nz; iz++) {
        const z = 223 + (iz / nz) * d;
        for (let ix = 0; ix <= nx; ix++) {
          const x = -106 + (ix / nx) * w;
          const mask = riceMask(x, z);
          const gy = groundHeightAt(x, z);
          const inside = mask > 0.66 && Math.abs(x - 12) < 92 && upperRiverDist(x, z) > 8.5;
          const y = inside ? gy + 0.14 : gy - 0.8;
          cellWater.push(inside);
          pos.push(x, y, z);
          aF.push(1, 0);
        }
      }
      for (let iz = 0; iz < nz; iz++) {
        for (let ix = 0; ix < nx; ix++) {
          const h = iz * (nx + 1) + ix;
          const i1 = h + 1;
          const i2 = h + nx + 1;
          const i3 = h + nx + 2;
          if (cellWater[h] && cellWater[i1] && cellWater[i2] && cellWater[i3]) {
            idx.push(h, i2, i1, i1, i2, i3);
          }
        }
      }
      scene.add(this.createWaterMesh(pos, aF, idx, waterMat, 8));
    }
  }

  private buildWaterfallFeature(scene: THREE.Scene) {
    // 1. Sculpted Stratified Mossy Rock Escarpment framing the Waterfall Gorge
    {
      const cols = 76;
      const rows = 44;
      const pos: number[] = [];
      const rockAttr: number[] = [];
      const idx: number[] = [];
      const rng = createSeededRng(44);

      const cliffGrid: Array<Array<[number, number]>> = [];
      for (let iz = 0; iz <= cols; iz++) {
        const z = lerp(438, 590, iz / cols);
        let xCursor = -70;
        const rowPts: Array<[number, number]> = [];
        for (let iy = rows; iy >= 0; iy--) {
          const y = lerp(8, 120, iy / rows);
          const hasRock = groundHeightAt(xCursor, z) >= y;
          if (hasRock) {
            let x = xCursor;
            while (x < 8 && groundHeightAt(x + 3, z) >= y) x += 3;
            let lo = x;
            let hi = x + 3;
            for (let k = 0; k < 4; k++) {
              const mid = (lo + hi) * 0.5;
              if (groundHeightAt(mid, z) >= y) lo = mid;
              else hi = mid;
            }
            xCursor = lo;
          }
          rowPts[iy] = [xCursor, y];
        }
        cliffGrid.push(rowPts);
      }

      const rockJitter = (a: number, b: number) => {
        const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
        return h - Math.floor(h);
      };

      for (let iz = 0; iz <= cols; iz++) {
        const z = lerp(438, 590, iz / cols);
        for (let iy = 0; iy <= rows; iy++) {
          const [cx, cy] = cliffGrid[iz][iy];
          const bed = cy / 8.8 + Math.sin(z * 0.04) * 0.45 + rockJitter(iz * 0.4, iy * 0.2) * 0.15;
          const bx = z / 11 + Math.sin(cy * 0.13) * 0.35;
          const strataStep = 1.65 * (0.4 + 0.6 * rockJitter(Math.floor(bed), Math.floor(bx)));
          const ledge = Math.sin((bed - Math.floor(bed)) * Math.PI) * strataStep;
          const jut = Math.max(0, 1 - Math.abs(z - WATERFALL.z) / 26) * 2.2 * Math.sin(iy * 0.55 + iz * 0.2);
          const dry = clamp((Math.hypot(z - WATERFALL.z, (cy - 45) * 0.28) - 18) / 22);
          const px = cx + ledge + jut + (rng() - 0.5) * 0.45;
          pos.push(px, cy, z);
          rockAttr.push(bed, bx, dry);
        }
      }

      const stride = rows + 1;
      for (let iz = 0; iz < cols; iz++) {
        for (let iy = 0; iy < rows; iy++) {
          const a = iz * stride + iy;
          idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
        }
      }

      const cliffGeo = new THREE.BufferGeometry();
      cliffGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      cliffGeo.setAttribute('aRock', new THREE.Float32BufferAttribute(rockAttr, 3));
      cliffGeo.setIndex(idx);
      cliffGeo.computeVertexNormals();
      const cliffMesh = new THREE.Mesh(cliffGeo, createCliffRockMaterial(this.shared));
      cliffMesh.receiveShadow = true;
      cliffMesh.castShadow = true;
      scene.add(cliffMesh);
    }

    // 2. Sculpted Wet Mossy Boulders flanking the Plunge Pool & Waterfall Rim
    {
      const rockMat = createCliffRockMaterial(this.shared);
      const rng = createSeededRng(707);
      for (let i = 0; i < 24; i++) {
        const a = rng() * Math.PI * 2;
        const rad = 18 + rng() * 22;
        const rx = LAKE_BASIN.x - 8 + Math.cos(a) * rad * 0.7;
        const rz = WATERFALL.z + Math.sin(a) * rad * 1.15;
        const ry = Math.max(LAKE_BASIN.y - 0.8, groundHeightAt(rx, rz) - 0.5);
        const s = 1.6 + rng() * 2.5;
        const bGeo = new THREE.SphereGeometry(s, 14, 10);
        bGeo.scale(1.15 + rng() * 0.4, 0.58 + rng() * 0.25, 1.0 + rng() * 0.35);
        const pAttr = bGeo.attributes.position;
        const rAttr = new Float32Array(pAttr.count * 3);
        for (let v = 0; v < pAttr.count; v++) {
          const lx = pAttr.getX(v);
          const ly = pAttr.getY(v);
          const lz = pAttr.getZ(v);
          const warp = 1 + 0.14 * Math.sin(lx * 1.1 + i) * Math.cos(lz * 1.2);
          const vx = lx * warp + rx;
          const vy = ly * warp + ry;
          const vz = lz * warp + rz;
          pAttr.setXYZ(v, vx, vy, vz);
          rAttr[v * 3] = vy / 4;
          rAttr[v * 3 + 1] = vz / 6;
          rAttr[v * 3 + 2] = 0.65;
        }
        bGeo.setAttribute('aRock', new THREE.BufferAttribute(rAttr, 3));
        bGeo.computeVertexNormals();
        scene.add(new THREE.Mesh(bGeo, rockMat));
      }
    }

    // 3. Multi-Layer Curved Waterfall Sheets + Side Feeder Cascades
    const buildRibbon = (
      centerZ: number,
      halfWidth: number,
      topY: number,
      bottomY: number,
      xOutwardOffset: number,
      seed: number,
      layer: number,
      renderOrder: number,
    ) => {
      const cols = 20;
      const rows = 42;
      const pos: number[] = [];
      const aF: number[] = [];
      const idx: number[] = [];

      for (let iv = 0; iv <= cols; iv++) {
        const u = iv / cols;
        const zBase = centerZ + (u - 0.5) * 2 * halfWidth;
        const wave = 0.55 * Math.sin(u * 19 + seed) + 0.38 * Math.sin(u * 41 + seed * 2);
        let xEdge = -60;
        for (let ir = 0; ir <= rows; ir++) {
          const s = ir / rows;
          const y = topY + 0.5 - (topY + 0.5 - bottomY) * s * (0.35 + 0.65 * s);
          let cliffX = -70;
          for (let tx = -66; tx < 4; tx += 1.5) {
            if (groundHeightAt(tx, zBase) >= y - 0.4) cliffX = tx;
          }
          if (ir === 0) cliffX = Math.max(cliffX, -48);
          const stepX = xEdge + (ir > 0 ? 0.22 * Math.sqrt(s + 0.02) : 0);
          xEdge = Math.max(cliffX + 1.2, ir > 0 ? stepX : cliffX - 0.8);
          const px = xEdge + xOutwardOffset * Math.sqrt(s) + wave * Math.sin(s * 3.1);
          const pz = zBase + (u - 0.5) * 2.5 * s;
          pos.push(px, y, pz);
          aF.push(zBase, s, u);
        }
      }

      const stride = rows + 1;
      for (let iv = 0; iv < cols; iv++) {
        for (let ir = 0; ir < rows; ir++) {
          const a = iv * stride + ir;
          idx.push(a, a + 1, a + stride, a + stride, a + 1, a + stride + 1);
        }
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('aF', new THREE.Float32BufferAttribute(aF, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, createWaterfallMaterial(this.shared, layer));
      mesh.renderOrder = renderOrder;
      mesh.frustumCulled = false;
      scene.add(mesh);
    };

    buildRibbon(WATERFALL.z, 14.5, WATERFALL.top, LAKE_BASIN.y - 1.2, 0.2, 1, 0, 10);
    buildRibbon(WATERFALL.z + 1, 12.0, WATERFALL.top, LAKE_BASIN.y - 1.2, 2.4, 5, 1, 11);
    buildRibbon(WATERFALL.z - 2, 8.0, WATERFALL.top, LAKE_BASIN.y - 1.2, 4.2, 9, 2, 12);
    buildRibbon(WATERFALL.z + 26, 3.4, WATERFALL.top - 3, LAKE_BASIN.y - 1.5, 0.6, 4, 1, 10);
    buildRibbon(WATERFALL.z - 26, 2.8, WATERFALL.top - 11, LAKE_BASIN.y - 1.5, 0.6, 7, 1, 10);

    // 4. Rising Plunge-Pool Spray Mist Billboards (64 billowing sprites)
    {
      const rng = createSeededRng(12);
      const count = 64;
      const quad = new THREE.BufferGeometry();
      quad.setAttribute(
        'position',
        new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
      );
      quad.setIndex([0, 1, 2, 0, 2, 3]);
      const iA = new Float32Array(count * 4);
      const iB = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) {
        const lower = i < 46;
        iA[i * 4 + 0] = -24 + (rng() - 0.35) * (lower ? 22 : 10);
        iA[i * 4 + 1] = LAKE_BASIN.y + (lower ? rng() * 7 : 10 + rng() * 34);
        iA[i * 4 + 2] = WATERFALL.z + (rng() - 0.5) * (lower ? 44 : 26);
        iA[i * 4 + 3] = lower ? 5 + 5 * rng() : 4 + 4 * rng();
        iB[i * 4 + 0] = 0.07 + 0.06 * rng();
        iB[i * 4 + 1] = rng();
        iB[i * 4 + 2] = 9 + 8 * rng();
        iB[i * 4 + 3] = lower ? 0.16 : 0.12;
      }
      quad.setAttribute('iA', new THREE.InstancedBufferAttribute(iA, 4));
      quad.setAttribute('iB', new THREE.InstancedBufferAttribute(iB, 4));
      const mist = new THREE.InstancedMesh(quad, createMistMaterial(this.shared), count);
      mist.frustumCulled = false;
      mist.renderOrder = 22;
      scene.add(mist);
    }

    // 5. Shimmering Waterfall Rainbow Arc
    {
      const rb = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), createRainbowMaterial(this.shared));
      rb.frustumCulled = false;
      rb.renderOrder = 23;
      scene.add(rb);
    }
  }

  private buildPlungeSplashes(scene: THREE.Scene, splashTex: THREE.Texture) {
    const rng = createSeededRng(818);
    const jetCount = 52;
    const ringCount = 18;
    const total = jetCount + ringCount;
    const quad = new THREE.BufferGeometry();
    quad.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
    );
    quad.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    quad.setIndex([0, 1, 2, 0, 2, 3]);

    const mesh = new THREE.InstancedMesh(quad, createSplashMaterial(this.shared, splashTex), total);
    mesh.frustumCulled = false;
    mesh.renderOrder = 21;

    const aMeta = new Float32Array(total * 4);
    for (let i = 0; i < total; i++) {
      const isRing = i >= jetCount;
      const spreadZ = (rng() - 0.5) * (isRing ? 36 : 30);
      const px = (isRing ? -27 : -31) + (rng() - 0.5) * (isRing ? 14 : 9);
      const pz = WATERFALL.z + spreadZ;
      this.dummy.position.set(px, LAKE_BASIN.y + (isRing ? 0.08 : 0.25), pz);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);

      aMeta[i * 4 + 0] = isRing ? 0.28 + rng() * 0.22 : 0.65 + rng() * 0.45;
      aMeta[i * 4 + 1] = rng();
      aMeta[i * 4 + 2] = isRing ? 4.2 + rng() * 6.5 : 2.6 + rng() * 3.8;
      aMeta[i * 4 + 3] = isRing ? 1 : 0;
    }
    quad.setAttribute('aMeta', new THREE.InstancedBufferAttribute(aMeta, 4));
    scene.add(mesh);
  }

  private stampToriiMat(geo: THREE.BufferGeometry, matId: number): THREE.BufferGeometry {
    const count = geo.attributes.position.count;
    const arr = new Float32Array(count);
    arr.fill(matId);
    geo.setAttribute('aMat', new THREE.BufferAttribute(arr, 1));
    if (!geo.attributes.uv) {
      geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    return geo;
  }

  private buildCurvedLintelGeo(
    yMid: number,
    height: number,
    depth: number,
    halfSpan: number,
    upturn: number,
    matId = 0,
  ): THREE.BufferGeometry {
    const segsU = 28;
    const pos: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    const ring = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];

    for (let i = 0; i <= segsU; i++) {
      const u = (i / segsU) * 2 - 1;
      const curveY = yMid + upturn * Math.pow(Math.abs(u), 2.5);
      for (let k = 0; k < 4; k++) {
        const [rz, ry] = ring[k];
        const flare = 1 + 0.03 * (ry + 1);
        pos.push(u * halfSpan * flare, curveY + (ry * height) / 2, (rz * depth) / 2);
        uvs.push(i / segsU, k / 3);
      }
      if (i > 0) {
        const b0 = (i - 1) * 4;
        const b1 = i * 4;
        for (let k = 0; k < 4; k++) {
          const kn = (k + 1) % 4;
          idx.push(b0 + k, b1 + k, b1 + kn, b0 + k, b1 + kn, b0 + kn);
        }
      }
    }
    idx.push(0, 2, 1, 0, 3, 2);
    const last = segsU * 4;
    idx.push(last, last + 1, last + 2, last, last + 2, last + 3);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return this.stampToriiMat(geo, matId);
  }

  private createToriiGroup(
    toriiMat: THREE.Material,
    scale = 1,
    hasPlaque = true,
    hasShide = true,
    hasButtresses = true,
  ): THREE.Group {
    const g = new THREE.Group();
    const pillarH = 14.8 * scale;
    const span = 14.2 * scale;
    const pillarR = 0.72 * scale;
    const m = (geo: THREE.BufferGeometry, matId: number) => this.stampToriiMat(geo, matId);

    for (const side of [-1, 1]) {
      const sub = new THREE.Group();
      sub.position.set(side * (span * 0.5), 0, 0);
      sub.rotation.z = side * 0.028;

      const footing = new THREE.Mesh(
        m(new THREE.CylinderGeometry(pillarR * 1.32, pillarR * 1.54, 9.0 * scale, 12), 1),
        toriiMat,
      );
      footing.position.y = -3.8 * scale;
      sub.add(footing);

      const collarPts = [
        new THREE.Vector2(pillarR * 1.28, 0.55 * scale),
        new THREE.Vector2(pillarR * 1.48, 0.9 * scale),
        new THREE.Vector2(pillarR * 1.42, 1.85 * scale),
        new THREE.Vector2(pillarR * 1.12, 2.2 * scale),
      ];
      sub.add(new THREE.Mesh(m(new THREE.LatheGeometry(collarPts, 14), 1), toriiMat));

      const colPts = [
        new THREE.Vector2(pillarR * 1.04, 2.0 * scale),
        new THREE.Vector2(pillarR * 0.98, pillarH * 0.48),
        new THREE.Vector2(pillarR * 0.88, pillarH - 0.4 * scale),
      ];
      const pillar = new THREE.Mesh(m(new THREE.LatheGeometry(colPts, 14), 0), toriiMat);
      pillar.castShadow = true;
      sub.add(pillar);

      const capRing = new THREE.Mesh(
        m(new THREE.CylinderGeometry(pillarR * 1.24, pillarR * 0.96, 0.55 * scale, 12), 1),
        toriiMat,
      );
      capRing.position.y = pillarH - 0.7 * scale;
      sub.add(capRing);

      if (hasButtresses) {
        for (const zSide of [-1, 1]) {
          const bracePts = [
            new THREE.Vector3(0, 0.6 * scale, zSide * 2.4 * scale),
            new THREE.Vector3(0, 6.8 * scale, zSide * 1.95 * scale),
          ];
          const braceGeo = m(
            new THREE.TubeGeometry(new THREE.LineCurve3(bracePts[0], bracePts[1]), 4, 0.34 * scale, 8, false),
            0,
          );
          sub.add(new THREE.Mesh(braceGeo, toriiMat));

          const braceBase = new THREE.Mesh(
            m(new THREE.CylinderGeometry(0.44 * scale, 0.5 * scale, 2.4 * scale, 8), 1),
            toriiMat,
          );
          braceBase.position.set(0, -0.4 * scale, zSide * 2.4 * scale);
          sub.add(braceBase);
        }
        for (const tieY of [2.9 * scale, 5.0 * scale]) {
          const tie = new THREE.Mesh(
            m(new THREE.BoxGeometry(0.42 * scale, 0.55 * scale, 4.7 * scale), 0),
            toriiMat,
          );
          tie.position.set(0, tieY, 0);
          sub.add(tie);
        }
      }

      g.add(sub);
    }

    // Lower nuki crossbeam + kusabi wedges
    const nukiY = pillarH - 2.6 * scale;
    const nuki = new THREE.Mesh(
      m(new THREE.BoxGeometry(span + 3.8 * scale, 1.05 * scale, 0.82 * scale), 0),
      toriiMat,
    );
    nuki.position.set(0, nukiY, 0);
    nuki.castShadow = true;
    g.add(nuki);

    for (const side of [-1, 1]) {
      for (const zs of [-1, 1]) {
        const wedge = new THREE.Mesh(
          m(new THREE.BoxGeometry(0.55 * scale, 0.36 * scale, 0.36 * scale), 1),
          toriiMat,
        );
        wedge.position.set(side * (span * 0.55), nukiY + 0.36 * scale, zs * 0.5 * scale);
        g.add(wedge);
      }
      // Ornate gold end caps on nuki tips
      const endCap = new THREE.Mesh(
        m(new THREE.BoxGeometry(0.24 * scale, 1.12 * scale, 0.9 * scale), 2),
        toriiMat,
      );
      endCap.position.set(side * (span * 0.5 + 1.92 * scale), nukiY, 0);
      g.add(endCap);
    }

    // Upward-curving sculpted vermilion kasagi & dark slate kassho roof cap + gold tip brackets
    const kasagiMesh = new THREE.Mesh(
      this.buildCurvedLintelGeo(pillarH - 0.1 * scale, 0.98 * scale, 1.32 * scale, span * 0.68, 0.95 * scale, 0),
      toriiMat,
    );
    kasagiMesh.castShadow = true;
    g.add(kasagiMesh);

    const roofCap = new THREE.Mesh(
      this.buildCurvedLintelGeo(pillarH + 0.72 * scale, 0.68 * scale, 1.88 * scale, span * 0.75, 1.18 * scale, 1),
      toriiMat,
    );
    roofCap.castShadow = true;
    g.add(roofCap);

    // Ornate gold & jade gakuzuka center plaque
    if (hasPlaque) {
      const backing = new THREE.Mesh(
        m(new THREE.BoxGeometry(1.98 * scale, 2.38 * scale, 0.36 * scale), 1),
        toriiMat,
      );
      backing.position.set(0, pillarH - 1.55 * scale, 0.18 * scale);
      g.add(backing);

      const frame = new THREE.Mesh(
        m(new THREE.BoxGeometry(1.58 * scale, 1.98 * scale, 0.42 * scale), 2),
        toriiMat,
      );
      frame.position.set(0, pillarH - 1.55 * scale, 0.18 * scale);
      g.add(frame);

      const tablet = new THREE.Mesh(
        m(new THREE.BoxGeometry(1.26 * scale, 1.66 * scale, 0.46 * scale), 3),
        toriiMat,
      );
      tablet.position.set(0, pillarH - 1.55 * scale, 0.18 * scale);
      g.add(tablet);
    }

    // Sagging braided golden shimenawa rope + fluttering white washi shide
    const ropePts: THREE.Vector3[] = [];
    const ropeHalf = span * 0.45;
    for (let i = 0; i <= 14; i++) {
      const t = (i / 14) * 2 - 1;
      ropePts.push(
        new THREE.Vector3(t * ropeHalf, nukiY - (1.05 + 0.9 * (1 - t * t)) * scale, 0.56 * scale),
      );
    }
    const ropeGeo = m(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ropePts), 22, 0.22 * scale, 7, false),
      4,
    );
    g.add(new THREE.Mesh(ropeGeo, toriiMat));

    if (hasShide) {
      for (let i = 1; i < 6; i++) {
        const sx = -ropeHalf + (i / 6) * ropeHalf * 2;
        const t = sx / ropeHalf;
        const sy = nukiY - (1.1 + 0.9 * (1 - t * t)) * scale;
        for (let step = 0; step < 3; step++) {
          const shide = new THREE.Mesh(
            m(new THREE.BoxGeometry(0.42 * scale, 0.48 * scale, 0.04 * scale), 5),
            toriiMat,
          );
          shide.position.set(
            sx + (step % 2 === 0 ? 0.16 : -0.06) * scale,
            sy - (0.5 + step * 0.44) * scale,
            0.6 * scale,
          );
          g.add(shide);
        }
      }
    }

    return g;
  }

  private buildLandmarks(scene: THREE.Scene) {
    const toriiMat = createToriiShaderMaterial(this.shared);
    const m = (geo: THREE.BufferGeometry, matId: number) => this.stampToriiMat(geo, matId);

    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x7c4a2e,
      roughness: 0.82,
      metalness: 0.03,
    });

    // 1. Towering Giant Crimson Shrine Gate at u = 8.1 (scale 2.45 -> ~52m peak height, ~33m span!)
    const shrineY = Math.max(0, groundHeightAt(SHRINE_GATE.x, SHRINE_GATE.z));
    const shrineMount = new THREE.Group();
    shrineMount.position.set(SHRINE_GATE.x, shrineY - 1.5, SHRINE_GATE.z);
    shrineMount.rotation.y = SHRINE_GATE.yaw;

    // Carved stepped sanctuary stone staircase + retaining walls + twin multi-tier tōrō lanterns
    for (let st = 0; st < 5; st++) {
      const stepSlab = new THREE.Mesh(
        m(new THREE.BoxGeometry(24, 0.65, 2.2), 1),
        toriiMat,
      );
      stepSlab.position.set(0, -1.6 + st * 0.48, 8.2 - st * 1.9);
      stepSlab.receiveShadow = true;
      shrineMount.add(stepSlab);
    }

    for (const side of [-1, 1]) {
      const plinth = new THREE.Mesh(m(new THREE.BoxGeometry(9.2, 5.4, 12.2), 1), toriiMat);
      plinth.position.set(side * 17.4, -0.5, 0);
      plinth.receiveShadow = true;
      shrineMount.add(plinth);

      // Upper coping slab rim around plinth
      const coping = new THREE.Mesh(m(new THREE.BoxGeometry(9.8, 0.55, 12.8), 1), toriiMat);
      coping.position.set(side * 17.4, 2.2, 0);
      shrineMount.add(coping);

      // Multi-tier carved tōrō stone lantern with glowing paper lattice firebox
      const lx = side * 12.6;
      const lz = 6.4;
      const base = new THREE.Mesh(m(new THREE.BoxGeometry(1.7, 0.6, 1.7), 1), toriiMat);
      base.position.set(lx, 0.8, lz);
      shrineMount.add(base);
      const post = new THREE.Mesh(m(new THREE.CylinderGeometry(0.32, 0.4, 2.1, 8), 1), toriiMat);
      post.position.set(lx, 2.1, lz);
      shrineMount.add(post);
      const chudai = new THREE.Mesh(m(new THREE.BoxGeometry(1.35, 0.35, 1.35), 1), toriiMat);
      chudai.position.set(lx, 3.2, lz);
      shrineMount.add(chudai);
      const firebox = new THREE.Mesh(m(new THREE.BoxGeometry(0.98, 0.92, 0.98), 6), toriiMat);
      firebox.position.set(lx, 3.82, lz);
      shrineMount.add(firebox);
      const cap = new THREE.Mesh(m(new THREE.ConeGeometry(1.25, 0.82, 4), 1), toriiMat);
      cap.rotation.y = Math.PI / 4;
      cap.position.set(lx, 4.65, lz);
      shrineMount.add(cap);
      const finial = new THREE.Mesh(m(new THREE.SphereGeometry(0.18, 8, 6), 2), toriiMat);
      finial.position.set(lx, 5.12, lz);
      shrineMount.add(finial);
    }

    const shrineGate = this.createToriiGroup(toriiMat, 2.45, true, true, true);
    shrineMount.add(shrineGate);
    scene.add(shrineMount);

    // 2. Nine Sculpted Red Ryōbu Torii Gates spanning the river (u = 12.75 .. 16.67)
    for (const gate of TORII_GATES) {
      const torii = this.createToriiGroup(toriiMat, 1.0, true, true, true);
      torii.position.set(gate.x, -0.4, gate.z);
      torii.rotation.y = gate.yaw;
      scene.add(torii);
    }

    // 3. Lake Island Shrine Pavilion (ISLAND_CENTER at u = 19.95)
    const islY = Math.max(4, groundHeightAt(ISLAND_CENTER.x, ISLAND_CENTER.z));
    const pavilion = new THREE.Group();
    pavilion.position.set(ISLAND_CENTER.x, islY, ISLAND_CENTER.z);
    const deck = new THREE.Mesh(m(new THREE.CylinderGeometry(8.5, 9.5, 2.2, 16), 1), toriiMat);
    deck.position.y = 0.8;
    pavilion.add(deck);
    const hall = new THREE.Mesh(m(new THREE.BoxGeometry(6.5, 4.2, 6.5), 0), toriiMat);
    hall.position.y = 3.8;
    pavilion.add(hall);
    const roof = new THREE.Mesh(m(new THREE.ConeGeometry(6.8, 3.8, 4), 1), toriiMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 7.4;
    pavilion.add(roof);
    const hFinial = new THREE.Mesh(m(new THREE.SphereGeometry(0.42, 10, 8), 2), toriiMat);
    hFinial.position.y = 9.45;
    pavilion.add(hFinial);
    scene.add(pavilion);

    // 4. Overlook Summit Shrine & Torii at OVERLOOK (125, 26, -278)
    const ov = new THREE.Group();
    ov.position.set(OVERLOOK.x, OVERLOOK.y, OVERLOOK.z);
    const ovPlatform = new THREE.Mesh(m(new THREE.CylinderGeometry(16, 19, 2.4, 24), 1), toriiMat);
    ovPlatform.position.y = -0.5;
    ov.add(ovPlatform);
    const ovShrine = new THREE.Mesh(m(new THREE.BoxGeometry(9, 5, 8), 0), toriiMat);
    ovShrine.position.set(0, 3, -5);
    ov.add(ovShrine);
    const ovRoof = new THREE.Mesh(m(new THREE.ConeGeometry(8.5, 4.2, 4), 1), toriiMat);
    ovRoof.rotation.y = Math.PI / 4;
    ovRoof.position.set(0, 7.2, -5);
    ov.add(ovRoof);
    const ovTorii = this.createToriiGroup(toriiMat, 0.75, true, true, false);
    ovTorii.position.set(0, 0, 8);
    ov.add(ovTorii);
    scene.add(ov);

    // 5. Wooden Arched Bridge crossing North River
    const bridge = new THREE.Group();
    bridge.position.set(-40, 1.8, -129);
    bridge.rotation.y = 0.1;
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.6, 26), woodMat);
    bridge.add(bridgeDeck);
    for (const side of [-2.9, 2.9]) {
      const rail = new THREE.Mesh(m(new THREE.BoxGeometry(0.28, 1.1, 26), 0), toriiMat);
      rail.position.set(side, 0.8, 0);
      bridge.add(rail);
    }
    scene.add(bridge);
  }

  private buildVillageHouseGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const aMat: number[] = [];
    const indices: number[] = [];
    let offset = 0;

    const pushGeo = (g: THREE.BufferGeometry, matId: number) => {
      const pos = g.attributes.position;
      const norm = g.attributes.normal;
      const uv = g.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
        normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
        uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
        aMat.push(matId);
      }
      if (g.index) {
        for (let i = 0; i < g.index.count; i++) {
          indices.push(g.index.getX(i) + offset);
        }
      } else {
        for (let i = 0; i < pos.count; i++) indices.push(i + offset);
      }
      offset += pos.count;
      g.dispose();
    };

    // 1. Cut masonry stone foundation plinth + front step (aMat = 3)
    const plinth = new THREE.BoxGeometry(5.5, 0.82, 4.7);
    plinth.translate(0, 0.41, 0);
    pushGeo(plinth, 3);

    const step = new THREE.BoxGeometry(2.1, 0.42, 0.7);
    step.translate(0, 0.21, 2.55);
    pushGeo(step, 3);

    // 2. Main plaster walls with timber beam framing (aMat = 0)
    const wall = new THREE.BoxGeometry(5.1, 3.15, 4.3);
    wall.translate(0, 2.38, 0);
    pushGeo(wall, 0);

    // Upper gable end-fill triangles under pitched roof
    const gable = new THREE.BoxGeometry(4.8, 1.15, 2.8);
    gable.translate(0, 4.15, 0);
    pushGeo(gable, 0);

    // 3. Wooden veranda porch deck + 4 cedar support posts (aMat = 4)
    const porch = new THREE.BoxGeometry(5.3, 0.24, 1.15);
    porch.translate(0, 0.86, 2.58);
    pushGeo(porch, 4);

    for (const px of [-2.4, -0.9, 0.9, 2.4]) {
      const post = new THREE.BoxGeometry(0.18, 2.95, 0.18);
      post.translate(px, 2.38, 3.04);
      pushGeo(post, 4);
    }

    // 4. Warm glowing shoji lattice windows & front sliding screen door (aMat = 2)
    const frontDoor = new THREE.BoxGeometry(1.75, 2.05, 0.12);
    frontDoor.translate(0, 1.92, 2.15);
    pushGeo(frontDoor, 2);

    const sideWins = new THREE.BoxGeometry(5.16, 1.15, 1.8);
    sideWins.translate(0, 2.45, 0);
    pushGeo(sideWins, 2);

    const backWin = new THREE.BoxGeometry(2.2, 1.05, 0.12);
    backWin.translate(0, 2.45, -2.16);
    pushGeo(backWin, 2);

    // 5. Overhanging ribbed ceramic tile roof + central ridge beam & gable trim (aMat = 1)
    const lowerRoof = new THREE.ConeGeometry(4.65, 2.55, 4);
    lowerRoof.rotateY(Math.PI / 4);
    lowerRoof.scale(1.14, 1.0, 1.06);
    lowerRoof.translate(0, 5.05, 0.15);
    pushGeo(lowerRoof, 1);

    const ridge = new THREE.BoxGeometry(3.2, 0.36, 0.44);
    ridge.translate(0, 6.26, 0.15);
    pushGeo(ridge, 1);

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    out.setAttribute('aMat', new THREE.Float32BufferAttribute(aMat, 1));
    out.setIndex(indices);
    return out;
  }

  private buildVillage(scene: THREE.Scene): Array<{ x: number; z: number; r: number }> {
    const rng = createSeededRng(2026);
    const placements: Array<{
      x: number;
      y: number;
      z: number;
      yaw: number;
      s: number;
      roofTone: number;
      warmth: number;
      seed: number;
    }> = [];
    const blocks: Array<{ x: number; z: number; r: number }> = [];

    for (let z = -320; z <= 390; z += 18) {
      for (let x = -220; x <= 220; x += 18) {
        const px = x + (rng() - 0.5) * 14;
        const pz = z + (rng() - 0.5) * 14;
        const py = groundHeightAt(px, pz);
        if (py < 1.2 || py > 34) continue;
        if (lakeProfile(px, pz) < 10) continue;
        if (riverNorthDist(px, pz) < 14 || upperRiverDist(px, pz) < 12) continue;
        if (nearestPathSample(px, pz).d < 12) continue;
        const roadD = roadClearance(px, pz);
        if (roadD < 2.2 || roadD > 24) continue;
        const meadow = villageMeadowMask(px, pz);
        if (meadow < 0.05 && rng() > 0.25) continue;
        if (rng() > 0.58) continue;

        const slope =
          Math.hypot(
            groundHeightAt(px + 2, pz) - groundHeightAt(px - 2, pz),
            groundHeightAt(px, pz + 2) - groundHeightAt(px, pz - 2),
          ) / 4;
        if (slope > 0.45) continue;

        const s = 0.8 + rng() * 0.55;
        placements.push({
          x: px,
          y: py - 0.25,
          z: pz,
          yaw: Math.floor(rng() * 4) * (Math.PI / 2) + (rng() - 0.5) * 0.25,
          s,
          roofTone: rng(),
          warmth: rng(),
          seed: rng(),
        });
        blocks.push({ x: px, z: pz, r: 5.5 * s });
        if (placements.length >= 260) break;
      }
      if (placements.length >= 260) break;
    }

    const n = placements.length;
    if (n === 0) return blocks;

    const houseGeo = this.buildVillageHouseGeometry();
    const houseMat = createVillageHouseMaterial(this.shared);
    const houses = new THREE.InstancedMesh(houseGeo, houseMat, n);
    const meta = new Float32Array(n * 4);

    placements.forEach((p, idx) => {
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(0, p.yaw, 0);
      this.dummy.scale.set(p.s, p.s * (0.92 + p.roofTone * 0.18), p.s);
      this.dummy.updateMatrix();
      houses.setMatrixAt(idx, this.dummy.matrix);
      meta[idx * 4 + 0] = p.roofTone;
      meta[idx * 4 + 1] = p.warmth;
      meta[idx * 4 + 2] = p.seed;
      meta[idx * 4 + 3] = p.s;
    });

    houseGeo.setAttribute('aInstMeta', new THREE.InstancedBufferAttribute(meta, 4));
    houses.castShadow = true;
    houses.receiveShadow = true;
    scene.add(houses);
    return blocks;
  }

  private buildAquaticReeds(scene: THREE.Scene, leafAtlas: THREE.Texture) {
    const rng = createSeededRng(314);
    const items: Array<{ x: number; y: number; z: number; waterY: number; kind: number; s: number; seed: number }> = [];

    // Sample lake shore, river banks & plunge pool rim
    for (let i = 0; i < 4200 && items.length < 950; i++) {
      let x = 0;
      let z = 0;
      let waterY = 0;

      if (i < 2400) {
        // Main lake & north river shoreline
        x = (rng() - 0.5) * 520;
        z = -380 + rng() * 610;
        waterY = 0.04;
      } else if (i < 3400) {
        // Upper cascade banks
        const t = rng();
        z = lerp(212, 462, t);
        x = lerp(-62, -26, smoothstep(212, 462, z)) + (rng() - 0.5) * 42;
        waterY = lerp(0.04, LAKE_BASIN.y - 0.15, smoothstep(215, 450, z));
      } else {
        // Plunge pool shoreline
        const a = rng() * Math.PI * 2;
        const r = 18 + rng() * 24;
        x = LAKE_BASIN.x + Math.cos(a) * r;
        z = LAKE_BASIN.z + Math.sin(a) * r * 1.15;
        waterY = LAKE_BASIN.y;
      }

      const gy = groundHeightAt(x, z);
      const rel = gy - waterY;
      // Plant in shallow water (-1.2m submerged) up to damp mud rim (+0.38m above water)
      if (rel < -1.2 || rel > 0.38) continue;
      if (nearestPathSample(x, z).d < 5.0) continue;
      if (roadClearance(x, z) < 2.5) continue;

      const kind = rel > -0.35 && rng() < 0.65 ? 1 : 0; // cattail reeds near shore vs submerged pondweed
      items.push({
        x,
        y: gy - 0.08,
        z,
        waterY,
        kind,
        s: (kind > 0.5 ? 1.15 : 0.85) + rng() * 0.75,
        seed: rng(),
      });
    }

    if (items.length === 0) return;

    // 3-plane crossed tuft geometry (rich volume from every flight angle)
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI;
      const dx = Math.cos(a) * 0.75;
      const dz = Math.sin(a) * 0.75;
      const b = k * 4;
      pos.push(-dx, 0, -dz, dx, 0, dz, dx, 1.55, dz, -dx, 1.55, -dz);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);

    const mesh = new THREE.InstancedMesh(geo, createAquaticReedMaterial(this.shared, leafAtlas), items.length);
    const meta = new Float32Array(items.length * 4);
    items.forEach((it, i) => {
      this.dummy.position.set(it.x, it.y, it.z);
      this.dummy.rotation.set(0, it.seed * Math.PI * 2, 0);
      this.dummy.scale.set(it.s, it.s, it.s);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      meta[i * 4 + 0] = it.waterY;
      meta[i * 4 + 1] = it.seed;
      meta[i * 4 + 2] = it.kind;
      meta[i * 4 + 3] = it.s;
    });
    geo.setAttribute('aInstMeta', new THREE.InstancedBufferAttribute(meta, 4));
    scene.add(mesh);
  }

  private buildGrassField(scene: THREE.Scene, leafAtlas: THREE.Texture) {
    const gridN = 64;
    const count = gridN * gridN;
    const pos = [
      -0.65, 0, 0, 0.65, 0, 0, 0.65, 1.15, 0, -0.65, 1.15, 0,
      0, 0, -0.65, 0, 0, 0.65, 0, 1.15, 0.65, 0, 1.15, -0.65,
    ];
    const uv = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1];
    const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);

    const iGrid = new Float32Array(count * 2);
    for (let z = 0; z < gridN; z++) {
      for (let x = 0; x < gridN; x++) {
        const k = (z * gridN + x) * 2;
        iGrid[k] = x;
        iGrid[k + 1] = z;
      }
    }
    geo.setAttribute('iGrid', new THREE.InstancedBufferAttribute(iGrid, 2));

    const mesh = new THREE.InstancedMesh(geo, createGrassFieldMaterial(this.shared, leafAtlas), count);
    mesh.frustumCulled = false;
    scene.add(mesh);
  }

  private buildRiceShoots(scene: THREE.Scene, leafAtlas: THREE.Texture) {
    const rng = createSeededRng(71);
    const coords: Array<{ x: number; y: number; z: number; k: number }> = [];
    for (let z = 224; z < 390; z += 4.2) {
      for (let x = -110; x < 130; x += 4.2) {
        const px = x + (rng() - 0.5) * 2.2;
        const pz = z + (rng() - 0.5) * 2.2;
        if (riceMask(px, pz) < 0.7) continue;
        if (nearestPathSample(px, pz).d > 75) continue;
        const gy = groundHeightAt(px, pz);
        coords.push({ x: px, y: gy - 0.04, z: pz, k: rng() });
      }
    }
    if (coords.length === 0) return;

    // Crossed blade pair geometry
    const pos = [
      -0.6, 0, 0, 0.6, 0, 0, 0.6, 1.3, 0, -0.6, 1.3, 0,
      0, 0, -0.6, 0, 0, 0.6, 0, 1.3, 0.6, 0, 1.3, -0.6,
    ];
    const uv = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1];
    const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
    const shootGeo = new THREE.BufferGeometry();
    shootGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    shootGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    shootGeo.setIndex(idx);

    const meta = new Float32Array(coords.length * 4);
    const mesh = new THREE.InstancedMesh(shootGeo, createRiceShootMaterial(this.shared, leafAtlas), coords.length);

    coords.forEach((c, i) => {
      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(0, c.k * Math.PI * 2, 0);
      const s = 0.9 + c.k * 0.45;
      this.dummy.scale.set(s, s, s);
      this.dummy.updateMatrix();
      mesh.setMatrixAt(i, this.dummy.matrix);
      meta[i * 4] = c.k;
      meta[i * 4 + 1] = c.k;
      meta[i * 4 + 2] = c.k;
      meta[i * 4 + 3] = s;
    });
    shootGeo.setAttribute('aInstMeta', new THREE.InstancedBufferAttribute(meta, 4));
    scene.add(mesh);
  }

  private buildForest(
    scene: THREE.Scene,
    houseBlocks: Array<{ x: number; z: number; r: number }>,
    leafAtlas: THREE.Texture,
  ) {
    const rng = createSeededRng(404);
    const buckets: TreeEntry[][] = TREE_SPECIES.map(() => []);

    const tryAdd = (kind: number, x: number, z: number, scale: number) => {
      const y = groundHeightAt(x, z);
      if (y < 0.9 || Math.hypot(x, z - 240) > 1220) return;
      if (Math.hypot(x - 57, z - 862) < 26) return;
      if (lakeProfile(x, z) < 3.5 && z < 232) return;
      if (riverNorthDist(x, z) < 10 || (z > 190 && z < 480 && upperRiverDist(x, z) < 9)) return;
      if (roadClearance(x, z) < 2.2) return;
      if (riceMask(x, z) > 0.2 && z > 205 && z < 400) return;
      if (Math.hypot(x - OVERLOOK.x, z - OVERLOOK.z) < 24) return;
      if (Math.hypot(x - SHRINE_GATE.x, z - SHRINE_GATE.z) < 24) return;
      for (const hb of houseBlocks) {
        if (Math.hypot(x - hb.x, z - hb.z) < hb.r + 2.5) return;
      }

      const spec = TREE_SPECIES[kind];
      const near = nearestPathSample(x, z);
      const treeH = spec.height * scale;
      if (near.d < 9.5 && near.y < y + treeH + 2.5) return;

      const entry: TreeEntry = {
        kind,
        x,
        y: y - 0.25,
        z,
        s: scale,
        rot: rng() * Math.PI * 2,
        radius: (spec.trunk === 0 ? 2.4 : 4.2) * scale,
        height: treeH,
        pink: spec.blossom ? 1 : 0,
        hue: rng(),
        tone: rng(),
        seed: rng(),
      };
      buckets[kind].push(entry);

      const key = `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
      let cell = this.treeCells.get(key);
      if (!cell) {
        cell = [];
        this.treeCells.set(key, cell);
      }
      cell.push(entry);
    };

    for (let z = -460; z <= 1160; z += 14) {
      for (let x = -520; x <= 520; x += 14) {
        const px = x + (rng() - 0.5) * 12;
        const pz = z + (rng() - 0.5) * 12;
        const n = fbm2(px * 0.012 + 20, pz * 0.012 + 3, 3);
        const onSouthBackdrop = pz > 830;
        if (n < (onSouthBackdrop ? 0.26 : 0.34) && rng() > 0.28) continue;

        const meadow = villageMeadowMask(px, pz);
        const nearOverlook = Math.hypot(px - OVERLOOK.x, pz - OVERLOOK.z) < 130;
        const nearWater =
          lakeProfile(px, pz) < 14 || riverNorthDist(px, pz) < 18 || upperRiverDist(px, pz) < 16;

        let kind = 0;
        if (nearWater && rng() < 0.45) {
          kind = rng() < 0.6 ? 7 : 6; // willow & bamboo along river/lake edges!
        } else if (nearOverlook) {
          kind = rng() < 0.55 ? 1 : rng() < 0.78 ? 2 : 4;
        } else if (meadow > 0.15) {
          kind = rng() < 0.42 ? 1 : rng() < 0.68 ? 3 : rng() < 0.85 ? 5 : 4;
        } else if (onSouthBackdrop) {
          kind = rng() < 0.42 ? 0 : rng() < 0.65 ? 5 : rng() < 0.82 ? 1 : 2;
        } else {
          kind = rng() < 0.44 ? 0 : rng() < 0.66 ? 3 : rng() < 0.8 ? 5 : rng() < 0.9 ? 2 : rng() < 0.96 ? 1 : 6;
        }
        tryAdd(kind, px, pz, 0.78 + rng() * 0.68);
      }
    }

    // Extra sakura & azalea framing the overlook & shrine valley slopes
    for (let i = 0; i < 160; i++) {
      const a = rng() * Math.PI * 2;
      const r = 26 + rng() * 95;
      tryAdd(rng() < 0.65 ? 1 : 4, OVERLOOK.x + Math.cos(a) * r, OVERLOOK.z + Math.sin(a) * r, 0.72 + rng() * 0.5);
    }

    // Build tight InstancedMesh pair (trunk + leaf cards) per species
    for (let sIdx = 0; sIdx < TREE_SPECIES.length; sIdx++) {
      const list = buckets[sIdx];
      if (list.length === 0) continue;
      const spec = TREE_SPECIES[sIdx];

      const meta = new Float32Array(list.length * 4);
      const canopyGeo = buildSpeciesCanopyGeometry(spec, 200 + sIdx * 13);
      const canopyMat = createTreeLeafMaterial(this.shared, spec, leafAtlas);
      const canopyMesh = new THREE.InstancedMesh(canopyGeo, canopyMat, list.length);

      let trunkMesh: THREE.InstancedMesh | null = null;
      let trunkGeo: THREE.BufferGeometry | null = null;
      if (spec.trunk > 0) {
        trunkGeo = buildSpeciesTrunkGeometry(spec, 100 + sIdx * 17);
        const trunkMat = createTreeBarkMaterial(this.shared, spec.bark);
        trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      }

      list.forEach((t, i) => {
        this.dummy.position.set(t.x, t.y, t.z);
        this.dummy.rotation.set(0, t.rot, 0);
        this.dummy.scale.setScalar(t.s);
        this.dummy.updateMatrix();
        canopyMesh.setMatrixAt(i, this.dummy.matrix);
        if (trunkMesh) trunkMesh.setMatrixAt(i, this.dummy.matrix);

        meta[i * 4] = t.hue;
        meta[i * 4 + 1] = t.tone;
        meta[i * 4 + 2] = t.seed;
        meta[i * 4 + 3] = t.s;
      });

      canopyGeo.setAttribute('aInstMeta', new THREE.InstancedBufferAttribute(meta, 4));
      canopyMesh.castShadow = true;
      scene.add(canopyMesh);

      if (trunkMesh && trunkGeo) {
        trunkGeo.setAttribute('aInstMeta', new THREE.InstancedBufferAttribute(meta, 4));
        trunkMesh.castShadow = true;
        scene.add(trunkMesh);
      }
    }
  }

  hitTree(pos: { x: number; y: number; z: number }, pad = 0.6): TreeHitResult | null {
    const cx = Math.floor(pos.x / this.cellSize);
    const cz = Math.floor(pos.z / this.cellSize);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        const list = this.treeCells.get(`${gx},${gz}`);
        if (!list) continue;
        for (const tree of list) {
          const dx = pos.x - tree.x;
          const dz = pos.z - tree.z;
          const r = tree.radius + pad;
          if (dx * dx + dz * dz < r * r && pos.y > tree.y && pos.y < tree.y + tree.height + pad) {
            return { x: tree.x, z: tree.z, pink: tree.pink, d: Math.hypot(dx, dz), r };
          }
        }
      }
    }
    return null;
  }

  private buildLanterns(scene: THREE.Scene) {
    const rng = createSeededRng(909);
    const lanternData: Array<{ x: number; y: number; z: number; phase: number }> = [];
    for (let i = 0; i < LANTERN_STREET.length; i += 2) {
      const p = LANTERN_STREET[i];
      for (const side of [-1, 1]) {
        const lx = p.x + Math.cos(p.yaw) * side * (6.5 + rng() * 3);
        const lz = p.z - Math.sin(p.yaw) * side * (6.5 + rng() * 3);
        const ly = Math.max(groundHeightAt(lx, lz), 0.2) + 3.2 + rng() * 2.5;
        lanternData.push({ x: lx, y: ly, z: lz, phase: rng() * Math.PI * 2 });
      }
    }
    const geo = new THREE.SphereGeometry(0.55, 10, 8);
    geo.scale(0.82, 1.25, 0.82);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffd27a,
      emissive: 0xff9d3b,
      emissiveIntensity: 0.9,
      roughness: 0.4,
    });
    const lanterns = new THREE.InstancedMesh(geo, mat, lanternData.length);
    scene.add(lanterns);
    return { lanterns, lanternData };
  }

  private buildCumulusClusterGeometry(): THREE.BufferGeometry {
    // Sculpted 7-lobe asymmetric cumulus cloud cluster with flat-ish base and billowy crown
    const lobes: Array<[number, number, number, number, number, number]> = [
      [0, 0.22, 0, 1.0, 0.72, 0.95],
      [-0.78, 0.05, 0.14, 0.76, 0.56, 0.72],
      [0.82, 0.08, -0.1, 0.78, 0.58, 0.74],
      [-0.3, 0.54, -0.15, 0.72, 0.62, 0.68],
      [0.34, 0.48, 0.18, 0.68, 0.58, 0.66],
      [0.05, 0.0, 0.65, 0.62, 0.46, 0.58],
      [-0.1, 0.0, -0.62, 0.6, 0.44, 0.56],
    ];

    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];
    let offset = 0;

    for (const [cx, cy, cz, sx, sy, sz] of lobes) {
      const s = new THREE.SphereGeometry(1, 16, 12);
      s.scale(sx, sy, sz);
      s.translate(cx, cy, cz);
      const pos = s.attributes.position;
      const norm = s.attributes.normal;
      for (let i = 0; i < pos.count; i++) {
        // Slightly flatten underside of cumulus base like real thermal condensation level
        const py = pos.getY(i);
        const flatY = py < -0.2 ? -0.2 + (py + 0.2) * 0.35 : py;
        positions.push(pos.getX(i), flatY, pos.getZ(i));
        normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
      }
      if (s.index) {
        for (let i = 0; i < s.index.count; i++) {
          indices.push(s.index.getX(i) + offset);
        }
      }
      offset += pos.count;
      s.dispose();
    }

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    out.setIndex(indices);
    return out;
  }

  private buildClouds(scene: THREE.Scene) {
    const rng = createSeededRng(555);
    const cloudData: Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      rot: number;
      spd: number;
    }> = [];

    for (let c = 0; c < 48; c++) {
      cloudData.push({
        x: (rng() - 0.5) * 1850,
        y: 128 + rng() * 115,
        z: -720 + rng() * 1950,
        sx: 38 + rng() * 44,
        sy: 20 + rng() * 20,
        sz: 34 + rng() * 32,
        rot: rng() * Math.PI * 2,
        spd: 1.8 + rng() * 2.6,
      });
    }

    const geo = this.buildCumulusClusterGeometry();
    const mat = createCloudClusterMaterial(this.shared);
    const clouds = new THREE.InstancedMesh(geo, mat, cloudData.length);
    clouds.frustumCulled = false;
    clouds.renderOrder = 4;
    scene.add(clouds);
    return { clouds, cloudData };
  }

  private buildWildlife(scene: THREE.Scene) {
    const craneData = Array.from({ length: 14 }, (_, i) => ({
      cx: -15 + (i % 4) * 18,
      cy: 34 + (i % 5) * 11,
      cz: 320 + Math.floor(i / 4) * 52,
      r: 22 + (i % 3) * 12,
      spd: 0.28 + (i % 4) * 0.06,
      phase: i * 1.3,
    }));

    const craneGeo = new THREE.ConeGeometry(0.65, 2.4, 4);
    craneGeo.rotateX(Math.PI / 2);
    craneGeo.scale(2.8, 0.25, 1.0);
    const craneMat = new THREE.MeshStandardMaterial({
      color: 0xfffdf8,
      roughness: 0.65,
    });
    const cranes = new THREE.InstancedMesh(craneGeo, craneMat, craneData.length);
    cranes.frustumCulled = false;
    scene.add(cranes);

    const rng = createSeededRng(333);
    const duckGeo = new THREE.SphereGeometry(0.45, 8, 6);
    duckGeo.scale(0.9, 0.7, 1.35);
    const duckMat = new THREE.MeshStandardMaterial({ color: 0xf7f2e6, roughness: 0.7 });
    const ducks = new THREE.InstancedMesh(duckGeo, duckMat, 36);
    let dCount = 0;
    for (let i = 0; i < 120 && dCount < 36; i++) {
      const x = (rng() - 0.5) * 260;
      const z = -100 + rng() * 260;
      if (lakeProfile(x, z) < -4) {
        this.dummy.position.set(x, 0.18, z);
        this.dummy.rotation.set(0, rng() * Math.PI * 2, 0);
        this.dummy.scale.setScalar(0.85 + rng() * 0.3);
        this.dummy.updateMatrix();
        ducks.setMatrixAt(dCount++, this.dummy.matrix);
      }
    }
    ducks.count = dCount;
    ducks.instanceMatrix.needsUpdate = true;
    scene.add(ducks);

    return { cranes, craneData };
  }

  private buildBellsMesh(scene: THREE.Scene) {
    const count = 26;
    const bellGeo = new THREE.SphereGeometry(0.66, 20, 14);
    bellGeo.scale(1, 0.96, 1);
    const bellMat = new THREE.MeshStandardMaterial({
      color: 0xf6bc3a,
      roughness: 0.22,
      metalness: 0.85,
      emissive: 0x6b4208,
      emissiveIntensity: 0.28,
    });
    const bellsBody = new THREE.InstancedMesh(bellGeo, bellMat, count);
    bellsBody.frustumCulled = false;

    const ribGeo = new THREE.TorusGeometry(0.32, 0.11, 8, 16);
    ribGeo.translate(0, 0.72, 0);
    const ribMat = new THREE.MeshStandardMaterial({
      color: 0xe03a2c,
      roughness: 0.45,
      metalness: 0.05,
    });
    const bellsRibbon = new THREE.InstancedMesh(ribGeo, ribMat, count);
    bellsRibbon.frustumCulled = false;

    const ringGeo = new THREE.TorusGeometry(1.42, 0.055, 8, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfff2c4,
      transparent: true,
      opacity: 0.82,
    });
    const bellsRing = new THREE.InstancedMesh(ringGeo, ringMat, count);
    bellsRing.frustumCulled = false;

    scene.add(bellsBody, bellsRibbon, bellsRing);
    return { bellsBody, bellsRing, bellsRibbon };
  }

  update(
    dt: number,
    elapsedTime: number,
    state: FlightSnapshot,
    bells: BellItem[],
    camera: THREE.Camera,
  ) {
    // Sync shared animated shader uniforms
    this.shared.uTime.value = elapsedTime;
    this.shared.uCam.value.copy(camera.position);
    this.shared.uHero.value.set(state.p.x, state.p.y, state.p.z, 1);
    const vLen = Math.hypot(state.v.x, state.v.z);
    if (vLen > 0.01) {
      this.shared.uHeroF.value.set(state.v.x / vLen, 0, state.v.z / vLen, 0);
      this.shared.uSkim.value.set(
        state.p.x + (state.v.x / vLen) * 0.4,
        state.p.z + (state.v.z / vLen) * 0.4,
        0,
        state.skim,
      );
    } else {
      this.shared.uSkim.value.w = state.skim;
    }

    // Update 26 golden bells
    for (let i = 0; i < bells.length; i++) {
      const b = bells[i];
      const bob = Math.sin(elapsedTime * 1.9 + i * 0.7) * 0.22;
      const spin = elapsedTime * 1.5 + i * 0.4;
      const s = b.scale * 1.05;

      this.dummy.position.set(b.x + b.dx, b.y + b.dy + bob, b.z + b.dz);
      this.dummy.rotation.set(0.14 * Math.sin(elapsedTime * 2.5 + i), spin, 0);
      this.dummy.scale.setScalar(Math.max(0.0001, s));
      this.dummy.updateMatrix();
      this.bellsBody.setMatrixAt(i, this.dummy.matrix);
      this.bellsRibbon.setMatrixAt(i, this.dummy.matrix);

      const pulse = s * (1 + 0.06 * Math.sin(elapsedTime * 3 + i));
      this.dummy.rotation.set(0, b.yaw, 0);
      this.dummy.scale.setScalar(Math.max(0.0001, pulse));
      this.dummy.updateMatrix();
      this.bellsRing.setMatrixAt(i, this.dummy.matrix);
    }
    this.bellsBody.instanceMatrix.needsUpdate = true;
    this.bellsRibbon.instanceMatrix.needsUpdate = true;
    this.bellsRing.instanceMatrix.needsUpdate = true;

    // Drift volumetric cumulus clouds gently
    for (let i = 0; i < this.cloudData.length; i++) {
      const c = this.cloudData[i];
      const x = ((c.x + elapsedTime * c.spd + 950) % 1900) - 950;
      this.dummy.position.set(x, c.y, c.z);
      this.dummy.rotation.set(0, c.rot, 0);
      this.dummy.scale.set(c.sx, c.sy, c.sz);
      this.dummy.updateMatrix();
      this.clouds.setMatrixAt(i, this.dummy.matrix);
    }
    this.clouds.instanceMatrix.needsUpdate = true;

    // Sway lanterns
    for (let i = 0; i < this.lanternData.length; i++) {
      const l = this.lanternData[i];
      this.dummy.position.set(
        l.x + Math.sin(elapsedTime * 1.4 + l.phase) * 0.14,
        l.y + Math.sin(elapsedTime * 2.1 + l.phase) * 0.18,
        l.z,
      );
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.lanterns.setMatrixAt(i, this.dummy.matrix);
    }
    this.lanterns.instanceMatrix.needsUpdate = true;

    // Circle cranes
    for (let i = 0; i < this.craneData.length; i++) {
      const cr = this.craneData[i];
      const a = elapsedTime * cr.spd + cr.phase;
      this.dummy.position.set(
        cr.cx + Math.cos(a) * cr.r,
        cr.cy + Math.sin(a * 2) * 1.8,
        cr.cz + Math.sin(a) * cr.r,
      );
      this.dummy.rotation.set(0, -a, 0.22);
      this.dummy.scale.set(1, 1 + 0.35 * Math.sin(elapsedTime * 7 + cr.phase), 1);
      this.dummy.updateMatrix();
      this.cranes.setMatrixAt(i, this.dummy.matrix);
    }
    this.cranes.instanceMatrix.needsUpdate = true;

    // Wingtip / boost vapor trails
    this.trailTimer += dt;
    if (this.trailTimer > 0.04) {
      this.trailTimer = 0;
      this.fx.emitWingTrail(state);
    }

    this.fx.update(dt, camera);
  }

  dispose() {
    this.shared.tH.value.dispose();
  }
}
