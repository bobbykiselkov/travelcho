import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fetchRoute } from './api';
import { parseDay, unwrapLng } from './geo';
import { MAX_PHOTOS_PER_STOP, deletePhotos, prunePhotos } from './photos';
import { MAX_NOTE_LENGTH } from './story';
import type { Leg, LegState, Stop, TransportMode, Trip } from './types';

/** Every trip, and which one is open. */
const STORAGE_KEY = 'travel-visualizer:trips';
/** Where the single trip lived before there was a trips list; read once, then removed. */
const LEGACY_KEY = 'travel-visualizer:stops';

interface TripStore {
  activeId: string;
  trips: Trip[];
}

const newTrip = (stops: Stop[] = []): Trip => ({ id: crypto.randomUUID(), title: '', stops, updatedAt: Date.now() });

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

/** A trip as stored, made safe to use: every stop normalized, a bad date or note dropped. */
function cleanTrip(t: Partial<Trip>): Trip | null {
  if (typeof t?.id !== 'string' || !Array.isArray(t.stops)) return null;
  const stops = t.stops.map(({ arrival, note, ...s }) => ({
    ...s,
    ...(arrival && parseDay(arrival) && { arrival }),
    ...(typeof note === 'string' && note.trim() && { note: note.slice(0, MAX_NOTE_LENGTH) }),
  }));
  return { id: t.id, title: typeof t.title === 'string' ? t.title : '', stops: normalize(stops), updatedAt: Number(t.updatedAt) || 0 };
}

function loadStore(): TripStore {
  const saved = readJson(STORAGE_KEY) as Partial<TripStore> | null;
  const trips = Array.isArray(saved?.trips) ? saved.trips.map(cleanTrip).filter((t): t is Trip => t !== null) : [];
  if (trips.length) {
    const activeId = trips.some((t) => t.id === saved?.activeId) ? saved!.activeId! : trips[0].id;
    return { activeId, trips };
  }
  // First visit since trips were added: the old single trip becomes the first one.
  const legacy = readJson(LEGACY_KEY);
  const first = (Array.isArray(legacy) && cleanTrip({ ...newTrip(), stops: legacy as Stop[] })) || newTrip();
  return { activeId: first.id, trips: [first] };
}

/** What to call a trip: its title, else where it goes ("Lisbon to Porto"), else "New trip". */
export function tripName(trip: Pick<Trip, 'title' | 'stops'>): string {
  const title = trip.title.trim();
  if (title) return title;
  const { stops } = trip;
  if (stops.length > 1) return `${stops[0].name} to ${stops[stops.length - 1].name}`;
  return stops[0]?.name || 'New trip';
}

/** An empty trip nobody named: not worth keeping once the traveller moves to another one. */
const isBlank = (t: Trip) => t.stops.length === 0 && !t.title.trim();

/** Re-unwrap longitudes so each stop is within 180° of the one before it. */
function normalize(stops: Stop[]): Stop[] {
  const out: Stop[] = [];
  for (const [i, s] of stops.entries()) {
    const prev = out[i - 1];
    out.push({
      ...s,
      lng: unwrapLng(s.lng, prev ? prev.lng : 0),
      mode: prev ? (s.mode ?? 'car') : undefined,
    });
  }
  return out;
}

const photoIds = (stops: Stop[]) => new Set(stops.flatMap((s) => s.photos ?? []));

/** The last stop removed, kept until its undo is used or dismissed. */
export interface RemovedStop {
  stop: Stop;
  /** Where it stood in the trip. */
  index: number;
  /** The stop after it and how that stop was reached, so undo restores its mode too. */
  next?: { id: string; mode?: TransportMode };
}

