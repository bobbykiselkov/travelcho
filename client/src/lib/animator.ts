import { LngLatBounds, Marker, type JumpToOptions, type Map as MlMap, type PaddingOptions } from 'maplibre-gl';
import { fitTo, MeasuredPath } from './geo';
import { addLineSet, removeLineSet, setLines, type RouteLine } from './mapLayers';
import { boostPlaceLabels, canAffordTerrain, TERRAIN_SOURCE } from './mapStyle';
import { TRANSPORT } from './transport';
import type { LatLng, PlaybackState, PlaybackView, StoryCard, TransportMode } from './types';
import { vehicleSvg } from './vehicleArt';

export interface AnimLegInput {
  mode: TransportMode;
  coordinates: LatLng[];
  distanceKm: number;
}

export interface AnimatorOptions {
  speed: number;
  view: PlaybackView;
  /** Space covered by UI overlays, so framed routes are not hidden behind them. */
  padding: () => PaddingOptions;
  onChange: (state: PlaybackState) => void;
  /** Fixed render resolution (device pixels per CSS pixel), e.g. for video export; by default it follows the screen. */
  pixelRatio?: number;
  /** Per stop, how long to pause there for its card, in ms of real time (0: no pause). */
  holds?: number[];
  /** Per stop, whether the camera zooms in on the place while its card is up. */
  focus?: boolean[];
}

/** The stop pauses, which run in real time whatever the playback speed, and which stops get zoomed in on. */
export type StoryTiming = Pick<AnimatorOptions, 'holds' | 'focus'>;

export type VehicleMotion = 'drive' | 'float' | 'rock' | 'land' | 'rest';

/** Where the vehicle is and how it looks right now, for drawing it outside the DOM (video export). */
export interface VehicleSnapshot {
  lng: number;
  lat: number;
  mode: TransportMode;
  motion: VehicleMotion;
  /** `performance.now()` when the motion started (the landing plays once). */
  motionSince: number;
  /** On-screen heading of the plane art, in degrees (0 = east). */
  angle: number;
  /** Side-view art mirrored to face west. */
  flip: boolean;
  /** How high the plane flies (0 on the ground, 1 at cruise); it is drawn bigger the higher it is. */
  altitude: number;
}

type Phase =
  /** Move the camera to `leg`: in behind its start (follow) or framing all of it (overview). */
  | { kind: 'fly'; duration: number; leg: number }
  /** The closing flat, north-up frame of the whole trip. */
  | { kind: 'overview'; duration: number; bounds: LngLatBounds }
  | { kind: 'draw'; duration: number; leg: number }
  | { kind: 'arrive'; duration: number; stop: number }
  /** Paused at a stop while its card shows its note and photos. Real time. */
  | { kind: 'hold'; duration: number; stop: number };

/** Holds run in real time; everything else on the trip's timeline. */
const isRealTime = (phase: Phase) => phase.kind === 'hold';

const sameCard = (a: StoryCard | null, b: StoryCard | null) => a === b || (!!a && !!b && a.stop === b.stop);

interface PreparedLeg {
  mode: TransportMode;
  path: MeasuredPath;
  /** Chase-camera zoom: longer legs are followed from higher up. */
  zoom: number;
  /** Smoothed copy of the route for the follow camera, sampled evenly along the leg. */
  cam: LatLng[];
}

const SOURCE = 'trip-progress';
const PREFIX = 'progress';

const FLY_MS = 1600;
const ARRIVE_MS = 750;
const OUTRO_MS = 2000;
/** Timeline durations above are authored slow; 1× playback runs this many times faster. */
const BASE_RATE = 4;
/**
 * The 3D chase camera is much closer in, so the same pace looks far faster: 3D plays at this
 * share of the 2D rate (3D at 1× moves like 2D at 0.25×). The speed labels stay the same.
 */
const RATE_3D = 0.25;

/** Timeline ms per real ms at the chosen speed and view. */
const rateFor = (speed: number, depth: PlaybackView['depth']) => speed * BASE_RATE * (depth === '3d' ? RATE_3D : 1);
/**
 * Camera tilt in 3D view: steep when following, so it looks across the land to the hills and
 * towns ahead rather than down at the road; gentler when framing a whole leg. Lower without 3D
 * terrain (weaker devices): a steep tilt loads many more tiles near the horizon. MapView raises
 * the map's maxPitch (MapLibre's default is 60°) to allow it.
 */
const PITCH_3D = { follow: { terrain: 62, flat: 52 }, overview: { terrain: 48, flat: 42 } };
/**
 * Tilted views are the expensive ones: lots of tiles toward the horizon, plus the terrain mesh.
 * In 3D, playback lets far tiles drop zoom levels sooner and caps how many load
 * (MapLibre's defaults are 9.314 and 3), and renders at most 1.5× device pixels.
 */
