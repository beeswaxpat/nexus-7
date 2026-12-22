// The context object threaded into every panel mount. Panels read live data from
// `store` (seeded by feeds.ts), call the `bridge` for requests, and read/update
// `settings`. `ctx.settings` is backed by state/settings.ts as the single source
// of truth so direct reads and updateSettings() never go split-brain.

import type { Bridge } from './bridge';
import type { Settings } from '../shared/types';
import type { store as Store } from './state/store';
import * as settingsApi from './state/settings';

export interface AppContext {
  bridge: Bridge;
  store: typeof Store;
  settings: Settings;
  /** Persist a settings patch and refresh the unified settings cache. */
  updateSettings: (patch: Partial<Settings>) => Promise<Settings>;
}

/** Build the context. main.ts calls this after settings are loaded. */
export function createContext(bridge: Bridge, store: typeof Store, settings: Settings): AppContext {
  settingsApi.setCachedSettings(settings);
  const ctx: AppContext = {
    bridge,
    store,
    get settings(): Settings {
      return settingsApi.getCachedSettings();
    },
    set settings(next: Settings) {
      if (next) settingsApi.setCachedSettings(next);
    },
    updateSettings: async (patch) => settingsApi.update(patch)
  };
  return ctx;
}
