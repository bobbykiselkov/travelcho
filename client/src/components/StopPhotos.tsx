import { useCallback, useRef } from 'react';
import { ChevronLeft, ChevronRight, ImagePlus, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Icon } from '@/components/routescape/Icon';
import { SPRING, reducedMotion } from '@/lib/motion';
import { MAX_PHOTOS_PER_STOP } from '@/lib/photos';
import { cn } from '@/lib/utils';

/** A button that opens the file picker for photos. */
export function AddPhotosButton({ stopName, room, busy, onFiles, variant = 'icon', className }: {
  stopName: string;
  /** How many more photos the stop can take. */
  room: number;
  busy: boolean;
  onFiles: (files: File[]) => void;
  /** `icon` in the stop row, `tile` at the end of the thumbnail strip. */
  variant?: 'icon' | 'tile';
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const label = `Add photos to ${stopName}`;
  const title = `Add photos (up to ${MAX_PHOTOS_PER_STOP} per stop)`;
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple={room > 1}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
      {variant === 'icon' ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          title={title}
          disabled={busy || room === 0}
          className={cn('text-muted-foreground', className)}
          onClick={() => input.current?.click()}
        >
          {busy ? <Loader2 strokeWidth={1.75} className="size-[18px] animate-spin" /> : <ImagePlus strokeWidth={1.75} className="size-[18px]" />}
        </Button>
      ) : (
        <button
          type="button"
          aria-label={label}
          title={title}
          disabled={busy}
          onClick={() => input.current?.click()}
          className={cn(
            'grid size-10 flex-none place-items-center rounded-md border border-dashed border-input text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground disabled:opacity-60',
            className,
          )}
        >
          {busy ? <Loader2 strokeWidth={1.75} className="size-4 animate-spin" /> : <Icon name="plus" size={18} />}
        </button>
      )}
    </>
  );
}

/** A stop's photos as a row of thumbnails, with remove buttons while editing. */
export function PhotoStrip({ stopName, ids, urls, locked, onOpen, onRemove, children }: {
  stopName: string;
  ids: string[];
  urls: Record<string, string>;
  locked: boolean;
  /** `from` is where the thumbnail sits, so the viewer can grow out of it. */
  onOpen: (index: number, from: DOMRect) => void;
  onRemove: (photoId: string) => void;
  /** Trailing content, such as the add tile. */
  children?: React.ReactNode;
}) {
  return (
    <ul aria-label={`Photos of ${stopName}`} className="flex flex-wrap gap-1.5">
      {ids.map((id, i) => (
        <li key={id} className="group/photo relative size-10 flex-none">
          <button
            type="button"
            aria-label={`Open photo ${i + 1} of ${ids.length}`}
            onClick={(e) => onOpen(i, e.currentTarget.getBoundingClientRect())}
            className="block size-full overflow-hidden rounded-md bg-muted outline-offset-2 ring-foreground/40 transition-[box-shadow] hover:ring-2 [&>img]:transition-[scale,filter] [&>img]:duration-300 hover:[&>img]:scale-110 hover:[&>img]:brightness-110"
          >
            {urls[id] && <img src={urls[id]} alt="" className="size-full object-cover" draggable={false} />}
          </button>
          {!locked && (
            <button
              type="button"
              aria-label={`Remove photo ${i + 1}`}
              title="Remove photo"
              onClick={() => onRemove(id)}
              className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-foreground text-background shadow-sm transition-[opacity,background-color,scale] hover:scale-110 hover:bg-destructive hover:text-destructive-foreground sm:opacity-0 sm:group-focus-within/photo:opacity-100 sm:group-hover/photo:opacity-100"
            >
              <Icon name="x" size={12} strokeWidth={2.5} />
            </button>
          )}
        </li>
      ))}
      {children && <li className="flex">{children}</li>}
    </ul>
  );
}

