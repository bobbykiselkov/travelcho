import { Download, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { GlassPanel } from '@/components/routescape/GlassPanel';
import { ENABLE_3D } from '@/lib/features';
import type { PlaybackView } from '@/lib/types';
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
            Records your trip as it plays ({options}). It takes as long as playback, about {clock(durationMs)}.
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

/** Floats above the recording frame: what is happening, the time so far, and a way out. */
export function RecordingBar({ preparing, format, elapsed, onCancel }: {
  preparing: boolean;
  format: VideoFormat;
  elapsed: () => number;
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

  return (
    <GlassPanel
      padding="none"
      role="status"
      aria-live="polite"
      // Cancel sits 6px + 1px border in: concentric corners.
      className="absolute top-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-xl py-1.5 pr-1.5 pl-4 [--inner-radius:max(calc(var(--radius-xl)-7px),calc(var(--radius-xl)/2))]"
    >
      {preparing ? (
        <>
          <Loader2 strokeWidth={1.75} className="size-4 animate-spin text-muted-foreground" />
          <span className="label">Loading the map…</span>
        </>
      ) : (
        <>
          <span className="size-2.5 animate-pulse rounded-full bg-[#e5484d]" aria-hidden="true" />
          <span className="label">Recording</span>
          <span className="data-sm text-muted-foreground">{clock(elapsed())}</span>
        </>
      )}
      <span className="data-sm text-muted-foreground max-sm:hidden">
        {f.label} {f.ratio}
      </span>
      <Button variant="ghost" size="sm" className="rounded-(--inner-radius)" onClick={onCancel}>
        Cancel
      </Button>
    </GlassPanel>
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
