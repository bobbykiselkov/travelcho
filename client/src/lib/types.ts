export type LatLng = [lat: number, lng: number];

export const TRANSPORT_MODES = ['walk', 'bike', 'car', 'bus', 'train', 'boat', 'plane'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

export interface Stop {
  id: string;
  lat: number;
  /** Unwrapped relative to the previous stop so routes never jump across the map. */
  lng: number;
  name: string;
  /** How the traveller gets here from the previous stop. Absent on the first stop. */
  mode?: TransportMode;
  /** Ids of this stop's photos, in order. The pictures themselves live in IndexedDB (lib/photos). */
  photos?: string[];
  /** The day the traveller arrives here (the day they set off, for the first stop), as YYYY-MM-DD. Optional. */
  arrival?: string;
  /** A few lines about the stop, shown on its card when the trip plays. Optional. */
  note?: string;
}

/** One saved trip. Every trip lives in localStorage (lib/useTrip); their photos in IndexedDB. */
export interface Trip {
  id: string;
  /** What the traveller called it; empty until they name it (see tripName). */
  title: string;
  stops: Stop[];
  /** Last change, in ms since the epoch: the trips list shows the latest first. */
  updatedAt: number;
}

export interface RouteResult {
  coordinates: LatLng[];
  distanceKm: number;
  source: 'road' | 'rail' | 'sea' | 'arc' | 'curve' | 'straight';
  /** A warning for the traveller, in words: why the leg fell back to approximate geometry, or that it crosses water. */
  note?: string;
  /** Travel time in minutes. */
  durationMin: number;
  /** True when the time is a rough guess from typical speeds rather than a router's answer. */
  durationEstimated: boolean;
}

/** A place found by the search box. */
export interface PlaceResult {
  name: string;
  /** Region and country, to tell same-named places apart. */
  detail: string;
  lat: number;
  lng: number;
}

export type LegState =
  | { status: 'loading' }
  | { status: 'ready'; route: RouteResult }
  | { status: 'error'; message: string };

export interface Leg {
  key: string;
  index: number;
  from: Stop;
  to: Stop;
  mode: TransportMode;
  state: LegState;
}

export type PlaybackStatus = 'idle' | 'playing' | 'paused' | 'finished';

/** A stop's card (its note and photos), on show while the trip pauses there. */
export type StoryCard = { kind: 'stop'; stop: number };

export interface PlaybackState {
  status: PlaybackStatus;
  /** Leg currently being travelled, or -1 before the first / after the last. */
  legIndex: number;
  /** Highest stop index the traveller has reached. */
  reachedStop: number;
  /** The stop card on show, if any. */
  card: StoryCard | null;
}

/** How playback is shown: flat or tilted with 3D relief, following the vehicle or framing each leg, and with or without the stops' notes. */
export interface PlaybackView {
  depth: '2d' | '3d';
  camera: 'follow' | 'overview';
  /** Show each stop's note on its card (and pause and zoom in for it). Photos show either way. */
  notes: boolean;
}
