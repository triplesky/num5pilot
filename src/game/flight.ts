import {
  BellItem,
  ISLAND_CENTER,
  OVERLOOK,
  SHRINE_GATE,
  TORII_GATES,
  TOTAL_BELLS,
  U_END,
  U_FINISH,
  U_MIN,
  clamp,
  corridorCeiling,
  corridorWidth,
  createInitialBells,
  createKeyCurve,
  getBankAngle,
  getPathPitch,
  getPathPoint,
  getPathVelocity,
  getPathYaw,
  lerp,
  smoothstep,
} from './spline';
import { groundHeightAt, waterLevelAt } from './terrain';

export type GameState = 'title' | 'playing' | 'paused' | 'gameover';

export interface FlightInputState {
  climb: number; // -1..+1 (W/ArrowUp = +1, S/ArrowDown = -1)
  turn: number; // -1..+1 (D/ArrowRight = +1, A/ArrowLeft = -1)
  boost: boolean;
  anyPressed: boolean;
}

export interface FlightSnapshot {
  u: number;
  p: { x: number; y: number; z: number };
  base: { x: number; y: number; z: number };
  v: { x: number; y: number; z: number };
  yaw: number;
  pitch: number;
  roll: number;
  boost: number;
  wind: number;
  turn: number;
  climb: number;
  thr: number;
  hover: boolean;
  lookX: number;
  skim: number;
}

export interface TreeHitResult {
  x: number;
  z: number;
  pink: number;
  d: number;
  r: number;
}

export interface FlightCallbacks {
  onStart?: () => void;
  onReset?: () => void;
  onFinish?: (collected: number, time: number) => void;
  onBellCollect?: (bell: BellItem, totalCollected: number) => void;
  onBump?: (strength: number) => void;
  onSplash?: (strength: number) => void;
  onLeaves?: (strength: number, hit: TreeHitResult) => void;
  treeHitCheck?: (pos: { x: number; y: number; z: number }) => TreeHitResult | null;
}

const CAMERA_YAW_OFFSET = createKeyCurve([
  [-4, 142],
  [-3.6, 138],
  [-2.5, 30],
  [0, 19],
  [1.6, -17],
  [3, -16],
  [4.2, 14],
  [6.8, 24],
  [8, 6],
  [9.2, -21],
  [10.6, -24],
  [11.9, 8],
  [13.2, 20],
  [14.5, -17],
  [15.7, 12],
  [16.5, -16],
  [17, -62],
  [17.45, -116],
  [17.9, -134],
  [18.6, -132],
  [19.2, -98],
  [19.8, -40],
  [20.5, -14],
  [21.2, 15],
  [22.2, -14],
  [23.5, -18],
  [24.2, 22],
  [24.9, 44],
  [25.7, 38],
  [26.3, -4],
  [26.8, -72],
  [27.3, -118],
  [27.9, -127],
  [28.7, -138],
  [29.5, -163],
  [30.3, -202],
  [31.1, -236],
  [32, -247],
  [33, -246],
  [34, -241],
]);

const CAMERA_FINISH_YAW = createKeyCurve([
  [28, 24],
  [29.5, 22],
  [30.6, 62],
  [31.6, 99],
  [32.4, 108],
  [36, 104],
]);

const CAMERA_DIST = createKeyCurve([
  [-4, 9.4],
  [-3.4, 8.8],
  [-2.2, 10],
  [0, 10.2],
  [3, 10.4],
  [4.4, 11.5],
  [6.5, 10.8],
  [8, 10.2],
  [10.6, 9.6],
  [12.5, 10.4],
  [16, 10],
  [17.2, 8.6],
  [18.6, 8.2],
  [19.8, 9.6],
  [24, 10.4],
  [25.4, 11],
  [27, 8.4],
  [27.8, 8.2],
  [28.8, 10],
  [29.6, 10.4],
  [31.4, 6.2],
  [34, 5.3],
]);

const CAMERA_HEIGHT = createKeyCurve([
  [-4, 2.85],
  [-2.4, 2.7],
  [0, 2.1],
  [3.2, 3.4],
  [4.4, 4.2],
  [5.4, 4.4],
  [7, 2.8],
  [8, 1.2],
  [9.2, 2.3],
  [10.7, 1.55],
  [12, 2.4],
  [14, 1.7],
  [16.2, 2.2],
  [17.4, 2.9],
  [18.1, 3.7],
  [18.9, 3.9],
  [19.9, 1.9],
  [21, 1.9],
  [22, 2.2],
  [24, 2.4],
  [25.2, 4],
  [26.2, 3.4],
  [27, 2.6],
  [27.8, 2.6],
  [28.8, 3.6],
  [29.4, 3],
  [31.2, 3],
  [34, 3.4],
]);