const LOD_3D = { maxZoomLevelsOnScreen: 12, tileCountMaxMinRatio: 1.6 };
const LOD_DEFAULT = { maxZoomLevelsOnScreen: 9.314, tileCountMaxMinRatio: 3 };
const PIXEL_RATIO_3D = 1.5;
/**
 * Re-send the growing route line at most this often (ms of real time). Each send re-tiles the
 * GeoJSON in the worker; the vehicle bubble hides the tiny gap at the line's tip.
 */
const LINE_UPDATE_MS = 50;
/** Real-time ms over which the camera glides to a newly chosen view instead of snapping. */
const CATCH_UP_MS = 1200;
/** Zooming in on a stop during its card: at least this close (about a town), this far in from where the camera was, at most this close. */
const STOP_ZOOM_MIN = 11;
const STOP_ZOOM_IN = 1.5;
const STOP_ZOOM_MAX = 15;
/** The zoom takes a third of the pause, at most this long (real ms). */
const STOP_ZOOM_MS = 1800;
/** Share of the visible height added as top padding, so the vehicle sits low with the road ahead. */
const CHASE_LOW = 0.35;
/**
 * 3D follow camera: close in on the vehicle (CHASE_ZOOM_3D) whatever the leg's length. Terrain
 * and towns come from the steep tilt (PITCH_3D) rather than more zoom: past about zoom 13 the
 * route's bends are wider than the screen and the smoothed camera path loses the road. Very long legs (flights) stop short of it, at most MAX_IN zoom levels in from the 2D
 * chase zoom, so the vehicle doesn't race across the screen faster than tiles can load. Short
 * legs, whose 2D zoom is already close, still go at least MIN_IN levels further in, up to MAX.
 */
const CHASE_ZOOM_3D = 13;
const CHASE_ZOOM_3D_MAX_IN = 4.5;
const CHASE_ZOOM_3D_MIN_IN = 1.5;
const CHASE_ZOOM_3D_MAX = 16;
/**
 * The follow camera's heading is the general direction over a stretch of the route, not the
 * bend under the vehicle: from a little behind it to well ahead, as fractions of the leg. The
 * screen shows about half the leg (see chaseZoom), so this ignores bends too small to matter.
 */
const HEADING_BEHIND = 0.03;
const HEADING_AHEAD = 0.08;
/** How lazily the camera turns toward that heading (ms of real time); higher is smoother. */
const TURN_MS = 800;
/**
 * The follow camera rides a smoothed copy of the route (moving average over ±CAM_SMOOTH of
 * the leg), not the road itself: otherwise every zigzag slides the whole map sideways. The
 * vehicle drifts a little around the screen centre instead.
 */
const CAM_SMOOTH = 0.05;
const CAM_SAMPLES = 240;
/** How lazily the camera's height follows the ground in 3D (ms), so ridges don't bounce it. */
const ELEVATION_MS = 900;
/** Fastest the camera may rotate, in degrees per second of real time, so hairpins don't spin it. */
const MAX_TURN_DEG_PER_S = 35;
/** Relief height during playback: enough that valleys and ridges read clearly at a low tilt. */
const TERRAIN_EXAGGERATION = 2.2;

/** How each vehicle moves while travelling: planes glide, boats rock, everything else drives (bobs, wheels and legs turn). */
const MOTION: Partial<Record<TransportMode, 'float' | 'rock'>> = { plane: 'float', boat: 'rock' };

/** Share of a flight spent climbing after takeoff, and again descending before landing. */
const CLIMB_SHARE = 0.2;

/** Plane altitude (0–1) at time progress p of its leg: climbs, cruises, descends. */
function altitudeAt(p: number): number {
  const smooth = (x: number) => {
    const t = Math.min(1, Math.max(0, x));
    return t * t * (3 - 2 * t);
  };
  return Math.min(smooth(p / CLIMB_SHARE), smooth((1 - p) / CLIMB_SHARE));
}

/** Longer legs take longer, but logarithmically so a flight doesn't take a minute. */
function drawDuration(km: number): number {
  return Math.min(10_000, 2000 + 1100 * Math.log2(1 + km / 25));
}

