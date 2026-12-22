// Multi-asset, multi-timeframe keyless candlestick adapter.
//   - Supported crypto pairs on Coinbase Exchange -> native Coinbase REST candles
//     (60 / 300 / 900 / 3600 / 4h-aggregated / 86400 s) with real volume + live WS for BTC 1m.
//   - Stocks (yahoo:*) and non-Coinbase crypto (via Yahoo <SYM>-USD) -> crumb-free
//     Yahoo Finance /v8/finance/chart endpoint with real volume.
// Validated intervals & symbols, deduplicated 4h buckets, short bounded TTL cache.

import type { Candle, ChartHistoryResult, ChartInterval } from '../../../shared/types';
import { cache } from '../cache';
import { httpJson } from '../http';

const COINBASE_REST = 'https://api.exchange.coinbase.com';
const VALID_INTERVALS = new Set<ChartInterval>(['1m', '5m', '15m', '1h', '4h', '1d']);
const SAFE_SYMBOL_RE = /^[A-Za-z0-9._^-]{1,20}$/;

const CACHE_TTL_MS = 12_000;
const MAX_CACHE_ENTRIES = 32;
const historyCache = new Map<string, { res: ChartHistoryResult; at: number }>();

const GRANULARITY: Record<ChartInterval, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400
};

/** Well-known CoinGecko ID -> Coinbase / Yahoo USD ticker symbol. */
const COINGECKO_TO_SYM: Record<string, string> = {
  bitcoin: 'BTC',
  btc: 'BTC',
  ethereum: 'ETH',
  eth: 'ETH',
  solana: 'SOL',
  sol: 'SOL',
  ripple: 'XRP',
  xrp: 'XRP',
  dogecoin: 'DOGE',
  doge: 'DOGE',
  cardano: 'ADA',
  ada: 'ADA',
  avalanche: 'AVAX',
  'avalanche-2': 'AVAX',
  chainlink: 'LINK',
  litecoin: 'LTC',
  'bitcoin-cash': 'BCH',
  uniswap: 'UNI',
  stellar: 'XLM',
  'hedera-hashgraph': 'HBAR',
  sui: 'SUI',
  aave: 'AAVE',
  near: 'NEAR',
  aptos: 'APT',
  arbitrum: 'ARB',
  optimism: 'OP',
  polkadot: 'DOT',
  'shiba-inu': 'SHIB',
  pepe: 'PEPE',
  hyperliquid: 'HYPE',
  monero: 'XMR',
  zcash: 'ZEC',
  'internet-computer': 'ICP',
  cosmos: 'ATOM',
  filecoin: 'FIL',
  render: 'RENDER',
  'render-token': 'RENDER',
  ondo: 'ONDO',
  'ondo-finance': 'ONDO',
  bittensor: 'TAO',
  tron: 'TRX',
  toncoin: 'TON',
  'the-open-network': 'TON',
  binancecoin: 'BNB',
  plasma: 'XPL',
  aleo: 'ALEO',
  thena: 'THE'
};

type CoinbaseRaw = [number, number, number, number, number, number];

function isSafeSymbol(sym: string): boolean {
  return SAFE_SYMBOL_RE.test(sym) && sym !== '.' && sym !== '..';
}

function dedupeSorted(bars: Candle[]): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const b of bars) byTime.set(b.time, b);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** Bucket deduplicated 1h bars into 4h bars, preserving undefined volume if absent. */
export function aggregate4h(bars: Candle[]): Candle[] {
  const clean = dedupeSorted(bars);
  const bucketSec = 4 * 3600;
  const byBucket = new Map<number, { bar: Candle; hasVol: boolean }>();
  for (const b of clean) {
    const t = Math.floor(b.time / bucketSec) * bucketSec;
    const prev = byBucket.get(t);
    const volFinite = typeof b.volume === 'number' && Number.isFinite(b.volume);
    if (!prev) {
      byBucket.set(t, { bar: { ...b, time: t }, hasVol: volFinite });
    } else {
      prev.bar.high = Math.max(prev.bar.high, b.high);
      prev.bar.low = Math.min(prev.bar.low, b.low);
      prev.bar.close = b.close;
      if (volFinite) {
        prev.bar.volume = (prev.hasVol ? (prev.bar.volume ?? 0) : 0) + (b.volume ?? 0);
        prev.hasVol = true;
      }
    }
  }
  return [...byBucket.values()]
    .map((v) => v.bar)
    .sort((a, b) => a.time - b.time);
}

