import { useEffect, useRef, useState } from 'react';
import { GlassPanel } from '@/components/routescape/GlassPanel';
import { formatDay } from '@/lib/geo';
import { photoAt } from '@/lib/story';
import type { Stop } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * A stop's card while the trip pauses there: its photos one after another, its number, name and
 * day, and its note, with a bar that fills over the pause. `progress` is read every frame (from
 * the animator), so the photos and the bar follow pauses and resumes without re-rendering.
 */
export function StopCard({ stop, number, urls, progress }: {
  stop: Stop;
  /** 1-based place in the trip. */
  number: number;
  urls: Record<string, string>;
  progress: () => number;
}) {
  const photos = stop.photos ?? [];
  const note = stop.note?.trim() ?? '';
  const [shown, setShown] = useState(0);
  const bar = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let frame = requestAnimationFrame(function loop() {
      const p = progress();
      if (bar.current) bar.current.style.transform = `scaleX(${p})`;
      setShown(photoAt(photos.length, p));
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [progress, photos.length]);

  return (
    <GlassPanel
      padding="none"
      role="group"
      aria-label={`Stop ${number}: ${stop.name}`}
      className={cn(
        'absolute inset-x-4 top-4 z-10 flex flex-col overflow-hidden rounded-xl',
        // Widths as in STOP_CARD_WIDTH (lib/story).
        'sm:inset-x-auto sm:top-6 sm:right-6 sm:w-[320px] sm:max-h-[calc(100dvh-48px-180px)] wide:top-10 wide:right-10 wide:w-[360px]',
        'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-4 motion-safe:duration-300 motion-safe:ease-quick',
      )}
    >
      {photos.length > 0 && (
        <div className="relative aspect-[16/9] flex-none overflow-hidden bg-muted sm:aspect-[4/3]">
          {photos.map((id, i) => {
            const url = urls[id];
            return url ? (
              <img
                key={id}
                src={url}
                alt=""
                className={cn(
                  'absolute inset-0 size-full object-cover transition-opacity duration-400',
                  i === shown ? 'opacity-100' : 'opacity-0',
                )}
              />
            ) : null;
          })}
          {photos.length > 1 && (
            <span aria-hidden className="absolute inset-x-0 bottom-2 flex justify-center gap-1">
              {photos.map((id, i) => (
                <span key={id} className={cn('size-1.5 rounded-full bg-white shadow-sm transition-opacity', i === shown ? 'opacity-100' : 'opacity-50')} />
              ))}
            </span>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-col gap-1.5 px-4 pt-3 pb-4">
        <div className="flex items-center gap-2">
          <span aria-hidden className="data-sm grid size-6 flex-none place-items-center rounded-full bg-primary text-primary-foreground">
            {number}
          </span>
          <span className="heading-sm min-w-0 truncate">{stop.name}</span>
          {stop.arrival && <span className="data-sm ml-auto flex-none text-muted-foreground">{formatDay(stop.arrival)}</span>}
        </div>
        {note && <p className="body-sm line-clamp-4 min-h-0 overflow-hidden whitespace-pre-line text-foreground sm:line-clamp-[10]">{note}</p>}
      </div>

      {/* Ink, not lime: it has to read against the glass with the map showing through. */}
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-primary/15">
        <span ref={bar} className="block h-full origin-left bg-primary" style={{ transform: 'scaleX(0)' }} />
      </span>
    </GlassPanel>
  );
}
