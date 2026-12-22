// Bottom full-width marquee. Renders store.ticker coins as
// "SYMBOL: $price (+x.xx%)" with an up/down class, laid out as one non-wrapping
// row inside `.ticker__track`. Duplicated TWICE so translateX(-50%) loops seamlessly.
// Clicking any coin opens its chart via canonical CoinGecko keys.

import './market-ticker.css';

import type { AppContext } from '../../app-context';
import type { TickerCoin } from '../../../shared/types';
import { el } from '../../core/dom';
import { formatPrice, formatPercent } from '../../core/format';
import { CHART_SELECT, emit } from '../../core/events';

const SYM_TO_COINGECKO_KEY: Record<string, string> = {
  BTC: 'coingecko:bitcoin',
  ETH: 'coingecko:ethereum',
  SOL: 'coingecko:solana',
  XRP: 'coingecko:ripple',
  BNB: 'coingecko:binancecoin',
  DOGE: 'coingecko:dogecoin',
  ADA: 'coingecko:cardano',
  AVAX: 'coingecko:avalanche-2',
  LINK: 'coingecko:chainlink',
  HYPE: 'coingecko:hyperliquid',
  LTC: 'coingecko:litecoin',
  DOT: 'coingecko:polkadot',
  TRX: 'coingecko:tron',
  SUI: 'coingecko:sui',
  TON: 'coingecko:the-open-network',
  XLM: 'coingecko:stellar',
  HBAR: 'coingecko:hedera-hashgraph',
  UNI: 'coingecko:uniswap',
  AAVE: 'coingecko:aave',
  NEAR: 'coingecko:near'
};

interface Cell {
  root: HTMLElement;
  price: HTMLElement;
  chg: HTMLElement;
}

function symbolOf(coin: TickerCoin | null | undefined): string {
  const s = coin && typeof coin.symbol === 'string' ? coin.symbol.trim() : '';
  return s || '?';
}

function sequenceKey(coins: readonly TickerCoin[]): string {
  return coins.map(symbolOf).join(' ');
}

function resolveCanonicalKey(symbol: string, ctx: AppContext): string {
  const upper = symbol.toUpperCase();
  const known = SYM_TO_COINGECKO_KEY[upper];
  if (known) return known;
  const crypto = ctx?.store?.get?.('crypto') ?? [];
  const hit = crypto.find((q) => q?.symbol?.toUpperCase() === upper);
  if (hit?.key) return hit.key;
  return `coingecko:${symbol.toLowerCase()}`;
}

function buildCell(coin: TickerCoin, ctx: AppContext, duplicate: boolean): Cell {
  const symbol = symbolOf(coin);
  const sym = el('span', { class: 'ticker__sym', text: symbol + ':' });
  const price = el('span', { class: 'ticker__price', text: formatPrice(coin?.price) });
  const chg = el('span', { class: 'ticker__chg', text: '(' + formatPercent(coin?.change24h) + ')' });
  const selectable = symbol !== '?';
  const attrs: Record<string, string | number | boolean> = {
    class: selectable ? 'ticker__item ticker__item--pick' : 'ticker__item',
    title: selectable ? `Click to chart ${symbol}` : ''
  };
  if (selectable && !duplicate) {
    attrs.role = 'button';
    attrs.tabindex = 0;
  }
  if (duplicate) {
    attrs['aria-hidden'] = 'true';
  }
  const root = el('span', attrs, sym, price, chg);
  if (selectable) {
    const pick = (): void => {
      emit(CHART_SELECT, { key: resolveCanonicalKey(symbol, ctx), symbol });
    };
    root.addEventListener('click', pick);
    if (!duplicate) {
      root.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pick();
        }
      });
    }
  }
  applyChange(root, coin?.change24h);
  return { root, price, chg };
}

function applyChange(root: HTMLElement, change24h: number | null | undefined): void {
  const up = typeof change24h === 'number' && Number.isFinite(change24h) && change24h >= 0;
  const down = typeof change24h === 'number' && Number.isFinite(change24h) && change24h < 0;
  root.classList.toggle('is-up', up);
  root.classList.toggle('is-down', down);
}

export function mountMarketTicker(container: HTMLElement, ctx: AppContext): void {
  if (!container) return;

  // Tear down any previous mount BEFORE registering new listeners/subscriptions.
  const host = container as HTMLElement & { __tickerUnsub?: () => void };
  host.__tickerUnsub?.();

  const track = el('div', { class: 'ticker__track', 'aria-hidden': 'false' });
  const empty = el('div', { class: 'ticker__empty', text: 'Awaiting market feed...' });
  container.replaceChildren(track, empty);

  let lastKey = '';
  let cellsA: Cell[] = [];
  let cellsB: Cell[] = [];

  const syncPaused = (): void => {
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    track.dataset.paused = hidden ? 'true' : 'false';
  };
  syncPaused();
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', syncPaused);
  }

  const render = (raw: readonly TickerCoin[] | null | undefined): void => {
    const coins: TickerCoin[] = Array.isArray(raw) ? raw.filter((c): c is TickerCoin => !!c) : [];

    if (coins.length === 0) {
      track.replaceChildren();
      track.style.display = 'none';
      empty.style.display = '';
      lastKey = '';
      cellsA = [];
      cellsB = [];
      return;
    }

    empty.style.display = 'none';
    track.style.display = '';

    const key = sequenceKey(coins);
    if (key === lastKey && cellsA.length === coins.length && cellsB.length === coins.length) {
      for (let i = 0; i < coins.length; i++) {
        const coin = coins[i];
        const price = formatPrice(coin?.price);
        const chg = '(' + formatPercent(coin?.change24h) + ')';
        const a = cellsA[i];
        const b = cellsB[i];
        if (a) {
          if (a.price.textContent !== price) a.price.textContent = price;
          if (a.chg.textContent !== chg) a.chg.textContent = chg;
          applyChange(a.root, coin?.change24h);
        }
        if (b) {
          if (b.price.textContent !== price) b.price.textContent = price;
          if (b.chg.textContent !== chg) b.chg.textContent = chg;
          applyChange(b.root, coin?.change24h);
        }
      }
      return;
    }

    cellsA = coins.map((c) => buildCell(c, ctx, false));
    cellsB = coins.map((c) => buildCell(c, ctx, true));
    const nodes: Node[] = [];
    for (const c of cellsA) nodes.push(c.root);
    for (const c of cellsB) nodes.push(c.root);
    track.replaceChildren(...nodes);
    lastKey = key;
  };

  const unsub = ctx.store.subscribe('ticker', render);
  host.__tickerUnsub = () => {
    unsub();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', syncPaused);
    }
  };
}