const CAMERA_LOOK_AHEAD = createKeyCurve([
  [0, 0.3],
  [3.2, 0.42],
  [4.4, 0.3],
  [8, 0.28],
  [12, 0.3],
  [15.6, 0.28],
  [16.5, 0],
  [17.6, 0],
  [18.8, 0],
  [19.8, 0.3],
  [21, 0.34],
  [24, 0.34],
  [25.6, 0.1],
  [26.2, 0],
  [28.2, 0],
  [29.4, 0.25],
  [30.8, 0],
]);

const CAMERA_FOV = createKeyCurve([
  [-4, 40],
  [-2.4, 52],
  [0, 54],
  [3, 54],
  [4.6, 60],
  [7, 60],
  [9, 54],
  [12, 55],
  [17, 58],
  [22, 58],
  [24, 55],
  [29.5, 54],
  [31.5, 42],
  [34, 40],
]);

const CAMERA_OVERLOOK_PULL = createKeyCurve([
  [24.2, 0],
  [25, 0.3],
  [25.7, 0.24],
  [26.4, 0],
  [29.4, 0],
]);

export interface CameraTarget {
  position: { x: number; y: number; z: number };
  lookAt: { x: number; y: number; z: number };
  up: { x: number; y: number; z: number };
  fov: number;
}

export class CameraRigMath {
  mode = 0; // 0 = normal, 1 = wide, 2 = close
  private off = { x: 0, y: 0, z: 0 };
  private bo = 0;
  private ro = 0;
  kick = 0;
  private fresh = true;

  reset() {
    this.off = { x: 0, y: 0, z: 0 };
    this.fresh = true;
    this.kick = 0;
  }

  cycleMode() {
    this.mode = (this.mode + 1) % 3;
    return this.mode;
  }

  compute(dt: number, state: FlightSnapshot, elapsedTime: number): CameraTarget {
    const u = state.u;
    const activeBlend = smoothstep(-2.4, -0.8, u) * smoothstep(31.4, 30.4, u);
    const modeScale = [1, 1.35, 0.74][this.mode] ?? 1;
    const dist = lerp(CAMERA_DIST(u), 10.2, activeBlend) * modeScale;
    const offAlpha = this.fresh ? 1 : 1 - Math.exp(-dt * 4.5);

    const dx = state.p.x - state.base.x;
    const dy = state.p.y - state.base.y;
    const dz = state.p.z - state.base.z;
    this.off.x = lerp(this.off.x, dx, offAlpha);
    this.off.y = lerp(this.off.y, dy, offAlpha);
    this.off.z = lerp(this.off.z, dz, offAlpha);

    this.bo += (state.boost - this.bo) * (1 - Math.exp(-dt * 3));
    this.ro += (state.roll - this.ro) * (this.fresh ? 1 : 1 - Math.exp(-dt * 5));
    this.fresh = false;

    const finalDist = dist * (1 + 0.12 * this.bo);

    let orbitDeg = CAMERA_YAW_OFFSET(u);
    if (u > -2) {
      orbitDeg =
        u > 28
          ? CAMERA_FINISH_YAW(u)
          : clamp(orbitDeg, -24, lerp(34, 24, smoothstep(27, 28, u)));
    }
    orbitDeg *= 1 - activeBlend;

    const orbitBlend = smoothstep(40, 100, Math.abs(orbitDeg));
    const speedVel = getPathVelocity(u);
    const pathLen = Math.hypot(speedVel.x, speedVel.y, speedVel.z) || 1;
    let trailU = u - finalDist / pathLen;

    const tmp = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 4; i++) {
      getPathPoint(trailU, tmp);
      const d = Math.hypot(
        state.base.x - tmp.x,
        state.base.y - tmp.y,
        state.base.z - tmp.z,
      );
      trailU = u - (u - trailU) * clamp(finalDist / Math.max(0.5, d), 0.6, 1.6);
    }

