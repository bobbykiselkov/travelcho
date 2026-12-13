import type { PlaybackState } from './types';

/** How each stop pin looks during playback; shared by the map markers and the video export. */

export type StopState = 'idle' | 'reached' | 'next' | 'dim';

export function stopState(i: number, playback: PlaybackState): StopState {
  if (playback.status === 'idle') return 'idle';
  if (i <= playback.reachedStop) return 'reached';
  if (i === playback.legIndex + 1) return 'next';
  return 'dim';
}

/** Start in ink, the destination in brand, every stop between in white. */
export const pinKind = (i: number, count: number) => (i === 0 ? 'start' : i === count - 1 ? 'end' : 'stop');
