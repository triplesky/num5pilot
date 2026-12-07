// ValleyEngine: bootstrap and frame loop, ported from the original game's main module.
// The original was a single classic script; this is the same sequence wrapped in a class so the
// React shell can mount, pause and dispose it.
import * as THREE from 'three';
import { GpuTimer, PostPipeline, initNoiseAndBrushTextures, sharedUniforms } from './port/core';
import { Hero } from './port/hero';
import { buildWorld } from './port/world';
import { CameraRig, Flight, Story, TOTAL_BELLS } from './port/flight';
import { U_MAX } from './port/course';
import { AudioEngine } from './port/audio';
import { pathPoint } from './port/course';
import { isTouchDevice } from './device';

export interface HudSnapshot {
  /** 'title' while hovering before take-off, 'playing' in flight, 'finished' on the result screen */
  phase: 'title' | 'playing' | 'finished';
  bells: number;
  total: number;
  time: string;
  title: string;
  sub: string;
}

export interface EngineCallbacks {
  onHud: (hud: HudSnapshot) => void;
  onProgress: (fraction: number) => void;
  onReady?: () => void;
  onCameraMode?: (mode: number) => void;
  onPaused?: (paused: boolean) => void;
  onMuted?: (muted: boolean) => void;
}

interface QueryOptions {
  /** film mode: the autopilot flies the course (?auto=1, ?t=…, ?shot=…) */
  film: boolean;
  hold: boolean;
  shot: string | null;
  from: number;
  scale: number;
  perf: boolean;
  /** take off immediately instead of hovering on the title screen (?autostart=1) */
  autoStart: boolean;
  /** phones and tablets (including iPads): the shell shows the on-screen stick and boost button */
  touch: boolean;
  tune: { orbit: number; dist: number; high: number; y: number; fov: number };
}

function readQuery(): QueryOptions {
  const params = new URLSearchParams(window.location.search);
  const num = (key: string, fallback: number) => {
    const raw = params.get(key);
    const value = raw === null || raw === '' ? NaN : Number(raw);
    return Number.isFinite(value) ? value : fallback;
  };
  const shot = params.get('shot');
  const film = params.get('auto') === '1' || params.has('t') || !!shot;
  const hold = params.get('hold') === '1' || !!shot;
  // `u` is the alias kept from the previous engine: start the playable flight at that course position
  const from = shot === 'valley' ? 3.75 : shot === 'cat' ? num('t', 31.8) : num('t', film ? 0 : num('u', -4));
  return {
    film,
    hold,
    shot,
    from,
    scale: num('scale', 1),
    perf: params.has('perf'),
    autoStart: params.get('autostart') === '1',
    touch: isTouchDevice(),
    tune: { orbit: num('orbit', 118), dist: num('dist', 5.2), high: num('high', 3), y: num('y', 1.35), fov: num('fov', 38) },
  };
}

// The ported modules are untyped (JS-style TypeScript), so the engine states the slice of each
// module's API it uses.
interface World {
  mirror: { size(w: number, h: number): void };
  ground: (x: number, z: number) => number;
  fx: unknown;
  bake(): void;
  update(dt: number, snap: unknown, camera: THREE.Camera, forward: THREE.Vector3): void;
  reset(): void;
}
interface HeroApi {
  inv: THREE.Matrix4;
  update(dt: number, snap: unknown): void;
}
interface RigApi {
  mode: number;
  kick: number;
  reset(): void;
  update(dt: number, snap: unknown, time: number, ground: World['ground'], catShot: boolean): boolean;
}
interface Snapshot {
  u: number;
  p: THREE.Vector3;
  v: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  boost: number;
  white: number;
  still?: boolean;
  hover?: boolean;
  [key: string]: unknown;
}
interface FlightApi {
  m: Snapshot;
  state: string;
  time: number;
  film: boolean;
  in?: { k: Set<string>; any: boolean; dispose(): void };
  rig: RigApi;
  step(dt: number): Snapshot;
  restart(): void;
}
interface StoryApi {
  update(dt: number, snap: unknown): void;
}
interface PostApi {
  white: number;
  blur: number;
  exposure: number;
  setSize(w: number, h: number): void;
  cut(): void;
  render(scene: THREE.Scene, camera: THREE.Camera, heroInverse: THREE.Matrix4, dt: number): void;
}
interface TimerApi {
  begin(): void;
  end(): void;
  report(): string;
}

const nextTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Stick deflection (0..1) at which a direction is pressed. */
const STICK_THRESHOLD = 0.28;
/** Events that count as a user gesture for unlocking audio. */
const UNLOCK_EVENTS = ['pointerup', 'touchend', 'keydown'] as const;

