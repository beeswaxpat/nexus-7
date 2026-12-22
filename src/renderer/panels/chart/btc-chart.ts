// Multi-asset, multi-timeframe neon candlestick chart via lightweight-charts v5.
//   - Timeframe pills: 1m, 5m, 15m, 1H, 4H, 1D
//   - Click any row in STONKS / CRYPTO or any coin in the bottom ticker to inspect
//     its live candles (Coinbase Exchange for crypto, Yahoo crumb-free chart API
//     for stocks and non-Coinbase crypto), or click the asset pill to snap back to BTC.
//   - Subtle translucent volume histogram along the bottom + toggleable neon EMA-20 line.
//   - BTC 1m streams live tick-by-tick over the Coinbase WebSocket feed; other
//     assets/intervals refresh every 60s. Removes the old document.body MutationObserver.

import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type CandlestickData,
  type ChartOptions,
  type DeepPartial,
  type HistogramData,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type Time,
  type UTCTimestamp
} from 'lightweight-charts';

import type { AppContext } from '../../app-context';
import type { Candle, ChartInterval } from '../../../shared/types';
import { DEFAULT_CENTER_KEY } from '../../../shared/constants';
import { CHART_SELECT } from '../../core/events';
import './btc-chart.css';

const UP_COLOR = '#22ffaa';
const DOWN_COLOR = '#ff3b6b';
const UP_VOL = 'rgba(34, 255, 170, 0.22)';
const DOWN_VOL = 'rgba(255, 59, 107, 0.22)';
const EMA_COLOR = '#a855f7';
const GRID_COLOR = 'rgba(120, 200, 255, 0.06)';
const TEXT_COLOR = 'rgba(170, 220, 255, 0.58)';

const INTERVALS: ReadonlyArray<{ id: ChartInterval; label: string }> = [
  { id: '1m', label: '1m' },
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' }
];

function chartOptions(): DeepPartial<ChartOptions> {
  return {
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: TEXT_COLOR,
      fontFamily: "'Share Tech Mono', 'Chakra Petch', monospace",
      fontSize: 11
    },
    grid: {
      vertLines: { color: GRID_COLOR },
      horzLines: { color: GRID_COLOR }
    },
    timeScale: {
      timeVisible: true,
      secondsVisible: false,
      borderColor: 'rgba(120, 200, 255, 0.15)',
      barSpacing: 9,
      minBarSpacing: 3,
      rightOffset: 6
    },
    rightPriceScale: {
      borderColor: 'rgba(120, 200, 255, 0.15)'
    },
    crosshair: {
      vertLine: { color: 'rgba(0, 240, 255, 0.42)', width: 1, labelBackgroundColor: '#090c1a' },
      horzLine: { color: 'rgba(0, 240, 255, 0.42)', width: 1, labelBackgroundColor: '#090c1a' }
    },
    autoSize: false,
    handleScale: true,
    handleScroll: true
  };
}

function toCandle(c: Candle): CandlestickData<Time> {
  return {
    time: c.time as UTCTimestamp,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close
  };
}

function toVolume(c: Candle): HistogramData<Time> {
  return {
    time: c.time as UTCTimestamp,
    value: typeof c.volume === 'number' && Number.isFinite(c.volume) ? c.volume : 0,
    color: c.close >= c.open ? UP_VOL : DOWN_VOL
  };
}

/** 20-period Exponential Moving Average over sorted candles. */
function computeEma(candles: readonly Candle[], period = 20): LineData<Time>[] {
  if (candles.length < 3) return [];
  const k = 2 / (period + 1);
  let ema = candles[0].close;
  const out: LineData<Time>[] = [];
  for (let i = 0; i < candles.length; i++) {
    ema = i === 0 ? candles[i].close : candles[i].close * k + ema * (1 - k);
    out.push({ time: candles[i].time as UTCTimestamp, value: ema });
  }
  return out;
}

function isValid(c: Candle | null | undefined): c is Candle {
  return (
    !!c &&
    Number.isFinite(c.time) &&
    Number.isFinite(c.open) &&
    Number.isFinite(c.high) &&
    Number.isFinite(c.low) &&
    Number.isFinite(c.close)
  );
}

