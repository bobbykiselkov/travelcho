import { useEffect, useRef } from 'react';
import { Icon } from '@/components/routescape/Icon';
import { Badge } from '@/components/ui/badge';
import { formatDuration, formatKm } from '@/lib/geo';
import { useCountUp } from '@/lib/motion';
import { TRANSPORT } from '@/lib/transport';
import type { Leg, PlaybackState, TransportMode } from '@/lib/types';
import { cn } from '@/lib/utils';

export const ESTIMATE_HINT = 'Estimated from typical speeds. Real timetables, stops and changes will differ.';

interface Props {
  stops: number;
  legs: Leg[];
  totalKm: number;
  totalMin: number;
  totalEstimated: boolean;
  /** Drives the leg bar's progress fill. */
  playback: PlaybackState;
  className?: string;
}

/** Where a leg stands in playback. `planned` when nothing is playing. */
type LegStatus = 'planned' | 'done' | 'current' | 'next';

function legStatus(i: number, playback: PlaybackState): LegStatus {
  if (playback.status === 'idle') return 'planned';
  if (playback.status === 'finished' || playback.reachedStop >= i + 1) return 'done';
  return playback.legIndex === i ? 'current' : 'next';
}

const STATUS_TEXT: Record<LegStatus, string> = { planned: 'planned', done: 'done', current: 'in progress', next: 'up next' };

/**
 * The badge's status indicator: a dot in the mode colour, a check when done, a pulsing dot
 * while travelled, a ring when ahead. `onFill` draws it in the fill's text colour instead.
 */
function StatusDot({ status, onFill = false }: { status: LegStatus; onFill?: boolean }) {
  const color = onFill ? 'currentColor' : 'var(--leg-color)';
  if (status === 'done') return <Icon name="check" size={12} strokeWidth={3} className="shrink-0" style={{ color }} />;
  return (
    <span aria-hidden className="relative grid size-3 shrink-0 place-items-center">
      {status === 'current' && <span className="absolute inset-0 rounded-full opacity-40 motion-safe:animate-ping" style={{ backgroundColor: color }} />}
      <span
        className={cn('size-2 rounded-full', status === 'next' && 'border-[1.5px] border-current')}
        style={status === 'next' ? undefined : { backgroundColor: color }}
      />
    </span>
  );
}

/**
 * Status dot, mode icon and label: drawn twice per badge, once on the track and once on the fill.
 * The badge sheds its label, then its status dot, as its leg gets shorter (container queries on
 * the <li>); the narrowest show only the mode icon, in the mode colour, and carry their status in
 * the fill and border.
 */
function BadgeContent({ mode, status, onFill = false }: { mode: TransportMode; status: LegStatus; onFill?: boolean }) {
  return (
    <>
      <span className="hidden @min-[52px]:contents">
        <StatusDot status={status} onFill={onFill} />
      </span>
      <Icon name={mode} size={14} className={cn('shrink-0', !onFill && 'text-(--leg-color) @min-[52px]:text-current')} />
      <span className="hidden min-w-0 truncate @min-[80px]:inline">{TRANSPORT[mode].label}</span>
    </>
  );
}

/**
 * The legs as status badges that double as a progress bar, always one badge tall, each as wide
 * as its share of the trip's distance: short legs shrink to their mode icon. While the
 * trip plays, each badge fills with its mode colour as its leg is travelled: done legs full,
 * later legs empty. The animator writes the current leg's fraction to `--leg-progress` on
 * `[data-trip-progress]` every frame, so React doesn't re-render per frame. Labels shorten to
 * fit, then the row scrolls sideways, keeping the current leg in view.
 */
