import { LruCache } from './cache.js';
import { seaRoute, type SeaOutcome } from './sea.js';
import { nearbyStations, type Station } from './stations.js';
import { bentCurve, greatCircle, haversineKm, pathLengthKm, simplify, unwrapLongitudes, type LatLng } from './geo.js';

export const TRANSPORT_MODES = ['car', 'bus', 'bike', 'walk', 'train', 'boat', 'plane'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export interface RouteResult {
  coordinates: LatLng[];
  distanceKm: number;
  /**
   * road / rail = real OSM network; sea = Eurostat shipping-lane network;
   * arc / curve = synthesized geometry; straight = road routing failed.
   */
  source: 'road' | 'rail' | 'sea' | 'arc' | 'curve' | 'straight';
  /** A warning for the traveller, in words: why the leg fell back to approximate geometry, or that it crosses water. */
  note?: string;
  /** Travel time in minutes. */
  durationMin: number;
  /** True when the time is a rough guess from typical speeds rather than a router's answer. */
  durationEstimated: boolean;
}

/** Typical door-to-door speeds (km/h), used when no router gives a travel time. */
const TYPICAL_KMH: Record<TransportMode, number> = {
  car: 60,
  bus: 45,
  bike: 16,
  walk: 4.8,
  train: 100,
  boat: 30,
  plane: 800,
};
/** Taxi, climb and descent: a short flight still takes most of an hour. */
const PLANE_OVERHEAD_MIN = 30;
/** Buses follow car roads but stop along the way. */
const BUS_FACTOR = 1.25;

function estimateMin(mode: TransportMode, km: number): number {
  return (km / TYPICAL_KMH[mode]) * 60 + (mode === 'plane' ? PLANE_OVERHEAD_MIN : 0);
}

/** FOSSGIS-hosted OSRM instances on OpenStreetMap data (car, bike and foot profiles). */
const OSRM_PROFILE: Partial<Record<TransportMode, string>> = {
  car: 'routed-car',
  bus: 'routed-car',
  bike: 'routed-bike',
  walk: 'routed-foot',
};

const OSRM_BASE = process.env.OSRM_BASE ?? 'https://routing.openstreetmap.de';
/**
 * OpenRailRouting (GraphHopper on OSM railway tracks, by Geofabrik). The public demo is
 * marked experimental; set RAIL_ROUTING_BASE to a self-hosted instance for anything serious.
 */
const RAIL_BASE = process.env.RAIL_ROUTING_BASE ?? 'https://routing.openrailrouting.org';
/** Mainline and high-speed track. `all_tracks` also takes trams and metros, which sends trains on tours through cities. */
const RAIL_PROFILE = process.env.RAIL_ROUTING_PROFILE ?? 'tgv_all';
/** Fallback when the main profile finds no connection, e.g. narrow-gauge networks such as Japan's. */
const RAIL_FALLBACK_PROFILE = 'all_tracks';
const USER_AGENT = 'travel-visualizer/0.1 (self-hosted demo)';

const cache = new LruCache<RouteResult>(1000);

/** Routing services want longitudes in [-180, 180]; stops may be unwrapped past the date line. */
const wrapLng = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

/**
 * One stretch of a land route. `ferry` is a ferry line mapped in OSM that the router took;
 * `gap` is open water the road network doesn't cross at all, drawn on shipping lanes.
 */
interface Piece {
  kind: 'land' | 'ferry' | 'gap';
  path: LatLng[];
  /** The ferry's name, e.g. "Barcelona – Alcúdia". */
  name?: string;
}

type LandPlan =
  | { ok: true; pieces: Piece[]; durationSec: number }
  /** `noRoute`: the router answered that no road connects the stops, so water is in the way; otherwise an outage. */
  | { ok: false; noRoute: boolean };

/** OSRM moved a stop farther than this to reach the road network. */
const SNAP_MOVED_KM = 5;

interface OsrmStep {
  mode: string;
  name?: string;
  geometry: { coordinates: [number, number][] };
  intersections: { classes?: string[] }[];
}

const toLatLng = ([lng, lat]: [number, number]): LatLng => [lat, lng];

async function osrmRoute(
  profile: string,
  a: LatLng,
  b: LatLng,
): Promise<
  | { ok: true; pieces: Piece[]; durationSec: number; snaps: { point: LatLng; km: number }[] }
  | { ok: false; noRoute: boolean }
> {
  const coords = `${wrapLng(a[1])},${a[0]};${wrapLng(b[1])},${b[0]}`;
  const url = `${OSRM_BASE}/${profile}/route/v1/driving/${coords}?overview=false&steps=true&geometries=geojson`;
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    code?: string;
    waypoints?: { location: [number, number]; distance: number }[];
    routes?: { duration: number; legs: { steps: OsrmStep[] }[] }[];
  };
  if (body.code === 'NoRoute') return { ok: false, noRoute: true };
  const route = res.ok && body.code === 'Ok' ? body.routes?.[0] : undefined;
  if (!route || body.waypoints?.length !== 2) return { ok: false, noRoute: false };

  // Ferries show up as steps in `ferry` mode (car, foot) or, for bikes, as steps whose
  // intersections carry the `ferry` class.
  const pieces: Piece[] = [];
  for (const step of route.legs.flatMap((l) => l.steps)) {
    const kind = step.mode === 'ferry' || step.intersections.some((i) => i.classes?.includes('ferry')) ? 'ferry' : 'land';
    const name = kind === 'ferry' ? step.name || undefined : undefined;
    const pts = step.geometry.coordinates.map(toLatLng);
    const last = pieces.at(-1);
    if (last && last.kind === kind && last.name === name) last.path.push(...pts.slice(1));
    else pieces.push({ kind, path: pts, name });
  }
  if (pieces.reduce((n, p) => n + p.path.length, 0) < 2) return { ok: false, noRoute: false };
  const snaps = body.waypoints.map((w) => ({ point: toLatLng(w.location), km: w.distance / 1000 }));
  return { ok: true, pieces, durationSec: route.duration, snaps };
}

