import { describe, it, expect, vi } from 'vitest';
import pkg from '../package.json';
import { evaluateAlerts } from '../src/renderer/core/alerts';
import { normalizeTheme, THEMES } from '../src/renderer/core/theme';
import { audioBus, resetAudioBus } from '../src/renderer/core/audio-bus';
import { HUB_META, refreshHubStatuses, type HubStatus } from '../src/renderer/panels/globe/globe-neon';
import { aggregate4h, resolveCryptoSymbol } from '../src/main/data/adapters/chart-candles';
import { defaultSettings } from '../src/shared/constants';
import { update as updateSettingsState } from '../src/renderer/state/settings';
import { mountTitlebar } from '../src/renderer/titlebar';
import { openSettings } from '../src/renderer/core/settings-panel';
import type { AppContext } from '../src/renderer/app-context';
import type { AssetQuote, Candle, PriceAlert } from '../src/shared/types';

function makeQuote(key: string, symbol: string, price: number | null): AssetQuote {
  return {
    key,
    symbol,
    name: symbol,
    kind: key.startsWith('yahoo:') ? 'stock' : 'crypto',
    price,
    change24h: 0,
    updatedAt: Date.now(),
    source: 'test'
  };
}

describe('evaluateAlerts', () => {
  const quotes = new Map<string, AssetQuote>([
    ['coingecko:bitcoin', makeQuote('coingecko:bitcoin', 'BTC', 100_000)],
    ['yahoo:NVDA', makeQuote('yahoo:NVDA', 'NVDA', 135.5)],
    ['coingecko:solana', makeQuote('coingecko:solana', 'SOL', null)]
  ]);

  it('triggers above and below crossings accurately', () => {
    const alerts: PriceAlert[] = [
      { id: '1', key: 'coingecko:bitcoin', symbol: 'BTC', direction: 'above', target: 99_500, createdAt: 1 },
      { id: '2', key: 'coingecko:bitcoin', symbol: 'BTC', direction: 'above', target: 105_000, createdAt: 2 },
      { id: '3', key: 'yahoo:NVDA', symbol: 'NVDA', direction: 'below', target: 140, createdAt: 3 },
      { id: '4', key: 'yahoo:NVDA', symbol: 'NVDA', direction: 'below', target: 130, createdAt: 4 }
    ];
    const fired = evaluateAlerts(alerts, quotes);
    expect(fired.map((a) => a.id)).toEqual(['1', '3']);
  });

  it('skips already-triggered alerts and missing/null prices', () => {
    const alerts: PriceAlert[] = [
      {
        id: 'done',
        key: 'coingecko:bitcoin',
        symbol: 'BTC',
        direction: 'above',
        target: 50_000,
        createdAt: 1,
        triggered: true
      },
      { id: 'nullprice', key: 'coingecko:solana', symbol: 'SOL', direction: 'below', target: 200, createdAt: 2 },
      { id: 'missing', key: 'yahoo:UNKNOWN', symbol: 'UNK', direction: 'above', target: 1, createdAt: 3 }
    ];
    expect(evaluateAlerts(alerts, quotes)).toEqual([]);
  });

  it('triggers on exact target threshold match', () => {
    const alerts: PriceAlert[] = [
      { id: 'exact-up', key: 'coingecko:bitcoin', symbol: 'BTC', direction: 'above', target: 100_000, createdAt: 1 },
      { id: 'exact-dn', key: 'yahoo:NVDA', symbol: 'NVDA', direction: 'below', target: 135.5, createdAt: 2 }
    ];
    expect(evaluateAlerts(alerts, quotes).map((a) => a.id)).toEqual(['exact-up', 'exact-dn']);
  });
});

describe('theme presets', () => {
  it('exposes all 4 cyberpunk presets and normalizes unknown ids to gemini-neon', () => {
    expect(THEMES.map((t) => t.id)).toEqual(['gemini-neon', 'classic-cyan', 'blade-amber', 'toxic-matrix']);
    expect(normalizeTheme('blade-amber')).toBe('blade-amber');
    expect(normalizeTheme('toxic-matrix')).toBe('toxic-matrix');
    expect(normalizeTheme('classic-cyan')).toBe('classic-cyan');
    expect(normalizeTheme('unknown-theme')).toBe('gemini-neon');
    expect(normalizeTheme(undefined)).toBe('gemini-neon');
  });
});

describe('audioBus reset', () => {
  it('resets playing, liveFft and energy scalars cleanly', () => {
    audioBus.playing = true;
    audioBus.liveFft = true;
    audioBus.bass = 0.8;
    audioBus.energy = 0.7;
    audioBus.bins[0] = 0.9;
    resetAudioBus();
    expect(audioBus.playing).toBe(false);
    expect(audioBus.liveFft).toBe(false);
    expect(audioBus.bass).toBe(0);
    expect(audioBus.energy).toBe(0);
    expect(audioBus.bins[0]).toBe(0);
  });
});