    const trailPos = getPathPoint(trailU);
    const relX = state.base.x - trailPos.x;
    const relZ = state.base.z - trailPos.z;
    const trailYaw = Math.atan2(-relX, -relZ);
    const curYaw = getPathYaw(u);
    const yawDiff = Math.atan2(Math.sin(curYaw - trailYaw), Math.cos(curYaw - trailYaw));
    const baseHeading = trailYaw + yawDiff * orbitBlend;
    const camYaw = baseHeading + (orbitDeg * Math.PI) / 180;
    const camHeight = lerp(CAMERA_HEIGHT(u), 2.6, activeBlend) + 0.45 * smoothstep(31, 32.4, u);
    const horizDist = Math.hypot(relX, relZ);
    const radialDist = lerp(Math.max(horizDist, finalDist * 0.62), finalDist, orbitBlend);

    const shake = 0.012 + 0.05 * this.bo + this.kick;
    this.kick *= Math.exp(-dt * 6);

    const posX =
      state.base.x +
      Math.sin(camYaw) * radialDist +
      this.off.x * 0.8 +
      shake * 0.5 * Math.sin(elapsedTime * 27 + 1);
    let posY =
      lerp(trailPos.y, state.base.y, Math.max(orbitBlend, 0.25)) +
      camHeight +
      this.off.y * 0.8 +
      shake * 0.5 * Math.sin(elapsedTime * 31);
    const posZ = state.base.z + Math.cos(camYaw) * radialDist + this.off.z * 0.8;

    posY = Math.max(posY, groundHeightAt(posX, posZ) + 1.3);

    const lookMix = lerp(CAMERA_LOOK_AHEAD(u), 0.32, activeBlend) * (1 - orbitBlend);
    const ahead = getPathPoint(u + 0.55);
    let lookX =
      state.base.x +
      (ahead.x - state.base.x) * lookMix +
      this.off.x * 0.85;
    let lookY =
      state.base.y +
      (ahead.y - state.base.y) * lookMix +
      this.off.y * 0.85 +
      lerp(1.25, 1.7, orbitBlend) -
      0.72 * smoothstep(-3, -3.9, u);
    let lookZ =
      state.base.z +
      (ahead.z - state.base.z) * lookMix +
      this.off.z * 0.85;

    const overlookWeight =
      (1 - activeBlend) *
      CAMERA_OVERLOOK_PULL(u) *
      (1 - Math.min(1, Math.hypot(this.off.x, this.off.y, this.off.z) * 0.03));
    if (overlookWeight > 0) {
      lookX = lerp(lookX, OVERLOOK.x, overlookWeight * 0.5);
      lookY = lerp(lookY, lookY - 7, overlookWeight * 0.5);
      lookZ = lerp(lookZ, OVERLOOK.z, overlookWeight * 0.5);
    }

    const rollFactor = this.ro * lerp(0.24, 0.07, activeBlend) * (1 - orbitBlend);
    const up = {
      x: -Math.cos(baseHeading) * Math.sin(rollFactor),
      y: Math.cos(rollFactor),
      z: Math.sin(baseHeading) * Math.sin(rollFactor),
    };

    const fov = lerp(CAMERA_FOV(u), 56, activeBlend) + 9 * this.bo;

    return {
      position: { x: posX, y: posY, z: posZ },
      lookAt: { x: lookX, y: lookY, z: lookZ },
      up,
      fov,
    };
  }
}

export class FlightController {
  gameState: GameState = 'title';
  bells: BellItem[] = createInitialBells();
  collectedCount = 0;
  time = 0;
  rate = 0;
  slow = 0;
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  done = false;
  private waitTimer = 0;
  private rustleCooldown = 0;
  private bumpCooldown = 0;
  private hitBellsCooldown = 0;
  readonly rig = new CameraRigMath();
  readonly snapshot: FlightSnapshot = {
    u: U_MIN,
    p: { x: 0, y: 0, z: 0 },
    base: { x: 0, y: 0, z: 0 },
    v: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    roll: 0,
    boost: 0,
    wind: 1,
    turn: 0,
    climb: 0,
    thr: 0.3,
    hover: true,
    lookX: 0,
    skim: 0,
  };

  private callbacks: FlightCallbacks;

  constructor(callbacks: FlightCallbacks = {}) {
    this.callbacks = callbacks;
    this.restart(false);
  }

  setCallbacks(callbacks: FlightCallbacks) {
    this.callbacks = callbacks;
  }

