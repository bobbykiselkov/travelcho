import type { LatLng, PlaceResult, RouteResult, TransportMode } from './types';

export async function fetchRoute(from: LatLng, to: LatLng, mode: TransportMode): Promise<RouteResult> {
  const res = await fetch('/api/route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, mode }),
  });
  if (!res.ok) throw new Error(`Routing failed (${res.status})`);
  return res.json();
}

export async function reverseGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<string | null> {
  const res = await fetch(`/api/geocode/reverse?lat=${lat}&lng=${lng}`, { signal });
  if (!res.ok) return null;
  const body = (await res.json()) as { name: string | null };
  return body.name;
}

export async function searchPlaces(q: string, near: { lat: number; lng: number } | undefined, signal?: AbortSignal): Promise<PlaceResult[]> {
  const params = new URLSearchParams({ q });
  if (near) {
    params.set('lat', near.lat.toFixed(3));
    params.set('lng', near.lng.toFixed(3));
  }
  const res = await fetch(`/api/geocode/search?${params}`, { signal });
  if (!res.ok) throw new Error(`Search failed (${res.status})`);
  return ((await res.json()) as { results: PlaceResult[] }).results;
}
