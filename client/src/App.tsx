import { LngLatBounds, type Map as MlMap, type PaddingOptions } from 'maplibre-gl';
import { Minus, Scan } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MapView } from '@/components/MapView';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { GlassPanel } from '@/components/travelcho/GlassPanel';
import { Icon } from '@/components/travelcho/Icon';
import { Sidebar } from '@/components/Sidebar';
import { TransportModal } from '@/components/TransportModal';
import { TripSummary } from '@/components/TripSummary';
import { UndoToast } from '@/components/UndoToast';
import { ShareDialog, ShareLinkFailed } from '@/components/ShareDialog';
import { StopCard } from '@/components/StoryCards';
import { ExportDialog, ExportProgress, VideoFailed, VideoReady } from '@/components/VideoExport';
import { TripAnimator, type StoryTiming } from '@/lib/animator';
import { ENABLE_3D } from '@/lib/features';
import { fitTo, formatDay, unwrapLng } from '@/lib/geo';
import { getPhoto, usePhotoUrls } from '@/lib/photos';
import { pinKind, stopState } from '@/lib/pins';
import { isShareHash, readShareHash } from '@/lib/share';
import { holdMs, OUTRO_HOLD_MS, photoAt, STOP_CARD_WIDTH } from '@/lib/story';
import type { Leg, PlaceResult, PlaybackState, PlaybackView, Stop, StoryCard, TransportMode } from '@/lib/types';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { useTrip } from '@/lib/useTrip';
import {
  logoImage,
  TripRecorder,
  VIDEO_FORMATS,
  VIDEO_PADDING,
  videoFileName,
  videoStopPadding,
  type Scene,
  type VideoFormat,
} from '@/lib/videoExport';

const IDLE: PlaybackState = { status: 'idle', legIndex: -1, reachedStop: -1, card: null };

const VIEW_KEY = 'travel-visualizer:view';
const DEFAULT_VIEW: PlaybackView = { depth: ENABLE_3D ? '3d' : '2d', camera: 'overview', notes: false };