/** Evenly spaced samples of `path`, each averaged with its neighbours within ±`window` of the leg. */
function smoothedSamples(path: MeasuredPath, window: number, samples: number): LatLng[] {
  const raw = Array.from({ length: samples + 1 }, (_, i) => path.at(i / samples).point);
  const half = Math.max(1, Math.round(window * samples));
  // Prefix sums make each average O(1).
  const sumLat = [0];
  const sumLng = [0];
  for (const [lat, lng] of raw) {
    sumLat.push(sumLat[sumLat.length - 1] + lat);
    sumLng.push(sumLng[sumLng.length - 1] + lng);
  }
  const out = raw.map((_, i): LatLng => {
    // Shrink the window symmetrically near the ends, so the camera starts and ends on the stops.
    const h = Math.min(half, i, samples - i);
    const n = 2 * h + 1;
    return [(sumLat[i + h + 1] - sumLat[i - h]) / n, (sumLng[i + h + 1] - sumLng[i - h]) / n];
  });
  return out;
}

/** Point at fraction f along evenly spaced samples. */
function sampleAt(samples: LatLng[], f: number): LatLng {
  const x = Math.min(1, Math.max(0, f)) * (samples.length - 1);
  const i = Math.min(samples.length - 2, Math.floor(x));
  const t = x - i;
  const [a, b] = [samples[i], samples[i + 1]];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Zoom at which the visible width (clear of the GUI) covers about half the leg, so you see where it is heading. */
function chaseZoom(km: number, lat: number, widthPx: number): number {
  const earthKm = 40_075 * Math.cos((lat * Math.PI) / 180);
  return Math.min(15, Math.max(2.5, Math.log2((earthKm * widthPx) / (512 * Math.max(km, 0.2) * 0.5))));
}

/** Compass bearing from a to b, in degrees (planar; close enough for a camera heading). */
function bearingOf([lat0, lng0]: LatLng, [lat1, lng1]: LatLng): number {
  const k = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180);
  return (Math.atan2((lng1 - lng0) * k, lat1 - lat0) * 180) / Math.PI;
}

/** Signed shortest turn from a to b, in degrees (−180…180). */
const turn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;
const toLngLat = ([lat, lng]: LatLng): [number, number] => [lng, lat];

function boundsOf(points: LatLng[]): LngLatBounds {
  const b = new LngLatBounds();
  for (const p of points) b.extend(toLngLat(p));
  return b;
}

/**
 * Plays a trip on a MapLibre map: frames each leg, draws its route progressively and
 * moves a vehicle along it. Writes straight to a GeoJSON source and a marker, so React
 * does not re-render on every animation frame.
 */
export class TripAnimator {
  private readonly map: MlMap;
  private readonly opts: AnimatorOptions;
  private readonly legs: PreparedLeg[];
  private readonly phases: Phase[] = [];
  private readonly vehicle: Marker;
  private readonly vehicleEl: HTMLDivElement;
  private readonly glyphEl: HTMLSpanElement;
  /** Fully drawn legs plus the partial current one, as last sent to the map source. */
  private drawn: RouteLine[] = [];

  private phaseIndex = 0;
  private phaseStarted = false;
  private elapsed = 0;
  private lastTs: number | null = null;
  private raf = 0;
  /** The chosen speed (1 = 1×); `speed` below is the resulting timeline rate. */
  private userSpeed: number;
  private speed: number;
  private state: PlaybackState = { status: 'idle', legIndex: -1, reachedStop: -1, card: null };
  private vehicleShown = false;
  private vehicleTransform = '';
  private facingWest = false;
  private vehicleMode: TransportMode | null = null;
  private motion: VehicleMotion = 'rest';
  private motionSince = 0;
  private glyphAngle = 0;
  private altitude = 0;
  /** Element MapLibre positions; the disc inside it is free to bounce. */
  private readonly anchorEl: HTMLDivElement;
  private terrainOn = false;
  private lightOn = false;
  /** Real-time ms since the route line was last sent to the map. */
  private lineAge = Infinity;
  private readonly terrainOk = canAffordTerrain();
  private view: PlaybackView;
  /** The view changed while paused; re-aim the camera on resume. */
  private viewDirty = false;
  /** Real-time ms left in which the follow camera glides to its target rather than locking on. */
  private catchUp = 0;
  /** The camera zoomed in on a stop for its card, so the next leg has to glide back out. */
  private zoomedIn = false;
  /** Smoothed camera height in 3D; MapLibre's own ground clamping is off while following. */
  private camElev = 0;
  private elevationHeld = false;
  /** Smoothed chase-camera bearing; eases toward the path heading so curves don't jerk the view. */
  private camBearing = 0;