async function fetchCoinbaseCandles(product: string, interval: ChartInterval): Promise<Candle[]> {
  // Coinbase Exchange supports {60, 300, 900, 3600, 21600, 86400}; aggregate 1h bars for 4h.
  const is4h = interval === '4h';
  const gran = is4h ? 3600 : (GRANULARITY[interval] ?? 60);
  const url = `${COINBASE_REST}/products/${encodeURIComponent(product)}/candles?granularity=${gran}`;
  const rows = await httpJson<CoinbaseRaw[]>(url, { timeoutMs: 8000, retries: 1 });
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const out: Candle[] = [];
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const [time, low, high, open, close, volume] = r;
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    out.push({
      time,
      open,
      high,
      low,
      close,
      volume: typeof volume === 'number' && Number.isFinite(volume) ? volume : undefined
    });
  }
  const sorted = dedupeSorted(out);
  return is4h ? aggregate4h(sorted) : sorted;
}

interface YahooChartResp {
  chart?: {
    result?: Array<{
      meta?: { symbol?: string };
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

function yahooParamsFor(interval: ChartInterval): { range: string; yInterval: string; group4h: boolean } {
  switch (interval) {
    case '1m':
      return { range: '1d', yInterval: '1m', group4h: false };
    case '5m':
      return { range: '5d', yInterval: '5m', group4h: false };
    case '15m':
      return { range: '5d', yInterval: '15m', group4h: false };
    case '1h':
      return { range: '1mo', yInterval: '60m', group4h: false };
    case '4h':
      return { range: '3mo', yInterval: '60m', group4h: true };
    case '1d':
      return { range: '6mo', yInterval: '1d', group4h: false };
    default:
      return { range: '1d', yInterval: '1m', group4h: false };
  }
}

async function fetchYahooCandles(ticker: string, interval: ChartInterval): Promise<Candle[]> {
  const { range, yInterval, group4h } = yahooParamsFor(interval);
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}` +
    `?range=${range}&interval=${yInterval}&includePrePost=false`;
  const data = await httpJson<YahooChartResp>(url, { timeoutMs: 9000, retries: 1 });
  const res = data?.chart?.result?.[0];
  const ts = res?.timestamp ?? [];
  const q = res?.indicators?.quote?.[0];
  if (!q || ts.length === 0) return [];
  const opens = q.open ?? [];
  const highs = q.high ?? [];
  const lows = q.low ?? [];
  const closes = q.close ?? [];
  const vols = q.volume ?? [];

  const out: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const time = ts[i];
    const open = opens[i];
    const high = highs[i];
    const low = lows[i];
    const close = closes[i];
    const volume = vols[i];
    if (
      typeof time !== 'number' ||
      !Number.isFinite(time) ||
      typeof open !== 'number' ||
      typeof high !== 'number' ||
      typeof low !== 'number' ||
      typeof close !== 'number' ||
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close)
    ) {
      continue;
    }
    out.push({
      time,
      open,
      high,
      low,
      close,
      volume: typeof volume === 'number' && Number.isFinite(volume) ? volume : undefined
    });
  }
  const sorted = dedupeSorted(out);
  return group4h ? aggregate4h(sorted) : sorted;
}

function setHistoryCache(cacheKey: string, res: ChartHistoryResult): void {
  if (historyCache.has(cacheKey)) historyCache.delete(cacheKey);
  historyCache.set(cacheKey, { res, at: Date.now() });
  if (historyCache.size > MAX_CACHE_ENTRIES) {
    const oldest = historyCache.keys().next().value;
    if (oldest !== undefined) historyCache.delete(oldest);
  }
}

/** Resolve the best ticker symbol for a crypto key without letting slug hints shadow known mappings. */
export function resolveCryptoSymbol(cleanKey: string, id: string, symbolHint: string): string {
  const mapped = COINGECKO_TO_SYM[id.toLowerCase()];
  if (mapped) return mapped;
  const cachedQuote = cache.getCrypto().find((q) => q.key.toLowerCase() === cleanKey.toLowerCase());
  if (cachedQuote?.symbol) return cachedQuote.symbol.toUpperCase();
  const hint = (symbolHint ?? '').trim().toUpperCase();
  if (hint && hint !== id.toUpperCase()) return hint;
  return (hint || id).toUpperCase();
}

/**
 * Fetch candlestick history for any configured asset key (e.g. 'coingecko:bitcoin',
 * 'coingecko:solana', 'yahoo:NVDA') at the requested timeframe.
 */
export async function fetchAssetCandles(
  key: string,
  symbolHint: string,
  rawInterval: ChartInterval
): Promise<ChartHistoryResult> {
  const interval: ChartInterval = VALID_INTERVALS.has(rawInterval) ? rawInterval : '1m';
  const cleanKey = (key || 'coingecko:bitcoin').trim();
  const idx = cleanKey.indexOf(':');
  const ns = idx >= 0 ? cleanKey.slice(0, idx).toLowerCase() : 'coingecko';
  const id = (idx >= 0 ? cleanKey.slice(idx + 1) : cleanKey).trim();

  const cacheKey = `${cleanKey.toLowerCase()}|${interval}`;
  const hit = historyCache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return hit.res;
  }

  // Stocks: Yahoo Finance directly
  if (ns === 'yahoo') {
    const sym = (id || symbolHint || '').trim().toUpperCase();
    if (!isSafeSymbol(sym)) {
      return {
        ok: false,
        key: cleanKey,
        symbol: sym || '?',
        interval,
        candles: [],
        liveCapable: false,
        source: 'none',
        error: 'Invalid ticker symbol'
      };
    }
    try {
      const candles = await fetchYahooCandles(sym, interval);
      if (candles.length > 0) {
        const res: ChartHistoryResult = {
          ok: true,
          key: cleanKey,
          symbol: sym,
          interval,
          candles,
          liveCapable: false,
          source: 'yahoo'
        };
        setHistoryCache(cacheKey, res);
        return res;
      }
      return {
        ok: false,
        key: cleanKey,
        symbol: sym,
        interval,
        candles: [],
        liveCapable: false,
        source: 'yahoo',
        error: `No candle data for ${sym}`
      };
    } catch (err) {
      return {
        ok: false,
        key: cleanKey,
        symbol: sym,
        interval,
        candles: [],
        liveCapable: false,
        source: 'yahoo',
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }

  // DEX pairs: only chartable if we know a clean symbol from cache/hint
  if (ns === 'dexscreener') {
    const cachedQuote = cache.getCrypto().find((q) => q.key.toLowerCase() === cleanKey.toLowerCase());
    const sym = (cachedQuote?.symbol ?? symbolHint ?? '').trim().toUpperCase();
    if (!isSafeSymbol(sym)) {
      return {
        ok: false,
        key: cleanKey,
        symbol: sym || 'DEX',
        interval,
        candles: [],
        liveCapable: false,
        source: 'none',
        error: 'DEX pair has no candle history feed'
      };
    }
    try {
      const candles = await fetchYahooCandles(`${sym}-USD`, interval);
      if (candles.length > 0) {
        const res: ChartHistoryResult = {
          ok: true,
          key: cleanKey,
          symbol: sym,
          interval,
          candles,
          liveCapable: false,
          source: 'yahoo'
        };
        setHistoryCache(cacheKey, res);
        return res;
      }
    } catch {
      /* fall through */
    }
    return {
      ok: false,
      key: cleanKey,
      symbol: sym,
      interval,
      candles: [],
      liveCapable: false,
      source: 'none',
      error: `No candle feed for ${sym}`
    };
  }

  // Crypto: try Coinbase Exchange first, then fall back to Yahoo <SYM>-USD.
  const sym = resolveCryptoSymbol(cleanKey, id, symbolHint);
  if (!isSafeSymbol(sym)) {
    return {
      ok: false,
      key: cleanKey,
      symbol: sym || '?',
      interval,
      candles: [],
      liveCapable: false,
      source: 'none',
      error: 'Invalid asset symbol'
    };
  }
  const product = `${sym}-USD`;
  let lastErr = '';

  try {
    const candles = await fetchCoinbaseCandles(product, interval);
    if (candles.length > 0) {
      const res: ChartHistoryResult = {
        ok: true,
        key: cleanKey,
        symbol: sym,
        interval,
        candles,
        liveCapable: sym === 'BTC' && interval === '1m',
        source: 'coinbase'
      };
      setHistoryCache(cacheKey, res);
      return res;
    }
  } catch (err) {
    lastErr = err instanceof Error ? err.message : String(err);
  }

  try {
    const candles = await fetchYahooCandles(`${sym}-USD`, interval);
    if (candles.length > 0) {
      const res: ChartHistoryResult = {
        ok: true,
        key: cleanKey,
        symbol: sym,
        interval,
        candles,
        liveCapable: false,
        source: 'yahoo'
      };
      setHistoryCache(cacheKey, res);
      return res;
    }
  } catch (err) {
    lastErr = err instanceof Error ? err.message : String(err);
  }

  return {
    ok: false,
    key: cleanKey,
    symbol: sym,
    interval,
    candles: [],
    liveCapable: false,
    source: 'none',
    error: lastErr ? `Candle feed unavailable for ${sym}` : `No candle feed for ${sym}`
  };
}