/**
 * The viewer grows out of the thumbnail it was opened from. The whole card is scaled down onto
 * the thumbnail (evenly, so nothing is squashed) and cropped to its square, then opens out to
 * where it sits. Since a thumbnail is the centre of its photo, the card's centre (the photo) lines
 * up with it.
 */
function growFrom(card: HTMLElement, from: DOMRect) {
  const to = card.getBoundingClientRect();
  if (!to.width || !to.height) return;
  const s = Math.max(from.width / to.width, from.height / to.height);
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const insetX = (to.width - from.width / s) / 2;
  const insetY = (to.height - from.height / s) / 2;
  card.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${s})`, clipPath: `inset(${insetY}px ${insetX}px round ${6 / s}px)`, opacity: 1 },
      { transform: 'none', clipPath: 'inset(0px 0px round 12px)', opacity: 1 },
    ],
    SPRING,
  );
}

/**
 * Full-size view of a stop's photos, stepping with the arrow buttons or keys. Opens out of its
 * thumbnail (`origin`); the next photo slides in from the right, the previous one from the left.
 */
export function PhotoViewer({ stopName, ids, urls, index, origin, onIndex, onClose }: {
  stopName: string;
  ids: string[];
  urls: Record<string, string>;
  index: number;
  /** The thumbnail it was opened from. */
  origin?: DOMRect;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const count = ids.length;
  // +1 forward, -1 back: which side the next photo comes in from (wrapping round keeps the direction).
  const direction = useRef(0);
  const opened = useRef(false);
  const originRef = useRef(origin);
  const step = (d: number) => {
    direction.current = d;
    onIndex((index + d + count) % count);
  };
  const url = urls[ids[index]];

  // Runs once per photo element, when its image is ready to measure.
  const shown = useRef(new WeakSet<HTMLImageElement>());
  const onShow = useCallback((img: HTMLImageElement) => {
    if (shown.current.has(img)) return;
    shown.current.add(img);
    const first = !opened.current;
    opened.current = true;
    if (reducedMotion()) return;
    const card = img.closest<HTMLElement>('[data-slot="dialog-content"]');
    if (first) {
      if (card && originRef.current) growFrom(card, originRef.current);
    } else if (direction.current) {
      img.animate(
        [
          { translate: `${direction.current * 64}px 0`, opacity: 0 },
          { translate: '0 0', opacity: 1 },
        ],
        SPRING,
      );
    }
  }, []);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="gap-3 sm:max-w-[min(960px,calc(100vw-96px))]"
        onKeyDown={(e) => {
          if (count < 2) return;
          if (e.key === 'ArrowLeft') step(-1);
          else if (e.key === 'ArrowRight') step(1);
        }}
      >
        <div className="flex items-baseline gap-2 pr-10">
          <DialogTitle className="truncate">{stopName}</DialogTitle>
          <DialogDescription className="data-sm flex-none">
            {index + 1} / {count}
          </DialogDescription>
        </div>
        <div className="relative grid min-h-48 place-items-center overflow-hidden rounded-lg bg-muted">
          {url ? (
            <img
              // A new element per photo, so each one makes its own entrance.
              key={ids[index]}
              ref={(el) => {
                if (el?.complete && el.naturalWidth) onShow(el);
              }}
              onLoad={(e) => onShow(e.currentTarget)}
              src={url}
              alt={`Photo ${index + 1} of ${stopName}`}
              className="max-h-[70dvh] w-auto max-w-full object-contain"
            />
          ) : (
            <Loader2 strokeWidth={1.75} className="size-5 animate-spin text-muted-foreground" aria-label="Loading photo" />
          )}
          {count > 1 && (
            <>
              <Button variant="glass" size="icon" aria-label="Previous photo" className="absolute left-2" onClick={() => step(-1)}>
                <ChevronLeft strokeWidth={1.75} className="size-5" />
              </Button>
              <Button variant="glass" size="icon" aria-label="Next photo" className="absolute right-2" onClick={() => step(1)}>
                <ChevronRight strokeWidth={1.75} className="size-5" />
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