const legKey = (from: Stop, to: Stop, mode: TransportMode) =>
  `${mode}|${from.lat.toFixed(5)},${from.lng.toFixed(5)}|${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;

export function useTrip() {
  const [store, setStore] = useState<TripStore>(loadStore);
  // A trip opened from a share link: shown read-only in place of the open trip, kept in memory
  // only, until the traveller edits a copy of it or goes back to their own trips.
  const [shared, setShared] = useState<Trip | null>(null);
  const sharedNow = useRef(shared);
  useLayoutEffect(() => {
    sharedNow.current = shared;
  }, [shared]);
  const trip = shared ?? store.trips.find((t) => t.id === store.activeId) ?? store.trips[0];
  const stops = trip.stops;
  const [routes, setRoutes] = useState<Record<string, LegState>>({});
  const [removed, setRemoved] = useState<RemovedStop | null>(null);
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    localStorage.removeItem(LEGACY_KEY);
  }, [store]);

  /** Change the open trip: its stops through `fn`, and its title when given. */
  const updateTrip = useCallback((fn: (stops: Stop[]) => Stop[], title?: string) => {
    // A shared trip is read-only (the UI offers no edits); never let an edit reach the trip behind it.
    if (sharedNow.current) return;
    setStore((prev) => ({
      ...prev,
      trips: prev.trips.map((t) => {
        if (t.id !== prev.activeId) return t;
        const next = fn(t.stops);
        if (next === t.stops && (title === undefined || title === t.title)) return t;
        return { ...t, stops: next, title: title ?? t.title, updatedAt: Date.now() };
      }),
    }));
  }, []);
  const setStops = useCallback((fn: (stops: Stop[]) => Stop[]) => updateTrip(fn), [updateTrip]);

  // Photos dropped from every trip (their stop removed, a trip cleared or deleted, or removed one
  // by one) are deleted from storage. On load, anything left over from an earlier visit is cleared
  // too. A removed stop that can still be brought back keeps its photos until its undo is gone.
  const keptPhotos = useRef<Set<string> | null>(null);
  useEffect(() => {
    const all = store.trips.flatMap((t) => t.stops);
    const now = photoIds(removed ? [...all, removed.stop] : all);
    const before = keptPhotos.current;
    keptPhotos.current = now;
    if (!before) void prunePhotos(now).catch(() => {});
    else void deletePhotos([...before].filter((id) => !now.has(id))).catch(() => {});
  }, [store.trips, removed]);

  const legs: Leg[] = useMemo(
    () =>
      stops.slice(1).map((to, i) => {
        const from = stops[i];
        const mode = to.mode ?? 'car';
        const key = legKey(from, to, mode);
        return { key, index: i, from, to, mode, state: routes[key] ?? { status: 'loading' } };
      }),
    [stops, routes],
  );

  // Fetch any leg geometry we don't have yet (a leg with no entry renders as loading).
  useEffect(() => {
    for (const leg of legs) {
      if (routes[leg.key] || inFlight.current.has(leg.key)) continue;
      inFlight.current.add(leg.key);
      fetchRoute([leg.from.lat, leg.from.lng], [leg.to.lat, leg.to.lng], leg.mode)
        .then((route): LegState => ({ status: 'ready', route }))
        .catch((err: Error): LegState => ({ status: 'error', message: err.message }))
        .then((state) => {
          inFlight.current.delete(leg.key);
          setRoutes((r) => ({ ...r, [leg.key]: state }));
        });
    }
  }, [legs, routes]);

  const addStop = useCallback(
    (lat: number, lng: number, name: string, mode?: TransportMode) => {
      setStops((prev) => normalize([...prev, { id: crypto.randomUUID(), lat, lng, name, mode }]));
    },
    [setStops],
  );

  const removeStop = useCallback(
    (id: string) => {
      const index = stops.findIndex((s) => s.id === id);
      if (index < 0) return;
      const next = stops[index + 1];
      setRemoved({ stop: stops[index], index, next: next && { id: next.id, mode: next.mode } });
      setStops((prev) => normalize(prev.filter((s) => s.id !== id)));
    },
    [stops, setStops],
  );

  /** Put the last removed stop back where it was (or as near as the trip now allows). */
  const undoRemove = useCallback(() => {
    if (!removed) return;
    setRemoved(null);
    setStops((prev) => {
      if (prev.some((s) => s.id === removed.stop.id)) return prev;
      const next = [...prev];
      next.splice(Math.min(removed.index, next.length), 0, removed.stop);
      const after = next.indexOf(removed.stop) + 1;
      if (removed.next && next[after]?.id === removed.next.id) next[after] = { ...next[after], mode: removed.next.mode };
      return normalize(next);
    });
  }, [removed, setStops]);

  /** Let the last removal go for good. */
  const forgetRemoved = useCallback(() => setRemoved(null), []);

  const setMode = useCallback((id: string, mode: TransportMode) => {
    setStops((prev) => prev.map((s) => (s.id === id ? { ...s, mode } : s)));
  }, [setStops]);

  const renameStop = useCallback((id: string, name: string) => {
    setStops((prev) => prev.map((s) => (s.id === id ? { ...s, name } : s)));
  }, [setStops]);

  /** Set or clear (empty string) the day the traveller reaches a stop. */
  const setArrival = useCallback((id: string, day: string) => {
    setStops((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const { arrival: _, ...rest } = s;
        return day ? { ...rest, arrival: day } : rest;
      }),
    );
  }, [setStops]);

  /** Set a stop's note as typed (cut to MAX_NOTE_LENGTH); an empty note removes it. Blank ones are dropped on the next load. */
  const setNote = useCallback((id: string, note: string) => {
    setStops((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const { note: _, ...rest } = s;
        return note ? { ...rest, note: note.slice(0, MAX_NOTE_LENGTH) } : rest;
      }),
    );
  }, [setStops]);

  const renameTrip = useCallback((title: string) => updateTrip((s) => s, title), [updateTrip]);

  /** Attach already-stored photos to a stop, up to the per-stop limit (any extra is pruned on the next visit). */
  const addPhotos = useCallback((id: string, ids: string[]) => {
    setStops((prev) =>
      prev.map((s) => (s.id === id ? { ...s, photos: [...(s.photos ?? []), ...ids].slice(0, MAX_PHOTOS_PER_STOP) } : s)),
    );
  }, [setStops]);

  const removePhoto = useCallback((id: string, photoId: string) => {
    setStops((prev) => prev.map((s) => (s.id === id ? { ...s, photos: (s.photos ?? []).filter((p) => p !== photoId) } : s)));
  }, [setStops]);

  const reorderStop = useCallback((from: number, to: number) => {
    setStops((prev) => {
      if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) return prev;
      // Transport describes how you reach a slot in the trip, so it stays with the slot, not the place.
      const modes = prev.map((s) => s.mode);
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return normalize(next.map((s, i) => ({ ...s, mode: modes[i] })));
    });
  }, [setStops]);

  const retryLeg = useCallback((key: string) => {
    setRoutes((r) => {
      const { [key]: _, ...rest } = r;
      return rest;
    });
  }, []);

  const clear = useCallback(() => {
    setStops(() => []);
    setRemoved(null);
  }, [setStops]);

  /** Open another trip. An empty, unnamed trip being left is dropped. */
  const openTrip = useCallback((id: string) => {
    setShared(null);
    setRemoved(null);
    setStore((prev) => {
      if (id === prev.activeId || !prev.trips.some((t) => t.id === id)) return prev;
      return { activeId: id, trips: prev.trips.filter((t) => t.id === id || t.id !== prev.activeId || !isBlank(t)) };
    });
  }, []);

  /** Start an empty trip and open it (or just open the blank one already there). */
  const createTrip = useCallback(() => {
    setShared(null);
    setRemoved(null);
    setStore((prev) => {
      const blank = prev.trips.find(isBlank);
      if (blank) return { activeId: blank.id, trips: prev.trips };
      const trip = newTrip();
      return { activeId: trip.id, trips: [trip, ...prev.trips] };
    });
  }, []);

  /** Show a trip from a share link, read-only, in place of the open one. */
  const openShared = useCallback((trip: Trip) => {
    setRemoved(null);
    setShared({ ...trip, stops: normalize(trip.stops) });
  }, []);

  /** Leave the shared trip for the traveller's own open trip. */
  const closeShared = useCallback(() => setShared(null), []);

  /** Save the shared trip as one of the traveller's own trips (fresh ids) and open it for editing. */
  const copyShared = useCallback(() => {
    const from = sharedNow.current;
    if (!from) return;
    const copy: Trip = { ...from, id: crypto.randomUUID(), stops: from.stops.map((s) => ({ ...s, id: crypto.randomUUID() })), updatedAt: Date.now() };
    setShared(null);
    setStore((prev) => ({ activeId: copy.id, trips: [copy, ...prev.trips.filter((t) => t.id !== prev.activeId || !isBlank(t))] }));
  }, []);

  /** Add a trip read from a file (see lib/tripFile) as one of the traveller's own, and open it. */
  const importTrip = useCallback((from: Trip) => {
    const trip: Trip = { ...from, id: crypto.randomUUID(), stops: normalize(from.stops), updatedAt: Date.now() };
    setShared(null);
    setRemoved(null);
    setStore((prev) => ({ activeId: trip.id, trips: [trip, ...prev.trips.filter((t) => t.id !== prev.activeId || !isBlank(t))] }));
  }, []);

  /** Delete a trip and its photos. Deleting the open one opens the latest other trip, or a new empty one. */
  const deleteTrip = useCallback(
    (id: string) => {
      // A pending undo belongs to the open trip.
      if (id === store.activeId) setRemoved(null);
      setStore((prev) => {
        const trips = prev.trips.filter((t) => t.id !== id);
        if (id !== prev.activeId) return { ...prev, trips };
        const next = [...trips].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? newTrip();
        return { activeId: next.id, trips: trips.includes(next) ? trips : [next] };
      });
    },
    [store.activeId],
  );

  /** Every trip, the latest change first. */
  const trips = useMemo(() => [...store.trips].sort((a, b) => b.updatedAt - a.updatedAt), [store.trips]);

  const allReady = legs.length > 0 && legs.every((l) => l.state.status === 'ready');
  const totalKm = legs.reduce((sum, l) => sum + (l.state.status === 'ready' ? l.state.route.distanceKm : 0), 0);
  const totalMin = legs.reduce((sum, l) => sum + (l.state.status === 'ready' ? l.state.route.durationMin : 0), 0);
  const totalEstimated = legs.some((l) => l.state.status === 'ready' && l.state.route.durationEstimated);

  return {
    trip,
    /** True while a shared trip is on show (read-only). */
    shared: shared !== null,
    openShared,
    closeShared,
    copyShared,
    trips,
    stops,
    legs,
    allReady,
    totalKm,
    totalMin,
    totalEstimated,
    removed,
    addStop,
    removeStop,
    undoRemove,
    forgetRemoved,
    setMode,
    renameStop,
    setArrival,
    setNote,
    addPhotos,
    removePhoto,
    reorderStop,
    retryLeg,
    clear,
    renameTrip,
    openTrip,
    createTrip,
    importTrip,
    deleteTrip,
  };
}
