import type { ResultItem } from './results';

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type CachedResults = { items: ResultItem[]; cachedAt: number };
export type ResultRefresh = { items: ResultItem[]; failedKinds: Array<'lab' | 'imaging'> };

/** Keep the last known records for a source that could not refresh this time. */
export function mergeResultRefresh(lab: ResultItem[] | null, imaging: ResultItem[] | null, previous: ResultItem[]): ResultRefresh {
  return {
    items: [
      ...(lab ?? previous.filter((item) => item.kind === 'lab')),
      ...(imaging ?? previous.filter((item) => item.kind === 'imaging')),
    ],
    failedKinds: [lab === null ? 'lab' : null, imaging === null ? 'imaging' : null].filter((kind): kind is 'lab' | 'imaging' => kind !== null),
  };
}

export function resultsCacheKey(clinicId: string, userId: string) {
  return `bulamu:results:${encodeURIComponent(clinicId)}:${encodeURIComponent(userId)}`;
}

export function readResultsCache(storage: Storage, key: string, now = Date.now()): CachedResults | null {
  try {
    const value = JSON.parse(storage.getItem(key) || 'null') as CachedResults | null;
    if (!value || !Number.isFinite(value.cachedAt) || !Array.isArray(value.items)) return null;
    if (now - value.cachedAt > MAX_AGE_MS || value.cachedAt > now) {
      storage.removeItem(key);
      return null;
    }
    return value.items.every((item) => typeof item?.id === 'string' && typeof item?.patientId === 'string' && typeof item?.at === 'string') ? value : null;
  } catch {
    return null;
  }
}

export function writeResultsCache(storage: Storage, key: string, items: ResultItem[], now = Date.now()) {
  try {
    storage.setItem(key, JSON.stringify({ items, cachedAt: now } satisfies CachedResults));
  } catch {
    // A cache is only a way to keep the last list visible during a brief outage.
  }
}
