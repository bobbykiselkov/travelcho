export type LatLng = [lat: number, lng: number];

const R_KM = 6371;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLengthKm(path: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += haversineKm(path[i - 1], path[i]);
  return total;
}

/**
 * Leaflet draws straight segments in screen space, so a jump from lng 179 to -179
 * would cross the whole map. Keep consecutive longitudes within 180° of each other.
 */
export function unwrapLongitudes(path: LatLng[]): LatLng[] {
  const out: LatLng[] = [];
  let prev: number | null = null;
  for (const [lat, lng] of path) {
    let l = lng;
    if (prev !== null) {
      while (l - prev > 180) l -= 360;
      while (l - prev < -180) l += 360;
    }
    out.push([lat, l]);
    prev = l;
  }
  return out;
}

/** Points along the great circle between a and b (what planes roughly fly). */
export function greatCircle(a: LatLng, b: LatLng, segments = 96): LatLng[] {
  const [lat1, lng1] = [toRad(a[0]), toRad(a[1])];
  const [lat2, lng2] = [toRad(b[0]), toRad(b[1])];
  const d = haversineKm(a, b) / R_KM;
  if (d < 1e-9) return [a, b];

  const pts: LatLng[] = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const A = Math.sin((1 - f) * d) / Math.sin(d);
    const B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(lat1) * Math.cos(lng1) + B * Math.cos(lat2) * Math.cos(lng2);
    const y = A * Math.cos(lat1) * Math.sin(lng1) + B * Math.cos(lat2) * Math.sin(lng2);
    const z = A * Math.sin(lat1) + B * Math.sin(lat2);
    pts.push([toDeg(Math.atan2(z, Math.hypot(x, y))), toDeg(Math.atan2(y, x))]);
  }
  return unwrapLongitudes(pts);
}

/**
 * A gentle quadratic curve between a and b, bulging sideways by `bend` × distance.
 * Used for modes without a public routing graph (train, boat) so they read as
 * "travelled" rather than a ruler line.
 */
export function bentCurve(a: LatLng, b: LatLng, bend: number, segments = 64): LatLng[] {
  const [start, end] = unwrapLongitudes([a, b]);
  const mid: LatLng = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  const dx = end[1] - start[1];
  const dy = end[0] - start[0];
  const ctrl: LatLng = [mid[0] + dx * bend, mid[1] - dy * bend];

  const pts: LatLng[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const u = 1 - t;
    pts.push([
      u * u * start[0] + 2 * u * t * ctrl[0] + t * t * end[0],
      u * u * start[1] + 2 * u * t * ctrl[1] + t * t * end[1],
    ]);
  }
  return pts;
}

/** Ramer–Douglas–Peucker simplification (planar, in degrees). Keeps first and last point. */
export function simplify(path: LatLng[], tolerance: number): LatLng[] {
  if (path.length <= 2) return path;
  const keep = new Uint8Array(path.length);
  keep[0] = keep[path.length - 1] = 1;
  const stack: [number, number][] = [[0, path.length - 1]];
  const tol2 = tolerance * tolerance;

  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ay, ax] = path[s];
    const [by, bx] = path[e];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [py, px] = path[i];
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px;
      const ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1 && maxD > tol2) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return path.filter((_, i) => keep[i]);
}
