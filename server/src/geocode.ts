import { LruCache } from './cache.js';

export const NOMINATIM_BASE = process.env.NOMINATIM_BASE ?? 'https://nominatim.openstreetmap.org';
const USER_AGENT = 'travel-visualizer/0.1 (self-hosted demo)';

const cache = new LruCache<string>(2000);

// Nominatim's usage policy allows at most 1 request per second, so serialize calls.
let queue: Promise<unknown> = Promise.resolve();
let lastCall = 0;
export function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastCall + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    return fn();
  });
  queue = run.catch(() => undefined);
  return run;
}

interface NominatimReverse {
  name?: string;
  display_name?: string;
  address?: Record<string, string>;
}

function pickName(body: NominatimReverse): string | null {
  const a = body.address ?? {};
  const place =
    a.city ?? a.town ?? a.village ?? a.hamlet ?? a.municipality ?? a.suburb ?? a.county ?? body.name;
  const region = a.country ?? a.state;
  if (place && region && place !== region) return `${place}, ${region}`;
  return place ?? region ?? body.display_name?.split(',').slice(0, 2).join(',').trim() ?? null;
}

export async function reverseGeocode(lat: number, lng: number): Promise<string | null> {
  // ~1 km precision is plenty for a place name and improves cache hits.
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const url = `${NOMINATIM_BASE}/reverse?format=jsonv2&zoom=10&accept-language=en&lat=${lat}&lon=${lng}`;
  const res = await throttled(() =>
    fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) }),
  );
  if (!res.ok) return null;
  const name = pickName((await res.json()) as NominatimReverse);
  if (name) cache.set(key, name);
  return name;
}

/**
 * Forward search for the place-search box. Photon (komoot, on OSM data) is built for
 * search-as-you-type; Nominatim's usage policy forbids autocomplete, so it isn't used here.
 * When Photon is down or slow, search falls back to Open-Meteo's geocoder (GeoNames: towns and
 * cities only, no streets or landmarks), and leaves Photon alone for a minute.
 */
export const PHOTON_BASE = process.env.PHOTON_BASE ?? 'https://photon.komoot.io';
/** Fallback search: Open-Meteo geocoding, free and keyless. */
export const OPEN_METEO_GEOCODE_BASE = process.env.OPEN_METEO_GEOCODE_BASE ?? 'https://geocoding-api.open-meteo.com';

/** Search is typed live: a provider that hasn't answered by then is treated as down. */
const SEARCH_TIMEOUT_MS = 3_000;
/** After Photon fails, use the fallback straight away for this long before trying Photon again. */
const PHOTON_RETRY_MS = 60_000;

export interface PlaceResult {
  name: string;
  /** Region and country, to tell same-named places apart. */
  detail: string;
  lat: number;
  lng: number;
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
    osm_value?: string;
  };
}

interface OpenMeteoPlace {
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string;
  country?: string;
}

const searchCache = new LruCache<PlaceResult[]>(1000);
/** Until when Photon is skipped after a failure (epoch ms). */
let photonDownUntil = 0;

/** Results with the same name and detail shown once, in order. */
function dedupe(results: PlaceResult[]): PlaceResult[] {
  const seen = new Set<string>();
  return results.filter((r) => {
    const key = `${r.name}|${r.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Region and country, leaving out anything that repeats the name or an earlier part. */
const detailOf = (name: string, parts: (string | undefined)[]) =>
  parts.filter((x, i, all): x is string => !!x && x !== name && all.indexOf(x) === i).join(', ');

async function photonSearch(q: string, near?: { lat: number; lng: number }): Promise<PlaceResult[]> {
  const params = new URLSearchParams({ q, limit: '6', lang: 'en' });
  if (near) {
    params.set('lat', String(near.lat));
    params.set('lon', String(near.lng));
    // Low zoom: prefer nearby results only gently, so "Paris" still finds Paris from Tokyo.
    params.set('zoom', '4');
  }
  const res = await fetch(`${PHOTON_BASE}/api/?${params}`, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Photon responded ${res.status}`);
  const body = (await res.json()) as { features?: PhotonFeature[] };
  const results: PlaceResult[] = [];
  for (const f of body.features ?? []) {
    const p = f.properties;
    const name = p.name ?? p.city;
    if (!name) continue;
    const [lng, lat] = f.geometry.coordinates;
    results.push({ name, detail: detailOf(name, [p.city !== name ? p.city : undefined, p.state, p.country]), lat, lng });
  }
  return dedupe(results);
}

async function openMeteoSearch(q: string): Promise<PlaceResult[]> {
  const params = new URLSearchParams({ name: q, count: '6', language: 'en', format: 'json' });
  const res = await fetch(`${OPEN_METEO_GEOCODE_BASE}/v1/search?${params}`, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Open-Meteo geocoding responded ${res.status}`);
  const body = (await res.json()) as { results?: OpenMeteoPlace[] };
  return dedupe(
    (body.results ?? []).map((r) => ({ name: r.name, detail: detailOf(r.name, [r.admin1, r.country]), lat: r.latitude, lng: r.longitude })),
  );
}

export async function searchPlaces(q: string, near?: { lat: number; lng: number }): Promise<PlaceResult[]> {
  // Bias towards ~100 km around the last stop: same query nearby shares results.
  const bias = near ? `${near.lat.toFixed(0)},${near.lng.toFixed(0)}` : '';
  const key = `${q.toLowerCase()}|${bias}`;
  const hit = searchCache.get(key);
  if (hit) return hit;

  if (Date.now() >= photonDownUntil) {
    try {
      const results = await photonSearch(q, near);
      searchCache.set(key, results);
      return results;
    } catch (err) {
      photonDownUntil = Date.now() + PHOTON_RETRY_MS;
      console.warn(`Photon search failed, using the fallback for ${PHOTON_RETRY_MS / 1000}s:`, (err as Error).message);
    }
  }
  // Fallback results aren't cached, so Photon's own answer is used again once it is back.
  return openMeteoSearch(q);
}
