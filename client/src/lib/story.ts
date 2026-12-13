/**
 * The story side of playback: how long the trip pauses at a stop to show its note and photos,
 * and the span of a trip's dates.
 */

import { formatDayRange } from './geo';
import type { Stop } from './types';

/** How long a video holds on the finished trip, in ms. */
export const OUTRO_HOLD_MS = 2000;
/** A stop card's width on screen from 640px, and from 1200px (`wide`); below 640px it spans the top. App keeps the zoomed-in place clear of it. */
export const STOP_CARD_WIDTH = { sm: 320, wide: 360 };
/** Longest note a stop can hold, in characters. */
export const MAX_NOTE_LENGTH = 500;

/** Each photo is on show this long. */
const PHOTO_MS = 1800;
/** Reading time: a lead-in, then about 220 words a minute. */
const READ_LEAD_MS = 1200;
const READ_MS_PER_CHAR = 45;
const MIN_HOLD_MS = 2500;
const MAX_HOLD_MS = 10_000;

/** Whether a stop has anything to show on its card. */
export const hasStory = (stop: Pick<Stop, 'note' | 'photos'>) => !!stop.note?.trim() || (stop.photos?.length ?? 0) > 0;

/**
 * How long playback pauses at a stop for its card, in ms of real time: long enough to read the
 * note and see every photo, within 2.5–10 s. 0 for a stop with nothing to show.
 */
export function holdMs(stop: Pick<Stop, 'note' | 'photos'>, notes = true): number {
  if (!notes) return holdMs({ photos: stop.photos });
  if (!hasStory(stop)) return 0;
  const note = stop.note?.trim() ?? '';
  const read = note ? READ_LEAD_MS + note.length * READ_MS_PER_CHAR : 0;
  const look = (stop.photos?.length ?? 0) * PHOTO_MS;
  return Math.min(MAX_HOLD_MS, Math.max(MIN_HOLD_MS, read, look));
}

/** Which of `count` photos is on show at `progress` (0–1) through a card's hold. */
export const photoAt = (count: number, progress: number) => Math.max(0, Math.min(count - 1, Math.floor(progress * count)));

/** The days a trip spans from its stops' days ("12 – 19 May 2026"), or '' when none is set. */
export function tripDayRange(stops: Pick<Stop, 'arrival'>[]): string {
  const days = stops.flatMap((s) => (s.arrival ? [s.arrival] : [])).sort();
  return days.length ? formatDayRange(days[0], days[days.length - 1]) : '';
}
