import { useId, useRef } from 'react';
import { useTween } from '@/lib/motion';
import { cn } from '@/lib/utils';

/*
 * Icons that change shape into one another instead of swapping. Each is drawn from the same
 * points in both states and tweened between them (lib/motion `useTween`), so a change of mind
 * mid-way turns straight back. Sized and stroked like the Routescape set (24px grid, 1.75).
 */

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Play is a triangle cut into two quads at x=13; pause is two bars. Same point count, same order.
const PLAY = [
  [6, 3, 13, 7.5, 13, 16.5, 6, 21],
  [13, 7.5, 20, 12, 20, 12, 13, 16.5],
];
const PAUSE = [
  [6, 4, 10, 4, 10, 20, 6, 20],
  [14, 4, 18, 4, 18, 20, 14, 20],
];

/** Play when `playing` is false, pause when it is true, morphing between them. */
export function PlayPauseIcon({ playing, size = 18, className }: { playing: boolean; size?: number; className?: string }) {
  const shapes = useRef<(SVGPolygonElement | null)[]>([]);
  useTween(playing ? 1 : 0, (t) => {
    shapes.current.forEach((el, i) => {
      el?.setAttribute('points', PLAY[i].map((v, j) => lerp(v, PAUSE[i][j], t).toFixed(2)).join(' '));
    });
  }, 260);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinejoin="round"
      aria-hidden
      className={cn('block flex-none', className)}
    >
      {PLAY.map((_, i) => (
        <polygon key={i} ref={(el) => void (shapes.current[i] = el)} />
      ))}
    </svg>
  );
}

// Lucide's sun rays (inner radius 8, outer 10), as angles round the centre.
const RAYS = [0, 45, 90, 135, 180, 225, 270, 315];

/**
 * A sun that becomes a moon: the disc grows, a second disc slides over it to bite out the
 * crescent, and the rays turn and draw in. `moon` picks the end state.
 */
export function SunMoonIcon({ moon, size = 18, className }: { moon: boolean; size?: number; className?: string }) {
  const id = useId().replace(/[^\w-]/g, '');
  const body = useRef<SVGCircleElement>(null);
  const clip = useRef<SVGCircleElement>(null);
  const bite = useRef<SVGCircleElement>(null);
  const biteEdge = useRef<SVGCircleElement>(null);
  const rays = useRef<SVGGElement>(null);

  useTween(moon ? 1 : 0, (t) => {
    const r = lerp(4, 9, t).toFixed(2);
    body.current?.setAttribute('r', r);
    clip.current?.setAttribute('r', r);
    // The biting disc: parked off the top right for the sun, over the disc for the moon.
    const cx = lerp(25, 16.5, t).toFixed(2);
    const cy = lerp(-1, 7.5, t).toFixed(2);
    for (const el of [bite.current, biteEdge.current]) {
      el?.setAttribute('cx', cx);
      el?.setAttribute('cy', cy);
    }
    rays.current?.setAttribute('transform', `rotate(${(t * 90).toFixed(1)} 12 12) translate(12 12) scale(${(1 - t * 0.6).toFixed(3)}) translate(-12 -12)`);
    rays.current?.setAttribute('opacity', (1 - t).toFixed(3));
  }, 320);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn('block flex-none', className)}
    >
      <defs>
        <mask id={`${id}-m`} maskUnits="userSpaceOnUse" x="-4" y="-4" width="32" height="32">
          <rect x="-4" y="-4" width="32" height="32" fill="white" />
          <circle ref={bite} r="6.36" fill="black" stroke="none" />
        </mask>
        <clipPath id={`${id}-c`}>
          <circle ref={clip} cx="12" cy="12" />
        </clipPath>
      </defs>
      {/* The outer edge of the disc, minus the bite; then the bite's edge where it lies over the disc. */}
      <circle ref={body} cx="12" cy="12" mask={`url(#${id}-m)`} />
      <circle ref={biteEdge} r="6.36" clipPath={`url(#${id}-c)`} />
      <g ref={rays}>
        {RAYS.map((a) => {
          const rad = (a * Math.PI) / 180;
          const [s, c] = [Math.sin(rad), Math.cos(rad)];
          return <line key={a} x1={12 + 8 * s} y1={12 - 8 * c} x2={12 + 10 * s} y2={12 - 10 * c} />;
        })}
      </g>
    </svg>
  );
}
