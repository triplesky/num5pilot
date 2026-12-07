import { useCallback, useRef, useState } from 'react';
import { Zap } from 'lucide-react';

interface StickState {
  /** Knob offset from the centre, -1..1 (screen axes: +x right, +y down). */
  x: number;
  y: number;
  /** The same offset in pixels, for the knob transform. */
  px: number;
  py: number;
  active: boolean;
}

const REST: StickState = { x: 0, y: 0, px: 0, py: 0, active: false };

/** Keep receiving moves when the finger slides off the control. Never throws, even for synthetic events. */
function capture(e: React.PointerEvent<HTMLElement>) {
  try {
    e.currentTarget.setPointerCapture(e.pointerId);
  } catch {
    /* the pointer is already gone, or the event was dispatched by a script */
  }
}

/** 24 dial ticks, skipping the four cardinal positions that carry the arrows. */
const TICKS = Array.from({ length: 24 }, (_, i) => i * 15).filter((deg) => deg % 90 !== 0);
const RING_R = 94;
const RING_C = 2 * Math.PI * RING_R;
/** Arc length in degrees: wide at rest, tightening as the stick is pushed. */
const arcSpan = (magnitude: number) => 250 - 130 * Math.min(1, magnitude);

/**
 * The on-screen flight stick: a frosted-glass dial with a glass knob, shown in the bottom-left
 * corner on touch devices. Up / down climbs and dives, left / right turns.
 * `onChange` receives turn (-1 left … 1 right) and climb (-1 dive … 1 climb).
 */
export function TouchStick({ onChange }: { onChange: (turn: number, climb: number) => void }) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef<number | null>(null);
  const [state, setState] = useState<StickState>(REST);

  const move = useCallback(
    (clientX: number, clientY: number) => {
      const el = baseRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const travel = rect.width * 0.3;
      let dx = clientX - (rect.left + rect.width / 2);
      let dy = clientY - (rect.top + rect.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > travel) {
        dx *= travel / len;
        dy *= travel / len;
      }
      setState({ x: dx / travel, y: dy / travel, px: dx, py: dy, active: true });
      onChange(dx / travel, -dy / travel);
    },
    [onChange],
  );

  const release = useCallback(() => {
    pointerRef.current = null;
    setState(REST);
    onChange(0, 0);
  }, [onChange]);

  const magnitude = Math.min(1, Math.hypot(state.x, state.y));
  const span = arcSpan(magnitude);
  // The glowing arc rests pointing up-right (as in the reference design) and swings to the push direction.
  const heading = state.active ? (Math.atan2(state.y, state.x) * 180) / Math.PI : -45;
  const arcStart = heading - span / 2;

  const arrow = (deg: number, on: boolean) => {
    const rad = (deg * Math.PI) / 180;
    const cx = Math.cos(rad) * 63;
    const cy = Math.sin(rad) * 63;
    return (
      <path
        key={deg}
        className={`stick-arrow${on ? ' on' : ''}`}
        d="M 0 -5.2 L 4.2 3.4 L -4.2 3.4 Z"
        transform={`translate(${cx} ${cy}) rotate(${deg + 90})`}
      />
    );
  };

  return (
    <div
      id="touch-stick"
      ref={baseRef}
      role="application"
      aria-label="Flight stick: drag up or down to climb and dive, left or right to turn"
      onPointerDown={(e) => {
        if (pointerRef.current !== null) return;
        e.preventDefault();
        pointerRef.current = e.pointerId;
        capture(e);
        move(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (e.pointerId === pointerRef.current) move(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (e.pointerId === pointerRef.current) release();
      }}
      onPointerCancel={(e) => {
        if (e.pointerId === pointerRef.current) release();
      }}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="stick-glass" />
      <svg className="stick-rings" viewBox="-100 -100 200 200" aria-hidden="true">
        <defs>
          <linearGradient id="stick-arc-grad" gradientUnits="userSpaceOnUse" x1="-94" y1="-60" x2="94" y2="60">
            <stop offset="0" stopColor="#8fd4ff" />
            <stop offset="0.55" stopColor="#d9f2ff" />
            <stop offset="1" stopColor="#7cc8ff" />
          </linearGradient>
        </defs>
        <circle className="stick-ring" r={RING_R} />
        <circle
          className="stick-arc"
          r={RING_R}
          strokeDasharray={`${(RING_C * span) / 360} ${RING_C}`}
          transform={`rotate(${arcStart})`}
        />
        <circle className="stick-disc" r="80" />
        {TICKS.map((deg) => {
          const rad = (deg * Math.PI) / 180;
          const c = Math.cos(rad);
          const s = Math.sin(rad);
          return <line key={deg} className="stick-tick" x1={c * 70} y1={s * 70} x2={c * 76} y2={s * 76} />;
        })}
        {arrow(-90, state.active && state.y < -0.3)}
        {arrow(90, state.active && state.y > 0.3)}
        {arrow(180, state.active && state.x < -0.3)}
        {arrow(0, state.active && state.x > 0.3)}
      </svg>
      <div className="stick-plate" />
      <div
        className={`stick-knob${state.active ? ' active' : ''}`}
        style={{ transform: `translate3d(${state.px}px, ${state.py}px, 0)` }}
      />
    </div>
  );
}

/** Hold-to-boost button, bottom-right on touch devices. */
export function BoostButton({ onChange }: { onChange: (on: boolean) => void }) {
  const [down, setDown] = useState(false);
  const pointerRef = useRef<number | null>(null);

  const set = (on: boolean) => {
    setDown(on);
    onChange(on);
  };

  return (
    <button
      id="touch-boost"
      type="button"
      tabIndex={-1}
      className={down ? 'down' : undefined}
      aria-label="Boost"
      aria-pressed={down}
      onPointerDown={(e) => {
        e.preventDefault();
        pointerRef.current = e.pointerId;
        capture(e);
        set(true);
      }}
      onPointerUp={() => {
        pointerRef.current = null;
        set(false);
      }}
      onPointerCancel={() => {
        pointerRef.current = null;
        set(false);
      }}
      onLostPointerCapture={() => {
        if (pointerRef.current !== null) {
          pointerRef.current = null;
          set(false);
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Zap />
    </button>
  );
}
