import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CalendarPlus, Clapperboard, CopyPlus, Library, Loader2, NotebookPen, Pencil, RotateCcw, Share2, Trash2, TriangleAlert, X } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { badgeVariants } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Kbd } from '@/components/ui/kbd';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger } from '@/components/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { GlassPanel } from '@/components/routescape/GlassPanel';
import { Icon } from '@/components/routescape/Icon';
import { Logo } from '@/components/routescape/Logo';
import { PlayPauseIcon, SunMoonIcon } from '@/components/routescape/MorphIcon';
import { PlaceSearch } from '@/components/PlaceSearch';
import { AddPhotosButton, PhotoStrip, PhotoViewer } from '@/components/StopPhotos';
import { TripList } from '@/components/TripList';
import { ESTIMATE_HINT, TripSummary } from '@/components/TripSummary';
import { ENABLE_3D } from '@/lib/features';
import { formatDay, formatDuration, formatKm, parseDay, toDay } from '@/lib/geo';
import { QUICK, SPRING, reducedMotion, useFlip } from '@/lib/motion';
import { MAX_PHOTOS_PER_STOP, savePhotos, usePhotoUrls } from '@/lib/photos';
import { MAX_NOTE_LENGTH } from '@/lib/story';
import type { Theme } from '@/lib/theme';
import { TRANSPORT } from '@/lib/transport';
import { TRANSPORT_MODES, type Leg, type PlaceResult, type PlaybackState, type PlaybackView, type Stop, type TransportMode, type Trip } from '@/lib/types';
import { tripName } from '@/lib/useTrip';
import { cn } from '@/lib/utils';

interface Props {
  /** The open trip. */
  trip: Trip;
  /** The trip came from a share link: it can be played but not edited until it is copied. */
  readOnly: boolean;
  /** Open the share dialog for the open trip. */
  onShare: () => void;
  /** Save the shared trip as one of the traveller's own, to edit it. */
  onCopyShared: () => void;
  /** Leave the shared trip for the traveller's own. */
  onCloseShared: () => void;
  /** Every trip, the latest change first. */
  trips: Trip[];
  onRenameTrip: (title: string) => void;
  onOpenTrip: (id: string) => void;
  onCreateTrip: () => void;
  /** Add a trip read from a JSON or CSV file and open it. */
  onImportTrip: (trip: Trip) => void;
  onDeleteTrip: (id: string) => void;
  stops: Stop[];
  legs: Leg[];
  totalKm: number;
  totalMin: number;
  totalEstimated: boolean;
  allReady: boolean;
  playback: PlaybackState;
  speed: number;
  onSpeed: (s: number) => void;
  view: PlaybackView;
  onView: (patch: Partial<PlaybackView>) => void;
  onPlay: () => void;
  onPause: () => void;
  onReset: () => void;
  /** Open the video export. */
  onExport: () => void;
  onClear: () => void;
  onRemove: (id: string) => void;
  onReorder: (from: number, to: number) => void;
  onMode: (id: string, mode: TransportMode) => void;
  onRename: (id: string, name: string) => void;
  /** Set a stop's day (YYYY-MM-DD), or clear it with an empty string. */
  onArrival: (id: string, day: string) => void;
  /** Set a stop's note; an empty string removes it. */
  onNote: (id: string, note: string) => void;
  onAddPhotos: (id: string, photoIds: string[]) => void;
  onRemovePhoto: (id: string, photoId: string) => void;
  onRetry: (key: string) => void;
  onPickPlace: (place: PlaceResult) => void;
  theme: Theme;
  onTheme: (theme: Theme) => void;
}

const SPEEDS = [0.25, 0.5, 1, 2];

/** The latest day set on any of these stops (YYYY-MM-DD sorts as text). */
function latestDay(stops: Stop[]): string | undefined {
  let latest: string | undefined;
  for (const s of stops) if (s.arrival && (!latest || s.arrival > latest)) latest = s.arrival;
  return latest;
}