  constructor(map: MlMap, legs: AnimLegInput[], opts: AnimatorOptions) {
    this.map = map;
    this.opts = opts;
    this.view = opts.view;
    this.userSpeed = opts.speed;
    this.speed = rateFor(opts.speed, opts.view.depth);
    // Size the chase zoom to the part of the map the GUI leaves visible, not the whole canvas.
    const pad = opts.padding();
    const width = Math.max(200, map.getContainer().clientWidth - (pad.left ?? 0) - (pad.right ?? 0));
    this.legs = legs.map((leg) => {
      const path = new MeasuredPath(leg.coordinates);
      const midLat = path.at(0.5).point[0];
      const cam = smoothedSamples(path, CAM_SMOOTH, CAM_SAMPLES);
      return { mode: leg.mode, path, zoom: chaseZoom(leg.distanceKm, midLat, width), cam };
    });

    addLineSet(map, SOURCE, PREFIX);
    this.setTerrain(this.wantsTerrain());
    this.setLightweight(this.view.depth === '3d');

    // MapLibre owns the anchor's transform, so the bounce lives on the disc inside it.
    this.anchorEl = document.createElement('div');
    this.anchorEl.className = 'vehicle-anchor';
    const shadow = document.createElement('span');
    shadow.className = 'vehicle-shadow';
    this.vehicleEl = document.createElement('div');
    this.vehicleEl.className = 'vehicle';
    this.glyphEl = document.createElement('span');
    this.glyphEl.className = 'vehicle-glyph';
    this.vehicleEl.append(this.glyphEl);
    this.anchorEl.append(shadow, this.vehicleEl);
    this.vehicle = new Marker({ element: this.anchorEl, opacityWhenCovered: 0 });

    // Timeline: camera to the leg → dwell at the start (and its card) → draw the leg → dwell
    // at arrival (and its card) → next leg … → flat overview of the whole trip.
    const bounds = boundsOf(legs.flatMap((l) => l.coordinates));
    const arrive = (stop: number) => {
      this.phases.push({ kind: 'arrive', duration: ARRIVE_MS, stop });
      const hold = opts.holds?.[stop] ?? 0;
      if (hold > 0) this.phases.push({ kind: 'hold', duration: hold, stop });
    };
    this.legs.forEach((_, i) => {
      this.phases.push({ kind: 'fly', duration: FLY_MS, leg: i });
      if (i === 0) arrive(0);
      this.phases.push({ kind: 'draw', duration: drawDuration(legs[i].distanceKm), leg: i });
      arrive(i + 1);
    });
    this.phases.push({ kind: 'overview', duration: OUTRO_MS, bounds });
  }

  play(): void {
    if (this.state.status === 'playing' || this.state.status === 'finished') return;
    // Pausing stops the camera, so resume an interrupted flight for the time it has left,
    // and re-aim if the view was changed while paused.
    const phase = this.phases[this.phaseIndex];
    if (this.viewDirty) this.reframe();
    else if (this.phaseStarted && (phase?.kind === 'fly' || phase?.kind === 'overview')) this.fly(phase, phase.duration - this.elapsed);
    else if (this.phaseStarted && phase?.kind === 'hold' && this.zoomedIn) this.zoomToStop(phase.stop, phase.duration - this.elapsed);
    this.viewDirty = false;
    this.lastTs = null;
    delete this.anchorEl.dataset.paused;
    this.setState({ status: 'playing' });
    this.raf = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (this.state.status !== 'playing') return;
    cancelAnimationFrame(this.raf);
    this.map.stop();
    // Line updates are throttled; make sure the line reaches the paused vehicle.
    if (this.drawn.length) setLines(this.map, SOURCE, this.drawn);
    this.anchorEl.dataset.paused = '';
    this.setState({ status: 'paused' });
  }

  /** How long a trip plays at `speed` in the given view depth, in ms of real time. */
  static durationMs(legs: { distanceKm: number }[], speed: number, depth: PlaybackView['depth'], story: StoryTiming = {}): number {
    const timeline = legs.reduce((t, leg) => t + FLY_MS + drawDuration(leg.distanceKm) + ARRIVE_MS, ARRIVE_MS + OUTRO_MS);
    const realTime = (story.holds ?? []).slice(0, legs.length + 1).reduce((a, b) => a + Math.max(0, b), 0);
    return timeline / rateFor(speed, depth) + realTime;
  }

  /** How far through the current stop card's pause playback is (0–1); 0 when no stop card is up. */
  holdProgress(): number {
    const phase = this.phases[this.phaseIndex];
    return phase?.kind === 'hold' && this.phaseStarted ? Math.min(1, this.elapsed / phase.duration) : 0;
  }

  vehicleSnapshot(): VehicleSnapshot | null {
    if (!this.vehicleShown || !this.vehicleMode) return null;
    const { lng, lat } = this.vehicle.getLngLat();
    return {
      lng,
      lat,
      mode: this.vehicleMode,
      motion: this.motion,
      motionSince: this.motionSince,
      angle: this.glyphAngle,
      flip: TRANSPORT[this.vehicleMode].facesRight && this.facingWest,
      altitude: this.altitude,
    };
  }