/** Distance from a point to the nearest road of the profile, or Infinity if unknown. */
async function nearestRoadKm(profile: string, p: LatLng): Promise<number> {
  try {
    const res = await fetch(`${OSRM_BASE}/${profile}/nearest/v1/driving/${wrapLng(p[1])},${p[0]}?number=1`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json()) as { waypoints?: { distance: number }[] };
    return (body.waypoints?.[0]?.distance ?? Infinity) / 1000;
  } catch {
    return Infinity;
  }
}

/**
 * A land route split into land, ferry and open-water pieces, from clicked point to clicked point.
 *
 * When no road connects a stop, OSRM doesn't fail: it moves the stop to the nearest road that
 * does connect, which may be across the sea (New York → London snaps New York to Lisbon). A stop
 * that was moved far although a road runs right next to it is cut off by water: that hop
 * becomes a `gap`. A stop that is just far from any road (a desert) keeps a straight land link.
 */
async function landPlan(profile: string, a: LatLng, b: LatLng): Promise<LandPlan> {
  const found = await osrmRoute(profile, a, b);
  if (!found.ok) return found;
  const [sa, sb] = found.snaps;
  const cutOff = async (p: LatLng, snap: { km: number }) =>
    snap.km > SNAP_MOVED_KM && (await nearestRoadKm(profile, p)) < snap.km / 2;
  const [gapA, gapB] = await Promise.all([cutOff(a, sa), cutOff(b, sb)]);

  // Anchor the route to the exact clicked points.
  const pieces: Piece[] = [];
  for (const piece of [
    { kind: gapA ? 'gap' : 'land', path: [a, sa.point] } as Piece,
    ...found.pieces,
    { kind: gapB ? 'gap' : 'land', path: [sb.point, b] } as Piece,
  ]) {
    const last = pieces.at(-1);
    if (last?.kind === 'land' && piece.kind === 'land') last.path.push(...piece.path);
    else pieces.push(piece);
  }
  return { ok: true, pieces, durationSec: found.durationSec };
}

/** Open water between two points, along shipping lanes when the network covers it. */
async function waterPath(a: LatLng, b: LatLng): Promise<LatLng[]> {
  const sea = await seaRoute(a, b).catch(() => null);
  return sea?.ok ? sea.path : bentCurve(a, b, 0.12);
}

/** The traveller-facing warning for a route that crosses water, if it does. */
function waterNote(pieces: Piece[], network: 'road' | 'railway'): string | undefined {
  const notes: string[] = [];
  if (pieces.some((p) => p.kind === 'gap')) {
    notes.push(`No ${network} crosses the water to one of these stops, so part of this leg goes by sea.`);
  }
  const ferries = pieces.filter((p) => p.kind === 'ferry');
  if (ferries.length) {
    const names = [...new Set(ferries.map((p) => p.name).filter(Boolean))];
    notes.push(`This leg crosses the water by ferry${names.length ? ` (${names.join(', ')})` : ''}.`);
  }
  return notes.length ? notes.join(' ') : undefined;
}