/** A labelled pill segmented control in the playback options. */
function OptionRow<T extends string>({ id, label, value, options, onChange, mono, disabled, title }: {
  id: string;
  label: string;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
  mono?: boolean;
  disabled?: boolean;
  /** Why the row is disabled, or what it does. */
  title?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2" title={title}>
      <span id={id} className={cn('label', disabled && 'text-muted-foreground')}>
        {label}
      </span>
      <ToggleGroup type="single" value={value} disabled={disabled} onValueChange={(v) => v && onChange(v as T)} aria-labelledby={id}>
        {options.map((o) => (
          <ToggleGroupItem key={o.value} value={o.value} title={o.hint} className={cn(mono && 'font-mono font-medium')}>
            {o.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** How the traveller leaves a stop: the mode (a select), then time and distance, and any warning or error. */
function LegDetails({ leg, active, locked, onMode, onRetry }: {
  leg: Leg;
  active: boolean;
  locked: boolean;
  onMode: Props['onMode'];
  onRetry: Props['onRetry'];
}) {
  const { state } = leg;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex min-h-6 items-center gap-2 text-muted-foreground">
        <Select value={leg.mode} disabled={locked} onValueChange={(m) => onMode(leg.to.id, m as TransportMode)}>
          <SelectTrigger
            size="sm"
            aria-label={`How you travel to ${leg.to.name}: ${TRANSPORT[leg.mode].label}`}
            className={cn(
              badgeVariants({ variant: 'outline' }),
              'h-6 gap-1 rounded-full bg-transparent py-0 pr-1.5 pl-0.5 text-xs text-foreground shadow-none data-[size=sm]:h-6 hover:bg-accent disabled:cursor-default disabled:opacity-100 disabled:pr-2 disabled:hover:bg-transparent [&>svg:last-child]:size-3 disabled:[&>svg:last-child]:hidden',
              active && 'border-foreground/40 bg-accent',
            )}
          >
            <span className="grid size-[18px] place-items-center rounded-full text-mode-foreground" style={{ backgroundColor: TRANSPORT[leg.mode].color }}>
              <Icon name={leg.mode} size={11} strokeWidth={2} />
            </span>
            {TRANSPORT[leg.mode].label}
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            <SelectGroup>
              {TRANSPORT_MODES.map((m) => (
                <SelectItem key={m} value={m}>
                  <span className="grid size-7 place-items-center rounded-full text-mode-foreground" style={{ backgroundColor: TRANSPORT[m].color }}>
                    <Icon name={m} size={16} />
                  </span>
                  <span className="flex flex-col items-start">
                    <span className="label">{TRANSPORT[m].label}</span>
                    <span className="caption text-muted-foreground">{TRANSPORT[m].hint}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {state.status === 'loading' && (
          <span className="flex items-center gap-1.5">
            <Loader2 strokeWidth={1.75} className="size-3.5 animate-spin" aria-hidden />
            Finding route
          </span>
        )}
        {state.status === 'ready' && (
          <span className="data-sm">
            <span title={state.route.durationEstimated ? ESTIMATE_HINT : undefined}>
              {formatDuration(state.route.durationMin, state.route.durationEstimated)}
            </span>
            <span aria-hidden> · </span>
            {formatKm(state.route.distanceKm)}
          </span>
        )}
      </div>

      {state.status === 'ready' && state.route.note && (
        <p className="caption flex gap-1.5 text-warning">
          <TriangleAlert strokeWidth={1.75} className="mt-px size-3.5 flex-none" aria-hidden />
          <span>
            <span className="sr-only">Warning: </span>
            {state.route.note}
          </span>
        </p>
      )}
      {state.status === 'error' && (
        <p className="caption flex flex-wrap items-center gap-x-2 text-destructive">
          <TriangleAlert strokeWidth={1.75} className="size-3.5 flex-none" aria-hidden />
          <span>{state.message}</span>
          <Button variant="link" size="xs" className="h-auto px-0" onClick={() => onRetry(leg.key)}>
            Try again
          </Button>
        </p>
      )}
    </div>
  );
}

/**
 * A button that opens a calendar (shadcn Popover + Calendar) for a stop's day. Days before `min`
 * (an earlier stop's day) can't be picked; the calendar opens on the chosen day, else on `min`.
 */
function DayPicker({ value, min, onChange, children, ...props }: Omit<React.ComponentProps<typeof Button>, 'onChange' | 'value'> & {
  value: string;
  min?: string;
  onChange: (day: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = parseDay(value) ?? undefined;
  const earliest = min ? (parseDay(min) ?? undefined) : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button {...props}>{children}</Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected ?? earliest}
          disabled={earliest ? { before: earliest } : undefined}
          onSelect={(date) => {
            if (!date) return;
            onChange(toDay(date));
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** A stop's day under its name: "Tue 12 May", which opens the picker, and a button to clear it. */
function StopDay({ stop, first, previousDay, locked, onArrival }: {
  stop: Stop & { arrival: string };
  first: boolean;
  /** The latest day set on an earlier stop: the picker starts there, and an earlier day is flagged. */
  previousDay: string | undefined;
  locked: boolean;
  onArrival: Props['onArrival'];
}) {
  const what = first ? `Day you set off from ${stop.name}` : `Day you arrive in ${stop.name}`;
  const early = previousDay !== undefined && stop.arrival < previousDay;
  const label = formatDay(stop.arrival);
  const tone = early ? 'text-warning' : 'text-muted-foreground';
  return (
    <div className={cn('caption -ml-1.5 flex items-center', tone)}>
      {locked ? (
        <span className="data-sm flex items-center gap-1.5 px-1.5">
          <Icon name="clock" size={13} /> {label}
        </span>
      ) : (
        <>
          <DayPicker
            variant="ghost"
            size="xs"
            value={stop.arrival}
            min={previousDay}
            onChange={(day) => onArrival(stop.id, day)}
            aria-label={`${what}: ${label}. Change`}
            title={early ? 'This day is before an earlier stop’s day' : first ? 'Day you set off' : 'Day you arrive'}
            className={cn('data-sm h-6 gap-1.5 font-normal [--icon:13px] [--pad-y:4px]', tone)}
          >
            {early ? <TriangleAlert strokeWidth={1.75} className="size-[13px]" /> : <Icon name="clock" size={13} />}
            {label}
          </DayPicker>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Clear the day for ${stop.name}`}
            title="Clear day"
            className={cn('size-6 text-muted-foreground', SHOW_ON_HOVER)}
            onClick={() => onArrival(stop.id, '')}
          >
            <Icon name="x" size={12} />
          </Button>
        </>
      )}
      {early && <span className="sr-only">This day is before an earlier stop’s day.</span>}
    </div>
  );
}

/** Show the character count once a note is this close to the limit. */
const NOTE_COUNT_FROM = MAX_NOTE_LENGTH - 60;

/** A stop's note: a borderless text area under its name that grows with the text. */
function NoteField({ stop, autoFocus, onNote, onDone }: {
  stop: Stop;
  autoFocus: boolean;
  onNote: Props['onNote'];
  /** Focus left the field. */
  onDone: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const value = stop.note ?? '';
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <div className="-ml-1.5 flex flex-col">
      <textarea
        ref={ref}
        value={value}
        rows={1}
        maxLength={MAX_NOTE_LENGTH}
        autoFocus={autoFocus}
        name={`stop-${stop.id}-note`}
        aria-label={`Note about ${stop.name}`}
        placeholder="What happened here?"
        onChange={(e) => onNote(stop.id, e.target.value)}
        onBlur={onDone}
        className="body-sm min-h-7 resize-none overflow-hidden rounded-md border border-transparent bg-transparent px-1.5 py-1 text-foreground transition-[border-color,background-color] placeholder:text-muted-foreground hover:border-input focus:border-input focus:bg-card focus:outline-none"
      />
      {value.length >= NOTE_COUNT_FROM && (
        <span className="data-sm self-end px-1.5 text-muted-foreground" aria-live="polite">
          {value.length}/{MAX_NOTE_LENGTH}
        </span>
      )}
    </div>
  );
}

interface StopItemProps {
  stop: Stop;
  index: number;
  count: number;
  /** The latest day set on any earlier stop. */
  previousDay: string | undefined;
  leg: Leg | undefined;
  /** No edits: the trip is playing, or it is a shared trip. */
  locked: boolean;
  /** The trip is playing: reached stops fill in and the current leg's line fills. */
  playing: boolean;
  playback: PlaybackState;
  /** Some stop is being dragged: legs and their lines step aside until it is dropped. */
  sorting: boolean;
  /** This stop is the one being dragged. */
  dragging: boolean;
  /** Pointer and keyboard handlers for the grip. */
  grip: React.HTMLAttributes<HTMLButtonElement>;
  photoUrls: Record<string, string>;
  uploading: boolean;
  photoError: string | undefined;
  onUpload: (stop: Stop, files: File[]) => void;
  onView: (stopId: string, index: number, from: DOMRect) => void;
  /** Added since the list first showed: grows into place. */
  fresh: boolean;
  /** Being removed: folds away, then `onLeft` removes it from the trip. */
  leaving: boolean;
  onLeave: (id: string) => void;
  onLeft: (id: string) => void;
  p: Props;
}

/**
 * A stop row's arrival and departure, in transform and opacity only: a new or restored stop
 * slides in where it belongs while the rows below make room, and a removed one steps out of the
 * flow at once and fades away while the rows below close up (both glides are `useFlip`'s).
 */
function useRowMotion(li: React.RefObject<HTMLLIElement | null>, fresh: boolean, leaving: boolean, onLeft: () => void) {
  const left = useRef(onLeft);
  useLayoutEffect(() => {
    left.current = onLeft;
  });
  const [appear] = useState(fresh);

  useLayoutEffect(() => {
    const el = li.current;
    if (!el || !appear || reducedMotion()) return;
    const anim = el.animate([{ opacity: 0, translate: '-12px 0' }, { opacity: 1, translate: '0 0' }], SPRING);
    return () => anim.cancel();
  }, [li, appear]);

  useLayoutEffect(() => {
    const el = li.current;
    if (!el || !leaving) return;
    if (reducedMotion()) return left.current();
    // Out of the flow where it stands (the list is its offset parent), so the rows below close up now.
    const { offsetTop, offsetWidth } = el;
    Object.assign(el.style, { position: 'absolute', top: `${offsetTop}px`, width: `${offsetWidth}px` });
    // The exit is quicker than the entrance: the traveller already decided.
    const anim = el.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '-12px 0' }], { ...QUICK, fill: 'forwards' });
    anim.onfinish = () => left.current();
    return () => {
      anim.onfinish = null;
      anim.cancel();
      Object.assign(el.style, { position: '', top: '', width: '' });
    };
  }, [li, leaving]);
}

/** A view of the panel coming in: a partial slide from the side it comes from, with a fade. */
const SLIDE_IN = 'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300 motion-safe:ease-quick';

const SHOW_ON_HOVER = 'sm:opacity-0 sm:group-focus-within/stop:opacity-100 sm:group-hover/stop:opacity-100';

/** A stop's ring on the timeline. */
function StopRing({ playing, reached, destination }: { playing: boolean; reached: boolean; destination: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'absolute top-1.5 -left-6 size-4 -translate-x-1/2 rounded-full border-2 transition-colors duration-240',
        !playing ? 'border-primary' : reached ? 'border-primary bg-primary' : 'border-primary/20',
        !playing && destination && 'bg-brand',
      )}
    />
  );
}

/** One stop in the timeline: ring, name, actions, photos, and the leg that leaves it. */
function StopItem({ stop, index: i, count, previousDay, leg, locked, playing, playback, sorting, dragging, grip, photoUrls, uploading, photoError, onUpload, onView, fresh, leaving, onLeave, onLeft, p }: StopItemProps) {
  const reached = !playing || i <= playback.reachedStop;
  const isLast = i === count - 1;
  const legDone = playing && playback.reachedStop > i;
  const legActive = playing && playback.legIndex === i;
  const photos = stop.photos ?? [];
  // The note field shows once a note exists, or after "Add a note" until focus leaves it empty.
  const [noteOpen, setNoteOpen] = useState(false);
  const note = stop.note ?? '';
  const li = useRef<HTMLLIElement>(null);
  useRowMotion(li, fresh, leaving, () => onLeft(stop.id));

  return (
    <li
      ref={li}
      // A leaving row has stepped out of the flow: it no longer has a place for useFlip to glide.
      data-flip={leaving ? undefined : stop.id}
      inert={leaving}
      className={cn('group/stop relative ms-8', !isLast && 'pb-4')}
    >
      <StopRing playing={playing} reached={reached} destination={isLast && count > 1} />
      {leg && (
        <span
          aria-hidden
          className={cn(
            'absolute top-[26px] -bottom-0.5 -left-6 w-0.5 -translate-x-1/2 overflow-hidden rounded-full transition-opacity',
            legDone ? 'bg-primary' : 'bg-primary/10',
            sorting && 'opacity-0',
          )}
        >
          {legActive && <span className="block h-full origin-top bg-primary" style={{ transform: 'scaleY(var(--leg-progress, 0))' }} />}
        </span>
      )}

      <div className="flex items-center gap-0.5">
        <input
          value={stop.name}
          disabled={locked}
          name={`stop-${i + 1}-name`}
          autoComplete="off"
          aria-label={`Name of stop ${i + 1}`}
          onChange={(e) => p.onRename(stop.id, e.target.value)}
          className={cn(
            '-ml-1.5 h-7 min-w-0 flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 text-sm font-medium text-foreground transition-[border-color,background-color] hover:border-input focus:border-input focus:bg-card disabled:border-transparent disabled:bg-transparent',
            !reached && 'text-muted-foreground',
            dragging && 'bg-accent',
          )}
        />
        {!locked && (
          <>
            {!stop.arrival && (
              <DayPicker
                variant="ghost"
                size="icon"
                value=""
                min={previousDay}
                onChange={(day) => p.onArrival(stop.id, day)}
                aria-label={i === 0 ? `Add the day you set off from ${stop.name}` : `Add the day you arrive in ${stop.name}`}
                title={i === 0 ? 'Add the day you set off' : 'Add the day you arrive'}
                className={cn('size-7 text-muted-foreground', SHOW_ON_HOVER)}
              >
                <CalendarPlus strokeWidth={1.75} className="size-[18px]" />
              </DayPicker>
            )}
            {!note && !noteOpen && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Add a note about ${stop.name}`}
                title="Add a note (shown when the trip plays)"
                className={cn('size-7 text-muted-foreground', SHOW_ON_HOVER)}
                onClick={() => setNoteOpen(true)}
              >
                <NotebookPen strokeWidth={1.75} className="size-[18px]" />
              </Button>
            )}
            {photos.length === 0 && (
              <AddPhotosButton
                stopName={stop.name}
                room={MAX_PHOTOS_PER_STOP}
                busy={uploading}
                onFiles={(files) => onUpload(stop, files)}
                className={cn('size-7', !uploading && SHOW_ON_HOVER)}
              />
            )}
            {count > 1 && (
              <Button
                variant="ghost"
                size="icon-xs"
                className={cn('size-7 cursor-grab touch-none text-muted-foreground', dragging ? 'bg-accent text-foreground' : SHOW_ON_HOVER)}
                title="Drag to reorder, or focus and press ↑ or ↓"
                aria-label={`Reorder ${stop.name}`}
                data-grip={stop.id}
                {...grip}
              >
                <Icon name="grip" size={14} />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Remove ${stop.name}`}
              title="Remove stop"
              className={cn('size-7 text-muted-foreground hover:text-destructive', SHOW_ON_HOVER)}
              onClick={() => onLeave(stop.id)}
            >
              <Icon name="x" size={14} />
            </Button>
          </>
        )}
      </div>

      <div className={cn('flex flex-col gap-1.5 pt-0.5', !reached && 'opacity-60')}>
        {stop.arrival && (
          <StopDay stop={{ ...stop, arrival: stop.arrival }} first={i === 0} previousDay={previousDay} locked={locked} onArrival={p.onArrival} />
        )}
        {!locked && (note || noteOpen) && (
          <NoteField stop={stop} autoFocus={noteOpen && !note} onNote={p.onNote} onDone={() => setNoteOpen(false)} />
        )}
        {locked && note.trim() && <p className="body-sm line-clamp-3 whitespace-pre-line text-muted-foreground">{note.trim()}</p>}
        {photos.length > 0 && (
          <PhotoStrip
            stopName={stop.name}
            ids={photos}
            urls={photoUrls}
            locked={locked}
            onOpen={(index, from) => onView(stop.id, index, from)}
            onRemove={(photoId) => p.onRemovePhoto(stop.id, photoId)}
          >
            {!locked && photos.length < MAX_PHOTOS_PER_STOP && (
              <AddPhotosButton
                variant="tile"
                stopName={stop.name}
                room={MAX_PHOTOS_PER_STOP - photos.length}
                busy={uploading}
                onFiles={(files) => onUpload(stop, files)}
              />
            )}
          </PhotoStrip>
        )}
        {photoError && (
          <p role="alert" className="caption flex gap-1.5 text-destructive">
            <TriangleAlert strokeWidth={1.75} className="mt-px size-3.5 flex-none" aria-hidden />
            {photoError}
          </p>
        )}
        {/* A leg belongs to a slot, not a stop: hide it while the preview order is shuffled. */}
        {leg && (
          <div className={cn('transition-opacity', sorting && 'opacity-0')}>
            <LegDetails leg={leg} active={legActive} locked={locked} onMode={p.onMode} onRetry={p.onRetry} />
          </div>
        )}
      </div>
    </li>
  );
}

export function Sidebar(p: Props) {
  const { stops, legs, playback } = p;
  const playing = playback.status !== 'idle';
  // No edits while the trip plays, or while it is a shared trip.
  const locked = playing || p.readOnly;
  const canPlay = stops.length >= 2 && p.allReady;
  // Drag to reorder: while the pointer is down the list shows a preview order; the trip only
  // changes on release, so no routes are fetched for the orders passed through on the way.
  const listRef = useRef<HTMLOListElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pointerY = useRef(0);
  /** Where the press started; edge scrolling waits until the pointer has moved, so a press near an edge doesn't scroll. */
  const startY = useRef(0);
  const [drag, setDrag] = useState<{ id: string; order: string[] } | null>(null);
  const shown = drag ? drag.order.map((id) => stops.find((s) => s.id === id)!).filter(Boolean) : stops;

  useEffect(() => {
    if (!drag) return;
    // The new slot is how many of the other stops have their middle above the pointer.
    const reorderAt = (y: number) => {
      const rows = [...(listRef.current?.children ?? [])] as HTMLElement[];
      const others = drag.order.filter((id) => id !== drag.id);
      const to = rows.filter((row, i) => {
        if (drag.order[i] === drag.id) return false;
        const r = row.getBoundingClientRect();
        return r.top + r.height / 2 < y;
      }).length;
      const order = [...others.slice(0, to), drag.id, ...others.slice(to)];
      if (order.join() !== drag.order.join()) setDrag({ id: drag.id, order });
    };
    const move = (e: PointerEvent) => {
      pointerY.current = e.clientY;
      reorderAt(e.clientY);
    };
    // Near the top or bottom edge of the list, scroll it, faster the closer the pointer gets.
    let frame = requestAnimationFrame(function scroll() {
      const el = scrollRef.current;
      const y = pointerY.current;
      if (el && Math.abs(y - startY.current) > 4) {
        const r = el.getBoundingClientRect();
        const edge = Math.min(48, r.height / 4);
        const into = y < r.top + edge ? y - (r.top + edge) : y > r.bottom - edge ? y - (r.bottom - edge) : 0;
        const step = Math.max(-1, Math.min(1, into / edge)) * 14;
        const before = el.scrollTop;
        if (step) el.scrollTop += step;
        if (el.scrollTop !== before) reorderAt(y);
      }
      frame = requestAnimationFrame(scroll);
    });
    const drop = () => {
      const from = stops.findIndex((s) => s.id === drag.id);
      const to = drag.order.indexOf(drag.id);
      setDrag(null);
      if (from !== to) p.onReorder(from, to);
    };
    const cancel = (e: KeyboardEvent) => e.key === 'Escape' && setDrag(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', drop);
    window.addEventListener('keydown', cancel);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', drop);
      window.removeEventListener('keydown', cancel);
    };
  }, [drag, stops, p]);

  const gripProps = (id: string, i: number): React.HTMLAttributes<HTMLButtonElement> => ({
    onPointerDown: (e) => {
      if (locked || e.button !== 0) return;
      e.preventDefault();
      pointerY.current = startY.current = e.clientY;
      setDrag({ id, order: stops.map((s) => s.id) });
    },
    onKeyDown: (e) => {
      const to = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1;
      if (locked || to < 0 || to >= stops.length) return;
      e.preventDefault();
      p.onReorder(i, to);
      // Keep focus on the grip of the stop that moved.
      requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-grip="${id}"]`)?.focus());
    },
  });
  // The trips list takes the panel's place until a trip is picked or the traveller goes back.
  const [showTrips, setShowTrips] = useState(false);
  // Which way the panel last went: into the trips list (1) or back to the trip (-1). The new view
  // comes in from that side, so forward and back feel different; nothing slides on first show.
  const [nav, setNav] = useState<1 | -1 | 0>(0);
  const openTrips = (open: boolean) => {
    setNav(open ? 1 : -1);
    setShowTrips(open);
  };
  const navIn = nav === 0 ? '' : cn(SLIDE_IN, nav === 1 ? 'motion-safe:slide-in-from-right-[40%]' : 'motion-safe:slide-in-from-left-[40%]');
  // Playback options stay open on larger screens; on the bottom sheet they fold away.
  const [showOptions, setShowOptions] = useState(() => window.innerWidth >= 640);
  const photoUrls = usePhotoUrls(stops.flatMap((s) => s.photos ?? []));
  // Per stop: photos being prepared, and the last upload problem.
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [photoError, setPhotoError] = useState<Record<string, string | undefined>>({});
  const [viewing, setViewing] = useState<{ stopId: string; index: number; from?: DOMRect } | null>(null);
  // Stops folding away before they leave the trip.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  // Stops already on show; any other stop that appears (added, or brought back by undo) grows in.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    seen.current = new Set(stops.map((s) => s.id));
  }, [stops]);
  const leave = (id: string) => setLeaving((l) => new Set(l).add(id));
  const left = (id: string) => {
    setLeaving((l) => {
      const next = new Set(l);
      next.delete(id);
      return next;
    });
    p.onRemove(id);
  };
  // Rows glide to their new places: dragged or moved with the keys, closing up round a removed
  // stop, making room for an added or restored one.
  useFlip(listRef, shown.flatMap((s) => (leaving.has(s.id) ? [] : [s.id])));
  const viewingStop = viewing ? stops.find((s) => s.id === viewing.stopId) : undefined;
  const viewingIds = viewingStop?.photos ?? [];

  const uploadPhotos = async (stop: Stop, files: File[]) => {
    const room = MAX_PHOTOS_PER_STOP - (stop.photos?.length ?? 0);
    const take = files.slice(0, room);
    setPhotoError((e) => ({
      ...e,
      [stop.id]: files.length > room ? `Only ${MAX_PHOTOS_PER_STOP} photos per stop: added the first ${room}.` : undefined,
    }));
    if (!take.length) return;
    setUploading((u) => ({ ...u, [stop.id]: true }));
    try {
      p.onAddPhotos(stop.id, await savePhotos(take));
    } catch (err) {
      setPhotoError((e) => ({ ...e, [stop.id]: (err as Error).message }));
    } finally {
      setUploading((u) => ({ ...u, [stop.id]: false }));
    }
  };

  const spaceKbd = <Kbd className="ml-1 bg-brand-foreground/10 text-brand-foreground max-md:hidden">Space</Kbd>;

  const hint =
    stops.length === 0
      ? 'Search a place or click the map to start.'
      : playing
        ? playback.status === 'finished'
          ? p.readOnly
            ? 'The trip is over. Play it again, or reset.'
            : 'The trip is over. Play it again, or edit it.'
          : 'Your trip is playing. Reset to edit stops.'
        : p.readOnly
          ? 'Someone shared this trip with you. Play it, or edit a copy to make it yours.'
        : stops.length === 1
          ? 'Add your next stop.'
          : 'Add stops, or drag them to reorder.';

  return (
    <GlassPanel
      as="aside"
      padding="none"
      data-overlay="panel"
      aria-label="Trip planner"
      className={cn(
        'absolute z-10 flex flex-col overflow-hidden motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-240 motion-safe:ease-quick',
        // Bottom sheet below 640px; a floating panel above, space-6 from the edge (space-10 past 1200px).
        'inset-x-0 bottom-0 max-h-[60dvh] rounded-t-2xl rounded-b-none border-b-0 motion-safe:slide-in-from-bottom-4',
        'sm:inset-x-auto sm:top-6 sm:bottom-auto sm:left-6 sm:max-h-[calc(100dvh-48px)] sm:w-[380px] sm:rounded-xl sm:border-b sm:motion-safe:slide-in-from-left-4',
        // From 1024px the trip summary sits under the panel; App writes its height plus the gap to --summary-h.
        'lg:max-h-[calc(100dvh-48px-var(--summary-h,0px))]',
        'wide:max-h-[calc(100dvh-80px-var(--summary-h,0px))] wide:w-[400px]',
      )}
    >
      <header className="flex flex-col gap-2 px-5 pt-5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <h1 translate="no">
            <Logo size={30} />
          </h1>
          <Button
            variant="ghost"
            size="icon"
            className="-mr-2 text-muted-foreground"
            aria-pressed={p.theme === 'dark'}
            aria-label="Dark mode"
            title={p.theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            // The map repaints on a theme change; keep it still while a trip plays.
            disabled={playing}
            onClick={() => p.onTheme(p.theme === 'dark' ? 'light' : 'dark')}
          >
            {/* Shows the theme it switches to: a moon in light mode, a sun in dark mode. */}
            <SunMoonIcon moon={p.theme !== 'dark'} />
          </Button>
        </div>
        {!showTrips && (
          <div className={cn('flex flex-col gap-2', navIn)}>
            <div className="flex items-center gap-2">
              <input
                value={p.trip.title}
                disabled={locked}
                name="trip-title"
                autoComplete="off"
                aria-label="Trip name"
                placeholder={tripName({ title: '', stops })}
                onChange={(e) => p.onRenameTrip(e.target.value)}
                className="heading-md -ml-1.5 h-9 min-w-0 flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 text-foreground transition-[border-color,background-color] placeholder:text-muted-foreground hover:border-input focus:border-input focus:bg-card disabled:border-transparent disabled:bg-transparent"
              />
              <Button
                variant="outline"
                size="sm"
                disabled={playing}
                onClick={() => openTrips(true)}
                title={playing ? 'Reset to switch trips.' : 'Open another trip or start a new one'}
                aria-label={`All trips (${p.trips.length})`}
              >
                <Library strokeWidth={1.75} /> Trips
                <span className="data-sm text-muted-foreground" aria-hidden>
                  {p.trips.length}
                </span>
              </Button>
            </div>
            <p className="body-sm text-muted-foreground">{hint}</p>
            {p.readOnly && (
              <div className="flex gap-2 pt-1">
                <Button variant="outline" size="sm" className="flex-1" disabled={playing} onClick={p.onCopyShared}>
                  <CopyPlus strokeWidth={1.75} /> Edit a copy
                </Button>
                <Button variant="ghost" size="sm" disabled={playing} onClick={p.onCloseShared} title="Close the shared trip and go back to yours">
                  <X strokeWidth={1.75} /> Close
                </Button>
              </div>
            )}
          </div>
        )}
      </header>

      {showTrips ? (
        <div key="trips" className={cn('flex min-h-0 flex-1 flex-col', navIn)}>
        <TripList
          trips={p.trips}
          activeId={p.trip.id}
          onBack={() => openTrips(false)}
          onOpen={(id) => {
            p.onOpenTrip(id);
            openTrips(false);
          }}
          onCreate={() => {
            p.onCreateTrip();
            openTrips(false);
          }}
          onImport={(trip) => {
            p.onImportTrip(trip);
            openTrips(false);
          }}
          onDelete={p.onDeleteTrip}
        />
        </div>
      ) : (
        <div key="trip" className={cn('flex min-h-0 flex-1 flex-col', navIn)}>
      {!locked && (
        <div className="px-5 pb-3">
          <PlaceSearch near={stops[stops.length - 1]} onPick={p.onPickPlace} />
        </div>
      )}

      {stops.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-5 pt-6 pb-8 text-center">
          <Icon name="route" size={28} className="text-muted-foreground" />
          <h2 className="heading-md">Where to?</h2>
          <p className="body-sm max-w-64 text-muted-foreground">
            Search a place above, or click the map to drop your first stop. Then add each place you go and how you get there.
          </p>
        </div>
      ) : (
        <div ref={scrollRef} className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-4', drag && 'cursor-grabbing select-none')}>
          {/* A vertical timeline in the shadcn (ReUI) style: a ring per stop, a hairline per leg. During
              playback reached stops fill in, and the line of the leg being travelled fills with it. */}
          <ol ref={listRef} aria-label="Stops" data-trip-progress className="relative pt-1">
            {shown.map((stop, i) => (
              <StopItem
                key={stop.id}
                stop={stop}
                index={i}
                count={shown.length}
                previousDay={latestDay(shown.slice(0, i))}
                // Kept (though hidden) while dragging, so rows keep their height.
                leg={legs[i]}
                locked={locked}
                playing={playing}
                playback={playback}
                sorting={drag !== null}
                dragging={drag?.id === stop.id}
                grip={gripProps(stop.id, i)}
                photoUrls={photoUrls}
                uploading={!!uploading[stop.id]}
                photoError={photoError[stop.id]}
                onUpload={(st, files) => void uploadPhotos(st, files)}
                onView={(stopId, index, from) => setViewing({ stopId, index, from })}
                fresh={seen.current !== null && !seen.current.has(stop.id)}
                leaving={leaving.has(stop.id)}
                onLeave={leave}
                onLeft={left}
                p={p}
              />
            ))}
          </ol>
        </div>
      )}

      {viewing && viewingStop && viewingIds.length > 0 && (
        <PhotoViewer
          stopName={viewingStop.name}
          ids={viewingIds}
          urls={photoUrls}
          index={Math.min(viewing.index, viewingIds.length - 1)}
          origin={viewing.from}
          onIndex={(index) => setViewing({ stopId: viewingStop.id, index })}
          onClose={() => setViewing(null)}
        />
      )}

      <footer className="flex flex-col gap-4 border-t border-border px-5 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {/* Below 1024px the summary lives here; from 1024px it floats in its own panel (App). */}
        {legs.length > 0 && (
          <TripSummary
            stops={stops.length}
            legs={legs}
            totalKm={p.totalKm}
            totalMin={p.totalMin}
            totalEstimated={p.totalEstimated}
            playback={playback}
            className="lg:hidden"
          />
        )}

        <div className="flex flex-col">
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={showOptions}
            aria-controls="playback-options"
            onClick={() => setShowOptions((v) => !v)}
            className="-mx-2 h-9 justify-between px-2 aria-expanded:bg-transparent hover:aria-expanded:bg-accent [&>svg]:me-0!"
          >
            <span className="flex items-center gap-2">
              <Icon name="layers" size={16} /> Playback options
            </span>
            <Icon name="chevron" size={16} className={cn('transition-transform duration-300 ease-(--ease-spring)', showOptions && 'rotate-180')} />
          </Button>
          {/* Opens and closes in place (a grid row from 0fr to 1fr); a second click mid-way turns it straight round. */}
          <div
            id="playback-options"
            inert={!showOptions}
            className={cn(
              'grid transition-[grid-template-rows,opacity] duration-300 ease-(--ease-route)',
              showOptions ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="-mx-1 min-h-0 overflow-hidden px-1">
            <div className="flex flex-col gap-2 pt-2 pb-1">
              <OptionRow
                id="speed-label"
                label="Speed"
                mono
                value={String(p.speed)}
                onChange={(v) => p.onSpeed(Number(v))}
                options={SPEEDS.map((s) => ({ value: String(s), label: `${s}×` }))}
              />
              {/* 3D is switched off for now (lib/features). */}
              {ENABLE_3D && (
                <OptionRow
                  id="depth-label"
                  label="View"
                  value={p.view.depth}
                  onChange={(depth) => p.onView({ depth })}
                  options={[
                    { value: '2d', label: '2D', hint: 'Flat map from above' },
                    { value: '3d', label: '3D', hint: 'Tilted map with hills and mountains' },
                  ]}
                />
              )}
              <OptionRow
                id="camera-label"
                label="Camera"
                value={p.view.camera}
                onChange={(camera) => p.onView({ camera })}
                options={[
                  { value: 'follow', label: 'Follow', hint: 'Follow the vehicle from behind' },
                  { value: 'overview', label: 'Overview', hint: 'Show each whole leg as it is travelled' },
                ]}
              />
              {/* The pauses are planned when the trip starts, so this waits for the next play. */}
              <OptionRow
                id="notes-label"
                label="Notes"
                value={p.view.notes ? 'show' : 'hide'}
                onChange={(v) => p.onView({ notes: v === 'show' })}
                disabled={playing}
                title={playing ? 'Reset to change whether notes show.' : undefined}
                options={[
                  { value: 'show', label: 'Show', hint: 'Pause at stops with a note, zoom in and show it' },
                  { value: 'hide', label: 'Hide', hint: 'Play without notes; stops with photos still pause for them' },
                ]}
              />
            </div>
            </div>
          </div>
        </div>

        <div className="flex gap-2">
          {/* One button throughout, so play and pause morph into each other. */}
          <Button
            variant="brand"
            className="flex-1"
            onClick={playback.status === 'playing' ? p.onPause : p.onPlay}
            disabled={!canPlay}
            title={stops.length < 2 ? 'Add at least two stops to play your trip.' : !p.allReady ? 'Finding routes…' : undefined}
          >
            {playback.status === 'finished' ? <RotateCcw strokeWidth={1.75} /> : <PlayPauseIcon playing={playback.status === 'playing'} />}
            {playback.status === 'playing' ? 'Pause' : playback.status === 'finished' ? 'Play again' : playback.status === 'paused' ? 'Resume' : 'Play trip'}
            {canPlay && playback.status !== 'finished' && spaceKbd}
          </Button>

          <Button
            variant="outline"
            size="icon"
            onClick={p.onExport}
            disabled={!canPlay}
            aria-label="Make a video"
            title={canPlay ? 'Make a video of your trip' : 'Add at least two stops to make a video.'}
          >
            <Clapperboard strokeWidth={1.75} />
          </Button>

          {!p.readOnly && (
            <Button
              variant="outline"
              size="icon"
              onClick={p.onShare}
              disabled={stops.length === 0 || playing}
              aria-label="Share this trip"
              title={stops.length === 0 ? 'Add a stop to share your trip.' : 'Share a link to this trip'}
            >
              <Share2 strokeWidth={1.75} />
            </Button>
          )}

          {playing ? (
            // Once the trip has ended, going back is about editing it again (a shared trip can't be edited).
            playback.status === 'finished' && !p.readOnly ? (
              <Button variant="outline" size="icon" onClick={p.onReset} aria-label="Edit trip" title="Edit your trip">
                <Pencil strokeWidth={1.75} />
              </Button>
            ) : (
              <Button variant="outline" size="icon" onClick={p.onReset} aria-label="Reset" title="Stop and go back to the start">
                <RotateCcw strokeWidth={1.75} />
              </Button>
            )
          ) : p.readOnly ? null : (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                {/* Icon only: the row also holds Play, Make a video and Share. */}
                <Button variant="outline" size="icon" disabled={stops.length === 0} aria-label="Clear this trip" title="Clear this trip">
                  <Trash2 strokeWidth={1.75} />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Clear “{tripName({ title: p.trip.title, stops })}”?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This removes all {stops.length} stops and their photos, and keeps the empty trip. You can't undo it.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Keep trip</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={p.onClear}>
                    Clear trip
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </footer>
        </div>
      )}
    </GlassPanel>
  );
}