  restart(autoStart = false) {
    this.bells = createInitialBells();
    this.collectedCount = 0;
    this.snapshot.u = U_MIN;
    this.snapshot.boost = 0;
    this.snapshot.roll = 0;
    this.snapshot.pitch = 0;
    this.snapshot.skim = 0;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.rate = 0;
    this.slow = 0;
    this.time = 0;
    this.waitTimer = 0;
    this.done = false;
    this.rustleCooldown = 0;
    this.bumpCooldown = 0;
    this.hitBellsCooldown = 0;
    this.rig.reset();

    getPathPoint(U_MIN, this.snapshot.base);
    this.snapshot.p = { ...this.snapshot.base };
    this.snapshot.yaw = getPathYaw(U_MIN);
    this.snapshot.hover = true;
    this.snapshot.thr = autoStart ? 1 : 0.3;

    this.gameState = autoStart ? 'playing' : 'title';
    this.callbacks.onReset?.();
    if (autoStart) {
      this.callbacks.onStart?.();
    }
  }

  startPlay() {
    if (this.gameState === 'title') {
      this.gameState = 'playing';
      this.snapshot.hover = false;
      this.callbacks.onStart?.();
    } else if (this.gameState === 'gameover') {
      this.restart(true);
    }
  }

  jumpToCourseU(targetU: number) {
    const u = clamp(targetU, U_MIN, U_END);
    this.snapshot.u = u;
    this.rate = u > -2 ? 0.65 : 0;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    getPathPoint(u, this.snapshot.base);
    this.snapshot.p = { ...this.snapshot.base };
    this.snapshot.yaw = getPathYaw(u);
    this.snapshot.pitch = getPathPitch(u) * 0.85;
    this.snapshot.roll = getBankAngle(u) * 0.7;
    this.snapshot.hover = u < -3.2;
    this.snapshot.thr = 1;
    this.rig.reset();
    if (u > U_MIN) {
      this.gameState = 'playing';
    }
    this.callbacks.onReset?.();
  }

  togglePause() {
    if (this.gameState === 'playing') {
      this.gameState = 'paused';
    } else if (this.gameState === 'paused') {
      this.gameState = 'playing';
    }
  }

  resume() {
    if (this.gameState === 'paused') {
      this.gameState = 'playing';
    }
  }

  private triggerBump(strength: number) {
    if (this.bumpCooldown <= 0) {
      this.bumpCooldown = 0.25;
      this.slow = Math.min(1, this.slow + 0.7 * strength);
      this.rig.kick = 0.5 * strength;
      this.callbacks.onBump?.(strength);
    }
  }

