import type { FeatureCollection, LineString } from 'geojson';
import type { ExpressionSpecification, GeoJSONSource, Map as MlMap } from 'maplibre-gl';
import { modeColor, token } from './transport';
import type { LatLng, TransportMode } from './types';

/**
 * How each mode's line is drawn (Routescape "Map and routes"). Dash arrays are in units of the
 * layer's own line width and can't be data-driven, so each style gets its own layer.
 */
type Style = 'solid' | 'walk' | 'bike' | 'boat' | 'plane' | 'pending';

const STYLE: Record<Style, { dash?: number[]; cap: 'round' | 'butt'; scale: number }> = {
  solid: { cap: 'round', scale: 1 }, // car, bus, and the base of train
  walk: { dash: [0.01, 2.1], cap: 'round', scale: 0.72 },
  bike: { dash: [0.8, 2, 0.01, 2], cap: 'round', scale: 1 },
  boat: { dash: [0.01, 1.9], cap: 'round', scale: 1 },
  plane: { dash: [5.5, 3.6], cap: 'butt', scale: 0.55 },
  pending: { dash: [1, 2], cap: 'round', scale: 0.72 },
};
const STYLES = Object.keys(STYLE) as Style[];

const styleFor = (mode: TransportMode): Style =>
  mode === 'walk' || mode === 'bike' || mode === 'boat' || mode === 'plane' ? mode : 'solid';

/** The train's light centre line: 36% of the line width, dashed [0.7, 1.6] in units of the full width. */
const RAIL_SCALE = 0.36;
const RAIL_DASH = [0.7 / RAIL_SCALE, 1.6 / RAIL_SCALE];

/** Base opacity per layer kind; `setLineSetOpacity` multiplies these. */
const BASE_OPACITY = { halo: 0.22, casing: 0.92, pending: 0.45, line: 1 };

export interface RouteLine {
  mode: TransportMode;
  coordinates: LatLng[];
  /** False while the route is still being fetched: drawn as a faint dotted placeholder. */
  ready?: boolean;
  /** The selected route: drawn with a halo in its mode colour. */
  halo?: boolean;
}

export function routeFeatures(lines: RouteLine[]): FeatureCollection<LineString> {
  return {
    type: 'FeatureCollection',
    features: lines
      .filter((l) => l.coordinates.length >= 2)
      .map((l) => {
        const style: Style = l.ready === false ? 'pending' : styleFor(l.mode);
        return {
          type: 'Feature',
          properties: { color: modeColor(l.mode), style, scale: STYLE[style].scale, train: l.mode === 'train' && l.ready !== false, halo: !!l.halo },
          geometry: { type: 'LineString', coordinates: l.coordinates.map(([lat, lng]) => [lng, lat]) },
        };
      }),
  };
}

/**
 * Line width by zoom: 3px at zoom 6 easing to 7px at zoom 15 (about 5px at city zoom),
 * times `factor`, plus `extra` px. `factor` may be a per-feature expression.
 */
function width(factor: number | ExpressionSpecification = 1, extra = 0): ExpressionSpecification {
  const at = (px: number): ExpressionSpecification | number =>
    typeof factor === 'number' ? px * factor + extra : ['+', ['*', px, factor], extra];
  return ['interpolate', ['exponential', 1.2], ['zoom'], 6, at(3), 15, at(7)] as ExpressionSpecification;
}

const SCALE: ExpressionSpecification = ['get', 'scale'];

/** Layer ids for a line set, bottom to top: halo, casing, one per line style, then the rail centre line. */
const layerIds = (prefix: string) => [`${prefix}-halo`, `${prefix}-casing`, ...STYLES.map((s) => `${prefix}-${s}`), `${prefix}-rail`];

const opacityFor = (id: string) =>
  id.endsWith('-halo') ? BASE_OPACITY.halo : id.endsWith('-casing') ? BASE_OPACITY.casing : id.endsWith('-pending') ? BASE_OPACITY.pending : BASE_OPACITY.line;

/**
 * Adds a GeoJSON source and the layers that draw it: an optional halo for the selected route,
 * a casing in `background` 4px wider than the line, the line in its mode colour and style,
 * and the train's dashed centre line.
 */
export function addLineSet(map: MlMap, sourceId: string, prefix: string): void {
  if (map.getSource(sourceId)) return;
  map.addSource(sourceId, { type: 'geojson', data: routeFeatures([]) });

  map.addLayer({
    id: `${prefix}-halo`,
    type: 'line',
    source: sourceId,
    filter: ['==', ['get', 'halo'], true],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': width(3.4), 'line-opacity': BASE_OPACITY.halo },
  });

  map.addLayer({
    id: `${prefix}-casing`,
    type: 'line',
    source: sourceId,
    filter: ['!=', ['get', 'style'], 'pending'],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': token('background', '#edf1f0'), 'line-width': width(SCALE, 4), 'line-opacity': BASE_OPACITY.casing },
  });

  for (const style of STYLES) {
    const { dash, cap, scale } = STYLE[style];
    map.addLayer({
      id: `${prefix}-${style}`,
      type: 'line',
      source: sourceId,
      filter: ['==', ['get', 'style'], style],
      layout: { 'line-cap': cap, 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        'line-width': width(scale),
        'line-opacity': opacityFor(`-${style}`),
        ...(dash ? { 'line-dasharray': dash } : {}),
      },
    });
  }

  map.addLayer({
    id: `${prefix}-rail`,
    type: 'line',
    source: sourceId,
    filter: ['==', ['get', 'train'], true],
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: { 'line-color': token('mode-foreground', '#ffffff'), 'line-width': width(RAIL_SCALE), 'line-dasharray': RAIL_DASH },
  });
}

export function setLines(map: MlMap, sourceId: string, lines: RouteLine[]): void {
  (map.getSource(sourceId) as GeoJSONSource | undefined)?.setData(routeFeatures(lines));
}

/** Fade a whole line set (used to quiet the planned routes while the trip plays). */
export function setLineSetOpacity(map: MlMap, prefix: string, opacity: number): void {
  for (const id of layerIds(prefix)) {
    if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', opacityFor(id) * opacity);
  }
}

export function removeLineSet(map: MlMap, sourceId: string, prefix: string): void {
  for (const id of layerIds(prefix)) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource(sourceId)) map.removeSource(sourceId);
}
