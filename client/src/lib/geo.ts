import { LngLatBounds, type FitBoundsOptions, type LngLatBoundsLike, type Map as MlMap, type PaddingOptions } from 'maplibre-gl';
import type { LatLng } from './types';

const metres = new Intl.NumberFormat(undefined, { style: 'unit', unit: 'meter', maximumFractionDigits: 0 });
const kmShort = new Intl.NumberFormat(undefined, { style: 'unit', unit: 'kilometer', maximumFractionDigits: 1 });
const kmLong = new Intl.NumberFormat(undefined, { style: 'unit', unit: 'kilometer', maximumFractionDigits: 0 });

/** Locale-aware distance: metres under 1 km, one decimal under 100 km, whole km beyond. */
export function formatKm(km: number): string {
  if (km < 1) return metres.format(km * 1000);
  return (km < 100 ? kmShort : kmLong).format(km);
}

/**
 * Compact travel time: "45m", "3h 20m", "2d 4h". Estimates get a leading "~" and are
 * rounded more coarsely, so they don't look more precise than they are.
 */
export function formatDuration(min: number, estimated = false): string {
  let m = Math.max(1, Math.round(min));
  if (estimated) m = m < 60 ? Math.max(5, Math.round(m / 5) * 5) : Math.round(m / 15) * 15;
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const rest = m % 60;
  const text = d > 0 ? `${d}d${h ? ` ${h}h` : ''}` : h > 0 ? `${h}h${rest ? ` ${rest}m` : ''}` : `${rest}m`;
  return estimated ? `~${text}` : text;
}

/** Shift lng by whole turns so it sits within 180° of `ref`. */
export function unwrapLng(lng: number, ref: number): number {
  let l = lng;
  while (l - ref > 180) l -= 360;
  while (l - ref < -180) l += 360;
  return l;
}

/**
 * A path prepared for interpolation by fraction of its length. Uses planar
 * distance in degrees (with latitude scaling), which matches what is drawn.
 */
export class MeasuredPath {
  readonly points: LatLng[];
  readonly cumulative: number[];
  readonly total: number;

  constructor(points: LatLng[]) {
    this.points = points;
    const cum = [0];
    for (let i = 1; i < points.length; i++) {
      const [lat0, lng0] = points[i - 1];
      const [lat1, lng1] = points[i];
      const k = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180);
      cum.push(cum[i - 1] + Math.hypot(lat1 - lat0, (lng1 - lng0) * k));
    }
    this.cumulative = cum;
    this.total = cum[cum.length - 1];
  }

  /** Point at fraction f (0–1) and the index of the last full vertex before it. */
  at(f: number): { point: LatLng; index: number } {
    const n = this.points.length;
    if (n === 1 || this.total === 0 || f <= 0) return { point: this.points[0], index: 0 };
    if (f >= 1) return { point: this.points[n - 1], index: n - 1 };

    const target = f * this.total;
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cumulative[mid] <= target) lo = mid;
      else hi = mid;
    }
    const segLen = this.cumulative[hi] - this.cumulative[lo];
    const t = segLen ? (target - this.cumulative[lo]) / segLen : 0;
    const [a, b] = [this.points[lo], this.points[hi]];
    return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], index: lo };
  }
}

/** Web-Mercator x and y of a point, in world units (0–1). */
const mercX = (lng: number) => (lng + 180) / 360;
const mercY = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;

/** Zoom at which `bounds` fill the padded area of a flat, north-up map. */
function flatFitZoom(map: MlMap, bounds: LngLatBounds, pad: PaddingOptions): number {
  const el = map.getContainer();
  const w = Math.max(1, el.clientWidth - (pad.left ?? 0) - (pad.right ?? 0));
  const h = Math.max(1, el.clientHeight - (pad.top ?? 0) - (pad.bottom ?? 0));
  const dx = Math.max(1e-9, mercX(bounds.getEast()) - mercX(bounds.getWest()));
  const dy = Math.max(1e-9, mercY(bounds.getSouth()) - mercY(bounds.getNorth()));
  return Math.log2(Math.min(w / (dx * 512), h / (dy * 512)));
}

/**
 * Like `map.fitBounds` with `absolutePadding`, but keeps the bounds inside the padded area on
 * the globe too. On the globe projection MapLibre's fit comes out about half a zoom level too
 * close at mid latitudes, so routes spill under the floating panels. This measures that error
 * on a flat, north-up fit and takes it off MapLibre's camera (which still handles pitch and bearing).
 */
export function fitTo(
  map: MlMap,
  target: LngLatBoundsLike,
  options: FitBoundsOptions & { padding: PaddingOptions; duration?: number; essential?: boolean },
): void {
  const bounds = LngLatBounds.convert(target);
  const { padding, maxZoom, pitch, bearing, ...motion } = options;
  const cam = map.cameraForBounds(bounds, { padding, absolutePadding: true, maxZoom, pitch, bearing });
  const flat = map.cameraForBounds(bounds, { padding, absolutePadding: true, pitch: 0, bearing: 0 });
  if (!cam || cam.zoom === undefined) return;
  const error = flat?.zoom !== undefined ? Math.max(0, flat.zoom - flatFitZoom(map, bounds, padding)) : 0;
  map.flyTo({ ...motion, ...cam, zoom: Math.min(cam.zoom - error, maxZoom ?? Infinity), padding });
}

/** A YYYY-MM-DD day as a local date (not UTC midnight, which can land on the day before). */
export function parseDay(day: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Date rolls an out-of-range month or day over (month 13 is next January), so check both came back as given.
  return Number.isNaN(date.getTime()) || date.getMonth() !== Number(m[2]) - 1 || date.getDate() !== Number(m[3]) ? null : date;
}

/** A local date as a YYYY-MM-DD day (the inverse of parseDay). */
export function toDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const dayShort = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const dayLong = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** A stop's day, short: "Tue 12 May". */
export function formatDay(day: string): string {
  const date = parseDay(day);
  return date ? dayShort.format(date) : day;
}

/** The days a trip spans, "12 May 2026" or "12 – 19 May 2026" (as the locale writes a range). */
export function formatDayRange(first: string, last: string): string {
  const a = parseDay(first);
  const b = parseDay(last);
  if (!a || !b) return '';
  return a.getTime() === b.getTime() ? dayLong.format(a) : dayLong.formatRange(a, b);
}