function sanitizeHistory(candles: readonly Candle[]): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const c of candles) {
    if (isValid(c)) byTime.set(c.time, c);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function normalizeChartKey(raw: string): string {
  const k = (raw || DEFAULT_CENTER_KEY).trim();
  if (k.toLowerCase() === 'coingecko:btc') return DEFAULT_CENTER_KEY;
  return k;
}

function defaultSymFor(key: string, ctx?: AppContext): string {
  const low = key.toLowerCase();
  const quotes = [...(ctx?.store?.get?.('crypto') ?? []), ...(ctx?.store?.get?.('stocks') ?? [])];
  const hit = quotes.find((q) => q?.key?.toLowerCase() === low);
  if (hit?.symbol) return hit.symbol.toUpperCase();
  if (low === 'coingecko:bitcoin' || low === 'coingecko:btc') return 'BTC';
  if (low === 'coingecko:ethereum') return 'ETH';
  if (low === 'coingecko:solana') return 'SOL';
  if (low === 'coingecko:ripple') return 'XRP';
  if (low === 'coingecko:hyperliquid') return 'HYPE';
  const id = key.includes(':') ? key.slice(key.indexOf(':') + 1) : key;
  return id.toUpperCase();
}

export function mountBtcChart(container: HTMLElement, ctx: AppContext): void {
  if (!container) return;

  // Tear down any previous mount on this container cleanly (no document.body MO).
  const prevDispose = (container as HTMLElement & { __chartDispose?: () => void }).__chartDispose;
  prevDispose?.();

  let activeKey = normalizeChartKey(ctx?.settings?.chartAsset || DEFAULT_CENTER_KEY);
  let activeSymbol = defaultSymFor(activeKey, ctx);
  let activeInterval: ChartInterval = ctx?.settings?.chartInterval ?? '1m';
  let showEma = ctx?.settings?.chartShowEma !== false;
  let disposed = false;
  let loadingAsset = false;

  const isLiveBtc1m = (): boolean =>
    activeKey.toLowerCase() === DEFAULT_CENTER_KEY && activeInterval === '1m';

  const host = document.createElement('div');
  host.className = 'btc-chart__canvas';

  const empty = document.createElement('div');
  empty.className = 'btc-chart__empty';
  empty.textContent = 'awaiting candles';

  // Sleek glass top bar: active pair badge (click resets to BTC) + timeframe pills + EMA toggle
  const assetBtn = document.createElement('button');
  assetBtn.className = 'btc-chart__label';
  assetBtn.type = 'button';

  const tfWrap = document.createElement('div');
  tfWrap.className = 'btc-chart__tfs';
  const tfBtns = new Map<ChartInterval, HTMLButtonElement>();
  for (const tf of INTERVALS) {
    const b = document.createElement('button');
    b.className = 'btc-chart__tf';
    b.type = 'button';
    b.textContent = tf.label;
    b.addEventListener('click', () => {
      if (tf.id === activeInterval) return;
      activeInterval = tf.id;
      syncHeader();
      void ctx?.updateSettings?.({ chartInterval: activeInterval }).catch(() => undefined);
      void loadActive();
    });
    tfBtns.set(tf.id, b);
    tfWrap.append(b);
  }

  const emaBtn = document.createElement('button');
  emaBtn.className = 'btc-chart__tf btc-chart__ema';
  emaBtn.type = 'button';
  emaBtn.textContent = 'EMA';
  emaBtn.title = 'Toggle 20-period neon EMA line';
  tfWrap.append(emaBtn);

  const bar = document.createElement('div');
  bar.className = 'btc-chart__bar';
  bar.append(assetBtn, tfWrap);

  const root = document.createElement('div');
  root.className = 'btc-chart';
  root.append(host, empty, bar);
  container.replaceChildren(root);

  let chart: IChartApi;
  let series: ISeriesApi<'Candlestick'>;
  let volSeries: ISeriesApi<'Histogram'>;
  let emaSeries: ISeriesApi<'Line'>;
  try {
    chart = createChart(host, chartOptions());
    series = chart.addSeries(CandlestickSeries, {
      upColor: UP_COLOR,
      downColor: DOWN_COLOR,
      wickUpColor: UP_COLOR,
      wickDownColor: DOWN_COLOR,
      borderVisible: false
    });
    volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'vol',
      priceLineVisible: false,
      lastValueVisible: false
    });
    chart.priceScale('vol').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 }
    });
    emaSeries = chart.addSeries(LineSeries, {
      color: EMA_COLOR,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false
    });
  } catch (err) {
    console.error('[btc-chart] failed to create chart', err);
    return;
  }

  let lastTime = -Infinity;
  let hasData = false;
  let currentBars: Candle[] = [];
  let reqSeq = 0;

  function syncHeader(): void {
    const isBtc = activeKey.toLowerCase() === DEFAULT_CENTER_KEY;
    const suffix = activeKey.startsWith('yahoo:') ? '' : '/USD';
    assetBtn.textContent = isBtc ? 'BTC/USD' : `${activeSymbol}${suffix} ↺`;
    assetBtn.title = isBtc
      ? 'Click any row in STONKS, CRYPTO or ticker to chart it'
      : 'Click to snap back to Bitcoin';
    assetBtn.classList.toggle('is-alt', !isBtc);
    for (const [id, b] of tfBtns) {
      b.classList.toggle('is-active', id === activeInterval);
    }
    emaBtn.classList.toggle('is-active', showEma);
  }
  syncHeader();

  assetBtn.addEventListener('click', () => {
    if (activeKey.toLowerCase() === DEFAULT_CENTER_KEY) return;
    activeKey = DEFAULT_CENTER_KEY;
    activeSymbol = 'BTC';
    syncHeader();
    void ctx?.updateSettings?.({ chartAsset: activeKey }).catch(() => undefined);
    void loadActive();
  });

  emaBtn.addEventListener('click', () => {
    showEma = !showEma;
    emaSeries.applyOptions({ visible: showEma });
    if (showEma && currentBars.length >= 3) {
      emaSeries.setData(computeEma(currentBars, 20));
    }
    syncHeader();
    void ctx?.updateSettings?.({ chartShowEma: showEma }).catch(() => undefined);
  });
  emaSeries.applyOptions({ visible: showEma });

  const clearSeries = (): void => {
    currentBars = [];
    lastTime = -Infinity;
    hasData = false;
    try {
      series.setData([]);
      volSeries.setData([]);
      emaSeries.setData([]);
    } catch {
      /* ignore */
    }
  };

  const atLiveEdge = (): boolean => {
    try {
      const pos = chart.timeScale().scrollPosition();
      return !Number.isFinite(pos) || pos >= -1;
    } catch {
      return true;
    }
  };

  const applySeries = (clean: Candle[], forceFollow = false): void => {
    if (disposed || clean.length === 0) return;
    currentBars = clean;
    const follow = forceFollow || !hasData || atLiveEdge();
    try {
      series.setData(clean.map(toCandle));
      volSeries.setData(clean.map(toVolume));
      emaSeries.setData(computeEma(clean, 20));
      lastTime = clean[clean.length - 1].time;
      hasData = true;
      empty.style.display = 'none';
      if (follow) chart.timeScale().scrollToRealTime();
    } catch (err) {
      console.error('[btc-chart] setData failed', err);
    }
  };

  const setHistory = (candles: readonly Candle[] | null | undefined, forceFollow = false): void => {
    if (disposed || !candles || candles.length === 0) return;
    const clean = sanitizeHistory(candles);
    if (clean.length === 0) return;
    applySeries(clean, forceFollow);
  };

  const applyTick = (candle: Candle | null | undefined): void => {
    if (disposed || loadingAsset || !isLiveBtc1m() || !isValid(candle)) return;
    if (candle.time < lastTime) return;
    const isNewBar = Number.isFinite(lastTime) && candle.time > lastTime;
    const follow = isNewBar && atLiveEdge();
    try {
      series.update(toCandle(candle));
      if (typeof candle.volume === 'number') volSeries.update(toVolume(candle));
      if (isNewBar || currentBars.length === 0) {
        currentBars.push(candle);
        if (currentBars.length > 360) currentBars.shift();
      } else {
        currentBars[currentBars.length - 1] = candle;
      }
      if (showEma && currentBars.length >= 3) {
        const ema = computeEma(currentBars, 20);
        if (ema.length > 0) emaSeries.update(ema[ema.length - 1]);
      }
      lastTime = candle.time;
      if (!hasData) {
        hasData = true;
        empty.style.display = 'none';
      }
      if (follow) chart.timeScale().scrollToRealTime();
    } catch (err) {
      console.error('[btc-chart] update failed', err);
    }
  };

  async function loadActive(silent = false): Promise<void> {
    if (disposed) return;
    const seq = ++reqSeq;
    if (!silent) {
      loadingAsset = true;
      clearSeries();
    }
    // BTC 1m immediately paints from the live store snapshot
    if (isLiveBtc1m()) {
      const snap = ctx?.store?.get('candles');
      if (snap && snap.length > 0) {
        loadingAsset = false;
        setHistory(snap, !silent);
        return;
      }
    }
    if (!ctx?.bridge?.fetchChartHistory) {
      loadingAsset = false;
      return;
    }
    if (!silent) {
      empty.textContent = `loading ${activeSymbol} ${activeInterval}...`;
      empty.style.display = '';
    }
    try {
      const res = await ctx.bridge.fetchChartHistory(activeKey, activeSymbol, activeInterval);
      if (disposed || seq !== reqSeq) return;
      loadingAsset = false;
      const clean = res && res.ok && Array.isArray(res.candles) ? sanitizeHistory(res.candles) : [];
      if (clean.length > 0) {
        if (res.symbol && res.symbol.toUpperCase() !== activeSymbol) {
          activeSymbol = res.symbol.toUpperCase();
          syncHeader();
        }
        applySeries(clean, !silent);
      } else if (!silent) {
        empty.textContent = res?.error || `no chart data for ${activeSymbol}`;
        empty.style.display = '';
      }
    } catch {
      if (disposed || seq !== reqSeq) return;
      loadingAsset = false;
      if (!silent) {
        empty.textContent = `chart fetch failed (${activeSymbol})`;
        empty.style.display = '';
      }
    }
  }

  // Initial load
  void loadActive(false);

  // Live Coinbase BTC 1m push channels (applied only while viewing BTC 1m)
  const offInit = ctx?.bridge?.onCandlesInit?.((c) => {
    if (!disposed && isLiveBtc1m()) {
      loadingAsset = false;
      setHistory(c);
    }
  });
  const offUpdate = ctx?.bridge?.onCandleUpdate?.((c) => applyTick(c));

  // Periodic silent refresh for non-live assets/timeframes (60s)
  const refreshTimer = window.setInterval(() => {
    if (!disposed && !document.hidden && !isLiveBtc1m()) void loadActive(true);
  }, 60_000);

  // Listen for asset clicks from STONKS / CRYPTO rows, bottom ticker, or Command Palette
  const onSelect = (e: Event): void => {
    const d = (e as CustomEvent<{ key?: string; symbol?: string; interval?: ChartInterval }>).detail;
    if (!d) return;
    let changed = false;
    if (typeof d.key === 'string' && d.key.length > 0) {
      const normKey = normalizeChartKey(d.key);
      if (normKey !== activeKey) {
        activeKey = normKey;
        activeSymbol = (d.symbol || defaultSymFor(normKey, ctx)).toUpperCase();
        changed = true;
      }
    }
    if (d.interval && d.interval !== activeInterval) {
      activeInterval = d.interval;
      changed = true;
    }
    if (!changed) return;
    syncHeader();
    void ctx?.updateSettings?.({ chartAsset: activeKey, chartInterval: activeInterval }).catch(() => undefined);
    void loadActive(false);
  };
  window.addEventListener(CHART_SELECT, onSelect);

  const resize = (width: number, height: number): void => {
    const w = Math.max(0, Math.floor(width));
    const h = Math.max(0, Math.floor(height));
    if (w === 0 || h === 0) return;
    try {
      chart.applyOptions({ width: w, height: h });
    } catch {
      /* ignore */
    }
  };

  const ro = new ResizeObserver((entries) => {
    for (const entry of entries) {
      resize(entry.contentRect.width, entry.contentRect.height);
    }
  });
  ro.observe(root);
  resize(root.clientWidth, root.clientHeight);

  (container as HTMLElement & { __chartDispose?: () => void }).__chartDispose = () => {
    disposed = true;
    reqSeq++;
    try {
      window.clearInterval(refreshTimer);
      window.removeEventListener(CHART_SELECT, onSelect);
      ro.disconnect();
      offInit?.();
      offUpdate?.();
      chart.remove();
    } catch {
      /* ignore */
    }
  };
}
