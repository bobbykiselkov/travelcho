import { Map as MlMap, Marker, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { useEffect, useRef, useState } from 'react';
import { iconMarkup } from '@/lib/icons';
import { addLineSet, setLines, setLineSetOpacity } from '@/lib/mapLayers';
import { loadTripStyle } from '@/lib/mapStyle';
import type { Theme } from '@/lib/theme';
import { pinKind, stopState } from '@/lib/pins';
import type { Leg, PlaybackState, Stop } from '@/lib/types';
import { cn } from '@/lib/utils';

// MapLibre computes its worker URL from its own file location, which Vite's dependency
// bundling moves. Point it at the worker file explicitly so dev and build both work.
setWorkerUrl(workerUrl);

interface Props {
  stops: Stop[];
  legs: Leg[];
  playback: PlaybackState;
  /** Clicks are ignored while false (e.g. during playback or with the dialog open). */
  interactive: boolean;
  pending: { lat: number; lng: number } | null;
  onMapClick: (lat: number, lng: number) => void;
  onReady: (map: MlMap) => void;
  /** The base map and route colours follow it. A change rebuilds the map at the same view. */
  theme: Theme;
  /**
   * Video recording: the map renders at this fixed size (CSS px), centred and shown scaled by
   * `scale` to fit the window. Otherwise it fills the screen.
   */
  frame?: { width: number; height: number; scale: number };
}

/** Below this zoom, stop names would pile on top of each other, so they show on hover only. */
const LABEL_MIN_ZOOM = 4.5;

const ROUTES = 'planned-routes';
const ROUTES_PREFIX = 'planned';

/** The MapMarker teardrop (32 × 40 grid), drawn at 28 × 35. `inner` sits on its round head. */
const pinSvg = (inner: string) =>
  `<svg class="stop-pin" viewBox="0 0 32 40" width="28" height="35" aria-hidden="true">` +
  `<path class="stop-pin-body" d="M16 38.5S3 26.5 3 16a13 13 0 0 1 26 0c0 10.5-13 22.5-13 22.5z" stroke-width="2" stroke-linejoin="round"/>` +
  `${inner}</svg>`;

/** Pin + name label, built once per stop and updated in place. Anchored at the pin's tip. */
function createStopElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'stop-marker';
  el.innerHTML =
    '<span class="stop-label"></span>' +
    pinSvg('<text class="stop-pin-label" x="16" y="20.5" text-anchor="middle" font-size="14" font-weight="700"></text>');
  return el;
}

