// Cached settings for the renderer (single source of truth).
// Serializes concurrent update() calls through a promise queue so rapid toggles
// never clobber sibling settings, and deep-merges every nested object cleanly.

import { defaultSettings } from '../../shared/constants';
import type { Settings } from '../../shared/types';
import type { Bridge } from '../bridge';

let cached: Settings = defaultSettings();
let bridgeRef: Bridge | null = null;
let writeQueue: Promise<Settings> = Promise.resolve(cached);

function mergeLocal(base: Settings, patch: Partial<Settings>): Settings {
  return {
    ...base,
    ...patch,
    chaos: { ...base.chaos, ...(patch.chaos ?? {}) },
    boxTitles: { ...base.boxTitles, ...(patch.boxTitles ?? {}) },
    holdings: { ...base.holdings, ...(patch.holdings ?? {}) },
    scenes: { ...base.scenes, ...(patch.scenes ?? {}) },
    leftFlex: {
      ...(base.leftFlex ?? { friend: 1, owner: 1, chart: 1.25 }),
      ...(patch.leftFlex ?? {})
    },
    jukebox: { ...base.jukebox, ...(patch.jukebox ?? {}) },
    images: {
      custom: Array.isArray(patch.images?.custom)
        ? patch.images.custom
        : (base.images?.custom ?? [])
    }
  };
}

/** Wire the bridge and seed the cache with the persisted settings. */
export async function initSettings(bridge: Bridge): Promise<Settings> {
  bridgeRef = bridge;
  cached = await bridge.getSettings();
  writeQueue = Promise.resolve(cached);
  return cached;
}

/** Synchronous read of the last-known settings. */
export function getCachedSettings(): Settings {
  return cached;
}

/** Synchronous cache update (used only as offline fallback when a caller catches). */
export function setCachedSettings(next: Settings): void {
  cached = next;
}

/** Persist a patch through the bridge (serialized) and refresh the cache. */
export function update(patch: Partial<Settings>): Promise<Settings> {
  const run = async (): Promise<Settings> => {
    if (!bridgeRef) {
      cached = mergeLocal(cached, patch);
      return cached;
    }
    const next = await bridgeRef.setSettings(patch);
    cached = next;
    return cached;
  };
  const nextPromise = writeQueue.then(run, run);
  writeQueue = nextPromise.catch(() => cached);
  return nextPromise;
}