const NO_LAND_NOTE = (network: 'road' | 'railway') =>
  `No ${network} connects these stops across the water, so this leg goes by sea.`;

type RailOutcome =
  | { ok: true; path: LatLng[]; timeMs?: number }
  /** `final` failures are answers about the rail network and are worth caching; others are outages. */
  | { ok: false; note: string; final: boolean; offTrack?: number[] };

const RAIL_OUTAGE_NOTE = 'Rail routing is unavailable right now, so this leg is drawn as a curve. Retry later.';

/** One request to the rail router. `offTrack` lists the points it couldn't snap to a track. */
async function railRequest(a: LatLng, b: LatLng, profile = RAIL_PROFILE): Promise<RailOutcome> {
  const params = new URLSearchParams({ profile, points_encoded: 'false', instructions: 'false' });
  params.append('point', `${a[0]},${wrapLng(a[1])}`);
  params.append('point', `${b[0]},${wrapLng(b[1])}`);

  const res = await fetch(`${RAIL_BASE}/route?${params}`, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as {
    message?: string;
    hints?: { details?: string; point_index?: number }[];
    paths?: { time?: number; points: { coordinates: [number, number][] } }[];
  };

  const line = body.paths?.[0]?.points.coordinates;
  if (res.ok && line && line.length >= 2) {
    return { ok: true, path: line.map(([lng, lat]) => [lat, lng] as LatLng), timeMs: body.paths?.[0]?.time };
  }

  const offTrack = (body.hints ?? [])
    .filter((h) => /PointNotFound/.test(h.details ?? ''))
    .map((h) => h.point_index ?? -1)
    .filter((i) => i >= 0);
  if (offTrack.length) {
    return {
      ok: false,
      final: true,
      offTrack,
      note: 'No railway station was found near one of these stops, so this leg is drawn as a curve.',
    };
  }
  if (/ConnectionNotFound/.test(JSON.stringify(body.hints ?? '')) || /not found/i.test(body.message ?? '')) {
    return { ok: false, final: true, note: 'No rail connection was found between these stops, so this leg is drawn as a curve.' };
  }
  return { ok: false, final: false, note: RAIL_OUTAGE_NOTE };
}

/**
 * Route along OSM railway tracks. Stops are usually placed on city centres, which can be too
 * far from the tracks for the router to snap to, or snap to an isolated siding or metro line.
 * Then the stops are moved to nearby mainline stations (nearest first) and the request retried.
 * The returned path still starts and ends at the clicked points.
 */
async function railRoute(a: LatLng, b: LatLng, log?: { warn: (obj: unknown, msg: string) => void }): Promise<RailOutcome> {
  const ends: [LatLng, LatLng] = [a, b];
  let outcome = await railRequest(a, b);
  /** Every off-track stop now sits on a mainline station. */
  let onStations = false;

  if (!outcome.ok && outcome.final) {
    // Off-track stops move; with no connection at all, either end may be on a dead-end piece, so both move.
    const move = outcome.offTrack?.length ? outcome.offTrack : [0, 1];
    let candidates: Station[][];
    try {
      candidates = await Promise.all(move.map((i) => nearbyStations(ends[i])));
    } catch (err) {
      log?.warn({ err }, 'Station lookup failed');
      return { ok: false, final: false, note: RAIL_OUTAGE_NOTE };
    }
    const tries = Math.min(...candidates.map((c) => c.length));
    // If nothing connects, the any-track fallback below starts from the nearest stations.
    if (tries > 0) {
      move.forEach((i, j) => (ends[i] = candidates[j][0].point));
      onStations = true;
    }
    for (let k = 0; k < tries; k++) {
      const moved: [LatLng, LatLng] = [a, b];
      move.forEach((i, j) => (moved[i] = candidates[j][k].point));
      const retry = await railRequest(moved[0], moved[1]);
      if (retry.ok || !retry.final) {
        outcome = retry;
        [ends[0], ends[1]] = moved;
        break;
      }
    }
  }

  // Tracks exist at both ends but don't connect on mainline track: try any track, e.g. for
  // narrow-gauge networks, or lines the mainline profile leaves out (London → Holyhead).
  // Off-track stops qualify once they've moved to a station, so they can't snap to a tram.
  if (!outcome.ok && outcome.final && (!outcome.offTrack?.length || onStations)) {
    const fallback = await railRequest(ends[0], ends[1], RAIL_FALLBACK_PROFILE);
    if (fallback.ok) outcome = fallback;
  }

  if (!outcome.ok) return outcome;
  // Anchor the path to the exact clicked points (via the station, if one was used).
  const path: LatLng[] = [a];
  if (ends[0] !== a) path.push(ends[0]);
  path.push(...outcome.path);
  if (ends[1] !== b) path.push(ends[1]);
  path.push(b);
  return { ok: true, path, timeMs: outcome.timeMs };
}

type Built = Omit<RouteResult, 'durationMin' | 'durationEstimated'> & Partial<RouteResult>;

/**
 * A train leg the rail router couldn't connect, retried as rail + water + rail when water is
 * what's in the way. The car route tells where the water is: its ferries and stops it had to
 * move across the sea. Each land stretch in between is routed on rail again (a curve where
 * that fails), so London → Dublin runs by rail to Holyhead, crosses on the ferry, then on to
 * Dublin. Returns null when the stops are connected by land, so the usual curve stands.
 */
async function trainAcrossWater(
  from: LatLng,
  to: LatLng,
  log?: { warn: (obj: unknown, msg: string) => void },
): Promise<{ result: Built; cacheable: boolean } | null> {
  const plan = await landPlan(OSRM_PROFILE.car!, from, to);
  if (!plan.ok) {
    if (!plan.noRoute) return null;
    const sea = await seaRoute(from, to).catch(() => null);
    if (!sea?.ok) return null;
    const km = pathLengthKm(sea.path);
    return {
      result: { coordinates: sea.path, distanceKm: km, source: 'sea', note: NO_LAND_NOTE('railway'), durationMin: estimateMin('boat', km) },
      cacheable: true,
    };
  }
  const water = plan.pieces.filter((p) => p.kind !== 'land');
  if (!water.length) return null;

  const path: LatLng[] = [];
  let minutes = 0;
  let railKm = 0;
  let curved = false;
  let cacheable = true;

  const railStretch = async (p: LatLng, q: LatLng) => {
    if (haversineKm(p, q) < 2) {
      path.push(p, q);
      minutes += estimateMin('train', haversineKm(p, q));
      return;
    }
    let outcome: RailOutcome;
    try {
      outcome = await railRoute(p, q, log);
    } catch (err) {
      log?.warn({ err }, 'Rail routing request failed, falling back to a curve');
      outcome = { ok: false, final: false, note: RAIL_OUTAGE_NOTE };
    }
    if (outcome.ok) {
      const km = pathLengthKm(outcome.path);
      path.push(...outcome.path);
      railKm += km;
      minutes += outcome.timeMs ? outcome.timeMs / 60_000 : estimateMin('train', km);
    } else {
      const curve = bentCurve(p, q, 0.08);
      path.push(...curve);
      minutes += estimateMin('train', pathLengthKm(curve));
      curved = true;
      if (!outcome.final) cacheable = false;
    }
  };

  let cursor = from;
  for (const piece of water) {
    const start = piece.path[0];
    const end = piece.path[piece.path.length - 1];
    await railStretch(cursor, start);
    const crossing = piece.kind === 'gap' ? await waterPath(start, end) : piece.path;
    path.push(...crossing);
    minutes += estimateMin('boat', pathLengthKm(crossing));
    cursor = end;
  }
  await railStretch(cursor, to);

  const note = [waterNote(plan.pieces, 'railway'), curved ? 'Where no rail connection was found, it is drawn as a curve.' : '']
    .filter(Boolean)
    .join(' ');
  const coordinates = simplify(unwrapLongitudes(path), roadTolerance(from, to));
  return {
    result: {
      coordinates,
      distanceKm: pathLengthKm(coordinates),
      source: railKm > 0 ? 'rail' : 'sea',
      note,
      durationMin: minutes,
      durationEstimated: true,
    },
    cacheable,
  };
}

/**
 * ~1 m, whatever the leg's length. A tolerance that grows with the span looked fine
 * framed on the whole leg but cut corners off the road once you zoomed in.
 */
function roadTolerance(_a: LatLng, _b: LatLng): number {
  return 0.00001;
}

export async function computeRoute(
  from: LatLng,
  to: LatLng,
  mode: TransportMode,
  log?: { warn: (obj: unknown, msg: string) => void },
): Promise<RouteResult> {
  const key = `${mode}:${from.join(',')}:${to.join(',')}`;
  const hit = cache.get(key);
  if (hit) return hit;

  let result: Built;
  let cacheable = true;
  const profile = OSRM_PROFILE[mode];

  if (profile) {
    let plan: LandPlan = { ok: false, noRoute: false };
    try {
      plan = await landPlan(profile, from, to);
    } catch (err) {
      log?.warn({ err, mode }, 'OSRM request failed, falling back to a straight line');
    }
    const sea = !plan.ok && plan.noRoute ? await seaRoute(from, to).catch(() => null) : null;
    if (plan.ok) {
      // Water the road network doesn't cross is drawn on shipping lanes.
      const path: LatLng[] = [];
      let seaKm = 0;
      for (const piece of plan.pieces) {
        if (piece.kind !== 'gap') {
          path.push(...piece.path);
          continue;
        }
        const crossing = await waterPath(piece.path[0], piece.path[piece.path.length - 1]);
        path.push(...crossing);
        seaKm += pathLengthKm(crossing);
      }
      result = {
        coordinates: simplify(unwrapLongitudes(path), roadTolerance(from, to)),
        distanceKm: pathLengthKm(path),
        source: 'road',
        // OSRM's car times are real for cars; a bus gets them stretched, so it's a guess,
        // and so is any sea crossing OSRM didn't route.
        durationMin: (plan.durationSec / 60) * (mode === 'bus' ? BUS_FACTOR : 1) + estimateMin('boat', seaKm),
        durationEstimated: mode === 'bus' || seaKm > 0,
        note: waterNote(plan.pieces, 'road'),
      };
    } else if (sea?.ok) {
      // The router says no road connects the stops at all: they're across the water.
      const km = pathLengthKm(sea.path);
      result = { coordinates: sea.path, distanceKm: km, source: 'sea', note: NO_LAND_NOTE('road'), durationMin: estimateMin('boat', km) };
    } else {
      result = {
        coordinates: unwrapLongitudes([from, to]),
        distanceKm: haversineKm(from, to),
        source: 'straight',
        note: 'No road route was found between these stops, so this leg is drawn as a straight line.',
      };
    }
  } else if (mode === 'train') {
    let outcome: RailOutcome;
    try {
      outcome = await railRoute(from, to, log);
    } catch (err) {
      log?.warn({ err }, 'Rail routing request failed, falling back to a curve');
      outcome = { ok: false, final: false, note: RAIL_OUTAGE_NOTE };
    }
    if (outcome.ok) {
      result = {
        coordinates: unwrapLongitudes(simplify(outcome.path, roadTolerance(from, to))),
        distanceKm: pathLengthKm(outcome.path),
        source: 'rail',
        // Time on the track, without timetables, stops or changes: always an estimate.
        durationMin: outcome.timeMs ? outcome.timeMs / 60_000 : undefined,
        durationEstimated: true,
      };
    } else {
      // A definitive "no connection" may mean water is in the way: go rail + ferry/sea + rail.
      let water: Awaited<ReturnType<typeof trainAcrossWater>> = null;
      if (outcome.final) {
        try {
          water = await trainAcrossWater(from, to, log);
        } catch (err) {
          log?.warn({ err }, 'Water check for a train leg failed');
        }
      }
      if (water) {
        result = water.result;
        cacheable = water.cacheable;
      } else {
        const path = bentCurve(from, to, 0.08);
        result = { coordinates: path, distanceKm: pathLengthKm(path), source: 'curve', note: outcome.note };
        cacheable = outcome.final;
      }
    }
  } else if (mode === 'plane') {
    const path = greatCircle(from, to);
    result = { coordinates: path, distanceKm: haversineKm(from, to), source: 'arc' };
  } else {
    // boat: shortest path on the shipping-lane network, computed locally
    let outcome: SeaOutcome;
    try {
      outcome = await seaRoute(from, to);
    } catch (err) {
      log?.warn({ err }, 'Sea routing failed, falling back to a curve');
      outcome = { ok: false, note: 'Sea routing failed for this leg, so it is drawn as a curve.' };
      cacheable = false;
    }
    if (outcome.ok) {
      result = { coordinates: outcome.path, distanceKm: pathLengthKm(outcome.path), source: 'sea', note: outcome.note };
    } else {
      // A crossing shorter than the network's resolution is just drawn as a gentle curve, no note needed.
      const path = bentCurve(from, to, outcome.short ? 0.12 : 0.18);
      result = { coordinates: path, distanceKm: pathLengthKm(path), source: 'curve', note: outcome.note };
    }
  }

  const final: RouteResult = {
    ...result,
    durationMin: Math.round(result.durationMin ?? estimateMin(mode, result.distanceKm)),
    durationEstimated: result.durationEstimated ?? true,
  };
  // Don't cache outages: the routing service may just have been briefly unavailable.
  if (cacheable && final.source !== 'straight') cache.set(key, final);
  return final;
}