export function MapView({ stops, legs, playback, interactive, pending, onMapClick, onReady, theme, frame }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Where the camera was when the map was last torn down (a theme change), so the new one opens there. */
  const camera = useRef<{ center: [number, number]; zoom: number } | null>(null);
  const markers = useRef(new Map<string, { marker: Marker; el: HTMLDivElement }>());
  const pendingMarker = useRef<Marker | null>(null);
  const click = useRef({ interactive, onMapClick });

  useEffect(() => {
    click.current = { interactive, onMapClick };
  }, [interactive, onMapClick]);

  // Create the map, and again when the theme changes: its style and line colours are read from the theme tokens.
  useEffect(() => {
    let instance: MlMap | null = null;
    let cancelled = false;

    loadTripStyle()
      .then((style) => {
        if (cancelled || !container.current) return;
        instance = new MlMap({
          container: container.current,
          style,
          center: camera.current?.center ?? [12, 46],
          zoom: camera.current?.zoom ?? 1.8,
          minZoom: 0.8,
          maxZoom: 18,
          // The 3D chase camera tilts to 62° (lib/animator PITCH_3D); MapLibre stops at 60° by default.
          maxPitch: 70,
          attributionControl: { compact: true },
          // Plain north-up map: rotation and pitch would only get in the way of planning.
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
        });
        instance.touchZoomRotate.disableRotation();
        instance.keyboard.disableRotation();

        instance.on('load', () => {
          if (!instance) return;
          addLineSet(instance, ROUTES, ROUTES_PREFIX);
          setMap(instance);
          onReady(instance);
        });
        const syncLabels = () => {
          wrapper.current?.toggleAttribute('data-zoomed-out', (instance?.getZoom() ?? 0) < LABEL_MIN_ZOOM);
        };
        instance.on('zoom', syncLabels);
        syncLabels();
        instance.on('click', (e) => {
          if (!click.current.interactive) return;
          const { lat, lng } = e.lngLat.wrap();
          click.current.onMapClick(lat, lng);
        });
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });

    const ownMarkers = markers.current;
    return () => {
      cancelled = true;
      ownMarkers.forEach(({ marker }) => marker.remove());
      ownMarkers.clear();
      pendingMarker.current?.remove();
      pendingMarker.current = null;
      if (instance) {
        const c = instance.getCenter();
        camera.current = { center: [c.lng, c.lat], zoom: instance.getZoom() };
      }
      instance?.remove();
      setMap(null);
    };
  }, [onReady, theme]);

  // Planned routes: real geometry when ready, a faint dashed straight line while loading.
  useEffect(() => {
    if (!map) return;
    setLines(
      map,
      ROUTES,
      legs.map((leg) =>
        leg.state.status === 'ready'
          ? { mode: leg.mode, coordinates: leg.state.route.coordinates }
          : { mode: leg.mode, ready: false, coordinates: [[leg.from.lat, leg.from.lng], [leg.to.lat, leg.to.lng]] },
      ),
    );
  }, [map, legs]);


  // Quiet the planned routes while the trip plays, so the animated route leads.
  const animating = playback.status !== 'idle';
  useEffect(() => {
    if (map) setLineSetOpacity(map, ROUTES_PREFIX, animating ? 0.3 : 1);
  }, [map, animating]);

  // Stop markers.
  useEffect(() => {
    if (!map) return;
    const live = markers.current;
    const seen = new Set<string>();
    stops.forEach((stop, i) => {
      seen.add(stop.id);
      let entry = live.get(stop.id);
      if (!entry) {
        const el = createStopElement();
        entry = { el, marker: new Marker({ element: el, anchor: 'bottom', opacityWhenCovered: 0 }).setLngLat([stop.lng, stop.lat]).addTo(map) };
        live.set(stop.id, entry);
      }
      entry.marker.setLngLat([stop.lng, stop.lat]);
      entry.el.dataset.state = stopState(i, playback);
      entry.el.dataset.kind = pinKind(i, stops.length);
      entry.el.querySelector('.stop-pin-label')!.textContent = String(i + 1);
      entry.el.querySelector('.stop-label')!.textContent = stop.name;
    });
    for (const [id, entry] of live) {
      if (seen.has(id)) continue;
      entry.marker.remove();
      live.delete(id);
    }
  }, [map, stops, playback]);

  // The "+" pin (in brand, like a destination) where a new stop is being added.
  useEffect(() => {
    if (!map) return;
    if (!pending) {
      pendingMarker.current?.remove();
      pendingMarker.current = null;
      return;
    }
    if (!pendingMarker.current) {
      const el = document.createElement('div');
      el.className = 'stop-marker';
      el.dataset.state = 'pending';
      el.dataset.kind = 'end';
      el.innerHTML = pinSvg(iconMarkup('plus', 16, 2.5).replace('<svg ', '<svg x="8" y="8" '));
      pendingMarker.current = new Marker({ element: el, anchor: 'bottom', opacityWhenCovered: 0 });
    }
    pendingMarker.current.setLngLat([pending.lng, pending.lat]).addTo(map);
  }, [map, pending]);

  return (
    // MapLibre's stylesheet makes its container `position: relative`, so position this wrapper
    // and let the map fill it.
    <div
      ref={wrapper}
      data-recording={frame ? '' : undefined}
      className={cn(
        'map-sky absolute isolate z-0',
        frame ? 'top-[calc(50%+24px)] left-1/2 overflow-hidden shadow-2xl' : 'inset-0',
        interactive && 'map-interactive',
      )}
      style={frame && { width: frame.width, height: frame.height, transform: `translate(-50%, -50%) scale(${frame.scale})` }}
    >
      <div ref={container} className="size-full" />
      {error && (
        <p role="alert" className="body-sm absolute inset-x-0 top-1/3 text-center text-muted-foreground">
          The map didn't load ({error}). Check your connection, then reload the page.
        </p>
      )}
    </div>
  );
}
