import { LruCache } from './cache.js';
import { NOMINATIM_BASE, throttled } from './geocode.js';
import { haversineKm, type LatLng } from './geo.js';

/**
 * Mainline railway stations near a point, nearest first, from OpenStreetMap via Nominatim.
 * Used when a stop (usually a city centre) is too far from mainline track for the rail router to snap to.
 */
const USER_AGENT = 'travel-visualizer/0.1 (self-hosted demo)';
/** Half-size of the search box, in degrees of latitude (~25 km). */
const SEARCH_DEG = 0.22;
/** Metro, tram and funicular stops: the rail router's mainline profile can't start there. */
const NOT_MAINLINE = new Set(['subway', 'light_rail', 'monorail', 'funicular', 'tram', 'miniature']);

export interface Station {
  name: string | null;
  point: LatLng;
}

/** How many candidates to return: some stations sit on track the rail router can't start from. */
const MAX_CANDIDATES = 3;

// Rounded to ~100 m so nearby clicks share a lookup.
const cache = new LruCache<Station[]>(2000);

interface NominatimPlace {
  lat: string;
  lon: string;
  name?: string;
  type?: string;
  extratags?: Record<string, string> | null;
}

export async function nearbyStations(at: LatLng): Promise<Station[]> {
  const key = `${at[0].toFixed(3)},${at[1].toFixed(3)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const [lat, lng] = at;
  const dLng = SEARCH_DEG / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const params = new URLSearchParams({
    q: 'railway station',
    format: 'jsonv2',
    viewbox: [lng - dLng, lat + SEARCH_DEG, lng + dLng, lat - SEARCH_DEG].join(','),
    bounded: '1',
    limit: '50',
    extratags: '1',
  });
  const res = await throttled(() =>
    fetch(`${NOMINATIM_BASE}/search?${params}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    }),
  );
  if (!res.ok) throw new Error(`Station search responded ${res.status}`);
  const places = (await res.json()) as NominatimPlace[];

  const ranked: { station: Station; score: number }[] = [];
  for (const p of places) {
    const tags = p.extratags ?? {};
    if (p.type !== 'station' && p.type !== 'halt') continue;
    if (NOT_MAINLINE.has(tags.station ?? '') || tags.subway === 'yes') continue;
    const point: LatLng = [Number(p.lat), Number(p.lon)];
    // Prefer stations explicitly tagged for trains; distance decides the rest.
    ranked.push({ station: { name: p.name ?? null, point }, score: haversineKm(at, point) * (tags.train === 'yes' ? 1 : 1.5) });
  }
  const best = ranked.sort((x, y) => x.score - y.score).slice(0, MAX_CANDIDATES).map((r) => r.station);
  cache.set(key, best);
  return best;
}
