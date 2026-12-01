/**
 * Forward a sideways gesture on `source` to the horizontal scroller `target` (2026-12-01). Used for the header strip of StickyHeadTable, a separate
 * layer above the table, from which the browser does not scroll the table by itself.
 *
 * - Touch: the source must declare `touch-action: pan-y` (CSS), so vertical page scrolling stays native and sideways moves reach these handlers.
 *   Once a gesture is clearly sideways, `target.scrollLeft` follows the finger, and on release it keeps going briefly (inertia).
 * - Wheel / trackpad: a mostly sideways wheel over the source scrolls the target.
 * - A swipe never counts as a tap: the click that browsers may still dispatch after a sideways drag is dropped (capture phase), for a short time.
 * Nothing else is changed: taps, clicks and vertical scrolling behave as before. Returns the cleanup function.
 */
export const SWIPE_SLOP = 8;
/** Which way a gesture that has moved (dx, dy) past the slop is going; 'none' while it is still within it. A mostly vertical gesture is left to the browser. */
export function swipeAxis(dx: number, dy: number, slop = SWIPE_SLOP): 'x' | 'y' | 'none' {
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= slop) return 'none';
  return Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
}

export function forwardSwipe(source: HTMLElement, target: HTMLElement): () => void {
  let sx = 0;
  let sy = 0;
  let startLeft = 0;
  let axis: 'x' | 'y' | 'none' = 'none';
  let active = false;
  let samples: { t: number; x: number }[] = [];
  let raf = 0;
  let dropClicksUntil = 0;

  const stopInertia = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const onStart = (e: TouchEvent) => {
    stopInertia();
    active = e.touches.length === 1;
    if (!active) return;
    sx = e.touches[0]!.clientX;
    sy = e.touches[0]!.clientY;
    startLeft = target.scrollLeft;
    axis = 'none';
    samples = [{ t: performance.now(), x: sx }];
  };
  const onMove = (e: TouchEvent) => {
    if (!active || e.touches.length !== 1) return;
    const x = e.touches[0]!.clientX;
    const dx = x - sx;
    const dy = e.touches[0]!.clientY - sy;
    if (axis === 'none') axis = swipeAxis(dx, dy);
    if (axis !== 'x') return;
    target.scrollLeft = startLeft - dx;
    dropClicksUntil = performance.now() + 450; // a swipe is not a tap, even if it ends where it began
    const now = performance.now();
    samples.push({ t: now, x });
    while (samples.length > 2 && now - samples[0]!.t > 100) samples.shift();
  };
  const onEnd = () => {
    if (!active) return;
    active = false;
    if (axis !== 'x' || samples.length < 2) return;
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    let v = last.t > first.t ? (first.x - last.x) / (last.t - first.t) : 0; // px per ms, positive = scroll right
    if (Math.abs(v) < 0.15) return;
    dropClicksUntil = performance.now() + 450;
    let prev = performance.now();
    const step = (now: number) => {
      const dt = Math.min(48, now - prev);
      prev = now;
      const before = target.scrollLeft;
      target.scrollLeft = before + v * dt;
      v *= Math.pow(0.94, dt / 16);
      raf = Math.abs(v) > 0.03 && target.scrollLeft !== before ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  };
  const onWheel = (e: WheelEvent) => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || e.ctrlKey) return; // vertical wheel: the page scrolls as usual
    target.scrollLeft += e.deltaX;
    e.preventDefault();
  };
  const onClick = (e: MouseEvent) => {
    if (performance.now() < dropClicksUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  source.addEventListener('touchstart', onStart, { passive: true });
  source.addEventListener('touchmove', onMove, { passive: true });
  source.addEventListener('touchend', onEnd, { passive: true });
  source.addEventListener('touchcancel', onEnd, { passive: true });
  source.addEventListener('wheel', onWheel, { passive: false });
  source.addEventListener('click', onClick, true);
  return () => {
    stopInertia();
    source.removeEventListener('touchstart', onStart);
    source.removeEventListener('touchmove', onMove);
    source.removeEventListener('touchend', onEnd);
    source.removeEventListener('touchcancel', onEnd);
    source.removeEventListener('wheel', onWheel);
    source.removeEventListener('click', onClick, true);
  };
}
