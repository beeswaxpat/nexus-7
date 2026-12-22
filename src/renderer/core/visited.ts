// Tracks which news headlines the user has opened so the list can restyle them
// (neon violet) like a classic visited link. Persists in Settings.visitedNews so
// visited state survives packaged exe restarts (where the localhost port changes
// every run and wipes renderer localStorage), with localStorage as a dev:web fallback.

import { getCachedSettings, update as updateSettings } from '../state/settings';

const STORAGE_KEY = 'nexus.visitedNews';
const MAX_ENTRIES = 300;

let cache: Set<string> | null = null;

/** Drop the in-memory set so the next read re-syncs from persisted settings. */
export function resetVisitedCache(): void {
  cache = null;
}

function capSet(set: Set<string>): void {
  if (set.size <= MAX_ENTRIES) return;
  const drop = set.size - MAX_ENTRIES;
  let i = 0;
  for (const v of set) {
    if (i++ >= drop) break;
    set.delete(v);
  }
}

function load(): Set<string> {
  if (cache) return cache;
  cache = new Set();
  // 1) Persisted settings (survives portable exe restarts)
  const fromSettings = getCachedSettings().visitedNews;
  if (Array.isArray(fromSettings)) {
    for (const v of fromSettings) if (typeof v === 'string' && v.length > 0) cache.add(v);
  }
  // 2) Same-origin localStorage fallback (dev:web)
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw) as unknown;
      if (Array.isArray(arr)) {
        for (const v of arr) if (typeof v === 'string' && v.length > 0) cache.add(v);
      }
    }
  } catch {
    /* corrupted or unavailable storage: start fresh */
  }
  capSet(cache);
  return cache;
}

function persist(set: Set<string>): void {
  capSet(set);
  const arr = [...set];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(arr));
  } catch {
    /* ignore */
  }
  try {
    void updateSettings({ visitedNews: arr }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}

/** True when this headline URL has been opened before. */
export function isVisited(url: string): boolean {
  return url.length > 0 && load().has(url);
}

/** Record a headline URL as opened. */
export function markVisited(url: string): void {
  if (!url) return;
  const set = load();
  if (set.has(url)) return;
  set.add(url);
  persist(set);
}
