import { NoRouteError, SnapFailedError, seaRoute as searoute, type MarnetNetwork } from 'searoute-ts';
import { greatCircle, haversineKm, unwrapLongitudes, type LatLng } from './geo.js';

/** Stops farther than this from any shipping lane are treated as inland: no sea route. */
const MAX_SNAP_KM = 200;
/** Beyond this, the straight hop from the stop to the nearest lane is long enough to mention. */
const INLAND_NOTE_KM = 40;
/** Long open-water lane segments are redrawn along the great circle in steps of about this length. */
const DENSIFY_KM = 50;

export type SeaOutcome =
  | { ok: true; path: LatLng[]; note?: string }
  /** `short`: both stops snap to the same lane vertex, so the crossing is shorter than the network's resolution. */
  | { ok: false; note?: string; short?: boolean };

let network: Promise<MarnetNetwork> | null = null;

/**
 * Eurostat's `marnet_plus_20km` maritime network (~3.6 MB of GeoJSON), about three times
 * finer than searoute-ts's bundled default, so stops snap to lanes near the coast. Loaded
 * on the first boat leg so the server starts quickly; searoute-ts caches the graph after that.
 */
function loadNetwork(): Promise<MarnetNetwork> {
  network ??= import('searoute-ts/marnet-20km').then((m) => m.DEFAULT_MARNET);
  return network;
}

const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

/** Redraw long segments along the great circle, which is how ships cross open water. */
function densify(path: LatLng[]): LatLng[] {
  const out: LatLng[] = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const km = haversineKm(path[i - 1], path[i]);
    if (km > DENSIFY_KM) out.push(...greatCircle(path[i - 1], path[i], Math.ceil(km / DENSIFY_KM)).slice(1));
    else out.push(path[i]);
  }
  return out;
}

/**
 * Shortest route along the shipping-lane network. The path starts and ends at the
 * clicked stops, joined straight to the nearest lane vertex.
 */
export async function seaRoute(a: LatLng, b: LatLng): Promise<SeaOutcome> {
  const network = await loadNetwork();
  try {
    const route = searoute([wrapLng(a[1]), a[0]], [wrapLng(b[1]), b[0]], {
      units: 'kilometers',
      network,
      maxSnapDistanceKm: MAX_SNAP_KM,
    });
    const lane = route.geometry.coordinates.map(([lng, lat]) => [lat, lng] as LatLng);
    const path = unwrapLongitudes(densify(unwrapLongitudes([a, ...lane, b])));
    const { originSnapKm, destinationSnapKm } = route.properties;
    const note =
      Math.max(originSnapKm, destinationSnapKm) > INLAND_NOTE_KM
        ? 'One of these stops is away from the sea, so this leg runs straight from it to the nearest shipping lane.'
        : undefined;
    return { ok: true, path, note };
  } catch (err) {
    if (err instanceof SnapFailedError) {
      return { ok: false, note: 'One of these stops is too far from the sea for a boat route, so this leg is drawn as a curve.' };
    }
    if (err instanceof NoRouteError && /same network vertex/.test(err.message)) return { ok: false, short: true };
    if (err instanceof NoRouteError) {
      return { ok: false, note: 'No sea route was found between these stops, so this leg is drawn as a curve.' };
    }
    throw err;
  }
}