  private handleCollisions(dt: number, u: number, rightVec: { x: number; z: number }) {
    const p = this.snapshot.p;
    const waterY = waterLevelAt(p.x, p.z);
    const islandDist = Math.hypot(p.x - ISLAND_CENTER.x, p.z - ISLAND_CENTER.z);
    const floorGround = Math.max(
      groundHeightAt(p.x, p.z),
      islandDist < 15 ? 7.5 + 4 * (1 - (islandDist / 15) ** 2) : 0,
    );
    const minY =
      u < -2.4
        ? floorGround + 1.44
        : waterY > -50 && islandDist > 15
          ? waterY + 1.3
          : floorGround + 2.1;

    if (p.y < minY) {
      const lift = minY - p.y;
      p.y = minY;
      this.y += lift;
      if (waterY > -50) {
        if (this.vy < -3) this.callbacks.onSplash?.(clamp(-this.vy / 12));
        this.vy = Math.max(this.vy, 1.2);
        this.snapshot.skim = clamp(1 - (minY - p.y) * 0.5);
      } else if (u > -2.4) {
        if (this.vy < -5) this.triggerBump(0.5);
        this.vy = Math.max(this.vy, 3);
      }
    } else {
      this.snapshot.skim = waterY > -50 && p.y < minY + 1.2 ? clamp(1 - (p.y - minY) / 1.2) : 0;
    }

    // Tree foliage skim
    this.rustleCooldown = Math.max(0, this.rustleCooldown - dt);
    if (u > -1.5 && u < 30 && this.rustleCooldown <= 0 && this.callbacks.treeHitCheck) {
      const hit = this.callbacks.treeHitCheck(p);
      if (hit) {
        this.rustleCooldown = 0.09;
        this.slow = Math.min(0.5, this.slow + 0.1);
        this.callbacks.onLeaves?.(1 - hit.d / hit.r, hit);
      }
    }

    // 9 Torii gate pillars
    if (u > 12.4 && u < 17.2) {
      for (const gate of TORII_GATES) {
        const dx = p.x - gate.x;
        const dz = p.z - gate.z;
        const cos = Math.cos(gate.yaw);
        const sin = Math.sin(gate.yaw);
        const along = dx * sin + dz * cos;
        const side = dx * cos - dz * sin;
        if (Math.abs(along) > 2.6 || p.y > 15) continue;
        for (const pillarSide of [-7.1, 7.1]) {
          const dist = side - pillarSide;
          const rad = 2.7;
          if (Math.abs(dist) < rad) {
            const push = (dist < 0 ? -1 : 1) * (rad - Math.abs(dist));
            const alpha = Math.min(1, dt * 14);
            this.x += push * alpha;
            p.x += rightVec.x * push * alpha;
            p.z += rightVec.z * push * alpha;
            this.vx = Math.sign(push) * Math.max(Math.abs(this.vx) * 0.6, 7);
            this.triggerBump(0.8);
          }
        }
      }
    }

    // Giant Shrine Gate clearance at u = 8.1 (tall monumental crimson Torii pillars at ±16.6m, nuki beam at y ~ 43m)
    if (Math.abs(u - SHRINE_GATE.u) < 0.14) {
      const dx = p.x - SHRINE_GATE.x;
      const dz = p.z - SHRINE_GATE.z;
      const cos = Math.cos(SHRINE_GATE.yaw);
      const sin = Math.sin(SHRINE_GATE.yaw);
      const along = dx * sin + dz * cos;
      const side = dx * cos - dz * sin;
      if (Math.abs(along) < 3.6) {
        for (const pillarSide of [-16.6, 16.6]) {
          const dist = side - pillarSide;
          const rad = 2.6;
          if (Math.abs(dist) < rad && p.y < 48) {
            const push = (dist < 0 ? -1 : 1) * (rad - Math.abs(dist));
            const alpha = Math.min(1, dt * 14);
            this.x += push * alpha;
            p.x += rightVec.x * push * alpha;
            p.z += rightVec.z * push * alpha;
            this.vx = Math.sign(push) * Math.max(Math.abs(this.vx) * 0.6, 7);
            this.triggerBump(0.8);
          }
        }
        if (Math.abs(side) < 19 && p.y > 41 && p.y < 48) {
          this.vy -= 18 * dt;
          this.triggerBump(0.6);
        }
      }
    }
  }

