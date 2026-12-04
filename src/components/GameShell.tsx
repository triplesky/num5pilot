import { useEffect, useRef, useState } from 'react';
import { Camera, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { HudSnapshot, ValleyEngine } from '../game/engine';
import { TOTAL_BELLS, getFinishHeadline } from '../game/spline';

const CAMERA_LABELS = ['Normal', 'Wide', 'Close'] as const;

export function GameShell() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ValleyEngine | null>(null);

  const [hud, setHud] = useState<HudSnapshot>({
    gameState: 'title',
    bells: 0,
    totalBells: TOTAL_BELLS,
    timeText: '0:00',
    timeSec: 0,
    cameraMode: 0,
    muted: false,
  });

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    const params = new URLSearchParams(window.location.search);
    const autoStart = params.get('autostart') === '1' || params.get('auto') === '1';
    const rawU = params.get('u');
    const startU = rawU !== null && rawU !== '' ? Number(rawU) : undefined;

    const engine = new ValleyEngine(
      mount,
      autoStart,
      (snapshot) => {
        setHud(snapshot);
      },
      startU,
    );
    engineRef.current = engine;
    (window as unknown as { __valleyEngine?: ValleyEngine }).__valleyEngine = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.currentTarget.blur();
    engineRef.current?.start();
  };

  const handleRestart = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.currentTarget.blur();
    engineRef.current?.restart();
  };

  const handlePause = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.currentTarget.blur();
    engineRef.current?.togglePause();
  };

  const handleResume = (e?: React.MouseEvent<HTMLButtonElement>) => {
    e?.currentTarget.blur();
    engineRef.current?.resume();
  };

  const handleMute = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    engineRef.current?.toggleMute();
  };

  const handleCamera = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    engineRef.current?.cycleCamera();
  };

  const finishTitle = getFinishHeadline(hud.bells, hud.totalBells);

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Isolated WebGL mount container */}
      <div
        ref={mountRef}
        data-testid="valley-canvas"
        className="fixed inset-0 h-full w-full"
      />

      {/* Full-viewport pointer-events-none HUD overlay */}
      <div className="pointer-events-none fixed inset-0 z-10 select-none">
        {/* Top-left compact utility controls */}
        <div className="pointer-events-auto absolute left-5 top-5 flex items-center gap-2">
          <button
            type="button"
            tabIndex={-1}
            onClick={handleMute}
            aria-label={hud.muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
            title={hud.muted ? 'Unmute (M)' : 'Mute (M)'}
            className="flex h-9 w-9 items-center justify-center rounded-md bg-[#12304a]/45 text-[#fffaf0] transition-colors hover:bg-[#12304a]/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#fffaf0]"
          >
            {hud.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          {hud.gameState === 'playing' && (
            <>
              <button
                type="button"
                tabIndex={-1}
                onClick={handleCamera}
                aria-label={`Switch camera angle (${CAMERA_LABELS[hud.cameraMode]})`}
                title={`Camera: ${CAMERA_LABELS[hud.cameraMode]} (C)`}
                className="flex h-9 items-center gap-1.5 rounded-md bg-[#12304a]/45 px-2.5 text-xs font-semibold tracking-wide text-[#fffaf0] whitespace-nowrap transition-colors hover:bg-[#12304a]/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#fffaf0]"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>{CAMERA_LABELS[hud.cameraMode]}</span>
              </button>

              <button
                type="button"
                tabIndex={-1}
                onClick={handlePause}
                aria-label="Pause game (P)"
                title="Pause (P / Esc)"
                className="flex h-9 w-9 items-center justify-center rounded-md bg-[#12304a]/45 text-[#fffaf0] transition-colors hover:bg-[#12304a]/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#fffaf0]"
              >
                <Pause className="h-4 w-4" />
              </button>

              <button
                type="button"
                tabIndex={-1}
                onClick={handleRestart}
                aria-label="Restart flight (R)"
                title="Restart (R)"
                className="flex h-9 w-9 items-center justify-center rounded-md bg-[#12304a]/45 text-[#fffaf0] transition-colors hover:bg-[#12304a]/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#fffaf0]"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </>
          )}
        </div>

        {/* Top-right Bell Counter & Flight Timer (matching original layout) */}
        <div
          aria-live="polite"
          data-testid="hud-counter"
          className={`hud-text-shadow tabular-nums absolute right-7 top-5 text-right text-[18px] font-semibold leading-snug tracking-[0.02em] transition-opacity duration-500 ${
            hud.gameState === 'playing' ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <div data-testid="bell-count">
            {hud.bells} of {hud.totalBells}
          </div>
          <div data-testid="flight-timer">{hud.timeText}</div>
        </div>

        {/* Title Screen Bottom-Center Lockup */}
        {hud.gameState === 'title' && (
          <div className="hud-text-shadow pointer-events-auto absolute inset-x-0 bottom-[4.5%] flex flex-col items-center px-6 text-center">
            <h1 className="text-[32px] font-bold tracking-[0.01em] sm:text-[42px]">
              Number Five Over the Valley
            </h1>
            <p className="mt-1.5 max-w-none text-[14px] font-semibold sm:whitespace-nowrap sm:text-[16px]">
              W S climb and dive, A D turn, or the arrows. Space boost, C camera, R start again
            </p>
            <button
              type="button"
              data-start="true"
              onClick={handleStart}
              className="mt-3.5 inline-flex items-center gap-2 rounded-lg bg-[#d22a22] px-6 py-2.5 text-sm font-semibold tracking-wide text-[#fffaf0] shadow-md transition-colors hover:bg-[#b8221b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#fffaf0]"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>Fly</span>
            </button>
          </div>
        )}

        {/* Finish / Victory Screen */}
        {hud.gameState === 'gameover' && (
          <div className="hud-text-shadow pointer-events-auto absolute inset-x-0 bottom-[8%] flex flex-col items-center px-6 text-center">
            <h2 className="text-[34px] font-bold tracking-[0.01em] sm:text-[40px]">
              {finishTitle}
            </h2>
            <p className="mt-2 text-[17px] font-semibold tabular-nums">
              {hud.bells} of {hud.totalBells} bells in {hud.timeText}. R to fly again
            </p>
            <button
              type="button"
              data-start="true"
              onClick={handleStart}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#d22a22] px-6 py-2.5 text-sm font-semibold tracking-wide text-[#fffaf0] shadow-md transition-colors hover:bg-[#b8221b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#fffaf0]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Fly Again</span>
            </button>
          </div>
        )}

        {/* Pause Modal */}
        {hud.gameState === 'paused' && (
          <div className="pointer-events-auto fixed inset-0 z-20 flex items-center justify-center bg-[#12263a]/55 px-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="pause-title"
              className="w-full max-w-sm rounded-xl border border-[#fffaf0]/20 bg-[#1a334d]/95 p-6 text-center text-[#fffaf0] shadow-2xl"
            >
              <h2 id="pause-title" className="text-2xl font-bold tracking-tight">
                Flight Paused
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-[#112438]/80 px-4 py-3 text-sm tabular-nums">
                <div>
                  <div className="text-xs uppercase tracking-wider text-[#b6d3e6]">Bells</div>
                  <div className="mt-0.5 text-lg font-bold">
                    {hud.bells} / {hud.totalBells}
                  </div>
                </div>
                <div>
                  <div className="text-xs uppercase tracking-wider text-[#b6d3e6]">Time</div>
                  <div className="mt-0.5 text-lg font-bold">{hud.timeText}</div>
                </div>
              </div>
              <div className="mt-5 flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handleResume}
                  className="w-full rounded-lg bg-[#d22a22] px-4 py-2.5 text-sm font-semibold text-[#fffaf0] transition-colors hover:bg-[#b8221b]"
                >
                  Resume
                </button>
                <button
                  type="button"
                  onClick={() => {
                    engineRef.current?.flight.restart(true);
                    engineRef.current?.resume();
                  }}
                  className="w-full rounded-lg bg-[#274868] px-4 py-2.5 text-sm font-semibold text-[#fffaf0] transition-colors hover:bg-[#325b82]"
                >
                  Restart Flight
                </button>
                <button
                  type="button"
                  onClick={handleRestart}
                  className="w-full rounded-lg border border-[#fffaf0]/20 bg-transparent px-4 py-2 text-sm font-semibold text-[#d7ebf8] transition-colors hover:bg-[#274868]/60"
                >
                  Back to Title
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
