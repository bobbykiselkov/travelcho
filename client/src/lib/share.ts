/**
 * Share links: a whole trip packed into the link's #hash, so sharing needs no server and no
 * account. The trip (title, and each stop's name, place, mode, day and note) is written as
 * compact JSON, deflated with the browser's CompressionStream, and base64url-encoded:
 * `…/#trip=<data>`. The hash never reaches a server. Photos stay on the device and are left out.
 */

import { parseDay } from './geo';
import { MAX_NOTE_LENGTH } from './story';
import { TRANSPORT_MODES, type Stop, type Trip } from './types';

const PREFIX = '#trip=';
/** Format version, first in the packed array, so older links can still be read if it changes. */
const VERSION = 1;
/** Coordinates are stored as integers in 1e-5 degrees (about a metre). */
const SCALE = 1e5;

/** Limits on what a link may hold, so a hand-made one can't swamp the page. */
const MAX_STOPS = 200;
const MAX_NAME = 200;
const MAX_TITLE = 200;
/** Unpacked size cap, in bytes: far above any real trip. */
const MAX_UNPACKED = 1_000_000;

/** A shared stop: name, lat, lng (both ×1e5), mode index (-1 for none), day ('' for none), note ('' for none). */
type PackedStop = [string, number, number, number, string, string];
type Packed = [version: number, title: string, stops: PackedStop[]];

/** Whether a URL hash holds a shared trip. */
export const isShareHash = (hash: string) => hash.startsWith(PREFIX);

/** The link that opens `trip` for anyone: this page with the trip in its hash. Photos aren't included. */
export async function shareUrl(trip: Trip): Promise<string> {
  const packed: Packed = [
    VERSION,
    trip.title.trim(),
    trip.stops.map((s) => [
      s.name,
      Math.round(s.lat * SCALE),
      Math.round(s.lng * SCALE),
      s.mode ? TRANSPORT_MODES.indexOf(s.mode) : -1,
      s.arrival ?? '',
      s.note?.trim() ?? '',
    ]),
  ];
  const bytes = await pipe(new TextEncoder().encode(JSON.stringify(packed)), new CompressionStream('deflate-raw'));
  return `${location.origin}${location.pathname}${PREFIX}${toBase64Url(bytes)}`;
}

/**
 * The trip in a share hash, with fresh ids; `null` when the hash holds no trip. Throws, with a
 * message for the traveller, when the link is damaged or isn't a trip.
 */
export async function readShareHash(hash: string): Promise<Trip | null> {
  if (!isShareHash(hash)) return null;
  const broken = new Error('This share link is damaged or incomplete. Ask for the link again.');
  let packed: unknown;
  try {
    const bytes = await pipe(fromBase64Url(hash.slice(PREFIX.length)), new DecompressionStream('deflate-raw'), MAX_UNPACKED);
    packed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw broken;
  }
  const trip = unpack(packed);
  if (!trip) throw broken;
  return trip;
}

/** Check and rebuild a packed trip; `null` if anything in it isn't what a link of ours holds. */
function unpack(packed: unknown): Trip | null {
  if (!Array.isArray(packed) || packed[0] !== VERSION || typeof packed[1] !== 'string' || !Array.isArray(packed[2])) return null;
  const rows = packed[2] as unknown[];
  if (rows.length > MAX_STOPS) return null;
  const stops: Stop[] = [];
  for (const [i, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== 6) return null;
    const [name, lat, lng, mode, day, note] = row as unknown[];
    if (typeof name !== 'string' || typeof day !== 'string' || typeof note !== 'string') return null;
    if (!Number.isInteger(lat) || !Number.isInteger(lng) || !Number.isInteger(mode)) return null;
    const latDeg = (lat as number) / SCALE;
    const lngDeg = (lng as number) / SCALE;
    // Longitudes may be unwrapped past ±180 (see useTrip), but never by more than a turn per stop.
    if (Math.abs(latDeg) > 90 || Math.abs(lngDeg) > 180 * (i + 2)) return null;
    const modeName = TRANSPORT_MODES[mode as number];
    if ((mode as number) !== -1 && !modeName) return null;
    stops.push({
      id: crypto.randomUUID(),
      name: name.slice(0, MAX_NAME),
      lat: latDeg,
      lng: lngDeg,
      ...(i > 0 && { mode: modeName ?? 'car' }),
      ...(day && parseDay(day) && { arrival: day }),
      ...(note.trim() && { note: note.slice(0, MAX_NOTE_LENGTH) }),
    });
  }
  return { id: crypto.randomUUID(), title: (packed[1] as string).slice(0, MAX_TITLE), stops, updatedAt: Date.now() };
}

/** Run bytes through a (de)compression stream; stops with an error past `limit` bytes of output. */
async function pipe(input: Uint8Array, transform: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([input as BlobPart]).stream().pipeThrough(transform).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
