import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, Maximize2, Minimize2, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { HudSnapshot, ValleyEngine, isWebGL2Available } from '../game/engine';
import { isTouchDevice } from '../game/device';
import { BoostButton, TouchStick } from './TouchStick';

const CAMERA_LABELS = ['Normal', 'Wide', 'Close'] as const;

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  bells: 0,
  total: 26,
  time: '0:00',
  title: 'Number Five Over the Valley',
  sub: 'W S climb and dive, A D turn, or the arrows. Space boost, C camera, R start again',
};

const KEYBOARD_HINT = INITIAL_HUD.sub;
const TOUCH_HINT = 'Drag the stick to steer. Hold the bolt to boost. Tap to take off.';

/** The HUD copy comes from the game; on touch devices the keyboard wording is swapped for touch wording. */
function hintFor(hud: HudSnapshot, touch: boolean): string {
  if (!touch) return hud.sub;
  if (hud.sub === KEYBOARD_HINT) return TOUCH_HINT;
  return hud.sub.replace('R to fly again', 'Tap ↺ to fly again');
}

export function GameShell() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ValleyEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [webgl2] = useState(() => isWebGL2Available());
  const [touch] = useState(() => isTouchDevice());
  const [film, setFilm] = useState(false);
  const [cameraMode, setCameraMode] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [toolsVisible, setToolsVisible] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [canFullscreen] = useState(() => typeof document !== 'undefined' && !!document.fullscreenEnabled);
  const hideTimer = useRef(0);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !webgl2) return;
    let cancelled = false;
    let engine: ValleyEngine | null = null;

    ValleyEngine.create(mount, {
      onHud: (snapshot) => {
        if (!cancelled) setHud(snapshot);
      },
      onProgress: (fraction) => {
        if (!cancelled) setProgress(fraction);
      },
      onReady: () => {
        if (cancelled) return;
        setReady(true);
        setFilm(!!engineRef.current?.options.film);
      },
      onCameraMode: (mode) => setCameraMode(mode),
      onPaused: (value) => setPaused(value),
      onMuted: (value) => setMuted(value),
    })
      .then((created) => {
        if (cancelled) {
          created.dispose();
          return;
        }
        engine = created;
        engineRef.current = created;
        created.start();
      })
      .catch((error) => {
        console.error('Valley engine failed to start', error);
      });

    return () => {
      cancelled = true;
      engine?.dispose();
      engineRef.current = null;
    };
  }, [webgl2]);

  // The stylesheet keys the touch layout off this class.
  useEffect(() => {
    document.documentElement.classList.toggle('touch', touch);
    return () => document.documentElement.classList.remove('touch');
  }, [touch]);

  // On desktop the utility controls fade in on pointer movement and hide again after a moment.
  useEffect(() => {
    const show = () => {
      setToolsVisible(true);
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => setToolsVisible(false), 2600);
    };
    window.addEventListener('pointermove', show);
    return () => {
      window.removeEventListener('pointermove', show);
      window.clearTimeout(hideTimer.current);
    };
  }, []);

  useEffect(() => {
    const sync = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  const blur = (e: React.MouseEvent<HTMLButtonElement>) => e.currentTarget.blur();

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  const onStick = useCallback((turn: number, climb: number) => {
    engineRef.current?.setStick(turn, climb);
  }, []);

  const onBoost = useCallback((on: boolean) => {
    engineRef.current?.setBoost(on);
  }, []);

  const showTools = toolsVisible || touch;

  return (
    <>
      <div ref={mountRef} data-testid="valley-canvas" className="fixed inset-0 h-full w-full" />

      {/* Loading screen, same look as the original */}
      <div id="load" className={ready ? 'off' : undefined} aria-hidden={ready}>
        <i style={{ ['--p' as string]: `${Math.round(progress * 100)}%` }} />
      </div>

      {webgl2 && !film && (
        <div id="hud" aria-live="polite">
          <div className={`tr${hud.phase === 'playing' ? '' : ' off'}`} data-testid="hud-counter">
            {hud.bells} of {hud.total}
            <br />
            {hud.time}
          </div>
          <div className={`mid${hud.phase === 'playing' ? ' off' : ''}`}>
            <b>{hud.title}</b>
            <span>{hintFor(hud, touch)}</span>
          </div>
        </div>
      )}

      {/* Touch controls: glass flight stick (bottom-left) and hold-to-boost button (bottom-right) */}
      {webgl2 && touch && !film && hud.phase !== 'finished' && (
        <>
          <TouchStick onChange={onStick} />
          <BoostButton onChange={onBoost} />
        </>
      )}

      {/* Extra controls (not in the original): mute, camera, pause, restart, fullscreen.
          On touch devices they stay on the result screen too, where there is no R key to restart with. */}
      {webgl2 && !film && (hud.phase === 'playing' || (touch && hud.phase === 'finished')) && (
        <div id="tools" className={showTools ? 'show' : undefined}>
          <button type="button" tabIndex={-1} onClick={(e) => (blur(e), engineRef.current?.toggleMute())} title="Mute (M)">
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              blur(e);
              const rig = engineRef.current?.flight.rig;
              if (rig) {
                rig.mode = (rig.mode + 1) % 3;
                setCameraMode(rig.mode);
              }
            }}
            title={`Camera: ${CAMERA_LABELS[cameraMode]} (C)`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span className="cam-label">{CAMERA_LABELS[cameraMode]}</span>
          </button>
          <button type="button" tabIndex={-1} onClick={(e) => (blur(e), engineRef.current?.togglePause())} title="Pause (P / Esc)">
            {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </button>
          <button type="button" tabIndex={-1} onClick={(e) => (blur(e), engineRef.current?.restart())} title="Restart (R)">
            <RotateCcw className="h-4 w-4" />
          </button>
          {canFullscreen && (
            <button type="button" tabIndex={-1} onClick={(e) => (blur(e), toggleFullscreen())} title="Fullscreen">
              {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
          )}
        </div>
      )}

      {paused && (
        <div id="pause">
          <div>
            <b>Flight Paused</b>
            <span>{touch ? 'Tap play to resume · tap restart to start again' : 'P or Esc to resume · R to start again'}</span>
          </div>
        </div>
      )}

      {!webgl2 && (
        <div id="nogl">
          This game needs WebGL 2.
          <br />
          Turn on hardware acceleration in the browser or try another one.
        </div>
      )}
    </>
  );
}
