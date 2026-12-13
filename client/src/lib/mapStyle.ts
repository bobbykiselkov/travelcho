import type { ExpressionSpecification, LayerSpecification, Map as MlMap, StyleSpecification } from 'maplibre-gl';
import { token } from './transport';

/** OpenFreeMap: free vector tiles built from OpenStreetMap data, no API key. */
const BASE_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';

/** Elevation tiles (Mapzen Terrarium encoding on AWS Open Data), free and keyless. */
const DEM_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/** Raster-DEM source shared by the hill shading and the 3D terrain used during playback. */
export const TERRAIN_SOURCE = 'terrain-dem';

/**
 * Whether this device can afford 3D terrain during playback. Hill shading is cheap and
 * always on; the terrain mesh costs an extra render pass, so it is skipped on low-memory
 * or low-core devices and when the user asks to save data.
 */
export function canAffordTerrain(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return false;
  if (nav.deviceMemory !== undefined && nav.deviceMemory < 4) return false;
  return (nav.hardwareConcurrency ?? 4) >= 4;
}

/** Mix two #rrggbb colours: `t` = 0 gives `a`, 1 gives `b`. */
function mix(a: string, b: string, t: number): string {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [x, y] = [rgb(a), rgb(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** A token as #rrggbb (drops any alpha), with a fallback if the stylesheet isn't there. */
const solid = (name: string, fallback: string) => {
  const v = token(name, fallback);
  return /^#[0-9a-f]{6}/i.test(v) ? v.slice(0, 7) : fallback;
};

/**
 * Light theme: a sunny, animated-film palette: turquoise sea, bright greens, warm sand, and
 * chunky labels with thick white outlines, like a storybook map.
 */
const STORYBOOK = {
  land: '#FBF1D3',
  park: '#CBEBB6',
  wood: '#B8E1A6',
  ice: '#FFFFFF',
  residential: '#FCE6BC',
  water: '#4FC6F2',
  waterLine: '#38B4E8',
  waterLabel: '#0B5F8E',
  building: '#F6D9A8',
  buildingEdge: '#E9C28A',
  roadCasing: '#F2A65A',
  road: '#FFFFFF',
  roadMinor: '#FFFDF7',
  rail: '#C79D74',
  boundary: '#E2669B',
  ink: '#2A1F55',
  inkSoft: '#47397E',
  slate: '#6A5B98',
  halo: '#FFFFFF',
  sky: '#9ADBFF',
  horizon: '#D6F1FF',
  hillShadow: '#B89566',
  hillHighlight: '#FFFBEA',
  hillAccent: '#D9B98A',
  haloCountry: 2.5,
  haloCity: 2.25,
  haloTown: 2,
  hillExaggeration: 0.5,
};

const palette = () => (document.documentElement.dataset.theme === 'dark' ? tokenPalette() : STORYBOOK);

/**
 * Dark theme: the Routescape `map-*` tokens: quiet land, soft water and parks, plain roads and
 * labels in `map-label`. Everything else is mixed from those.
 */
function tokenPalette(): typeof STORYBOOK {
  const land = solid('map-land', '#e9eeec');
  const water = solid('map-water', '#bfdce6');
  const park = solid('map-park', '#d3e5cf');
  const road = solid('map-road', '#ffffff');
  const label = solid('map-label', '#4a5a68');
  const ink = solid('foreground', '#0e1b2b');
  return {
    land,
    park,
    wood: mix(park, label, 0.06),
    ice: mix(land, road, 0.5),
    residential: mix(land, label, 0.04),
    water,
    waterLine: mix(water, label, 0.12),
    waterLabel: mix(label, water, 0.15),
    building: mix(land, label, 0.08),
    buildingEdge: mix(land, label, 0.16),
    roadCasing: mix(land, label, 0.18),
    road,
    roadMinor: road,
    rail: mix(land, label, 0.3),
    boundary: mix(land, label, 0.4),
    ink: mix(label, ink, 0.5),
    inkSoft: label,
    slate: label,
    halo: land,
    sky: solid('background', '#edf1f0'),
    horizon: mix(water, land, 0.5),
    hillShadow: mix(land, label, 0.45),
    hillHighlight: mix(land, road, 0.6),
    hillAccent: mix(land, label, 0.25),
    haloCountry: 1.5,
    haloCity: 1.5,
    haloTown: 1.25,
    hillExaggeration: 0.4,
  };
}

type Paint = Record<string, unknown>;
type Palette = typeof STORYBOOK;

/** Paint overrides by layer id prefix. First match wins, so specific prefixes come first. */
const overrides = (C: Palette): [prefix: string, paint: Paint][] => [
  ['background', { 'background-color': C.land }],
  ['park', { 'fill-color': C.park }],
  ['landcover_wood', { 'fill-color': C.wood }],
  ['landcover_ice', { 'fill-color': C.ice }],
  ['landcover_glacier', { 'fill-color': C.ice }],
  ['landuse_residential', { 'fill-color': C.residential }],
  ['water_name', { 'text-color': C.waterLabel, 'text-halo-color': C.halo, 'text-halo-width': 1.5, 'text-halo-blur': 0 }],
  ['waterway_line_label', { 'text-color': C.waterLabel, 'text-halo-color': C.halo }],
  ['waterway', { 'line-color': C.waterLine }],
  ['water', { 'fill-color': C.water }],
  ['building', { 'fill-color': C.building, 'fill-outline-color': C.buildingEdge }],
  ['aeroway', {}],
  ['road_area_pier', { 'fill-color': C.land }],
  ['road_pier', { 'line-color': C.land }],
  ['highway_path', { 'line-color': C.roadMinor }],
  ['highway_minor', { 'line-color': C.roadMinor }],
  ['highway-name', { 'text-color': C.slate, 'text-halo-color': C.halo }],
  ['highway-shield', {}],
  ['road_shield', {}],
  ['railway', {}],
  ['boundary', { 'line-color': C.boundary, 'line-opacity': 0.8 }],
  ['airport', { 'text-color': C.slate, 'text-halo-color': C.halo }],
  ['label_country', { 'text-color': C.inkSoft, 'text-halo-color': C.halo, 'text-halo-width': C.haloCountry, 'text-halo-blur': 0 }],
  ['label_state', { 'text-color': C.slate, 'text-halo-color': C.halo, 'text-halo-blur': 0 }],
  ['label_city', { 'text-color': C.ink, 'text-halo-color': C.halo, 'text-halo-width': C.haloCity, 'text-halo-blur': 0 }],
  ['label_town', { 'text-color': C.inkSoft, 'text-halo-color': C.halo, 'text-halo-width': C.haloTown, 'text-halo-blur': 0 }],
  ['label_village', { 'text-color': C.inkSoft, 'text-halo-color': C.halo, 'text-halo-width': 1.5, 'text-halo-blur': 0 }],
  ['label_other', { 'text-color': C.slate, 'text-halo-color': C.halo, 'text-halo-blur': 0 }],
];

function themeLayer(layer: LayerSpecification, C: Palette): LayerSpecification {
  const id = layer.id;
  const paint: Paint = { ...((layer as { paint?: Paint }).paint ?? {}) };

  // Road casings and inner lines share prefixes, so handle them by suffix.
  if (layer.type === 'line' && /casing/.test(id)) paint['line-color'] = C.roadCasing;
  else if (layer.type === 'line' && /(motorway|major).*(inner|subtle)/.test(id)) paint['line-color'] = C.road;
  else if (layer.type === 'line' && /^railway/.test(id)) paint['line-color'] = /dashline/.test(id) ? C.land : C.rail;
  else {
    const match = overrides(C).find(([prefix]) => id.startsWith(prefix));
    if (match) Object.assign(paint, match[1]);
  }
  // One script per label: English where OSM has it, otherwise the latin or local name.
  if (layer.type === 'symbol' && /^(label_|water_name)/.test(id)) {
    const layout = { ...(layer.layout ?? {}), 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']] };
    return { ...layer, layout, paint } as LayerSpecification;
  }
  return { ...layer, paint } as LayerSpecification;
}

/**
 * Fetch the OpenFreeMap Positron style and recolour it for the current theme (storybook palette in light, the map tokens in dark). Also turns on
 * the globe projection, so zoomed-out views show the trip on a sphere and flight arcs read
 * as the great circles they are.
 */
export async function loadTripStyle(): Promise<StyleSpecification> {
  const res = await fetch(BASE_STYLE_URL);
  if (!res.ok) throw new Error(`Map style failed to load (${res.status})`);
  const base = (await res.json()) as StyleSpecification;
  const C = palette();
  const themed = base.layers.map((l) => themeLayer(l, C));

  // Soft hill shading over the land cover, with the water moved above it so the sea floor
  // stays flat. DEM tiles stop at z11 and are overzoomed past it, to keep the
  // download light.
  // If the base style changes shape, fall back to shading just above the background.
  const water = themed.filter((l) => l.id === 'water');
  const rest = themed.filter((l) => l.id !== 'water');
  const above = rest.findIndex((l) => l.id === 'waterway');
  const hillshade: LayerSpecification = {
    id: 'hillshade',
    type: 'hillshade',
    source: TERRAIN_SOURCE,
    paint: {
      'hillshade-shadow-color': C.hillShadow,
      'hillshade-highlight-color': C.hillHighlight,
      'hillshade-accent-color': C.hillAccent,
      'hillshade-exaggeration': C.hillExaggeration,
    },
  };
  const shaded = above < 0 ? [themed[0], hillshade, ...themed.slice(1)] : rest.toSpliced(above, 0, hillshade, ...water);

  // Buildings rise into 3D blocks from zoom 13 (heights from OpenMapTiles' render_height), so
  // towns stand out when the 3D camera tilts over them. Seen from straight above, as when
  // planning, they look like the flat footprints underneath.
  const flat = shaded.findIndex((l) => l.id === 'building');
  const footprints = shaded[flat] as Extract<LayerSpecification, { type: 'fill' }> | undefined;
  const layers =
    flat < 0 || !footprints
      ? shaded
      : shaded.toSpliced(flat + 1, 0, {
          id: 'building-3d',
          type: 'fill-extrusion',
          source: footprints.source,
          'source-layer': 'building',
          minzoom: 13,
          paint: {
            'fill-extrusion-color': C.building,
            // Grow up out of the ground as you zoom in, rather than popping in at full height.
            'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, ['coalesce', ['get', 'render_height'], 6]],
            'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
            'fill-extrusion-opacity': 0.9,
            'fill-extrusion-vertical-gradient': true,
          },
        });

  return {
    ...base,
    sources: {
      ...base.sources,
      [TERRAIN_SOURCE]: {
        type: 'raster-dem',
        tiles: [DEM_TILES],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 11,
        attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Terrain: Mapzen, AWS</a>',
      },
    },
    layers,
    projection: { type: 'globe' },
    sky: {
      'sky-color': C.sky,
      'horizon-color': C.horizon,
      'fog-color': C.horizon,
      // Haze starts a little nearer than MapLibre's default (0.5), so distance reads as depth over 3D terrain.
      'fog-ground-blend': 0.35,
      // Atmosphere glow only while the globe is visible; fades out as you zoom in.
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 0.7, 7, 0],
    },
  };
}

/** Place labels that grow during 3D playback, and by how much. */
const BOOSTED_LABELS = /^label_(city|town|village)/;
const LABEL_BOOST = 1.3;
type TextSize = NonNullable<Extract<LayerSpecification, { type: 'symbol' }>['layout']>['text-size'];
/** Each boosted layer's own text size, kept to restore it. */
const labelSizes = new WeakMap<MlMap, Map<string, TextSize>>();

/** Scale a text size: a number, or the outputs of a zoom `interpolate` / `step` expression. */
function scaleSize(size: TextSize, k: number): TextSize {
  if (typeof size === 'number') return size * k;
  if (!Array.isArray(size) || (size[0] !== 'interpolate' && size[0] !== 'step')) return size;
  const first = size[0] === 'interpolate' ? 4 : 2; // the first output value
  return size.map((v, i) => (i >= first && (i - first) % 2 === 0 && typeof v === 'number' ? v * k : v)) as ExpressionSpecification;
}

/**
 * Make city, town and village names bigger (on) or put them back (off). Used while the 3D chase
 * camera plays, where the place names near the route are what tell you where you are.
 */
export function boostPlaceLabels(map: MlMap, on: boolean): void {
  let saved = labelSizes.get(map);
  if (!saved) labelSizes.set(map, (saved = new Map()));
  for (const { id, type } of map.getStyle()?.layers ?? []) {
    if (type !== 'symbol' || !BOOSTED_LABELS.test(id)) continue;
    if (on) {
      if (saved.has(id)) continue;
      const size = map.getLayoutProperty(id, 'text-size') as TextSize;
      saved.set(id, size);
      map.setLayoutProperty(id, 'text-size', scaleSize(size, LABEL_BOOST));
    } else if (saved.has(id)) {
      map.setLayoutProperty(id, 'text-size', saved.get(id));
      saved.delete(id);
    }
  }
}