export function isWebGL2Available(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

export class ValleyEngine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(54, 1, 0.25, 6000);
  readonly audio = new AudioEngine();
  readonly post: PostApi;
  readonly options: QueryOptions;
  hero!: HeroApi;
  world!: World;
  rig!: RigApi;
  flight!: FlightApi;
  story!: StoryApi;

  private readonly callbacks: EngineCallbacks;
  private readonly timer: TimerApi | null;
  private readonly forward = new THREE.Vector3();
  private scale: number;
  private readonly unlockAudio: () => void;
  private slowFrames = 0;
  private frameCount = 0;
  private lastMs = 0;
  private rafId = 0;
  private paused = false;
  private disposed = false;

  private constructor(mount: HTMLElement, callbacks: EngineCallbacks) {
    this.callbacks = callbacks;
    this.options = readQuery();
    this.scale = this.options.scale;

    const canvas = document.createElement('canvas');
    canvas.id = 'view';
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block';
    mount.appendChild(canvas);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.info.autoReset = false;

    this.camera.layers.enable(2);
    this.post = new PostPipeline(this.renderer) as unknown as PostApi;
    this.timer = this.options.perf ? (new GpuTimer(this.renderer.getContext()) as unknown as TimerApi) : null;

    // iOS only lets audio start inside a user gesture, so unlock it on the first tap / key press
    // instead of waiting for the flight to start on the next frame.
    this.unlockAudio = () => {
      this.audio.init();
      (this.audio as unknown as { c?: AudioContext }).c?.resume?.();
    };
  }

  /** Builds the world with progress reporting; resolves once the first frame can be drawn. */
  static async create(mount: HTMLElement, callbacks: EngineCallbacks): Promise<ValleyEngine> {
    const engine = new ValleyEngine(mount, callbacks);
    const { film, hold, shot, from, tune } = engine.options;
    const progress = async (fraction: number) => {
      callbacks.onProgress(fraction);
      await nextTick();
    };

    await progress(0.02);
    initNoiseAndBrushTextures(engine.renderer);
    await progress(0.05);
    engine.hero = new Hero(engine.scene) as unknown as HeroApi;
    await progress(0.12);
    engine.world = (await buildWorld(
      engine.renderer,
      engine.scene,
      (p: number) => progress(0.12 + p * 0.88),
      engine.hero,
    )) as unknown as World;
    engine.resize();

    engine.rig = new CameraRig(engine.camera) as unknown as RigApi;
    engine.flight = new Flight({
      film,
      hold,
      from,
      W: engine.world,
      hero: engine.hero,
      rig: engine.rig,
    }) as unknown as FlightApi;
    engine.story = new Story(
      engine.scene,
      engine.flight,
      engine.audio,
      engine.world.fx,
      film,
      callbacks.onHud,
    ) as unknown as StoryApi;

    for (const type of UNLOCK_EVENTS) window.addEventListener(type, engine.unlockAudio, { passive: true });
    window.addEventListener('resize', engine.resize);
    window.addEventListener('keydown', engine.handleKey);

    // static shadows, three warm-up frames, then hand over to the player
    engine.world.bake();
    for (let i = 0; i < 3; i++) engine.frame(1 / 60);
    engine.flight.restart();
    engine.post.cut();
    if (engine.options.autoStart && engine.flight.in) engine.flight.in.any = true;

    if (engine.timer) {
      window.setInterval(() => {
        console.warn(
          `u ${engine.flight.m.u.toFixed(1)} ${engine.timer?.report()} | calls ${engine.renderer.info.render.calls} tris ${(engine.renderer.info.render.triangles / 1e6).toFixed(2)}M`,
        );
      }, 2000);
    }

    // debug handle, same shape as the original's window.__game
    (window as unknown as { __game?: unknown }).__game = {
      audio: engine.audio,
      story: engine.story,
      F: engine.flight,
      W: engine.world,
      rig: engine.rig,
      U: sharedUniforms,
      hero: engine.hero,
      camera: engine.camera,
      renderer: engine.renderer,
      post: engine.post,
      scene: engine.scene,
      pos: pathPoint,
      T1: U_MAX,
      frame: (dt: number) => engine.frame(dt),
      tune,
      engine,
    };
    return engine;
  }

  /** Starts the render loop. */
  start() {
    if (this.disposed || this.rafId) return;
    this.lastMs = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    this.callbacks.onReady?.();
  }

  private readonly tick = (now: number) => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.tick);
    const elapsed = now - this.lastMs;
    const dt = Math.min(0.05, Math.max(0, elapsed / 1000));
    this.lastMs = now;
    this.adaptResolution(elapsed);
    this.timer?.begin();
    this.frame(this.paused ? 0 : dt);
    this.timer?.end();
  };

  /** One simulation + render step. */
  frame(dt: number) {
    sharedUniforms.uTime.value += dt;
    this.renderer.info.reset();
    const snap = this.flight.step(dt);
    this.hero.update(dt, snap);
    if (this.rig.update(dt, snap, sharedUniforms.uTime.value, this.world.ground, this.options.shot === 'cat')) {
      // beauty shot of the cat: orbit camera around the plane
      const { orbit, dist, high, y, fov } = this.options.tune;
      const angle = snap.yaw + (orbit * Math.PI) / 180;
      this.camera.position.set(
        snap.p.x + Math.sin(angle) * dist,
        snap.p.y + high,
        snap.p.z + Math.cos(angle) * dist,
      );
      this.camera.up.set(0, 1, 0);
      this.camera.lookAt(snap.p.x, snap.p.y + y, snap.p.z);
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld(true);
    }
    sharedUniforms.uCam.value.copy(this.camera.position);
    this.forward.set(-Math.sin(snap.yaw), 0, -Math.cos(snap.yaw));
    sharedUniforms.uHero.value.set(snap.p.x, snap.p.y, snap.p.z, 1);
    sharedUniforms.uHeroF.value.set(this.forward.x, 0, this.forward.z, snap.u);
    this.world.update(dt, snap, this.camera, this.forward);
    this.story.update(dt, snap);
    this.post.white = snap.white || 0;
    this.post.blur = this.options.shot ? 0 : 1 + 0.5 * snap.boost;
    this.post.render(this.scene, this.camera, this.hero.inv, dt);
  }

  /** Drops the internal resolution when frames are slow, as the original did. */
  private adaptResolution(elapsedMs: number) {
    if (this.options.film || document.hidden || elapsedMs > 200) return;
    this.frameCount++;
    if (elapsedMs > 20.5) this.slowFrames++;
    // phones and tablets settle on a lower resolution twice as fast as desktops
    const window = this.options.touch ? 45 : 90;
    if (this.frameCount < window) return;
    if (this.slowFrames > window * 0.44 && this.scale > 0.55) {
      this.scale -= 0.1;
      this.resize();
      this.post.cut();
    }
    this.frameCount = 0;
    this.slowFrames = 0;
  }

  readonly resize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.post.setSize(Math.round(w * this.scale), Math.round(h * this.scale));
    this.world.mirror.size(w >> 1, h >> 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  private readonly handleKey = (e: KeyboardEvent) => {
    if (e.repeat || this.options.film) return;
    if (e.code === 'KeyM') {
      this.toggleMute();
    } else if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.flight.state === 'fly') this.togglePause();
    } else if (e.code === 'KeyC') {
      this.callbacks.onCameraMode?.(this.rig.mode);
    } else if (e.code === 'KeyR' && this.paused) {
      this.restart();
    }
  };

  togglePause() {
    if (this.flight.state !== 'fly') return;
    this.paused = !this.paused;
    this.flight.in?.k.clear();
    const ctx = (this.audio as unknown as { c?: AudioContext }).c;
    if (this.paused) ctx?.suspend?.();
    else ctx?.resume?.();
    this.callbacks.onPaused?.(this.paused);
  }

  toggleMute() {
    this.audio.init();
    this.audio.setMuted(!this.audio.isMuted());
    this.callbacks.onMuted?.(this.audio.isMuted());
  }

  restart() {
    this.paused = false;
    (this.audio as unknown as { c?: AudioContext }).c?.resume?.();
    this.flight.restart();
    this.callbacks.onPaused?.(false);
  }

  /**
   * On-screen stick: turn is -1 (left) … 1 (right), climb is -1 (dive) … 1 (climb).
   * The flight model is digital (the keyboard has no half-pressed keys), so the stick presses
   * the matching arrow keys past a threshold.
   */
  setStick(turn: number, climb: number) {
    const keys = this.flight.in?.k;
    if (!keys) return;
    const press = (code: string, on: boolean) => (on ? keys.add(code) : keys.delete(code));
    press('ArrowRight', turn > STICK_THRESHOLD);
    press('ArrowLeft', turn < -STICK_THRESHOLD);
    press('ArrowUp', climb > STICK_THRESHOLD);
    press('ArrowDown', climb < -STICK_THRESHOLD);
  }

  /** Hold-to-boost button. */
  setBoost(on: boolean) {
    const keys = this.flight.in?.k;
    if (!keys) return;
    if (on) keys.add('Space');
    else keys.delete('Space');
  }

  get cameraMode() {
    return this.rig.mode;
  }

  get totalBells() {
    return TOTAL_BELLS;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('keydown', this.handleKey);
    for (const type of UNLOCK_EVENTS) window.removeEventListener(type, this.unlockAudio);
    this.flight.in?.dispose?.();
    this.audio.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
