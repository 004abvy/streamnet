/**
 * Bounded in-memory TTL cache safe for serverless and long-lived Node runtimes.
 */

export interface CacheEntry<T = unknown> {
  data: T;
  cachedAt: number;
  ttl: number;
  refreshAfter: number;
  expiresAt: number;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const WATCH_TTL = 3 * HOUR;
export const SHOW_IDENTITY_TTL = 24 * HOUR;

const MAX_ENTRIES = 500;
const store = new Map<string, CacheEntry>();

function evictOverflow(): void {
  if (store.size <= MAX_ENTRIES) return;
  const drop = store.size - MAX_ENTRIES;
  let removed = 0;
  for (const key of store.keys()) {
    if (removed++ >= drop) break;
    store.delete(key);
  }
}

export function isFresh<T>(entry: CacheEntry<T> | null | undefined): entry is CacheEntry<T> {
  return entry !== null && entry !== undefined && Date.now() < entry.expiresAt;
}

export function get<T = unknown>(key: string): CacheEntry<T> | null {
  const entry = store.get(key) as CacheEntry<T> | undefined;
  if (!entry) return null;
  if (!isFresh(entry)) {
    store.delete(key);
    return null;
  }
  return entry;
}

export function set<T>(
  key: string,
  data: T,
  ttlMs: number = SHOW_IDENTITY_TTL,
  refreshAfterMs?: number
): CacheEntry<T> {
  const now = Date.now();
  const entry: CacheEntry<T> = {
    data,
    cachedAt: now,
    ttl: ttlMs,
    refreshAfter: refreshAfterMs ?? ttlMs,
    expiresAt: now + ttlMs,
  };
  store.delete(key);
  store.set(key, entry);
  evictOverflow();
  return entry;
}

export function del(key: string): void {
  store.delete(key);
}
