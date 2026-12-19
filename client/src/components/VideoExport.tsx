import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Icon } from '@/components/travelcho/Icon';
import { ENABLE_3D } from '@/lib/features';
import { TRANSPORT } from '@/lib/transport';
import type { PlaybackView, TransportMode } from '@/lib/types';
import { cn } from '@/lib/utils';
import { pickVideoType, VIDEO_FORMATS, videoSize, type VideoFormat } from '@/lib/videoExport';

const FORMAT_KEY = 'travel-visualizer:video-format';

function loadVideoFormat(): VideoFormat {
  const v = localStorage.getItem(FORMAT_KEY);
  return v === 'portrait' || v === 'landscape' || v === 'square' ? v : 'portrait';
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Choose the shape of the video, then record. */
export function ExportDialog({ view, speed, durationMs, onCancel, onStart }: {
  view: PlaybackView;
  speed: number;
  /** How long the video will be: playback at the current speed plus the holds at the start and the end. */
  durationMs: number;
  onCancel: () => void;
  onStart: (format: VideoFormat) => void;
}) {
  const [format, setFormat] = useState<VideoFormat>(loadVideoFormat);
  const type = pickVideoType();
  // Only name the depth when there is a choice of it (lib/features).
  const options = `${ENABLE_3D ? `${view.depth.toUpperCase()}, ` : ''}${view.camera === 'follow' ? 'follow camera' : 'overview camera'}, ${view.notes ? 'notes shown' : 'notes hidden'}, ${speed}×`;

  const start = () => {
    localStorage.setItem(FORMAT_KEY, format);
    onStart(format);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent showCloseButton={false} className="gap-5 p-5 sm:max-w-[30rem]">
        <DialogHeader className="gap-1">
          <DialogTitle>Make a video</DialogTitle>
          <DialogDescription>
            Records your trip ({options}). It takes as long as playback, about {clock(durationMs)}.
          </DialogDescription>
        </DialogHeader>

        <div role="radiogroup" aria-label="Video shape" className="grid grid-cols-3 gap-2">
          {(Object.keys(VIDEO_FORMATS) as VideoFormat[]).map((key) => {
            const f = VIDEO_FORMATS[key];
            const size = videoSize(f);
            const checked = key === format;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={checked}
                onClick={() => setFormat(key)}
                className={cn(
                  'flex flex-col items-center gap-2 rounded-lg border px-2 pt-3 pb-2.5 text-center transition-colors outline-none',
                  'focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  checked ? 'border-foreground bg-accent hover:bg-accent/70' : 'border-border hover:border-foreground/40 hover:bg-accent/60',
                )}
              >
                <span className="flex h-14 items-center" aria-hidden="true">
                  <span
                    className={cn('block rounded-[3px] border-2', checked ? 'border-foreground bg-brand' : 'border-muted-foreground')}
                    style={{ width: (f.width / Math.max(f.width, f.height)) * 52, height: (f.height / Math.max(f.width, f.height)) * 52 }}
                  />
                </span>
                <span className="label">
                  {f.label} <span className="font-mono font-medium text-muted-foreground">{f.ratio}</span>
                </span>
                <span className="text-[12px] leading-4 text-muted-foreground">{f.use}</span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {size.width}×{size.height}
                </span>
              </button>
            );
          })}
        </div>

        <p className="body-sm text-muted-foreground">
          {type
            ? `Saved as ${type.ext.toUpperCase()}, without sound. Keep this tab open and in front while it records.`
            : "This browser can't record video. Try a recent Chrome, Edge, Firefox or Safari."}
        </p>

        <DialogFooter className="mx-0 mb-0 gap-2 border-0 bg-transparent p-0">
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Cancel
            </Button>
          </DialogClose>
          <Button variant="brand" onClick={start} disabled={!type}>
            <span className="size-2.5 rounded-full bg-[#e5484d]" aria-hidden="true" /> Record
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The vehicles that take turns going round the globe, one per lap. */
const LOADER_MODES: TransportMode[] = ['car', 'train', 'boat', 'plane', 'bike', 'bus', 'walk'];

const LOADER_LINES = [
  'Packing the suitcases…',
  'Checking the timetable…',
  'Folding the maps…',
  'Finding a window seat…',
  'Fuelling up…',
  'Asking for directions…',
  'Buying postcards…',
  'Charging the camera…',
];

/** One continent pattern, drawn twice side by side so it scrolls round the globe without a seam. */
const LAND = (
  <>
    <path d="M10 26c6-8 18-9 24-3 4 4 1 10-5 11-4 1-5 6-10 6-7 0-12-8-9-14z" />
    <path d="M44 12c7-3 15 0 16 6 1 5-5 7-9 6-5-1-11-7-7-12z" />
    <path d="M52 44c8-4 20-2 22 6 2 7-4 14-11 16-5 1-6 8-11 8-6 0-7-7-5-12 2-4-3-6-3-10 0-3 4-6 8-8z" />
    <path d="M14 62c4-3 10-2 11 2 1 4-3 7-7 6-4 0-6-5-4-8z" />
  </>
);

/** A little globe with a vehicle going round it, ducking behind on the far side, a new one each lap. */
function TripLoader() {
  const [lap, setLap] = useState(0);
  const mode = LOADER_MODES[lap % LOADER_MODES.length];
  return (
    <div className="trip-loader" aria-hidden="true">
      <svg className="trip-loader-orbit" viewBox="0 0 200 140">
        <ellipse cx={100} cy={70} rx={92} ry={28} />
      </svg>
      <div className="trip-loader-globe">
        <svg viewBox="0 0 88 88" className="trip-loader-land">
          <g>{LAND}</g>
          <g transform="translate(88 0)">{LAND}</g>
        </svg>
      </div>
      <svg className="trip-loader-orbit trip-loader-orbit-front" viewBox="0 0 200 140">
        <path d="M8 70a92 28 0 0 0 184 0" />
      </svg>
      {/* A lap starts behind the globe, so the vehicle changes out of sight. */}
      <div className="trip-loader-rider" onAnimationIteration={(e) => e.target === e.currentTarget && setLap((n) => n + 1)}>
        <div className="trip-loader-turn">
          <span className="trip-loader-bubble" style={{ '--c': TRANSPORT[mode].color } as React.CSSProperties}>
            <Icon name={mode} size={18} style={mode === 'plane' ? { rotate: '90deg' } : undefined} />
          </span>
        </div>
      </div>
    </div>
  );
}

/** A new playful line every few seconds, while the video is being made. */
function LoaderLine() {
  const [i, setI] = useState(() => Math.floor(Math.random() * LOADER_LINES.length));
  useEffect(() => {
    const id = setInterval(() => setI((n) => (n + 1) % LOADER_LINES.length), 2600);
    return () => clearInterval(id);
  }, []);
  return (
    <p className="body-sm h-5 text-muted-foreground" aria-hidden="true">
      <span key={i} className="loader-line inline-block">
        {LOADER_LINES[i]}
      </span>
    </p>
  );
}

/**
 * Covers the map while it records. The recorder captures the map as it renders, so playback still
 * runs underneath in real time; this hides it and shows how far along the video is.
 */
export function ExportProgress({ preparing, format, elapsed, totalMs, onCancel }: {
  preparing: boolean;
  format: VideoFormat;
  elapsed: () => number;
  /** How long the video will be, for the progress bar. */
  totalMs: number;
  onCancel: () => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  const f = VIDEO_FORMATS[format];
  const done = preparing ? 0 : Math.min(1, elapsed() / Math.max(1, totalMs));
  const left = preparing ? totalMs : Math.max(0, totalMs - elapsed());

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-background p-6">
      <div role="status" aria-live="polite" className="flex w-full max-w-[22rem] flex-col items-center gap-4 text-center">
        <TripLoader />
        <div className="flex flex-col gap-1">
          <p className="label text-[15px]">Preparing your video…</p>
          <LoaderLine />
        </div>
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Video progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(done * 100)}
        >
          <div className="h-full rounded-full bg-brand transition-[width] duration-300 ease-linear" style={{ width: `${done * 100}%` }} />
        </div>
        <p className="data-sm text-muted-foreground">
          {f.label} {f.ratio} · about {clock(left)} left · keep this tab open and in front
        </p>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** The finished video: a preview and the download. */
export function VideoReady({ url, fileName, ext, bytes, durationMs, onClose }: {
  url: string;
  fileName: string;
  ext: string;
  bytes: number;
  durationMs: number;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="gap-5 p-5 sm:max-w-[34rem]">
        <DialogHeader className="gap-1">
          <DialogTitle>Your video is ready</DialogTitle>
          <DialogDescription>
            {ext.toUpperCase()} · {clock(durationMs)} · {(bytes / 1_000_000).toFixed(1)} MB
          </DialogDescription>
        </DialogHeader>
        <video src={url} controls autoPlay muted loop playsInline className="mx-auto max-h-[58vh] max-w-full rounded-lg bg-black" />
        <DialogFooter className="mx-0 mb-0 gap-2 border-0 bg-transparent p-0">
          <DialogClose asChild>
            <Button type="button" variant="ghost">
              Close
            </Button>
          </DialogClose>
          <Button variant="brand" asChild>
            <a href={url} download={fileName}>
              <Download strokeWidth={1.75} /> Download
            </a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Recording went wrong: say what happened. */
export function VideoFailed({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="gap-5 p-5 sm:max-w-[28rem]">
        <DialogHeader className="gap-1">
          <DialogTitle>The video couldn't be made</DialogTitle>
          <DialogDescription>{message}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="mx-0 mb-0 gap-2 border-0 bg-transparent p-0">
          <DialogClose asChild>
            <Button type="button" variant="brand">
              OK
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
