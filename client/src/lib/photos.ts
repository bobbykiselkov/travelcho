/**
 * Stop photos, kept in this browser's IndexedDB. They never leave the device: the trip in
 * localStorage holds only their ids (`Stop.photos`), and the blobs live here.
 */

import { useEffect, useRef, useState } from 'react';

export const MAX_PHOTOS_PER_STOP = 5;
/** Longest edge of a stored photo, in pixels. */
const MAX_EDGE = 1600;
const QUALITY = 0.82;

const DB_NAME = 'travel-visualizer';
const STORE = 'photos';

export interface StoredPhoto {
  id: string;
  blob: Blob;
  width: number;
  height: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Could not open photo storage.'));
    };
  });
  return dbPromise;
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const tx = (await db()).transaction(STORE, mode);
  const req = fn(tx.objectStore(STORE));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error ?? new Error('Photo storage failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('Photo storage failed.'));
  });
}

export const getPhoto = (id: string) => run<StoredPhoto | undefined>('readonly', (s) => s.get(id)).then((p) => p ?? undefined);

export const deletePhotos = (ids: string[]) =>
  ids.length ? run('readwrite', (s) => void ids.forEach((id) => s.delete(id))) : Promise.resolve(undefined);

/** Delete every stored photo the trip no longer refers to (a stop removed in another tab, or a crash mid-save). */
export async function prunePhotos(keep: Set<string>): Promise<void> {
  const ids = ((await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys())) ?? []) as string[];
  await deletePhotos(ids.filter((id) => !keep.has(id)));
}

/** Shrink a picture to at most MAX_EDGE on its long side, upright, as WebP (JPEG where WebP can't be encoded). */
async function downscale(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`${file.name} can't be opened in this browser. Try a JPEG, PNG or WebP.`);
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare the photo.');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  let blob = await canvas.convertToBlob({ type: 'image/webp', quality: QUALITY });
  if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
  return { blob, width, height };
}

/** Downscale and store pictures; returns the new ids in the order given. */
export async function savePhotos(files: File[]): Promise<string[]> {
  const photos: StoredPhoto[] = [];
  for (const file of files) photos.push({ id: crypto.randomUUID(), ...(await downscale(file)) });
  try {
    await run('readwrite', (s) => void photos.forEach((p) => s.put(p)));
  } catch (err) {
    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      throw new Error('This browser has run out of space for photos. Remove some and try again.');
    }
    throw err;
  }
  // Ask the browser not to clear photos when space runs low. It may say no; that's fine.
  void navigator.storage?.persist?.();
  return photos.map((p) => p.id);
}

/**
 * Object URLs for stored photos, keyed by id. Loads ids as they appear and revokes the URLs of
 * ids that go away, so thumbnails don't leak memory.
 */
export function usePhotoUrls(ids: string[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const live = useRef(new Map<string, string>());
  const key = [...new Set(ids)].sort().join(',');

  useEffect(() => {
    const wanted = new Set(key ? key.split(',') : []);
    let cancelled = false;
    for (const [id, url] of live.current) {
      if (wanted.has(id)) continue;
      URL.revokeObjectURL(url);
      live.current.delete(id);
    }
    setUrls(Object.fromEntries(live.current));
    for (const id of wanted) {
      if (live.current.has(id)) continue;
      getPhoto(id).then((photo) => {
        if (cancelled || !photo || live.current.has(id)) return;
        live.current.set(id, URL.createObjectURL(photo.blob));
        setUrls(Object.fromEntries(live.current));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [key]);

  // Revoke everything when the component goes away.
  useEffect(() => {
    const map = live.current;
    return () => {
      for (const url of map.values()) URL.revokeObjectURL(url);
      map.clear();
    };
  }, []);

  return urls;
}
