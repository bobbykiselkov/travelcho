/**
 * Trip files: a trip saved as JSON or CSV to keep, edit in a spreadsheet, or move to another
 * device, and read back as a new trip. A file holds the title and each stop's name, place, mode,
 * day and note. Photos stay on the device (IndexedDB) and are left out, as in share links.
 *
 * JSON: `{ "format": "travel-visualizer-trip", "version": 1, "title": "…", "stops": [{ "name", "lat",
 * "lng", "mode"?, "arrival"?, "note"? }] }`.
 * CSV: a header row, then one row per stop: `trip,name,lat,lng,mode,arrival,note` (`trip` holds the
 * title on every row). Columns may come in any order; only name, lat and lng are required.
 *
 * CSV import also takes what Excel writes when it saves a sheet as CSV: `;` or tab between
 * columns (Excel uses `;` where the decimal mark is a comma), decimal commas, and local dates such
 * as `12/05/2026`, `12.05.26` or `2026/05/12`, with or without a time.
 */

import { parseDay, unwrapLng } from './geo';
import { MAX_NOTE_LENGTH } from './story';
import { TRANSPORT_MODES, type Stop, type TransportMode, type Trip } from './types';
import { tripName } from './useTrip';

export type TripFileFormat = 'json' | 'csv';

const FORMAT = 'travel-visualizer-trip';
const VERSION = 1;

/** Limits on what a file may hold, so a hand-made one can't swamp the page (as for share links). */
export const MAX_FILE_BYTES = 2_000_000;
const MAX_STOPS = 200;
const MAX_NAME = 200;
const MAX_TITLE = 200;

const CSV_COLUMNS = ['trip', 'name', 'lat', 'lng', 'mode', 'arrival', 'note'] as const;

