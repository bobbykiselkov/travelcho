import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Shared motion helpers. Every animation here can be interrupted: a new target starts from
 * wherever the old animation had got to, so the interface answers at once instead of
 * finishing what it was doing first. Under prefers-reduced-motion they all jump to the end.
 */

/** Routescape's ease (--ease-route), for the Web Animations API. */
export const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/**
 * Motion tokens (index.css) for the Web Animations API. SPRING moves and resizes things (no
 * overshoot, settles in 325ms); QUICK fades and gets things out of the way.
 */
export const SPRING = {
  duration: 325,
  easing:
    'linear(0, 0.055, 0.163, 0.299, 0.424, 0.546, 0.644, 0.73, 0.795, 0.85, 0.889, 0.921, 0.943, 0.961, 0.972, 0.982, 0.987, 0.992, 0.995, 0.997, 0.998, 0.999, 0.999, 1, 1)',
} as const;
export const QUICK = { duration: 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' } as const;

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/**
 * Tween a progress value towards `target` (0..1) and hand every frame to `apply`, outside React.
 * A change of target mid-way turns around from the current value.
 */
export function useTween(target: number, apply: (t: number) => void, duration = 320) {
  const value = useRef(target);
  const applyRef = useRef(apply);
  useLayoutEffect(() => {
    applyRef.current = apply;
  });
  // Draw the resting state on mount, before the first paint.
  useLayoutEffect(() => applyRef.current(value.current), []);
  useEffect(() => {
    const from = value.current;
    if (from === target) return;
    if (reducedMotion()) {
      value.current = target;
      applyRef.current(target);
      return;
    }
    // The full distance takes `duration`; a shorter remaining distance takes proportionally less.
    const ms = duration * Math.abs(target - from);
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const k = Math.min(1, (now - start) / ms);
      value.current = from + (target - from) * easeOutCubic(k);
      applyRef.current(value.current);
      if (k < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);
}

/**
 * A number that counts to `value` whenever it changes, from whatever it shows right now. The
 * first value is shown as is. Returns the in-between value: format it for display. Quick (an
 * ease-out under 400ms), so a big jump reads as a change, not as a count through every value.
 */
export function useCountUp(value: number, duration = 380): number {
  const [shown, setShown] = useState(value);
  const current = useRef(value);
  useEffect(() => {
    const from = current.current;
    if (from === value) return;
    const ms = reducedMotion() ? 0 : duration;
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const k = ms ? Math.min(1, (now - start) / ms) : 1;
      current.current = k === 1 ? value : from + (value - from) * easeOutCubic(k);
      setShown(current.current);
      if (k < 1) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);
  return shown;
}

export interface IndicatorBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Where the selected item of a segmented control sits (found by `selector` inside the returned
 * ref), for a highlight that slides between items. Re-measured when `value` or the container's
 * size changes. `ready` turns on after the first placement, so the highlight doesn't fly in from
 * the corner on mount.
 */
export function useIndicator<T extends HTMLElement>(selector: string, value: unknown) {
  const ref = useRef<T>(null);
  const [box, setBox] = useState<IndicatorBox | null>(null);
  const [ready, setReady] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current?.querySelector<HTMLElement>(selector);
    setBox((prev) => {
      if (!el) return null;
      const next = { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
      return prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next;
    });
  }, [selector]);

  useLayoutEffect(measure, [measure, value]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    // Labels change width when the font arrives.
    void document.fonts.ready.then(measure);
    return () => observer.disconnect();
  }, [measure]);

  useEffect(() => {
    if (!box || ready) return;
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, [box, ready]);

  return { ref, box, ready };
}

/** Inline style that places a sliding highlight on `box`. */
export function indicatorStyle(box: IndicatorBox | null): React.CSSProperties {
  return box ? { translate: `${box.x}px ${box.y}px`, width: box.w, height: box.h } : { opacity: 0 };
}

/**
 * Rows that glide to their new places when the list changes (FLIP): reordered, or closing up
 * round a row that left, or making room for one that arrived. `order` is the rows' keys in order;
 * each row element carries its key in `data-flip`. Positions are read during render, before React
 * moves anything, from where the rows are on screen right now, so a change mid-glide turns round
 * from wherever each row has got to.
 */
export function useFlip<T extends HTMLElement>(list: React.RefObject<T | null>, order: readonly string[]) {
  const key = order.join('|');
  const last = useRef<string | null>(null);
  const before = useRef<Map<string, number> | null>(null);
  const running = useRef(new Map<string, Animation>());

  // During render: the DOM still shows the previous order. Measure it once per change of order.
  // (Deliberate: React has no hook form of getSnapshotBeforeUpdate, and an effect runs too late.)
  /* oxlint-disable react/refs */
  if (last.current !== null && last.current !== key && before.current === null && list.current) {
    before.current = rowTops(list.current);
  }
  /* oxlint-enable react/refs */

  useLayoutEffect(() => {
    const el = list.current;
    const prev = before.current;
    last.current = key;
    before.current = null;
    if (!el || !prev || reducedMotion()) return;
    for (const anim of running.current.values()) anim.cancel();
    running.current.clear();
    const now = rowTops(el);
    for (const row of el.querySelectorAll<HTMLElement>(':scope > [data-flip]')) {
      const id = row.dataset.flip!;
      const from = prev.get(id);
      const to = now.get(id);
      if (from === undefined || to === undefined || Math.abs(from - to) < 0.5) continue;
      const anim = row.animate([{ translate: `0 ${from - to}px` }, { translate: '0 0' }], { ...SPRING, composite: 'add' });
      running.current.set(id, anim);
      anim.onfinish = () => running.current.delete(id);
    }
  }, [list, key]);
}

/** Where each row sits on screen (transforms included), relative to the list. */
function rowTops(list: HTMLElement): Map<string, number> {
  const top = list.getBoundingClientRect().top;
  const tops = new Map<string, number>();
  for (const row of list.querySelectorAll<HTMLElement>(':scope > [data-flip]')) {
    tops.set(row.dataset.flip!, row.getBoundingClientRect().top - top);
  }
  return tops;
}