  private updateBells(dt: number, flying: boolean) {
    const p = this.snapshot.p;
    for (const bell of this.bells) {
      if (flying && !bell.got) {
        const dx = p.x - (bell.x + bell.dx);
        const dy = p.y + 0.5 - (bell.y + bell.dy);
        const dz = p.z - (bell.z + bell.dz);
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 6) {
          const pull = Math.min(1, dt * 7 * (1 - dist / 6.5));
          bell.dx += dx * pull;
          bell.dy += dy * pull;
          bell.dz += dz * pull;
        }
        if (dist < 2.9) {
          bell.got = true;
          this.collectedCount++;
          this.callbacks.onBellCollect?.(bell, this.collectedCount);
        }
      }
      if (bell.got) {
        bell.scale = Math.max(0, bell.scale - dt * 6);
      }
    }
  }

  step(rawDt: number, input: FlightInputState): FlightSnapshot {
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    if (this.gameState === 'paused') {
      return this.snapshot;
    }

    this.bumpCooldown = Math.max(0, this.bumpCooldown - dt);
    this.waitTimer += dt;

    if (this.gameState === 'title' && input.anyPressed) {
      this.startPlay();
    }

    const flying = this.gameState === 'playing';
    const uPrev = this.snapshot.u;
    const endDamp = smoothstep(31, 30, uPrev);
    const introDamp = smoothstep(-2.6, -1.4, uPrev);

    const turnInput = flying ? input.turn * endDamp * introDamp : 0;
    const climbInput = flying ? input.climb * endDamp * introDamp : 0;
    const boostTarget = flying && input.boost && uPrev > -2.4 && uPrev < 30 ? 1 : 0;

    this.snapshot.boost += (boostTarget - this.snapshot.boost) * (1 - Math.exp(-dt * 4));
    this.slow = Math.max(0, this.slow - dt * 1.2);

    const targetRate = flying
      ? lerp(0.6, 1.06, this.snapshot.boost) *
        (1 - 0.45 * this.slow) *
        lerp(1, 0.5, smoothstep(30.6, 31.4, uPrev)) *
        lerp(1, 0.1, smoothstep(32.4, 33.6, uPrev)) *
        smoothstep(U_END, U_END - 0.5, uPrev)
      : 0;

    this.rate += (targetRate - this.rate) * (1 - Math.exp(-dt * (uPrev < -2 ? 0.75 : 2)));
    const u = Math.min(U_END, uPrev + this.rate * dt);
    this.snapshot.u = u;

    if (flying && u < U_FINISH) {
      this.time += dt;
    } else if (flying && !this.done && u >= U_FINISH) {
      this.done = true;
      this.gameState = 'gameover';
      this.callbacks.onFinish?.(this.collectedCount, this.time);
    }
    if (u < 30) {
      this.done = false;
    }

    getPathPoint(u, this.snapshot.base);
    const pathVel = getPathVelocity(u);
    const yawPath = getPathYaw(u);
    const forwardSpeed = Math.hypot(pathVel.x, pathVel.y, pathVel.z) * Math.max(this.rate, 0.02);

    const rightVec = { x: Math.cos(yawPath), z: -Math.sin(yawPath) };
    const steerScale = 12 + 9 * this.rate;

    this.vx += (turnInput * steerScale - this.vx) * (1 - Math.exp(-dt * (turnInput ? 3.4 : 2.2)));
    this.vy +=
      (climbInput * steerScale * 0.72 - this.vy) * (1 - Math.exp(-dt * (climbInput ? 3.2 : 2.4)));

    const maxW = lerp(corridorWidth(u), Math.max(corridorWidth(u), 14), smoothstep(4.5, 8, this.y));
    const maxY = corridorCeiling(u);
    if (Math.abs(this.x) > maxW) {
      this.vx -= (this.x - Math.sign(this.x) * maxW) * 36 * dt;
    }
    if (this.y > maxY) {
      this.vy -= (this.y - maxY) * 36 * dt;
    }

    this.x += this.vx * dt;
    this.y += this.vy * dt;
    if (u > 30.2) {
      const settle = Math.exp(-dt * 1.4);
      this.x *= settle;
      this.y *= settle;
    }

    this.snapshot.p.x = this.snapshot.base.x + rightVec.x * this.x;
    this.snapshot.p.y = this.snapshot.base.y + this.y;
    this.snapshot.p.z = this.snapshot.base.z + rightVec.z * this.x;

    this.handleCollisions(dt, u, rightVec);

    this.snapshot.v.x = pathVel.x * this.rate + rightVec.x * this.vx;
    this.snapshot.v.y = pathVel.y * this.rate + this.vy;
    this.snapshot.v.z = pathVel.z * this.rate + rightVec.z * this.vx;

    this.snapshot.yaw = yawPath - Math.atan2(this.vx, Math.max(forwardSpeed, 14)) * 0.55;

    const targetRoll = clamp(
      getBankAngle(u) * (0.45 + 0.6 * this.rate) - this.vx * 0.05,
      -1.15,
      1.15,
    );
    this.snapshot.roll +=
      (targetRoll * (flying ? 1 : 0) - this.snapshot.roll) * (1 - Math.exp(-dt * 6));

    const targetPitch =
      getPathPitch(u) * 0.85 * smoothstep(0.02, 0.3, this.rate) +
      clamp(this.vy * 0.042, -0.6, 0.6);
    this.snapshot.pitch += (targetPitch - this.snapshot.pitch) * (1 - Math.exp(-dt * 7));

    this.snapshot.turn = clamp(this.snapshot.roll * 0.7 - turnInput * 0.4, -1, 1);
    this.snapshot.climb = clamp(climbInput * 0.7, -1, 1);
    this.snapshot.wind = clamp(forwardSpeed / 46, 0.12, 1.3);
    this.snapshot.thr = flying ? 1 : 0.3;
    this.snapshot.hover = u < -3.2;

    const hoverLook = smoothstep(-3.3, -4, u);
    this.snapshot.lookX =
      hoverLook * (-0.75 + 0.35 * Math.sin(this.waitTimer * 0.7)) +
      (1 - hoverLook) * clamp(turnInput * 0.4, -0.5, 0.5);

    this.updateBells(dt, flying);

    return this.snapshot;
  }
}

export { TOTAL_BELLS };
