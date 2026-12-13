import { useEffect, useRef, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { GlassPanel } from '@/components/routescape/GlassPanel';
import type { RemovedStop } from '@/lib/useTrip';
import { cn } from '@/lib/utils';

/** How long the undo stays offered, unless the pointer or focus is on it. */
const OFFER_MS = 6000;

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * "Removed Lisbon · Undo": a glass toast over the map after a stop is removed. Undo (or ⌘Z /
 * Ctrl+Z) puts the stop back in its place. It slides away after a few seconds, shown by a bar
 * that empties along its bottom edge; while the pointer or focus is on it, the bar and the time
 * left both wait.
 */
export function UndoToast({ removed, onUndo, onDismiss }: { removed: RemovedStop | null; onUndo: () => void; onDismiss: () => void }) {
  // Keep showing the last removal while the toast leaves.
  const [shown, setShown] = useState(removed);
  if (removed && removed !== shown) setShown(removed);
  const leaving = !removed && shown !== null;

  const [held, setHeld] = useState(false);
  const dismiss = useRef(onDismiss);
  useEffect(() => {
    dismiss.current = onDismiss;
  });
  // Time left on the offer: a new removal starts it afresh, a hold keeps what was left.
  // (Before the timer below: the old timer's cleanup runs first, then this, then the new timer.)
  const left = useRef(OFFER_MS);
  useEffect(() => {
    left.current = OFFER_MS;
  }, [removed]);
  useEffect(() => {
    if (!removed || held) return;
    const start = performance.now();
    const timer = setTimeout(() => dismiss.current(), left.current);
    return () => {
      clearTimeout(timer);
      left.current = Math.max(0, left.current - (performance.now() - start));
    };
  }, [removed, held]);

  useEffect(() => {
    if (!removed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey)) return;
      // Leave text fields their own undo.
      if ((e.target as HTMLElement).closest('input, textarea, [contenteditable]')) return;
      e.preventDefault();
      onUndo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [removed, onUndo]);

  if (!shown) return null;
  return (
    <GlassPanel
      role="status"
      padding="none"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      onAnimationEnd={(e) => e.target === e.currentTarget && leaving && setShown(null)}
      className={cn(
        // Centred over the map area, clear of the panel; at the top above the phone's bottom sheet.
        'absolute left-1/2 z-20 flex w-max max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-4',
        // The Undo button sits 6px + 1px border in: concentric corners, floored at half the radius.
        'overflow-hidden [--inner-radius:max(calc(var(--radius-xl)-7px),calc(var(--radius-xl)/2))]',
        'top-4 sm:top-auto sm:bottom-10 sm:left-[calc(50%+202px)] wide:left-[calc(50%+220px)]',
        leaving
          ? 'pointer-events-none animate-out fade-out-0 fill-mode-forwards duration-150 ease-quick max-sm:slide-out-to-top-2 sm:slide-out-to-bottom-2'
          : 'animate-in fade-in-0 duration-240 ease-quick max-sm:slide-in-from-top-2 sm:slide-in-from-bottom-2',
      )}
    >
      <span className="body-sm min-w-0 truncate">
        Removed <span className="font-bold">{shown.stop.name}</span>
      </span>
      <Button variant="ghost" size="sm" onClick={onUndo} disabled={leaving} className="rounded-(--inner-radius) text-brand-ink">
        <Undo2 strokeWidth={1.75} /> Undo
        <Kbd className="max-md:hidden">{isMac ? '⌘Z' : 'Ctrl Z'}</Kbd>
      </Button>
      {/* The time left on the offer. Keyed by the removal, so a new one starts full. Hidden under
          reduced motion, where the toast still waits its time. */}
      {!leaving && (
        <span
          key={shown.stop.id}
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-brand-ink/50 motion-reduce:hidden"
          style={{ animation: `countdown ${OFFER_MS}ms linear forwards`, animationPlayState: held ? 'paused' : 'running' }}
        />
      )}
    </GlassPanel>
  );
}