describe('chart-candles symbol mapping and 4h aggregation', () => {
  it('resolves CoinGecko slugs without letting slug hints shadow known ticker symbols', () => {
    expect(resolveCryptoSymbol('coingecko:cardano', 'cardano', 'CARDANO')).toBe('ADA');
    expect(resolveCryptoSymbol('coingecko:dogecoin', 'dogecoin', 'DOGECOIN')).toBe('DOGE');
    expect(resolveCryptoSymbol('coingecko:avalanche-2', 'avalanche-2', 'AVALANCHE-2')).toBe('AVAX');
    expect(resolveCryptoSymbol('coingecko:chainlink', 'chainlink', 'CHAINLINK')).toBe('LINK');
    expect(resolveCryptoSymbol('coingecko:btc', 'btc', 'BTC')).toBe('BTC');
  });

  it('deduplicates 1h timestamps before 4h aggregation and preserves undefined volume', () => {
    const base = 1700006400; // divisible by 14400
    const bars: Candle[] = [
      { time: base, open: 100, high: 110, low: 95, close: 105, volume: 10 },
      { time: base + 3600, open: 105, high: 115, low: 102, close: 112, volume: 20 },
      // Duplicate timestamp (Yahoo live tail): should replace, not double-count volume
      { time: base + 3600, open: 105, high: 118, low: 102, close: 114, volume: 25 }
    ];
    const out = aggregate4h(bars);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      time: base,
      open: 100,
      high: 118,
      low: 95,
      close: 114,
      volume: 35
    });

    const noVol = aggregate4h([
      { time: base, open: 10, high: 12, low: 9, close: 11 },
      { time: base + 3600, open: 11, high: 13, low: 10, close: 12 }
    ]);
    expect(noVol[0].volume).toBeUndefined();
  });
});

describe('globe hub exchange statuses', () => {
  it('marks all 10 exchanges CLOSED on Saturday', () => {
    const out: HubStatus[] = [];
    refreshHubStatuses(out, new Date('2026-06-06T15:00:00Z'));
    expect(out).toHaveLength(HUB_META.length);
    for (const st of out) {
      expect(st.open).toBe(false);
      expect(st.label).toContain('[CLOSED]');
      expect(st.clock).toMatch(/^\d{2}:\d{2}$/);
    }
  });

  it('marks NYSE + LSE OPEN and Tokyo CLOSED at 15:00 UTC on a Wednesday', () => {
    const out: HubStatus[] = [];
    refreshHubStatuses(out, new Date('2026-06-03T15:00:00Z'));
    expect(out[0].open).toBe(true);
    expect(out[2].open).toBe(true);
    expect(out[7].open).toBe(false);
  });
});

describe('settings defaults and deep merge', () => {
  it('defaults to Gemini Neon theme with Globe hero center', () => {
    const s = defaultSettings();
    expect(s.theme).toBe('gemini-neon');
    expect(s.scenes?.swapped).toBe(false);
    expect(s.audioReactive).toBe(true);
    expect(s.chartInterval).toBe('1m');
  });

  it('deep-merges jukebox and leftFlex patches without clobbering sibling fields', async () => {
    await updateSettingsState({
      jukebox: { station: 'Nightride FM', favorite: 'Chillsynth', volume: 65 },
      leftFlex: { friend: 2, owner: 1, chart: 1.5 }
    });
    const after = await updateSettingsState({
      jukebox: { volume: 42 } as unknown as ReturnType<typeof defaultSettings>['jukebox'],
      leftFlex: { friend: 3 } as unknown as ReturnType<typeof defaultSettings>['leftFlex']
    });
    expect(after.jukebox.station).toBe('Nightride FM');
    expect(after.jukebox.favorite).toBe('Chillsynth');
    expect(after.jukebox.volume).toBe(42);
    expect(after.leftFlex?.friend).toBe(3);
    expect(after.leftFlex?.owner).toBe(1);
    expect(after.leftFlex?.chart).toBe(1.5);
  });
});

describe('v0.2.1 titlebar boot sync and settings About', () => {
  it('syncs maximize and fullscreen buttons immediately from bridge.getWindowState', async () => {
    const host = document.createElement('div');
    const ctx = {
      settings: defaultSettings(),
      store: { subscribe: () => () => {} },
      bridge: {
        getWindowState: async () => ({ maximized: true, fullscreen: true }),
        onMaximizeState: () => () => {},
        onFullscreenState: () => () => {}
      }
    } as unknown as AppContext;

    mountTitlebar(host, ctx);
    await Promise.resolve();
    await Promise.resolve();

    const maxBtn = host.querySelector<HTMLButtonElement>('.titlebar__btn--max');
    const fsBtn = host.querySelector<HTMLButtonElement>('.titlebar__btn--fullscreen');
    expect(maxBtn?.textContent).toBe('❐');
    expect(maxBtn?.title).toBe('Restore');
    expect(fsBtn?.classList.contains('is-active')).toBe(true);
    (host as HTMLElement & { __titlebarDispose?: () => void }).__titlebarDispose?.();
  });

  it('shows current app version and opens GitHub Releases from Settings About', () => {
    const openExternal = vi.fn(async () => ({ ok: true }));
    const ctx = {
      settings: defaultSettings(),
      bridge: { openExternal }
    } as unknown as AppContext;

    openSettings(ctx);
    const backdrop = document.querySelector('.nx-set-backdrop');
    expect(backdrop?.textContent).toContain(`NEXUS-7 v${pkg.version}`);
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.nx-set-btn'));
    const updatesBtn = buttons.find((b) => b.textContent === 'Check for updates');
    expect(updatesBtn).toBeDefined();
    updatesBtn?.click();
    expect(openExternal).toHaveBeenCalledWith('https://github.com/beeswaxpat/nexus-7/releases/latest');
    document.querySelector<HTMLButtonElement>('.nx-set-close')?.click();
  });
});