/** A stop as written to a file: no id, no photos, and its longitude back within ±180°. */
interface FileStop {
  name: string;
  lat: number;
  lng: number;
  mode?: TransportMode;
  arrival?: string;
  note?: string;
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

function fileStops(trip: Trip): FileStop[] {
  return trip.stops.map((s) => ({
    name: s.name,
    lat: round(s.lat),
    lng: round(unwrapLng(s.lng, 0)),
    ...(s.mode && { mode: s.mode }),
    ...(s.arrival && { arrival: s.arrival }),
    ...(s.note?.trim() && { note: s.note.trim() }),
  }));
}

/** The trip as a JSON file's text. */
export function tripToJson(trip: Trip): string {
  return JSON.stringify({ format: FORMAT, version: VERSION, title: trip.title.trim(), stops: fileStops(trip) }, null, 2) + '\n';
}

/** The trip as a CSV file's text (CRLF line ends, as RFC 4180 and spreadsheets expect). */
export function tripToCsv(trip: Trip): string {
  const title = trip.title.trim();
  const rows = fileStops(trip).map((s) => [title, s.name, String(s.lat), String(s.lng), s.mode ?? '', s.arrival ?? '', s.note ?? '']);
  return [[...CSV_COLUMNS], ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/**
 * A text cell for a spreadsheet. One that starts like a formula gets a leading `'` so a
 * spreadsheet shows it as text instead of running it; reading the file back strips it again.
 */
function csvCell(value: string, column: number): string {
  const text = column >= 2 && column <= 5 ? value : /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Save the trip as a file in the browser's downloads. */
export function downloadTrip(trip: Trip, format: TripFileFormat): void {
  const text = format === 'json' ? tripToJson(trip) : tripToCsv(trip);
  // A BOM so spreadsheets read the CSV as UTF-8 (accented place names).
  const blob = new Blob([format === 'csv' ? '﻿' + text : text], { type: format === 'json' ? 'application/json' : 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = tripFileName(trip, format);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** `lisbon-to-porto.csv`, from what the trip is called. */
export function tripFileName(trip: Trip, format: TripFileFormat): string {
  const slug = tripName(trip)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `${slug || 'trip'}.${format}`;
}

/** Why a file couldn't be read, in words for the traveller. */
export class TripFileError extends Error {}

/** Read a trip file chosen by the traveller. The trip gets fresh ids. Throws TripFileError. */
export async function readTripFile(file: File): Promise<Trip> {
  if (file.size > MAX_FILE_BYTES) throw new TripFileError('This file is too large to be a trip.');
  const text = await file.text();
  const csv = /\.csv$/i.test(file.name) || file.type === 'text/csv';
  return parseTripFile(text, csv ? 'csv' : /\.json$/i.test(file.name) ? 'json' : sniff(text));
}

/** Guess the format of a file with no telling name: JSON starts with `{` or `[`. */
const sniff = (text: string): TripFileFormat => (/^﻿?\s*[[{]/.test(text) ? 'json' : 'csv');

/** A trip from a file's text. Throws TripFileError when it isn't a trip. */
export function parseTripFile(text: string, format: TripFileFormat): Trip {
  const body = text.replace(/^﻿/, '');
  const { title, stops } = format === 'json' ? fromJson(body) : fromCsv(body);
  if (stops.length === 0) throw new TripFileError('This file has no stops in it.');
  if (stops.length > MAX_STOPS) throw new TripFileError(`A trip can hold at most ${MAX_STOPS} stops; this file has ${stops.length}.`);
  return { id: crypto.randomUUID(), title: title.trim().slice(0, MAX_TITLE), stops, updatedAt: Date.now() };
}

interface RawStop {
  name?: unknown;
  lat?: unknown;
  lng?: unknown;
  mode?: unknown;
  arrival?: unknown;
  note?: unknown;
}

function fromJson(text: string): { title: string; stops: Stop[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new TripFileError("This file isn't valid JSON.");
  }
  // A bare list of stops is accepted too.
  const obj = (Array.isArray(data) ? { stops: data } : data) as { format?: unknown; version?: unknown; title?: unknown; stops?: unknown } | null;
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.stops)) throw new TripFileError("This file doesn't hold a trip: it has no list of stops.");
  if (obj.format !== undefined && obj.format !== FORMAT) throw new TripFileError("This file doesn't hold a trip.");
  if (typeof obj.version === 'number' && obj.version > VERSION) throw new TripFileError('This trip was saved by a newer version of the app.');
  if (obj.stops.length > MAX_STOPS) throw new TripFileError(`A trip can hold at most ${MAX_STOPS} stops; this file has ${obj.stops.length}.`);
  const stops = obj.stops.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new TripFileError(`Stop ${i + 1} isn't a stop.`);
    return toStop(raw as RawStop, i, `Stop ${i + 1}`);
  });
  return { title: typeof obj.title === 'string' ? obj.title : '', stops };
}

/** Header names a spreadsheet might use for each column. */
const ALIASES: Record<string, (typeof CSV_COLUMNS)[number]> = {
  trip: 'trip',
  title: 'trip',
  name: 'name',
  place: 'name',
  stop: 'name',
  lat: 'lat',
  latitude: 'lat',
  lng: 'lng',
  lon: 'lng',
  long: 'lng',
  longitude: 'lng',
  mode: 'mode',
  transport: 'mode',
  arrival: 'arrival',
  date: 'arrival',
  day: 'arrival',
  note: 'note',
  notes: 'note',
};

function fromCsv(text: string): { title: string; stops: Stop[] } {
  const delimiter = detectDelimiter(text);
  const rows = parseCsv(text, delimiter).filter((row) => row.some((cell) => cell.trim()));
  if (rows.length === 0) throw new TripFileError('This file is empty.');
  const header = rows[0].map((h) => ALIASES[h.trim().toLowerCase()]);
  for (const need of ['name', 'lat', 'lng'] as const) {
    if (!header.includes(need)) throw new TripFileError(`This CSV has no “${need}” column. Its first row should name the columns: ${CSV_COLUMNS.join(', ')}.`);
  }
  if (rows.length - 1 > MAX_STOPS) throw new TripFileError(`A trip can hold at most ${MAX_STOPS} stops; this file has ${rows.length - 1}.`);
  const records = rows.slice(1).map((row) => {
    const raw: Record<string, string> = {};
    header.forEach((key, col) => {
      if (key && raw[key] === undefined) raw[key] = unescapeCell(row[col] ?? '');
    });
    return raw;
  });
  const order = dayOrder(records.map((raw) => raw.arrival ?? ''), delimiter);
  let title = '';
  const stops = records.map((raw, i) => {
    if (!title && raw.trip?.trim()) title = raw.trip;
    const arrival = raw.arrival?.trim() ? (toIsoDay(raw.arrival, order) ?? raw.arrival) : '';
    return toStop({ ...raw, lat: csvNumber(raw.lat), lng: csvNumber(raw.lng), arrival }, i, `Row ${i + 2}`);
  });
  return { title, stops };
}

/** A number from a CSV cell, with a decimal comma (`38,7223`) as well as a point; spaces ignored. */
function csvNumber(cell: string | undefined): number | undefined {
  const text = cell?.replace(/[\s\u00a0]/g, '');
  return text ? Number(text.replace(',', '.')) : undefined;
}

/**
 * The column separator: whichever of `,`, `;` or tab the header row holds most. Header cells are
 * column names, so they don't hold separators of their own.
 */
export function detectDelimiter(text: string): string {
  const header = text.split(/\r?\n/, 1)[0] ?? '';
  let best = ',';
  let most = 0;
  for (const d of [',', ';', '\t']) {
    const n = header.split(d).length - 1;
    if (n > most) [best, most] = [d, n];
  }
  return best;
}

/** Whether a local date like `05/06/2026` puts the day or the month first. */
export type DayOrder = 'dmy' | 'mdy';

/** `2026-05-12`, `2026/5/12`, `2026.05.12`: year first, always year-month-day. */
const YEAR_FIRST = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
/** `12/05/2026`, `12.5.26`, `5-12-2026`: day and month in an order the file or the locale decides. */
const YEAR_LAST = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/;
/** A time after the date, as Excel may add (`12/05/2026 00:00`). */
const TIME = /[ T]\d{1,2}:\d{2}(:\d{2})?(\s*[ap]\.?m\.?)?$/i;

/**
 * The day order of a file's dates: a part above 12 can only be the day, so any date that shows it
 * settles the whole file. With none (every date like `05/06/2026`), a `;`-separated file is taken
 * as day-first (Excel writes `;` in decimal-comma locales, which put the day first); otherwise the
 * browser's locale decides, as Excel would likely have used the same regional settings.
 */
export function dayOrder(cells: string[], delimiter = ','): DayOrder {
  for (const cell of cells) {
    const m = YEAR_LAST.exec(cell.trim().replace(TIME, ''));
    if (!m) continue;
    if (Number(m[1]) > 12) return 'dmy';
    if (Number(m[2]) > 12) return 'mdy';
  }
  if (delimiter === ';') return 'dmy';
  const parts = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date(2026, 4, 12));
  const first = parts.find((p) => p.type === 'day' || p.type === 'month');
  return first?.type === 'month' ? 'mdy' : 'dmy';
}

/** A date cell as a `YYYY-MM-DD` day, or `null` if it isn't a real day in a format we know. Two-digit years are 20xx. */
export function toIsoDay(cell: string, order: DayOrder): string | null {
  const text = cell.trim().replace(TIME, '');
  let y: number, mo: number, d: number;
  let m = YEAR_FIRST.exec(text);
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = YEAR_LAST.exec(text))) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    [d, mo] = order === 'dmy' ? [a, b] : [b, a];
    y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  } else return null;
  const day = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return parseDay(day) ? day : null;
}

/** Undo csvCell's formula guard: a `'` before a formula character. */
const unescapeCell = (cell: string) => (/^'[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell);

/** Check and rebuild one stop; `where` names it in the error ("Row 3", "Stop 2"). */
function toStop(raw: RawStop, index: number, where: string): Stop {
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) throw new TripFileError(`${where} has no name.`);
  const { lat, lng } = raw;
  if (typeof lat !== 'number' || !Number.isFinite(lat) || Math.abs(lat) > 90) throw new TripFileError(`${where} (${name}) has no valid latitude (−90 to 90).`);
  if (typeof lng !== 'number' || !Number.isFinite(lng) || Math.abs(lng) > 540) throw new TripFileError(`${where} (${name}) has no valid longitude (−180 to 180).`);
  const modeText = typeof raw.mode === 'string' ? raw.mode.trim().toLowerCase() : '';
  if (modeText && !(TRANSPORT_MODES as readonly string[]).includes(modeText)) {
    throw new TripFileError(`${where} (${name}) has an unknown transport “${raw.mode}”. Use one of: ${TRANSPORT_MODES.join(', ')}.`);
  }
  const arrival = typeof raw.arrival === 'string' ? raw.arrival.trim() : '';
  if (arrival && !parseDay(arrival)) throw new TripFileError(`${where} (${name}) has a date “${arrival}” that isn't a real day. Write it as YYYY-MM-DD (e.g. 2026-05-12).`);
  const note = typeof raw.note === 'string' ? raw.note.trim() : '';
  return {
    id: crypto.randomUUID(),
    name: name.slice(0, MAX_NAME),
    lat,
    lng: unwrapLng(lng, 0),
    // The first stop has no way in; a later one with none given goes by car, as when added on the map.
    ...(index > 0 && { mode: (modeText || 'car') as TransportMode }),
    ...(arrival && { arrival }),
    ...(note && { note: note.slice(0, MAX_NOTE_LENGTH) }),
  };
}

/** Split CSV text into rows of cells (RFC 4180: quoted cells may hold separators, quotes and line breaks). */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (quoted) throw new TripFileError('This CSV has a quoted cell that never ends.');
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