  setSpeed(speed: number): void {
    this.userSpeed = speed;
    this.speed = rateFor(speed, this.view.depth);
  }

  /** Switch 2D/3D or follow/overview mid-trip; the camera glides to the new view. */
  setView(view: PlaybackView): void {
    if (view.depth === this.view.depth && view.camera === this.view.camera) return;
    this.view = view;
    this.speed = rateFor(this.userSpeed, view.depth);
    if (this.state.status === 'finished') return;
    this.setTerrain(this.wantsTerrain());
    this.setLightweight(view.depth === '3d');
    if (this.state.status === 'playing') this.reframe();
    else if (this.state.status === 'paused') this.viewDirty = true;
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.setLegProgress(null);
    this.map.stop();
    this.vehicle.remove();
    removeLineSet(this.map, SOURCE, PREFIX);
    this.setTerrain(false);
    this.setLightweight(false);
    // Planning is a flat, north-up map; settle back if playback was stopped mid-chase.
    // Also drop the follow camera's large top inset, so later fits frame correctly.
    if (this.map.getPitch() > 0 || this.map.getBearing() !== 0) this.map.easeTo({ pitch: 0, bearing: 0, padding: this.opts.padding(), duration: 600 });
  }

  private wantsTerrain(): boolean {
    return this.view.depth === '3d' && this.terrainOk;
  }

  private pitchFor(camera: PlaybackView['camera']): number {
    if (this.view.depth === '2d') return 0;
    return PITCH_3D[camera][this.terrainOk ? 'terrain' : 'flat'];
  }

  /** Aim the camera for the current phase after a view change. */
  private reframe(): void {
    const phase = this.phases[this.phaseIndex];
    if (!phase || !this.phaseStarted) return;
    if (phase.kind === 'fly' || phase.kind === 'overview') {
      this.fly(phase, Math.max(0, phase.duration - this.elapsed));
      return;
    }
    if (phase.kind === 'hold' && this.zoomedIn) {
      this.zoomToStop(phase.stop, Math.max(0, phase.duration - this.elapsed));
      return;
    }
    const legIndex = phase.kind === 'draw' ? phase.leg : Math.max(0, phase.stop - 1);
    const leg = this.legs[legIndex];
    if (this.view.camera === 'overview') {
      this.frameLeg(leg, 800);
    } else if (phase.kind === 'draw') {
      this.catchUp = CATCH_UP_MS;
    } else {
      // Dwelling at a stop: glide in behind the vehicle where it stands.
      const at = phase.stop === 0 ? leg.path.points[0] : leg.path.points[leg.path.points.length - 1];
      this.map.easeTo({ ...this.chaseCamera(leg, at), duration: 800, essential: true });
    }
  }

  /** Ease in on a stop over a third of the `remainingMs` of its pause, clear of its card (App's padding). */
  private zoomToStop(stop: number, remainingMs: number): void {
    const leg = this.legs[Math.max(0, stop - 1)];
    const at = stop === 0 ? leg.path.points[0] : leg.path.points[leg.path.points.length - 1];
    this.releaseElevation();
    const zoom = Math.min(STOP_ZOOM_MAX, Math.max(STOP_ZOOM_MIN, this.map.getZoom() + STOP_ZOOM_IN));
    this.map.easeTo({
      center: toLngLat(at),
      zoom,
      padding: this.opts.padding(),
      duration: Math.min(STOP_ZOOM_MS, remainingMs / 3),
      essential: true,
    });
  }

  /** Frame a whole leg, north-up, tilted in 3D. */
  private frameLeg(leg: PreparedLeg, durationMs: number): void {
    this.releaseElevation();
    fitTo(this.map, boundsOf(leg.path.points), {
      // Replace, don't add to, the map's padding: the follow camera leaves a large top inset.
      padding: this.opts.padding(),
      pitch: this.pitchFor('overview'),
      bearing: 0,
      maxZoom: 13,
      duration: durationMs,
      essential: true,
    });
  }

  /** 3D relief from the style's DEM source (the hill shading uses the same tiles). */
  /** Cheaper tile loading and rendering for tilted 3D playback; see LOD_3D. */
  private setLightweight(on: boolean): void {
    if (on === this.lightOn) return;
    const lod = on ? LOD_3D : LOD_DEFAULT;
    this.map.setSourceTileLodParams(lod.maxZoomLevelsOnScreen, lod.tileCountMaxMinRatio);
    const dpr = window.devicePixelRatio || 1;
    this.map.setPixelRatio(this.opts.pixelRatio ?? (on ? Math.min(dpr, PIXEL_RATIO_3D) : dpr));
    // Close in and tilted, town names are what tell you where you are: bigger in 3D playback.
    boostPlaceLabels(this.map, on);
    this.lightOn = on;
  }