function LegBar({ legs, playback }: { legs: Leg[]; playback: PlaybackState }) {
  const playing = playback.status !== 'idle';
  const done = playback.status === 'finished' ? legs.length : Math.max(0, Math.min(legs.length, playback.reachedStop));
  const row = useRef<HTMLUListElement>(null);
  // Badge widths follow each leg's distance; a leg still routing gets the average.
  const known = legs.flatMap((l) => (l.state.status === 'ready' ? [l.state.route.distanceKm] : []));
  const fallbackKm = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;

  // Scroll the badge row (only, not the page) so the leg being travelled stays visible.
  useEffect(() => {
    const ul = row.current;
    const li = ul?.querySelector<HTMLElement>('[data-current]');
    if (!ul || !li) return;
    if (li.offsetLeft < ul.scrollLeft || li.offsetLeft + li.offsetWidth > ul.scrollLeft + ul.clientWidth) {
      ul.scrollTo({ left: li.offsetLeft - (ul.clientWidth - li.offsetWidth) / 2, behavior: 'smooth' });
    }
  }, [playback.legIndex]);

  return (
    <ul
      ref={row}
      data-trip-progress
      aria-label={playing ? `Trip progress: ${done} of ${legs.length} legs travelled` : 'Legs'}
      className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {legs.map((leg, i) => {
        const route = leg.state.status === 'ready' ? leg.state.route : null;
        const status = legStatus(i, playback);
        const what = route ? `${formatDuration(route.durationMin, route.durationEstimated)}, ${formatKm(route.distanceKm)}` : 'route pending';
        const amount = status === 'current' ? 'var(--leg-progress, 0)' : status === 'done' ? '1' : '0';
        return (
          <li
            key={leg.key}
            data-current={status === 'current' || undefined}
            style={{ flexGrow: Math.max(route?.distanceKm ?? fallbackKm, 0.1) }}
            className="@container flex min-w-[34px] basis-0"
          >
            <Badge
              variant="outline"
              title={`${TRANSPORT[leg.mode].label} to ${leg.to.name}, ${what}`}
              style={{ '--leg-color': TRANSPORT[leg.mode].color } as React.CSSProperties}
              className={cn(
                'glass-row relative h-6 w-full min-w-0 shrink justify-start @max-[51px]:justify-center gap-1.5 pr-2.5 pl-2 text-[12px] font-bold',
                status === 'next' && 'text-muted-foreground',
                (status === 'current' || status === 'done') && 'border-(--leg-color)',
                !route && 'opacity-50',
              )}
            >
              <BadgeContent mode={leg.mode} status={status} />
              {/* The fill: the same content on the mode colour, clipped to the travelled share. */}
              {playing && (
                <span
                  aria-hidden
                  style={{ clipPath: `inset(0 calc((1 - ${amount}) * 100%) 0 0)` }}
                  className="absolute inset-0 flex items-center gap-1.5 bg-(--leg-color) @max-[51px]:justify-center pr-2.5 pl-2 text-mode-foreground [&>svg]:size-3!"
                >
                  <BadgeContent mode={leg.mode} status={status} onFill />
                </span>
              )}
              <span className="sr-only">to {leg.to.name}, {what}, {STATUS_TEXT[status]}</span>
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A figure that counts up (or down) to its new value when it changes. Screen readers get the
 * final text only, not every step.
 */
function Counter({ value, format, className, title }: { value: number; format: (v: number) => string; className?: string; title?: string }) {
  const shown = useCountUp(value);
  return (
    <span className={cn('tabular-nums', className)} title={title}>
      <span aria-hidden>{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}

/** The whole trip at a glance: total time, distance and stops, and a status badge per leg that fills as the trip plays. */
export function TripSummary({ stops, legs, totalKm, totalMin, totalEstimated, playback, className }: Props) {
  return (
    <section aria-label="Trip summary" className={cn('flex flex-col gap-3', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-3">
          {totalMin > 0 && (
            <Counter
              className="data-lg"
              title={totalEstimated ? ESTIMATE_HINT : undefined}
              value={totalMin}
              format={(m) => formatDuration(m, totalEstimated)}
            />
          )}
          <Counter className="data-md text-muted-foreground" value={totalKm} format={formatKm} />
        </div>
        <Counter className="body-sm text-muted-foreground" value={stops} format={(n) => `${Math.round(n)} stops`} />
      </div>
      <LegBar legs={legs} playback={playback} />
    </section>
  );
}
