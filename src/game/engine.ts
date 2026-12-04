import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { FlightController, FlightInputState, GameState } from './flight';
import { HeroBiplane } from './biplane';
import { createProceduralTextures } from './textures';
import { ValleyWorld } from './world';
import { SoundEngine } from './audio';
import { SHRINE_GATE, TORII_GATES, TOTAL_BELLS, clamp, formatFlightTime } from './spline';

export interface HudSnapshot {
  gameState: GameState;
  bells: number;
  totalBells: number;
  timeText: string;
  timeSec: number;
  cameraMode: number;
  muted: boolean;
}

const FLIGHT_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class ValleyEngine {
  readonly flight: FlightController;
  readonly audio = new SoundEngine();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly biplane: HeroBiplane;
  private readonly world: ValleyWorld;
  private readonly textures: ReturnType<typeof createProceduralTextures>;
  private readonly isSoftwareGl: boolean;
  private readonly keys = new Set<string>();
  private anyInputTriggered = false;
  private elapsedTime = 0;
  private lastClockMs = performance.now();
  private frameId = 0;
  private disposed = false;
  private prevU = -4;
  private readonly passedGates = new Set<number>();
  private passedShrine = false;
  private readonly gateTriggers = [...TORII_GATES.map((g, idx) => ({ u: g.u, idx }))];
  private readonly onHudUpdate: (hud: HudSnapshot) => void;
  private lastHudKey = '';
  private readonly sunLight: THREE.DirectionalLight;

  constructor(
    mountEl: HTMLElement,
    autoStart: boolean,
    onHudUpdate: (hud: HudSnapshot) => void,
    startU?: number,
  ) {
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    mountEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xbfe3f2);
    this.scene.fog = new THREE.FogExp2(0xd8ebf2, 0.00046);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(
      48,
      mountEl.clientWidth / Math.max(1, mountEl.clientHeight),
      0.25,
      4500,
    );

    // Warm morning sun + cool hemisphere sky/ground contrast
    const hemi = new THREE.HemisphereLight(0x9bd3f4, 0x556f42, 0.85);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff1d4, 2.05);
    this.sunLight.position.set(220, 190, -280);
    if (!this.isSoftwareGl) {
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
      this.sunLight.shadow.camera.near = 20;
      this.sunLight.shadow.camera.far = 700;
      const d = 160;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.bias = -0.0005;
    }
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.world = new ValleyWorld(this.scene, this.textures);
    this.biplane = new HeroBiplane(this.textures, this.world.shared);
    this.scene.add(this.biplane.group);

    this.flight = new FlightController({
      onStart: () => {
        this.audio.init();
        this.audio.meow(1.1);
        this.emitHud(true);
      },
      onReset: () => {
        this.anyInputTriggered = false;
        this.passedGates.clear();
        this.passedShrine = false;
        this.prevU = -4;
        this.emitHud(true);
      },
      onBellCollect: (bell, total) => {
        this.audio.collectBell(total - 1);
        this.world.fx.burstBell(bell.x + bell.dx, bell.y + bell.dy, bell.z + bell.dz);
        this.emitHud(true);
      },
      onBump: (s) => this.audio.bump(s),
      onSplash: (s) => {
        this.audio.splash(s);
        this.world.fx.burstSplash(
          this.flight.snapshot.p.x,
          this.flight.snapshot.p.y - 0.8,
          this.flight.snapshot.p.z,
        );
      },
      onLeaves: (s, hit) => {
        this.audio.rustle(s);
        this.world.fx.burstLeaves(
          this.flight.snapshot.p.x,
          this.flight.snapshot.p.y,
          this.flight.snapshot.p.z,
          hit.pink > 0.5,
        );
      },
      onFinish: () => {
        this.audio.finish();
        this.emitHud(true);
      },
      treeHitCheck: (pos) => this.world.hitTree(pos),
    });

    if (autoStart) {
      this.flight.restart(true);
    }
    if (typeof startU === 'number' && Number.isFinite(startU)) {
      this.flight.jumpToCourseU(startU);
      this.prevU = this.flight.snapshot.u;
    }

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.addEventListener('pointerdown', this.handleCanvasClick);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Initial simulation warm frame
    this.stepFrame(1 / 60);
    this.emitHud(true);
    this.scheduleNextTick();
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
  };

  private handleContextRestored = () => {
    this.scheduleNextTick();
  };

  private handleResize = () => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    if (FLIGHT_CODES.has(e.code)) {
      e.preventDefault();
      this.keys.add(e.code);
      if (this.flight.gameState === 'title') {
        this.audio.init();
        this.anyInputTriggered = true;
      }
    }
    if (e.repeat) return;

    if (e.code === 'Enter' && this.flight.gameState === 'title') {
      e.preventDefault();
      this.start();
    } else if (e.code === 'KeyR') {
      this.restart();
    } else if (e.code === 'KeyC') {
      this.cycleCamera();
    } else if (e.code === 'KeyM') {
      this.toggleMute();
    } else if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.flight.gameState === 'playing' || this.flight.gameState === 'paused') {
        this.togglePause();
      }
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private handleBlur = () => {
    this.keys.clear();
  };

  private handleVisibilityChange = () => {
    if (document.hidden) {
      this.keys.clear();
    }
  };

  private handleCanvasClick = () => {
    this.audio.init();
    if (this.flight.gameState === 'title') {
      this.start();
    }
  };

  start() {
    this.audio.init();
    this.flight.startPlay();
    this.emitHud(true);
  }

  restart() {
    this.keys.clear();
    this.flight.restart(false);
    this.emitHud(true);
  }

  togglePause() {
    this.keys.clear();
    this.flight.togglePause();
    this.audio.setPaused(this.flight.gameState === 'paused');
    this.emitHud(true);
  }

  resume() {
    this.keys.clear();
    this.flight.resume();
    this.audio.setPaused(false);
    this.emitHud(true);
  }

  cycleCamera() {
    this.flight.rig.cycleMode();
    this.emitHud(true);
  }

  toggleMute() {
    this.audio.init();
    this.audio.setMuted(!this.audio.isMuted());
    this.emitHud(true);
  }

  private getInputState(): FlightInputState {
    const turn =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const climb =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    return {
      climb,
      turn,
      boost: this.keys.has('Space'),
      anyPressed: this.anyInputTriggered,
    };
  }

  private emitHud(force = false) {
    if (!this.flight) return;
    const timeText = formatFlightTime(this.flight.time);
    const key = `${this.flight.gameState}|${this.flight.collectedCount}|${timeText}|${this.flight.rig.mode}|${this.audio.isMuted()}`;
    if (!force && key === this.lastHudKey) return;
    this.lastHudKey = key;

    document.body.dataset.state = this.flight.gameState;
    this.onHudUpdate({
      gameState: this.flight.gameState,
      bells: this.flight.collectedCount,
      totalBells: TOTAL_BELLS,
      timeText,
      timeSec: this.flight.time,
      cameraMode: this.flight.rig.mode,
      muted: this.audio.isMuted(),
    });
  }

  private stepFrame(rawDt: number) {
    const dt = Math.min(Math.max(rawDt, 0), 0.05);
    const isPaused = this.flight.gameState === 'paused';

    if (!isPaused) {
      this.elapsedTime += dt;
    }

    const snap = this.flight.step(isPaused ? 0 : dt, this.getInputState());

    // Gate pass SFX triggers
    if (this.flight.gameState === 'playing' && snap.u > this.prevU) {
      if (!this.passedShrine && this.prevU < SHRINE_GATE.u && snap.u >= SHRINE_GATE.u) {
        this.passedShrine = true;
        this.audio.passGate(1.3);
        this.audio.meow(1.0);
      }
      for (const gt of this.gateTriggers) {
        if (!this.passedGates.has(gt.idx) && this.prevU < gt.u && snap.u >= gt.u) {
          this.passedGates.add(gt.idx);
          this.audio.passGate(1.0);
        }
      }
    }
    this.prevU = snap.u;

    this.biplane.update(isPaused ? 0 : dt, snap, this.elapsedTime);

    const cam = this.flight.rig.compute(isPaused ? 0 : dt, snap, this.elapsedTime);
    this.camera.position.set(cam.position.x, cam.position.y, cam.position.z);
    this.camera.up.set(cam.up.x, cam.up.y, cam.up.z);
    this.camera.lookAt(cam.lookAt.x, cam.lookAt.y, cam.lookAt.z);
    this.camera.fov = cam.fov;
    this.camera.updateProjectionMatrix();

    // Keep shadow frustum centered near plane
    if (!this.isSoftwareGl) {
      this.sunLight.target.position.set(snap.p.x, snap.p.y, snap.p.z);
      this.sunLight.position.set(snap.p.x + 160, snap.p.y + 180, snap.p.z - 210);
    }

    this.world.update(isPaused ? 0 : dt, this.elapsedTime, snap, this.flight.bells, this.camera);

    const speedNorm = clamp(Math.hypot(snap.v.x, snap.v.y, snap.v.z) / 52, 0, 1);
    this.audio.updateFlightFlow(speedNorm, snap.boost, snap.thr, this.flight.gameState === 'playing');
    this.audio.tick(this.elapsedTime, snap.u, this.flight.gameState === 'playing');

    this.emitHud(false);
    this.renderer.render(this.scene, this.camera);
  }

  private afterDraw(cb: () => void) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private scheduleNextTick() {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private tick = () => {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = Math.max(0, (now - this.lastClockMs) / 1000);
    this.lastClockMs = now;
    this.stepFrame(rawDt);
    this.scheduleNextTick();
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.handleCanvasClick);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.world.dispose();
    this.textures.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement) {
      this.renderer.domElement.parentElement.removeChild(this.renderer.domElement);
    }
  }
}
