// @ts-nocheck
// Flight, camera, bells and HUD state. Ported 1:1 from the original.
// See README.md in this folder for conventions.
//
// Contents: the camera rig (three modes) and its curves · keyboard input · the flight controller
// (film/autopilot mode and play mode, corridor limits, boost, collisions with ground, water,
// trees, torii and the island) · the 26 bells · the story cues · the HUD snapshot pushed to React.
import * as THREE from 'three';
import { GeoBuilder, clamp, lerp, smoothstep, v3 } from './core';
import {
  BRIDGE,
  ISLAND,
  LANTERN_STREET,
  OVERLOOK,
  TORII_GATES,
  U_MAX,
  bankAngle,
  keyCurve,
  pathPitch,
  pathPoint,
  pathTangent,
  pathYaw,
} from './course';
import { waterLevelAt } from './fx';
import { WATERFALL, riverNorthDist, villageMask, villageMeadow } from './terrain';
import { CreatureBatch, creatureMaterial } from './wildlife';

// Camera choreography along the course (functions of u).

/** How far the camera swings around the plane, degrees: 142 on the title screen (front view), behind the plane in flight. */
const CAM_YAW_OFFSET = keyCurve([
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

/** Camera yaw offset at the very end, when it turns to look back at the shrine. */
const CAM_FINISH_YAW = keyCurve([
  [28, 24],
  [29.5, 22],
  [30.6, 62],
  [31.6, 99],
  [32.4, 108],
  [36, 104],
]);

/** Distance from the plane, metres. */
const CAM_DISTANCE = keyCurve([
  [-4, 8],
  [-3.4, 8],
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

/** How high the camera sits above the plane, metres. */
const CAM_HEIGHT = keyCurve([
  [-4, 2.2],
  [-2.4, 2.6],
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

/** How far ahead of the plane the camera aims, as a fraction of the path tangent. */
const CAM_LOOK_AHEAD = keyCurve([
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

/** Vertical field of view, degrees. */
const CAM_FOV = keyCurve([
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

/** 0..1: how strongly the camera turns to look at the shrine during the helix. */
const CAM_OVERLOOK_PULL = keyCurve([
  [24.2, 0],
  [25, 0.3],
  [25.7, 0.24],
  [26.4, 0],
  [29.4, 0],
]);

/** Scratch vectors. */
const OVERLOOK_POS = new THREE.Vector3(OVERLOOK.x, 0, OVERLOOK.z);

const tmpV4 = new THREE.Vector3();

const tmpV5 = new THREE.Vector3();

const tmpV6 = new THREE.Vector3();

const tmpV7 = new THREE.Vector3();

/**
 * The camera. It sits at a point of the flight path a little behind the plane and swings around it
 * by CAM_YAW_OFFSET, so it always frames the plane against the scenery. Fields: `mode` (0 normal,
 * 1 wide, 2 close), `kick` (a decaying shake after a bump). `update(dt, snapshot, time, ground, catShot)`
 * returns true when the cat beauty shot takes over the camera.
 */
export const CameraRig = class {
  constructor(t) {
    ((this.c = t),
      (this.off = new THREE.Vector3()),
      (this.bo = 0),
      (this.kick = 0),
      (this.mode = 0),
      (this.ro = 0));
  }
  reset() {
    (this.off.set(0, 0, 0), (this.fresh = !0));
  }
  update(t, e, n, s) {
    let r = this.c,
      o = e.u,
      a = e.play ? smoothstep(-2.4, -0.8, o) * smoothstep(31.4, 30.4, o) : 0,
      c = lerp(CAM_DISTANCE(o), 10.2, a) * [1, 1.35, 0.74][this.mode],
      l = this.fresh ? 1 : 1 - Math.exp(-t * 4.5);
    (tmpV7.subVectors(e.p, e.base),
      this.off.lerp(tmpV7, l),
      (this.bo += (e.boost - this.bo) * (1 - Math.exp(-t * 3))),
      (this.ro += (e.roll - this.ro) * (this.fresh ? 1 : 1 - Math.exp(-t * 5))),
      (this.fresh = !1),
      (c *= 1 + 0.12 * this.bo));
    let h = CAM_YAW_OFFSET(o);
    (e.play &&
      o > -2 &&
      (h = o > 28 ? CAM_FINISH_YAW(o) : clamp(h, -24, lerp(34, 24, smoothstep(27, 28, o)))),
      (h *= 1 - a));
    let u = smoothstep(40, 100, Math.abs(h)),
      d = o - c / pathTangent(o, tmpV5).length();
    for (let A = 0; A < 4; A++)
      d =
        o - (o - d) * clamp(c / Math.max(0.5, tmpV4.copy(e.base).distanceTo(pathPoint(d, tmpV5))), 0.6, 1.6);
    (pathPoint(d, tmpV4), tmpV6.subVectors(e.base, tmpV4));
    let f = Math.atan2(-tmpV6.x, -tmpV6.z),
      g = pathYaw(o),
      v = Math.atan2(Math.sin(g - f), Math.cos(g - f)),
      m = f + v * u,
      p = m + (h * Math.PI) / 180,
      x = lerp(CAM_HEIGHT(o), 2.6, a) + (e.play ? 0.45 * smoothstep(31, 32.4, o) : 0),
      _ = Math.hypot(tmpV6.x, tmpV6.z);
    (r.position
      .set(
        e.base.x + Math.sin(p) * lerp(Math.max(_, c * 0.62), c, u),
        lerp(tmpV4.y, e.base.y, Math.max(u, 0.25)) + x,
        e.base.z + Math.cos(p) * lerp(Math.max(_, c * 0.62), c, u),
      )
      .addScaledVector(this.off, 0.8),
      s && (r.position.y = Math.max(r.position.y, s(r.position.x, r.position.z) + 1.3)));
    let y = lerp(CAM_LOOK_AHEAD(o), 0.32, a) * (1 - u);
    (pathPoint(o + 0.55, tmpV5)
      .sub(e.base)
      .multiplyScalar(y),
      tmpV5.add(e.base).addScaledVector(this.off, 0.85),
      (tmpV5.y += lerp(1.25, 1.7, u) - 1.15 * smoothstep(-3, -3.9, o)));
    let S = (1 - a) * CAM_OVERLOOK_PULL(o) * (1 - Math.min(1, this.off.length() * 0.03));
    S > 0 && ((OVERLOOK_POS.y = tmpV5.y - 7), tmpV5.lerp(OVERLOOK_POS, S * 0.5));
    let E = 0.012 + 0.05 * this.bo + this.kick;
    ((this.kick *= Math.exp(-t * 6)),
      (r.position.y += E * 0.5 * Math.sin(n * 31)),
      (r.position.x += E * 0.5 * Math.sin(n * 27 + 1)));
    let w = this.ro * lerp(0.24, 0.07, a) * (1 - u);
    (r.up.set(-Math.cos(m) * Math.sin(w), Math.cos(w), Math.sin(m) * Math.sin(w)),
      r.lookAt(tmpV5),
      (r.fov = lerp(CAM_FOV(o), 56, a) + 9 * this.bo),
      r.updateProjectionMatrix(),
      r.updateMatrixWorld(!0));
  }
};

/** The flight stops here (the plane has passed through the shrine gate). */
export const U_END = 35.2;

/** How far the plane may drift sideways from the path, metres. */
const CORRIDOR_WIDTH = keyCurve([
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

/** How far the plane may climb above the path, metres. */
const CORRIDOR_CEILING = keyCurve([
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

/**
 * Keyboard state. Holds the pressed key codes in `k` and `any` (any flight key or pointer press seen
 * since the last restart, which starts the flight from the title screen). `ax(positive, negative)`
 * returns -1 / 0 / 1 for an axis. The engine's on-screen stick adds and removes arrow codes in `k`.
 */
const Input = class {
  // [port-adaptation] listeners are kept so the engine can be disposed (React StrictMode mounts twice)
  constructor(t) {
    ((this.k = new Set()), (this.any = !1));
    let e = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
    this.onKeyDown = (n) => {
      (e.includes(n.code) && (n.preventDefault(), this.k.add(n.code), (this.any = !0)),
        n.repeat || t(n.code));
    };
    this.onKeyUp = (n) => this.k.delete(n.code);
    this.onBlur = () => this.k.clear();
    this.onPointerDown = () => {
      this.any = !0;
    };
    (addEventListener('keydown', this.onKeyDown),
      addEventListener('keyup', this.onKeyUp),
      addEventListener('blur', this.onBlur),
      addEventListener('pointerdown', this.onPointerDown));
  }
  dispose() {
    (removeEventListener('keydown', this.onKeyDown),
      removeEventListener('keyup', this.onKeyUp),
      removeEventListener('blur', this.onBlur),
      removeEventListener('pointerdown', this.onPointerDown));
  }
  ax(t, e) {
    return (t.some((n) => this.k.has(n)) ? 1 : 0) - (e.some((n) => this.k.has(n)) ? 1 : 0);
  }
};

/**
 * The flight controller. Two modes:
 *   film  the autopilot follows the path exactly (`auto`), optionally frozen (`hold`)
 *   play  the player steers inside the corridor (`play`): `x` / `y` are the offsets from the path,
 *         `vx` / `vy` their velocities, `rate` the speed factor (boost, bumps), `slow` a temporary
 *         slowdown after a collision, `time` the flight timer, `state` 'wait' | 'fly'
 * `step(dt)` advances one frame and returns the snapshot `m` that everything else reads.
 */
export const Flight = class {
  constructor(t) {
    (Object.assign(this, t),
      (this.m = {
        u: 0,
        p: new THREE.Vector3(),
        base: new THREE.Vector3(),
        v: new THREE.Vector3(),
        yaw: 0,
        pitch: 0,
        roll: 0,
        boost: 0,
        wind: 1,
        turn: 0,
        climb: 0,
        white: 0,
        play: !this.film,
        hover: !1,
        lookX: 0,
        thr: 1,
      }),
      (this.ev = []),
      (this.R = new THREE.Vector3()),
      this.film ||
        (this.in = new Input((e) => {
          (e === 'KeyR' && this.restart(), e === 'KeyC' && (this.rig.mode = (this.rig.mode + 1) % 3));
        })),
      this.restart());
  }
  /** Back to the start (or to `from` in film mode): resets offsets, timer, input and the camera. */
  restart() {
    let t = this.m;
    ((t.u = this.from),
      (t.boost = 0),
      (t.roll = t.pitch = 0),
      (this.x = this.y = this.vx = this.vy = 0),
      (this.rate = 0),
      (this.slow = 0),
      (this.state = this.film ? 'film' : 'wait'),
      (this.time = 0),
      (this.w = 0),
      (t.hover = this.state === 'wait'),
      this.in && (this.in.any = !1),
      this.rig.reset(),
      this.W?.reset?.(),
      this.onReset?.());
  }
  /** One simulation step: film mode uses `auto`, play mode uses `play`. */
  step(t) {
    return this.film ? this.auto(t) : this.play(t);
  }
  /** Film mode: advance u along the path (unless held) and derive the whole state from it. */
  auto(t) {
    let e = this.m;
    ((e.still = this.hold), this.hold || ((e.u += t), e.u > U_MAX && (this.restart(), (e.u = 0))));
    let n = e.u;
    return (
      (e.white = this.hold ? 0 : Math.max(clamp(1 - (U_MAX - n) / 0.45), clamp(1 - n / 0.5)) ** 2),
      pathPoint(n, e.base),
      e.p.copy(e.base),
      pathTangent(n, e.v),
      (e.yaw = pathYaw(n)),
      (e.pitch = pathPitch(n) * 0.85),
      (e.roll = bankAngle(n)),
      (e.turn = clamp(e.roll * 0.9, -1, 1)),
      (e.climb = clamp((pathPitch(n + 0.25) - pathPitch(n)) * 3, -1, 1)),
      (e.wind = clamp(e.v.length() / 52, 0.3, 1.3)),
      (e.boost = 0),
      (e.thr = 1),
      (this.rate = 1),
      e
    );
  }
  /** Play mode: steering, boost, corridor limits, timer, finish detection and the resulting pose. */
  play(t) {
    let e = this.m,
      n = this.in;
    ((e.still = !1),
      (this.w += t),
      this.state === 'wait' && n.any && ((this.state = 'fly'), this.onStart?.()));
    let s = this.state === 'fly',
      r = e.u,
      o = smoothstep(31, 30, e.u),
      a = n.ax(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) * o * smoothstep(-2.6, -1.4, e.u),
      c = n.ax(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']) * o * smoothstep(-2.6, -1.4, e.u),
      l = n.k.has('Space') && s && e.u > -2.4 && e.u < 30 ? 1 : 0;
    ((e.boost += (l - e.boost) * (1 - Math.exp(-t * 4))), (this.slow = Math.max(0, this.slow - t * 1.2)));
    let h = s
      ? lerp(0.6, 1.06, e.boost) *
        (1 - 0.45 * this.slow) *
        lerp(1, 0.5, smoothstep(30.6, 31.4, e.u)) *
        lerp(1, 0.1, smoothstep(32.4, 33.6, e.u)) *
        smoothstep(U_END, U_END - 0.5, e.u)
      : 0;
    ((this.rate += (h - this.rate) * (1 - Math.exp(-t * (e.u < -2 ? 0.75 : 2)))),
      (e.u = Math.min(U_END, e.u + this.rate * t)));
    let u = e.u;
    (s && u < 30.8
      ? (this.time += t)
      : s && this.state === 'fly' && !this.done && ((this.done = !0), this.onFinish?.()),
      u < 30 && (this.done = !1),
      pathPoint(u, e.base));
    let d = pathYaw(u);
    pathTangent(u, e.v);
    let f = e.v.length() * Math.max(this.rate, 0.02);
    e.v.multiplyScalar(this.rate);
    let g = this.R.set(Math.cos(d), 0, -Math.sin(d)),
      v = 12 + 9 * this.rate;
    ((this.vx += (a * v - this.vx) * (1 - Math.exp(-t * (a ? 3.4 : 2.2)))),
      (this.vy += (c * v * 0.72 - this.vy) * (1 - Math.exp(-t * (c ? 3.2 : 2.4)))));
    let m = lerp(CORRIDOR_WIDTH(u), Math.max(CORRIDOR_WIDTH(u), 14), smoothstep(4.5, 8, this.y)),
      p = CORRIDOR_CEILING(u);
    if (
      (Math.abs(this.x) > m && (this.vx -= (this.x - Math.sign(this.x) * m) * 9 * t * 4),
      this.y > p && (this.vy -= (this.y - p) * 9 * t * 4),
      (this.x += this.vx * t),
      (this.y += this.vy * t),
      u > 30.2)
    ) {
      let S = Math.exp(-t * 1.4);
      ((this.x *= S), (this.y *= S));
    }
    (e.p.copy(e.base).addScaledVector(g, this.x),
      (e.p.y += this.y),
      this.touch(u, t, g),
      e.v.addScaledVector(g, this.vx),
      (e.v.y += this.vy),
      (e.yaw = d - Math.atan2(this.vx, Math.max(f, 14)) * 0.55));
    let x = clamp(bankAngle(u) * (0.45 + 0.6 * this.rate) - this.vx * 0.05, -1.15, 1.15);
    e.roll += (x * (s ? 1 : 0) - e.roll) * (1 - Math.exp(-t * 6));
    let _ = pathPitch(u) * 0.85 * smoothstep(0.02, 0.3, this.rate) + clamp(this.vy * 0.042, -0.6, 0.6);
    ((e.pitch += (_ - e.pitch) * (1 - Math.exp(-t * 7))),
      (e.turn = clamp(e.roll * 0.7 - a * 0.4, -1, 1)),
      (e.climb = clamp(c * 0.7, -1, 1)),
      (e.wind = clamp(f / 46, 0.12, 1.3)),
      (e.thr = s ? 1 : 0.3),
      (e.hover = u < -3.2));
    let y = smoothstep(-3.3, -4, u);
    return (
      (e.lookX = y * (-0.75 + 0.35 * Math.sin(this.w * 0.7)) + (1 - y) * clamp(-this.vx * 0.02, -0.4, 0.4)),
      e
    );
  }
  /** A collision: slows the plane and kicks the camera (at most once per half second). */
  bump(t) {
    this.slow > 0.55 ||
      ((this.slow = Math.min(1, this.slow + 0.7 * t)), (this.rig.kick = 0.5 * t), this.onBump?.(t));
  }
  /** Collisions: ground, water (splash), tree canopies (leaves), torii pillars, the island and the bridge. */
  touch(t, e, n) {
    let s = this.m,
      r = s.p,
      o = waterLevelAt(r.x, r.z),
      a = Math.hypot(r.x - BRIDGE.x, r.z - BRIDGE.z),
      c = Math.max(this.W.ground(r.x, r.z), a < 15 ? 7.5 + 4 * (1 - (a / 15) ** 2) : 0),
      l = t < -2.4 ? c + 1.44 : o > -50 && a > 15 ? o + 1.3 : c + 2.1;
    if (r.y < l) {
      let h = l - r.y;
      ((r.y = l),
        (this.y += h),
        o > -50
          ? (this.vy < -3 && this.onSplash?.(clamp(-this.vy / 12)), (this.vy = Math.max(this.vy, 1.2)))
          : t > -2.4 && (this.vy < -5 && this.bump(0.5), (this.vy = Math.max(this.vy, 3))));
    }
    if (((this.rs = Math.max(0, (this.rs || 0) - e)), t > -1.5 && t < 30 && this.rs <= 0)) {
      let h = this.W.forest.hit(r);
      h &&
        ((this.rs = 0.09),
        this.W.fx.leaves(r, s.v, h.pink),
        (this.slow = Math.min(0.5, this.slow + 0.1)),
        this.onLeaves?.(1 - h.d / h.r));
    }
    if (t > 12.4 && t < 17.2)
      for (let h of TORII_GATES) {
        let u = r.x - h.x,
          d = r.z - h.z,
          f = Math.cos(h.yaw),
          g = Math.sin(h.yaw),
          v = u * g + d * f,
          m = u * f - d * g;
        if (!(Math.abs(v) > 2.6 || r.y > 15))
          for (let p of [-7.1, 7.1]) {
            let x = m - p,
              _ = 2.7;
            if (Math.abs(x) < _) {
              let y = (x < 0 ? -1 : 1) * (_ - Math.abs(x));
              ((this.x += y * Math.min(1, e * 14)),
                r.addScaledVector(n, y * Math.min(1, e * 14)),
                (this.vx = Math.sign(y) * Math.max(Math.abs(this.vx) * 0.6, 7)),
                this.bump(0.8));
            }
          }
      }
    if (Math.abs(t - ISLAND_U) < 0.12) {
      let h = r.y + 0.3 - ISLAND.y,
        u = Math.hypot(this.x, h);
      if (u > 6.9) {
        let d = (u - 6.9) / u;
        ((this.vx -= this.x * 3),
          (this.vy -= h * 2.5),
          (this.x -= this.x * d * Math.min(1, e * 10)),
          u > 7.6 && this.bump(0.8));
      }
    }
  }
};

/** Course position where the path circles the lake island. */
export const ISLAND_U = 8.1;

/** The 26 bells: [u, sideways offset from the path, height above the path] in metres. */
export const BELL_DEFS = [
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

export const TOTAL_BELLS = BELL_DEFS.length;

/** Golden bell with a red ribbon and a halo ring (parts 0 body, 1 ribbon, 2 ring), about 1.2 m across. */
function buildBell() {
  let i = new GeoBuilder(),
    t = '#f2b53a';
  (i.surf(
    (e, n) => {
      let s = e * 6.2832,
        r = n * Math.PI,
        o = 0.6 * (1 + 0.04 * Math.cos(r * 2));
      return v3(Math.cos(s) * Math.sin(r) * o, Math.cos(r) * o, Math.sin(s) * Math.sin(r) * o);
    },
    26,
    18,
    t,
    0,
    { close: !0, flip: !0 },
  ),
    i.tube(
      Array.from({ length: 22 }, (e, n) => {
        let s = (n / 22) * 6.2832;
        return [Math.cos(s) * 0.61, 0, Math.sin(s) * 0.61];
      }),
      0.05,
      '#d98a20',
      0,
      7,
      44,
      !0,
    ),
    i.box(0.11, 0.3, 1, 0, -0.6, 0, '#5a3010', 3, 0.02));
  for (let e of [1, -1]) i.ball(0.11, 0, -0.3, e * 0.52, '#5a3010', 3, 10, 1, 1, 0.6);
  i.tube(
    [
      [-0.14, 0.56, 0],
      [-0.12, 0.76, 0],
      [0, 0.84, 0],
      [0.12, 0.76, 0],
      [0.14, 0.56, 0],
    ],
    0.045,
    t,
    0,
    7,
    14,
  );
  for (let e of [1, -1])
    (i.surf(
      (n, s) => {
        let r = n * 6.2832;
        return v3(
          e * (0.1 + 0.34 * (1 - Math.cos(r)) * 0.5 + s * 0.02),
          0.82 + 0.2 * Math.sin(r) * (0.5 + 0.5 * Math.sin(r * 0.5)),
          (s - 0.5) * 0.2,
        );
      },
      18,
      2,
      '#e03a2c',
      1,
    ),
      i.surf(
        (n, s) => v3(e * (0.05 + s * 0.26) + (n - 0.5) * 0.15, 0.8 - s * 0.55, 0.12 + 0.05 * Math.sin(s * 5)),
        2,
        6,
        '#e03a2c',
        1,
      ));
  return (
    i.ball(0.1, 0, 0.82, 0, '#c42a20', 1, 8),
    i.tube(
      Array.from({ length: 40 }, (e, n) => {
        let s = (n / 40) * 6.2832;
        return [Math.cos(s) * 1.35, Math.sin(s) * 1.35, 0];
      }),
      0.045,
      '#fff2c4',
      2,
      6,
      80,
      !0,
    ),
    i.geo()
  );
}

/** The bells in the world: they spin, get pulled toward the plane when it comes within 6 m, and are collected within 2.9 m. `update(dt, snapshot, flying)` returns the bell just collected, or null. */
export const Bells = class {
  constructor(t) {
    let e = pathPoint(0),
      n = BELL_DEFS.map(([s, r, o]) => {
        pathPoint(s, e);
        let a = pathYaw(s);
        return {
          u: s,
          x: e.x + Math.cos(a) * r,
          y: e.y + o + 0.4,
          z: e.z - Math.sin(a) * r,
          w: a,
          s: 1,
          got: !1,
        };
      });
    ((this.B = n),
      (this.h = new CreatureBatch(
        t,
        buildBell(),
        creatureMaterial(
          'if(part<1.5||part>2.5){float a=t*1.5+iB.y*9.;p.xz=rot(a)*p.xz;n.xz=rot(a)*n.xz;p.xy=rot(.16*sin(t*2.6+iB.y*20.))*p.xy;}else p*=1.+.05*sin(t*3.+iB.y*20.);p.y+=.22*sin(t*1.8+iB.y*30.);',
          'if(part<.5){vec3 R=reflect(-V,n);c=mix(c,c*c*1.2,.4);gl=0.;c+=c*smoothstep(.1,.9,R.y)*.8;vec3 H=normalize(V+uSun);c+=vec3(1.,.85,.5)*smoothstep(.6,.95,pow(max(dot(n,H),0.),18.))*2.;tr=.25;}if(part>1.5&&part<2.5){gl=.85;}',
        ),
        n.length,
      )),
      this.reset());
  }
  reset() {
    for (let t of this.B) ((t.got = !1), (t.s = 1), (t.dx = t.dy = t.dz = 0));
    this.n = 0;
  }
  update(t, e, n) {
    let s = null;
    return (
      this.B.forEach((r, o) => {
        if (n && !r.got) {
          let a = e.p.x - r.x - r.dx,
            c = e.p.y + 0.5 - r.y - r.dy,
            l = e.p.z - r.z - r.dz,
            h = Math.hypot(a, c, l);
          if (h < 6) {
            let u = Math.min(1, t * 7 * (1 - h / 6.5));
            ((r.dx += a * u), (r.dy += c * u), (r.dz += l * u));
          }
          h < 2.9 && ((r.got = !0), this.n++, (s = r));
        }
        (r.got && (r.s = Math.max(0, r.s - t * 6)),
          this.h.set(o, [r.x + r.dx, r.y + r.dy, r.z + r.dz, r.s * 1.05, r.w, o / 26, 0, 0, 0, 0, 0, 0]));
      }),
      this.h.flush(),
      s
    );
  }
};

/** Sound cues along the course: [u, sound name, strength] — gate passes, lanterns, cranes, wings, birds, meows, the splash. */
export const STORY_CUES = [
  ...TORII_GATES.map((i) => [i.u, 'pass', 1]),
  [8.1, 'pass', 1.3],
  ...LANTERN_STREET.filter((i, t) => t % 5 === 2 && riverNorthDist(i.x, i.z) > 22 && i.u < 23.2).map((i) => [
    i.u,
    'lanterns',
    1,
  ]),
  [8.9, 'crane', 0.9],
  [9.1, 'wings', 1],
  [9.35, 'crane', 1.1],
  [9.7, 'crane', 1],
  [9.75, 'wings', 1],
  [10.2, 'crane', 1.2],
  [10.5, 'wings', 0.8],
  [10.9, 'crane', 0.95],
  [0.5, 'bird', 1],
  [1.3, 'bird', 1.2],
  [2.4, 'bird', 0.9],
  [3.4, 'bird', 1.1],
  [7.3, 'bird', 1],
  [24.8, 'bird', 1.15],
  [30.2, 'bird', 1],
  [18.6, 'meow', 1.15],
  [20.9, 'meow', 0.9],
  [22.4, 'meow', 1.3],
  [32.15, 'meow', 1.05],
  [10.05, 'splash', 0.8],
].sort((i, t) => i[0] - t[0]);

/** Seconds -> "m:ss". */
export const formatTime = (i) => `${Math.floor(i / 60)}:${String(Math.floor(i % 60)).padStart(2, '0')}`;

/**
 * Ties the flight to the bells, the sounds and the HUD. Hooks into the flight's onStart / onReset /
 * onBump / onLeaves / onSplash / onFinish callbacks, triggers the story cues as the plane passes them,
 * and pushes HUD snapshots (phase, bells, time, title, subtitle) to the React shell through `onHud`.
 */
export const Story = class {
  // [port-adaptation] the original wrote the HUD into a #hud div; here the same state is pushed to
  // `onHud` and rendered by the React shell. Text and layout match the original 1:1.
  constructor(t, e, n, s, r, onHud) {
    if ((Object.assign(this, { F: e, A: n, fx: s, onHud }), (this.lu = e.m.u), (this.t = 0), r)) return;
    this.bells = new Bells(t);
    this.hud = {
      phase: 'title',
      bells: 0,
      total: TOTAL_BELLS,
      time: '0:00',
      title: 'Number Five Over the Valley',
      sub: 'W S climb and dive, A D turn, or the arrows. Space boost, C camera, R start again',
    };
    this.emit();
    ((e.onStart = () => {
      (n.init(), (this.hud.phase = 'playing'), this.emit());
    }),
      (e.onReset = () => {
        (this.bells.reset(),
          (this.t = 0),
          (this.hud.phase = 'title'),
          (this.hud.bells = 0),
          (this.hud.time = '0:00'),
          (this.hud.title = 'Number Five Over the Valley'),
          (this.hud.sub =
            'W S climb and dive, A D turn, or the arrows. Space boost, C camera, R start again'),
          this.emit());
      }),
      (e.onBump = (a) => n.bump(a)),
      (e.onLeaves = (a) => n.rustle(a)),
      (e.onSplash = (a) => n.splash(a)),
      (e.onFinish = () => {
        let a = this.bells.n;
        (n.finish(1),
          (this.hud.phase = 'finished'),
          (this.hud.bells = a),
          (this.hud.time = formatTime(e.time)),
          (this.hud.title =
            a === TOTAL_BELLS
              ? 'Every single bell'
              : a > TOTAL_BELLS * 0.7
                ? 'A fine morning flight'
                : 'Home with the sun'),
          (this.hud.sub = `${a} of ${TOTAL_BELLS} bells in ${formatTime(e.time)}. R to fly again`),
          this.emit());
      }));
  }
  emit() {
    this.onHud?.({ ...this.hud });
  }
  update(t, e) {
    let n = this.A,
      s = e.u,
      r = this.F;
    if (this.bells) {
      let h = this.bells.update(t, e, r.state === 'fly');
      h && (n.collect(this.bells.n - 1), this.fx.burst(h.x + h.dx, h.y + h.dy, h.z + h.dz));
      let u = `${this.bells.n} of ${TOTAL_BELLS}|${formatTime(r.time)}`;
      u !== this.ls &&
        ((this.ls = u), (this.hud.bells = this.bells.n), (this.hud.time = formatTime(r.time)), this.emit());
    }
    if (!e.still && s > this.lu && s - this.lu < 0.5)
      for (let [h, u, d] of STORY_CUES) h > this.lu && h <= s && n[u](d);
    ((this.lu = s), (this.t = r.film ? s : this.t + t), n.tick(this.t, s));
    let o = e.p,
      a = o.z < 232 && o.z > -10 ? smoothstep(6, -10, villageMeadow(o.x, o.z)) * smoothstep(22, 3, o.y) : 0,
      c = Math.exp(-Math.hypot(o.x - WATERFALL.x, (o.y - 40) * 0.4, o.z - WATERFALL.z) / 48),
      l = clamp(1 - villageMask(o.x, o.z)) * (1 - a) * smoothstep(60, 4, o.y - 8 - (o.z > 560 ? 112 : 0));
    n.flow(
      e.hover && !r.film
        ? 0.12 + 0.5 * r.rate
        : clamp(0.66 + e.pitch * 0.55 + 0.1 * Math.abs(e.roll), 0.3, 1),
      clamp(e.v.length() / 52),
      e.boost,
      clamp(Math.abs(e.roll)),
      e.skim || 0,
      a,
      c,
      l,
    );
  }
};