/** The last chosen playback view, kept across visits. */
function loadView(): PlaybackView {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? 'null') as Partial<PlaybackView> | null;
    return {
      // With 3D switched off (lib/features), a saved 3D choice plays in 2D.
      depth: ENABLE_3D && (v?.depth === '2d' || v?.depth === '3d') ? v.depth : DEFAULT_VIEW.depth,
      camera: v?.camera === 'follow' || v?.camera === 'overview' ? v.camera : DEFAULT_VIEW.camera,
      notes: typeof v?.notes === 'boolean' ? v.notes : DEFAULT_VIEW.notes,
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

/** Floating panels sit space-6 from the screen edge, space-10 past 1200px; the panel is 380 or 400px wide. */
function panelInset(): number {
  if (window.innerWidth < 640) return 0;
  return window.innerWidth >= 1200 ? 40 + 400 : 24 + 380;
}

/** Clear space kept between a framed route and the floating GUI. */
const GUI_GAP = 40;


/** Where a floating overlay (`data-overlay="…"`) sits right now, if it is on screen. */
function overlayRect(name: string): DOMRect | null {
  const rect = document.querySelector(`[data-overlay="${name}"]`)?.getBoundingClientRect();
  return rect && rect.width > 0 && rect.height > 0 ? rect : null;
}

/**
 * Keep framed routes clear of the GUI: the panel (left, or the bottom sheet below 640px), the
 * trip summary, the map buttons and a stop card. Measured on every camera move, so it follows
 * the panels as they grow and shrink.
 *
 * A stop card (`stop`, the stop it shows) appears before the camera is aimed but isn't on screen
 * yet then, so the room it takes is worked out from its layout instead: it covers the right edge,
 * or the top below 640px.
 */
function overlayPadding(card: StoryCard | null = null, stop?: Stop): PaddingOptions {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const edge = w >= 1200 ? 40 : 24;
  let top = edge + GUI_GAP;
  const stopCard = card?.kind === 'stop';
  const panel = overlayRect('panel');
  if (w < 640) {
    if (stopCard) {
      // Full width 16px in, a 16:9 photo, then the name row and up to four lines of note.
      const photo = stop?.photos?.length ? ((w - 32) * 9) / 16 : 0;
      const body = 56 + (stop?.note?.trim() ? 80 : 0);
      top = 16 + photo + body + GUI_GAP / 2;
    }
    return { top, left: 32, right: 32, bottom: panel ? h - panel.top + GUI_GAP / 2 : h * 0.6 };
  }
  const summary = overlayRect('summary');
  const controls = overlayRect('controls');
  const right = (controls ? w - controls.left : 68) + GUI_GAP;
  return {
    top,
    // The summary sits under the panel, so both only push the left edge.
    left: Math.max(panel ? panel.right : panelInset(), summary ? summary.right : 0) + GUI_GAP,
    right: stopCard ? Math.max(right, edge + (w >= 1200 ? STOP_CARD_WIDTH.wide : STOP_CARD_WIDTH.sm) + GUI_GAP) : right,
    bottom: edge + GUI_GAP,
  };
}

/**
 * How long each stop's card lasts, and which stops the camera zooms in on (the ones with a note),
 * for the animator and the length shown before a video. With notes hidden (`notes` false), only
 * photos make a stop pause, and nothing is zoomed in on.
 */
function storyTiming(stops: Stop[], notes: boolean): StoryTiming {
  return {
    holds: stops.map((s) => holdMs(s, notes)),
    focus: stops.map((s) => notes && !!s.note?.trim()),
  };
}

/** A stop as its card shows it: without its note when notes are hidden. */
const shownStop = (stop: Stop, notes: boolean): Stop => (notes ? stop : { ...stop, note: undefined });

/** The stop a stop card shows, if one is up. */
const cardStop = (card: StoryCard | null, stops: Stop[]) => (card?.kind === 'stop' ? stops[card.stop] : undefined);

/** What the video draws over the map this frame (see TripRecorder). */
function buildScene(
  stops: Stop[],
  playback: PlaybackState,
  animator: TripAnimator | null,
  photos: Map<string, ImageBitmap>,
  view: PlaybackView,
): Scene {
  const { card } = playback;
  let sceneCard: Scene['card'] = null;
  if (card && stops[card.stop]) {
    const stop = stops[card.stop];
    const ids = stop.photos ?? [];
    const progress = animator?.holdProgress() ?? 0;
    sceneCard = {
      key: `stop-${stop.id}`,
      number: card.stop + 1,
      name: stop.name,
      day: stop.arrival ? formatDay(stop.arrival) : '',
      note: view.notes ? (stop.note?.trim() ?? '') : '',
      photo: ids.length ? (photos.get(ids[photoAt(ids.length, progress)]) ?? null) : null,
      progress,
    };
  }
  return {
    stops: stops.map((stop, i) => ({
      lng: stop.lng,
      lat: stop.lat,
      name: stop.name,
      number: i + 1,
      kind: pinKind(i, stops.length),
      state: stopState(i, playback),
    })),
    vehicle: animator?.vehicleSnapshot() ?? null,
    card: sceneCard,
  };
}

/** Decode the trip's photos for drawing into a video. A photo that can't be read is left out. */
async function decodePhotos(stops: Stop[]): Promise<Map<string, ImageBitmap>> {
  const out = new Map<string, ImageBitmap>();
  await Promise.all(
    stops
      .flatMap((s) => s.photos ?? [])
      .map(async (id) => {
        try {
          const photo = await getPhoto(id);
          if (photo) out.set(id, await createImageBitmap(photo.blob));
        } catch {
          // Shown without its photo.
        }
      }),
  );
  return out;
}

type ExportState =
  | { phase: 'choose' }
  | { phase: 'preparing' | 'recording'; format: VideoFormat; totalMs: number }
  | { phase: 'done'; url: string; fileName: string; ext: string; bytes: number; durationMs: number }
  | { phase: 'failed'; message: string };

/** A beat on the whole trip, every stop named, before a video sets off. */
const VIDEO_LEAD_MS = 1200;

/** Drop a share link's trip from the address bar (leaving the shared trip, or copying it). */
function clearShareHash() {
  if (isShareHash(location.hash)) history.replaceState(null, '', location.pathname + location.search);
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Resolves once the map has drawn with every tile loaded, or after `timeoutMs`. */
function mapIdle(map: MlMap, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      map.off('idle', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    map.on('idle', done);
    map.triggerRepaint();
  });
}

/** Scale that fits the recording frame in the window, below the recording bar. */
function previewScale(width: number, height: number): number {
  return Math.min(1.25, (window.innerWidth - 32) / width, (window.innerHeight - 96) / height);
}

export default function App() {
  const trip = useTrip();
  const { forgetRemoved, openShared } = trip;
  const [sharing, setSharing] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const { theme, setTheme } = useTheme();
  const [map, setMap] = useState<MlMap | null>(null);
  const [pending, setPending] = useState<{ lat: number; lng: number; name?: string } | null>(null);
  const [lastMode, setLastMode] = useState<TransportMode>('car');
  const [playback, setPlaybackState] = useState<PlaybackState>(IDLE);
  // The animator changes the card before it aims the camera, and the padding reads it from here.
  const playbackNow = useRef<PlaybackState>(IDLE);
  const setPlayback = useCallback((state: PlaybackState) => {
    playbackNow.current = state;
    setPlaybackState(state);
  }, []);
  const [speed, setSpeed] = useState(1);
  const [view, setView] = useState<PlaybackView>(loadView);
  const animator = useRef<TripAnimator | null>(null);
  const [exporting, setExporting] = useState<ExportState | null>(null);
  const exportRun = useRef<{ cancelled: boolean; recorder: TripRecorder | null } | null>(null);
  const recording = exporting?.phase === 'preparing' || exporting?.phase === 'recording';
  // The recorder reads the scene every frame; keep it current without re-creating the recorder.
  const scene = useRef<() => Scene>(() => ({ stops: [], vehicle: null, card: null }));
  // The trip's photos, decoded for the video while one is being made.
  const videoPhotos = useRef(new Map<string, ImageBitmap>());
  useLayoutEffect(() => {
    scene.current = () => buildScene(trip.stops, playback, animator.current, videoPhotos.current, view);
  });
  // Photos for the stop cards, loaded while the trip plays.
  const cardPhotoUrls = usePhotoUrls(playback.status === 'idle' ? [] : trip.stops.flatMap((s) => s.photos ?? []));
  const holdProgress = useCallback(() => animator.current?.holdProgress() ?? 0, []);
  const summaryRef = useRef<HTMLDivElement>(null);
  const hasSummary = trip.legs.length > 0;

  // The summary panel sits under the main panel from 1024px; publish its height (plus a 12px gap)
  // as --summary-h so the main panel stops above it. Hidden below 1024px, so it measures 0 there.
  useEffect(() => {
    const el = summaryRef.current;
    const root = document.documentElement.style;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const h = el.offsetHeight;
      if (h > 0) root.setProperty('--summary-h', `${h + 12}px`);
      else root.removeProperty('--summary-h');
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.removeProperty('--summary-h');
    };
  }, [hasSummary]);

  const reset = useCallback(() => {
    animator.current?.destroy();
    animator.current = null;
    setPlayback(IDLE);
  }, [setPlayback]);

  useEffect(() => reset, [reset]);

  const play = useCallback(() => {
    if (!map || !trip.allReady) return;
    // The stops are locked while the trip plays: a pending undo would come back stale afterwards.
    forgetRemoved();
    if (animator.current && playback.status === 'paused') {
      animator.current.play();
      return;
    }
    animator.current?.destroy();
    animator.current = new TripAnimator(map, readyLegs(trip.legs), {
      speed,
      view,
      ...storyTiming(trip.stops, view.notes),
      padding: () => {
        const { card } = playbackNow.current;
        return overlayPadding(card, cardStop(card, trip.stops));
      },
      onChange: setPlayback,
    });
    animator.current.play();
  }, [map, trip.allReady, trip.legs, trip.stops, forgetRemoved, playback.status, speed, view, setPlayback]);

  // First view: frame a saved trip, or centre the globe in the area the panel leaves visible.
  const framed = useRef(false);
  useEffect(() => {
    if (!map || framed.current) return;
    framed.current = true;
    if (trip.stops.length > 0) {
      const bounds = new LngLatBounds();
      for (const st of trip.stops) bounds.extend([st.lng, st.lat]);
      fitTo(map, bounds, { padding: overlayPadding(), maxZoom: 9, duration: 0 });
    } else {
      const desktop = window.innerWidth >= 640;
      map.jumpTo({ padding: { top: 0, right: 0, left: panelInset(), bottom: desktop ? 0 : window.innerHeight * 0.45 } });
    }
  }, [map, trip.stops]);

  // A share link (#trip=…) opens its trip read-only, on load and when the hash changes.
  useEffect(() => {
    let cancelled = false;
    const open = () => {
      if (!isShareHash(location.hash)) return;
      readShareHash(location.hash)
        .then((shared) => {
          if (cancelled || !shared) return;
          reset();
          openShared(shared);
        })
        .catch((err: Error) => {
          if (cancelled) return;
          clearShareHash();
          setLinkError(err.message);
        });
    };
    open();
    window.addEventListener('hashchange', open);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', open);
    };
  }, [openShared, reset]);

  // Another trip opened: drop a half-added stop and fly to the new trip.
  const shownTrip = useRef(trip.trip.id);
  useEffect(() => {
    if (!map || shownTrip.current === trip.trip.id) return;
    shownTrip.current = trip.trip.id;
    setPending(null);
    if (trip.stops.length === 0) return;
    const bounds = new LngLatBounds();
    for (const st of trip.stops) bounds.extend([st.lng, st.lat]);
    fitTo(map, bounds, { padding: overlayPadding(), maxZoom: 9, duration: 1200 });
  }, [map, trip.trip.id, trip.stops]);

  /** Back to the planner after a recording: full-screen map at the screen's resolution, the trip in view. */
  const leaveRecording = useCallback(
    async (next: ExportState | null) => {
      reset();
      setExporting(next);
      if (!map) return;
      await nextFrame();
      await nextFrame();
      map.setPixelRatio(window.devicePixelRatio || 1);
      map.resize();
      if (trip.stops.length > 0) {
        const bounds = new LngLatBounds();
        for (const st of trip.stops) bounds.extend([st.lng, st.lat]);
        fitTo(map, bounds, { padding: overlayPadding(), maxZoom: 12, pitch: 0, bearing: 0, duration: 0 });
      }
    },
    [map, reset, trip.stops],
  );

  const videoDurationMs = () =>
    TripAnimator.durationMs(readyLegs(trip.legs), speed, view.depth, storyTiming(trip.stops, view.notes)) + VIDEO_LEAD_MS + OUTRO_HOLD_MS;

  const recordVideo = async (format: VideoFormat) => {
    if (!map || !trip.allReady) return;
    const totalMs = videoDurationMs();
    const run = { cancelled: false, recorder: null as TripRecorder | null };
    exportRun.current = run;
    const f = VIDEO_FORMATS[format];
    const stops = trip.stops;
    // Take the lockup from the panel before it goes away, and decode the photos for the stop cards.
    const [logo, photos] = await Promise.all([logoImage(), decodePhotos(stops)]);
    videoPhotos.current = photos;
    trip.forgetRemoved();
    reset();
    setExporting({ phase: 'preparing', format, totalMs });
    let onVisibility: (() => void) | null = null;
    try {
      // Let the frame lay out, then render at the video's resolution and open on the whole trip.
      await nextFrame();
      await nextFrame();
      map.resize();
      map.setPixelRatio(f.scale);
      const bounds = new LngLatBounds();
      for (const st of stops) bounds.extend([st.lng, st.lat]);
      fitTo(map, bounds, { padding: VIDEO_PADDING, maxZoom: 9, pitch: 0, bearing: 0, duration: 0 });
      await Promise.all([mapIdle(map, 10_000), document.fonts.ready]);
      if (run.cancelled) return;

      const recorder = new TripRecorder(map, { format, theme, logo, scene: () => scene.current() });
      run.recorder = recorder;
      recorder.start();
      setExporting({ phase: 'recording', format, totalMs });
      // A beat on the whole trip, every stop named, before setting off.
      await wait(VIDEO_LEAD_MS);
      if (run.cancelled) return;

      await new Promise<void>((resolve) => {
        animator.current = new TripAnimator(map, readyLegs(trip.legs), {
          speed,
          view,
          ...storyTiming(stops, view.notes),
          padding: () => {
            const { card } = playbackNow.current;
            return card ? videoStopPadding(format) : VIDEO_PADDING;
          },
          pixelRatio: f.scale,
          onChange: (state) => {
            setPlayback(state);
            if (state.status === 'finished') resolve();
          },
        });
        // A hidden tab stops drawing frames: hold the recording and the trip until it is back.
        onVisibility = () => {
          if (document.hidden) {
            animator.current?.pause();
            recorder.pause();
          } else {
            recorder.resume();
            animator.current?.play();
          }
        };
        document.addEventListener('visibilitychange', onVisibility);
        animator.current.play();
      });
      if (run.cancelled) return;
      // Hold on the finished trip.
      await wait(OUTRO_HOLD_MS);
      if (run.cancelled) return;

      const result = await recorder.stop();
      const url = URL.createObjectURL(result.blob);
      // Named after the trip when it has a title, else after where it goes.
      const title = trip.trip.title.trim();
      const fileName = title ? videoFileName(title, '', result.ext) : videoFileName(stops[0].name, stops[stops.length - 1].name, result.ext);
      await leaveRecording({ phase: 'done', url, fileName, ext: result.ext, bytes: result.blob.size, durationMs: result.durationMs });
    } catch (err) {
      run.recorder?.cancel();
      if (!run.cancelled) await leaveRecording({ phase: 'failed', message: (err as Error).message });
    } finally {
      if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
      for (const bitmap of photos.values()) bitmap.close();
      if (videoPhotos.current === photos) videoPhotos.current = new Map();
      if (exportRun.current === run) exportRun.current = null;
    }
  };

  const cancelRecording = useCallback(() => {
    const run = exportRun.current;
    if (run) {
      run.cancelled = true;
      run.recorder?.cancel();
    }
    void leaveRecording(null);
  }, [leaveRecording]);

  const closeExport = () => {
    if (exporting?.phase === 'done') URL.revokeObjectURL(exporting.url);
    setExporting(null);
  };

  const changeSpeed = (s: number) => {
    setSpeed(s);
    animator.current?.setSpeed(s);
  };

  const changeView = (patch: Partial<PlaybackView>) => {
    const next = { ...view, ...patch };
    setView(next);
    localStorage.setItem(VIEW_KEY, JSON.stringify(next));
    animator.current?.setView(next);
  };

  // Spacebar toggles playback.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || pending || exporting || (e.target as HTMLElement).closest('input, select, textarea, button')) return;
      e.preventDefault();
      if (playback.status === 'playing') animator.current?.pause();
      else play();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playback.status, play, pending, exporting]);

  const onMapClick = useCallback(
    (lat: number, lng: number) => {
      const prev = trip.stops[trip.stops.length - 1];
      setPending({ lat, lng: prev ? unwrapLng(lng, prev.lng) : lng });
    },
    [trip.stops],
  );

  const onPickPlace = useCallback(
    (place: PlaceResult) => {
      const prev = trip.stops[trip.stops.length - 1];
      const lng = prev ? unwrapLng(place.lng, prev.lng) : place.lng;
      setPending({ lat: place.lat, lng, name: place.name });
      if (!map) return;
      // Show the new stop next to the last one when that fits, otherwise just go there.
      if (prev) {
        const bounds = new LngLatBounds([prev.lng, prev.lat], [prev.lng, prev.lat]).extend([lng, place.lat]);
        fitTo(map, bounds, { padding: overlayPadding(), maxZoom: 10, duration: 1200 });
      } else {
        map.flyTo({ center: [lng, place.lat], zoom: Math.max(map.getZoom(), 8), padding: overlayPadding(), duration: 1200 });
      }
    },
    [map, trip.stops],
  );

  const confirmStop = (name: string, mode: TransportMode | undefined) => {
    if (!pending) return;
    trip.addStop(pending.lat, pending.lng, name, mode);
    if (mode) setLastMode(mode);
    setPending(null);
  };
  const cancelStop = useCallback(() => setPending(null), []);

  const editing = playback.status === 'idle';
  const lastStop = trip.stops[trip.stops.length - 1];

  const fitTrip = () => {
    if (!map || trip.stops.length === 0) return;
    const bounds = new LngLatBounds();
    for (const st of trip.stops) bounds.extend([st.lng, st.lat]);
    fitTo(map, bounds, { padding: overlayPadding(), maxZoom: 12, duration: 1200 });
  };

  return (
    <TooltipProvider delayDuration={300}>
      <div className={cn('relative h-dvh overflow-hidden', recording ? 'bg-[#05090d]' : 'bg-background')}>
        <MapView
          stops={trip.stops}
          legs={trip.legs}
          playback={playback}
          interactive={editing && !pending && !trip.shared}
          pending={pending}
          onMapClick={onMapClick}
          onReady={setMap}
          theme={theme}
          frame={
            recording
              ? (() => {
                  const f = VIDEO_FORMATS[exporting.format];
                  return { width: f.width, height: f.height, scale: previewScale(f.width, f.height) };
                })()
              : undefined
          }
        />

        {recording ? (
          <>
            {/* Nothing on the map is touchable while it records. */}
            <div className="absolute inset-0 z-10" aria-hidden="true" />
            <ExportProgress
              preparing={exporting.phase === 'preparing'}
              format={exporting.format}
              totalMs={exporting.totalMs}
              elapsed={() => exportRun.current?.recorder?.elapsed() ?? 0}
              onCancel={cancelRecording}
            />
          </>
        ) : (
          <>
        <Sidebar
          trip={trip.trip}
          readOnly={trip.shared}
          onShare={() => setSharing(true)}
          onCopyShared={() => {
            clearShareHash();
            trip.copyShared();
          }}
          onCloseShared={() => {
            clearShareHash();
            trip.closeShared();
          }}
          trips={trip.trips}
          onRenameTrip={trip.renameTrip}
          onOpenTrip={(id) => {
            clearShareHash();
            trip.openTrip(id);
          }}
          onCreateTrip={() => {
            clearShareHash();
            trip.createTrip();
          }}
          onImportTrip={(imported) => {
            clearShareHash();
            trip.importTrip(imported);
          }}
          onDeleteTrip={trip.deleteTrip}
          stops={trip.stops}
          legs={trip.legs}
          totalKm={trip.totalKm}
          totalMin={trip.totalMin}
          totalEstimated={trip.totalEstimated}
          allReady={trip.allReady}
          playback={playback}
          speed={speed}
          onSpeed={changeSpeed}
          view={view}
          onView={changeView}
          onPlay={play}
          onPause={() => animator.current?.pause()}
          onReset={reset}
          onExport={() => {
            reset();
            setExporting({ phase: 'choose' });
          }}
          onClear={trip.clear}
          onRemove={trip.removeStop}
          onReorder={trip.reorderStop}
          onMode={trip.setMode}
          onRename={trip.renameStop}
          onArrival={trip.setArrival}
          onNote={trip.setNote}
          onAddPhotos={trip.addPhotos}
          onRemovePhoto={trip.removePhoto}
          onRetry={trip.retryLeg}
          onPickPlace={onPickPlace}
          theme={theme}
          onTheme={setTheme}
        />

        <div role="status" aria-live="polite">
          {playback.card?.kind === 'stop' && trip.stops[playback.card.stop] && (
            <StopCard
              key={trip.stops[playback.card.stop].id}
              stop={shownStop(trip.stops[playback.card.stop], view.notes)}
              number={playback.card.stop + 1}
              urls={cardPhotoUrls}
              progress={holdProgress}
            />
          )}
        </div>

        {hasSummary && (
          <GlassPanel
            ref={summaryRef}
            data-overlay="summary"
            className={
              // Under the main panel, same width and inset; the panel shrinks to make room (see --summary-h).
              'absolute bottom-6 left-6 z-10 hidden w-[380px] lg:block wide:w-[400px] ' +
              'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-240 motion-safe:ease-quick'
            }
          >
            <TripSummary
              stops={trip.stops.length}
              legs={trip.legs}
              totalKm={trip.totalKm}
              totalMin={trip.totalMin}
              totalEstimated={trip.totalEstimated}
              playback={playback}
            />
          </GlassPanel>
        )}

        <UndoToast removed={trip.removed} onUndo={trip.undoRemove} onDismiss={trip.forgetRemoved} />

        <div data-overlay="controls" className="absolute right-6 bottom-10 z-10 hidden flex-col gap-2 sm:flex wide:right-10">
          <MapButton label="Zoom in" onClick={() => map?.zoomIn({ duration: 350 })}>
            <Icon name="plus" size={20} />
          </MapButton>
          <MapButton label="Zoom out" onClick={() => map?.zoomOut({ duration: 350 })}>
            <Minus strokeWidth={1.75} className="size-5" />
          </MapButton>
          <MapButton label="Show whole trip" onClick={fitTrip} disabled={trip.stops.length === 0}>
            <Scan strokeWidth={1.75} className="size-5" />
          </MapButton>
        </div>

          </>
        )}

        {exporting?.phase === 'choose' && (
          <ExportDialog
            view={view}
            speed={speed}
            durationMs={videoDurationMs()}
            onCancel={closeExport}
            onStart={(format) => void recordVideo(format)}
          />
        )}
        {exporting?.phase === 'done' && (
          <VideoReady
            url={exporting.url}
            fileName={exporting.fileName}
            ext={exporting.ext}
            bytes={exporting.bytes}
            durationMs={exporting.durationMs}
            onClose={closeExport}
          />
        )}
        {exporting?.phase === 'failed' && <VideoFailed message={exporting.message} onClose={closeExport} />}

        {sharing && <ShareDialog trip={trip.trip} onClose={() => setSharing(false)} />}
        {linkError && <ShareLinkFailed message={linkError} onClose={() => setLinkError(null)} />}

        {pending && (
          <TransportModal
            key={`${pending.lat},${pending.lng}`}
            lat={pending.lat}
            lng={pending.lng}
            fromName={lastStop ? lastStop.name : null}
            defaultMode={lastMode}
            initialName={pending.name}
            onCancel={cancelStop}
            onConfirm={confirmStop}
          />
        )}
      </div>
    </TooltipProvider>
  );
}

/** The trip's legs as the animator takes them; only call once every route is ready. */
function readyLegs(legs: Leg[]) {
  return legs.map((leg) => {
    if (leg.state.status !== 'ready') throw new Error('route not ready');
    return { mode: leg.mode, coordinates: leg.state.route.coordinates, distanceKm: leg.state.route.distanceKm };
  });
}

function MapButton({ label, children, ...props }: React.ComponentProps<typeof Button> & { label: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="glass" size="icon" aria-label={label} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  );
}
