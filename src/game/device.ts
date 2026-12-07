// Device detection shared by the engine and the React shell.

/**
 * True when the game should offer touch controls: phones and tablets, including iPads
 * (iPadOS reports a desktop user agent, so the touch points are what give it away).
 * Desktop browsers with a touch screen keep the keyboard UI because a mouse is the primary pointer.
 */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  // `?touch=1` / `?touch=0` forces the result, which is handy for previewing the touch UI on desktop.
  const forced = new URLSearchParams(window.location.search).get('touch');
  if (forced === '1') return true;
  if (forced === '0') return false;
  const ua = navigator.userAgent || '';
  const touchPoints = navigator.maxTouchPoints || 0;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const noHover = window.matchMedia?.('(hover: none)').matches ?? false;
  const iPadOS = /Macintosh/.test(ua) && touchPoints > 1;
  const mobileUA = /Android|iPhone|iPod|iPad|Mobile|Silk|Kindle|PlayBook/i.test(ua);
  return coarse || noHover || iPadOS || (mobileUA && touchPoints > 0);
}