  private setTerrain(on: boolean): void {
    if (!on) this.releaseElevation();
    if (on === this.terrainOn || !this.map.getSource(TERRAIN_SOURCE)) return;
    this.map.setTerrain(on ? { source: TERRAIN_SOURCE, exaggeration: TERRAIN_EXAGGERATION } : null);
    this.terrainOn = on;
  }

  /** Phase ms per real ms: the trip's timeline runs at the playback rate, cards in real time. */
  private rateOf(phase: Phase): number {
    return isRealTime(phase) ? 1 : this.speed;
  }

  private tick = (ts: number) => {
    const dt = this.lastTs === null ? 0 : Math.min(ts - this.lastTs, 100);
    this.lastTs = ts;
    // Real time left to spend this frame; a phase that ends hands the rest to the next one.
    let budget = dt;

    while (this.phaseIndex < this.phases.length) {
      const phase = this.phases[this.phaseIndex];
      if (!this.phaseStarted) {
        this.enter(phase);
        this.phaseStarted = true;
      }
      const rate = this.rateOf(phase);
      const left = (phase.duration - this.elapsed) / rate;
      if (budget < left) {
        this.elapsed += budget * rate;
        this.update(phase, this.elapsed / phase.duration, dt);
        break;
      }
      budget -= left;
      this.update(phase, 1, dt);
      this.elapsed = 0;
      this.phaseIndex++;
      this.phaseStarted = false;
    }

    if (this.phaseIndex >= this.phases.length) {
      // The overview is flat, so the terrain mesh would only cost frames from here on.
      this.setTerrain(false);
      this.setLightweight(false);
      this.setState({ status: 'finished', legIndex: -1 });
      return;
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  /**
   * Smooth camera flight over `timelineMs` of trip time at the current speed: to the next leg
   * (behind the vehicle, or framing the leg), or out to a flat frame of the whole trip.
   */
  private fly(phase: Extract<Phase, { kind: 'fly' | 'overview' }>, timelineMs: number): void {
    this.releaseElevation();
    // Playback is the point of the app, so it animates even with reduced motion on.
    const motion = { duration: Math.max(0, (timelineMs / this.rateOf(phase)) * 0.92), essential: true };
    if (phase.kind === 'overview') {
      fitTo(this.map, phase.bounds, { ...motion, padding: this.opts.padding(), pitch: 0, bearing: 0, maxZoom: 13 });
      return;
    }
    const leg = this.legs[phase.leg];
    this.catchUp = 0;
    if (this.view.camera === 'overview') {
      this.frameLeg(leg, motion.duration);
      return;
    }
    this.camBearing = this.headingAt(leg, 0);
    this.map.flyTo({ ...motion, ...this.chaseCamera(leg, leg.path.points[0]) });
  }

  /** Camera behind the vehicle at `point`, looking along `camBearing`, vehicle low in the frame. */
  private chaseCamera(leg: PreparedLeg, point: LatLng): JumpToOptions {
    const pad = this.opts.padding();
    const top = pad.top ?? 0;
    const visible = this.map.getContainer().clientHeight - top - (pad.bottom ?? 0);
    return {
      center: toLngLat(point),
      zoom: this.followZoom(leg),
      pitch: this.pitchFor('follow'),
      bearing: this.camBearing,
      padding: { ...pad, top: top + Math.max(0, visible) * CHASE_LOW },
    };
  }

  /** In 3D the chase camera sits close in; in 2D it shows about half the leg (see chaseZoom). */
  private followZoom(leg: PreparedLeg): number {
    if (this.view.depth === '2d') return leg.zoom;
    const close = Math.min(CHASE_ZOOM_3D, leg.zoom + CHASE_ZOOM_3D_MAX_IN);
    return Math.min(CHASE_ZOOM_3D_MAX, Math.max(close, leg.zoom + CHASE_ZOOM_3D_MIN_IN));
  }

  /** General direction of travel around fraction f: from a bit behind it to well ahead. */
  private headingAt(leg: PreparedLeg, f: number): number {
    let from = f - HEADING_BEHIND;
    let to = f + HEADING_AHEAD;
    // Near the end, slide the window back rather than shrinking it to a jittery stub.
    if (to > 1) {
      from -= to - 1;
      to = 1;
    }
    return bearingOf(sampleAt(leg.cam, from), sampleAt(leg.cam, to));
  }

  private enter(phase: Phase): void {
    // The card changes first: App works out the space it takes when the camera is aimed.
    this.setState({ card: phase.kind === 'hold' ? { kind: 'stop', stop: phase.stop } : null });
    // Leaving a stop the camera zoomed in on: glide back to the leg being set off on. (Flights
    // and the closing overview move the camera anyway.)
    if (this.zoomedIn && phase.kind === 'draw') {
      if (this.view.camera === 'overview') this.frameLeg(this.legs[phase.leg], 900);
      else this.catchUp = CATCH_UP_MS;
    }
    if (phase.kind !== 'hold') this.zoomedIn = false;
    switch (phase.kind) {
      case 'hold':
        // The vehicle rests where it landed; at a stop with a note the camera zooms in on the place.
        this.setMotion('rest');
        if (this.opts.focus?.[phase.stop]) {
          this.zoomedIn = true;
          this.zoomToStop(phase.stop, phase.duration);
        }
        break;
      case 'fly':
      case 'overview':
        this.fly(phase, phase.duration);
        this.setMotion('rest');
        // The whole trip is on show at the end: no leg is singled out any more.
        if (phase.kind === 'overview' && this.drawn.some((l) => l.halo)) {
          this.drawn = this.drawn.map((l) => ({ ...l, halo: false }));
          setLines(this.map, SOURCE, this.drawn);
        }
        break;
      case 'arrive':
        if (phase.stop === 0) this.showVehicle(0);
        this.setAltitude(0);
        // A squash-and-settle as it lands at a stop (not at the very start).
        this.setMotion(phase.stop === 0 ? 'rest' : 'land');
        this.setState({ reachedStop: phase.stop, legIndex: -1 });
        break;
      case 'draw':
        // The leg being travelled is the selected route: it carries the halo.
        this.drawn = this.drawn.map((l) => ({ ...l, halo: false }));
        this.drawn.push({ mode: this.legs[phase.leg].mode, coordinates: [], halo: true });
        this.lineAge = Infinity;
        this.showVehicle(phase.leg);
        this.setMotion(MOTION[this.legs[phase.leg].mode] ?? 'drive');
        this.setState({ legIndex: phase.leg });
        this.setLegProgress(0);
        break;
    }
  }

  private update(phase: Phase, progress: number, dtMs: number): void {
    if (phase.kind !== 'draw') return;
    const leg = this.legs[phase.leg];
    const f = easeInOutSine(progress);
    const { point, index } = leg.path.at(f);
    const coords = leg.path.points.slice(0, index + 1);
    coords.push(point);
    this.drawn[this.drawn.length - 1] = { mode: leg.mode, coordinates: coords, halo: true };
    this.lineAge += dtMs;
    if (progress >= 1 || this.lineAge >= LINE_UPDATE_MS) {
      setLines(this.map, SOURCE, this.drawn);
      this.lineAge = 0;
    }
    this.vehicle.setLngLat(toLngLat(point));
    this.setLegProgress(f);
    // Planes grow as they take off and shrink as they come in to land (on time, not distance).
    this.setAltitude(leg.mode === 'plane' ? altitudeAt(progress) : 0);

    if (this.view.camera === 'follow') this.follow(leg, f, dtMs);

    this.orientVehicle(leg, f, point);
  }

  /** Follow from behind: ease the bearing toward the heading (frame-rate independent). */
  private follow(leg: PreparedLeg, f: number, dtMs: number): void {
    const step = turn(this.camBearing, this.headingAt(leg, f)) * (1 - Math.exp(-dtMs / TURN_MS));
    const maxStep = (MAX_TURN_DEG_PER_S * dtMs) / 1000;
    this.camBearing += Math.max(-maxStep, Math.min(maxStep, step));
    const target = this.chaseCamera(leg, sampleAt(leg.cam, f));
    this.smoothElevation(target, dtMs);
    if (this.catchUp <= 0) {
      this.map.jumpTo(target);
      return;
    }
    // Just switched to follow: glide from wherever the camera is toward the moving target.
    this.catchUp -= dtMs;
    const k = 1 - Math.exp(-dtMs / 220);
    const c = this.map.getCenter();
    const [lng, lat] = target.center as [number, number];
    const pad = this.map.getPadding();
    const to = target.padding as PaddingOptions;
    this.map.jumpTo({
      center: [c.lng + turn(c.lng, lng) * k, lerp(c.lat, lat, k)],
      zoom: lerp(this.map.getZoom(), target.zoom!, k),
      pitch: lerp(this.map.getPitch(), target.pitch!, k),
      bearing: this.map.getBearing() + turn(this.map.getBearing(), target.bearing!) * k,
      elevation: target.elevation,
      padding: {
        top: lerp(pad.top ?? 0, to.top ?? 0, k),
        bottom: lerp(pad.bottom ?? 0, to.bottom ?? 0, k),
        left: lerp(pad.left ?? 0, to.left ?? 0, k),
        right: lerp(pad.right ?? 0, to.right ?? 0, k),
      },
    });
  }

  /**
   * With terrain, MapLibre puts the camera's centre on the ground under it every frame, so
   * the view bobs over every ridge. While following, hold the height ourselves and let it
   * ease toward the ground instead.
   */
  private smoothElevation(target: JumpToOptions, dtMs: number): void {
    if (!this.terrainOn) {
      this.releaseElevation();
      return;
    }
    if (!this.elevationHeld) {
      this.camElev = this.map.getCenterElevation();
      this.map.setCenterClampedToGround(false);
      this.elevationHeld = true;
    }
    const ground = this.map.queryTerrainElevation(target.center!) ?? this.camElev;
    this.camElev = lerp(this.camElev, ground, 1 - Math.exp(-dtMs / ELEVATION_MS));
    target.elevation = this.camElev;
  }

  /** Hand the camera height back to MapLibre (before flights, fits and turning terrain off). */
  private releaseElevation(): void {
    if (!this.elevationHeld) return;
    this.map.setCenterClampedToGround(true);
    this.elevationHeld = false;
  }

  private showVehicle(legIndex: number): void {
    const leg = this.legs[legIndex];
    if (!this.vehicleShown) {
      this.vehicle.setLngLat(toLngLat(leg.path.points[0])).addTo(this.map);
      this.vehicleShown = true;
    }
    const info = TRANSPORT[leg.mode];
    this.vehicleEl.style.setProperty('--vehicle-color', info.color);
    this.anchorEl.dataset.mode = leg.mode;
    this.vehicleMode = leg.mode;
    this.glyphEl.innerHTML = vehicleSvg(leg.mode);
    this.glyphEl.style.transform = '';
    this.vehicleTransform = '';
    this.orientVehicle(leg, 0, leg.path.points[0]);
  }

  /** Which CSS bounce the disc plays; see `.vehicle-anchor[data-motion]` in map.css. */
  private setMotion(motion: VehicleMotion): void {
    this.anchorEl.dataset.motion = motion;
    this.motion = motion;
    this.motionSince = performance.now();
  }

  /** Written as `--altitude` on the anchor; map.css scales the plane and its shadow with it. */
  private setAltitude(altitude: number): void {
    // Skip imperceptible changes, but always land exactly on the ground and on cruise.
    const settled = altitude === 0 || altitude === 1;
    if (altitude === this.altitude || (!settled && Math.abs(altitude - this.altitude) < 0.002)) return;
    this.altitude = altitude;
    this.anchorEl.style.setProperty('--altitude', altitude.toFixed(3));
  }

  /** Points the plane along its on-screen heading and mirrors side-view vehicles to face forward. */
  private orientVehicle(leg: PreparedLeg, f: number, point: LatLng): void {
    const atEnd = f >= 0.99;
    const from = atEnd ? leg.path.at(Math.max(0, f - 0.01)).point : point;
    const to = atEnd ? point : leg.path.at(Math.min(1, f + 0.01)).point;
    const p0 = this.map.project(toLngLat(from));
    const p1 = this.map.project(toLngLat(to));
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;

    const info = TRANSPORT[leg.mode];
    let transform = '';
    if (leg.mode === 'plane') {
      // The top-down plane art points right (east), so its angle is the heading itself.
      this.glyphAngle = (Math.atan2(dy, dx) * 180) / Math.PI;
      transform = `rotate(${this.glyphAngle.toFixed(1)}deg)`;
    } else if (info.facesRight) {
      if (Math.abs(dx) > 0.5) this.facingWest = dx < 0;
      transform = this.facingWest ? 'scaleX(-1)' : '';
    }
    if (transform === this.vehicleTransform) return;
    this.vehicleTransform = transform;
    this.glyphEl.style.transform = transform;
  }

  /**
   * The current leg's travelled share (0–1), for the trip summary's progress bar. Written as a CSS
   * variable on `[data-trip-progress]` elements, so it updates every frame without React; `null` clears it.
   */
  private setLegProgress(fraction: number | null): void {
    for (const el of document.querySelectorAll<HTMLElement>('[data-trip-progress]')) {
      if (fraction === null) el.style.removeProperty('--leg-progress');
      else el.style.setProperty('--leg-progress', fraction.toFixed(4));
    }
  }

  private setState(patch: Partial<PlaybackState>): void {
    const next = { ...this.state, ...patch };
    if (
      next.status === this.state.status &&
      next.legIndex === this.state.legIndex &&
      next.reachedStop === this.state.reachedStop &&
      sameCard(next.card, this.state.card)
    ) {
      return;
    }
    this.state = next;
    this.opts.onChange(next);
  }
}
