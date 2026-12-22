// Local price alert engine + neon HUD toast + synthesized Web Audio chime.
// Zero external dependencies, zero API keys; alerts persist in Settings.alerts.

import './alerts.css';
import type { AppContext } from '../app-context';
import type { AssetQuote, PriceAlert } from '../../shared/types';
import { el } from './dom';
import { formatPrice } from './format';
import { ALERTS_CHANGED, ALERT_PROMPT, emit } from './events';

let closeOpenAlert: (() => void) | null = null;
let alertsCleanup: (() => void) | null = null;

/** Pure evaluator: returns alerts that newly crossed their target price. */
export function evaluateAlerts(
  alerts: readonly PriceAlert[],
  quotesByKey: Map<string, AssetQuote>
): PriceAlert[] {
  const fired: PriceAlert[] = [];
  for (const a of alerts) {
    if (!a || a.triggered) continue;
    const q = quotesByKey.get(a.key) ?? quotesByKey.get(a.key.toLowerCase());
    const p = q?.price;
    if (typeof p !== 'number' || !Number.isFinite(p)) continue;
    const hit = a.direction === 'above' ? p >= a.target : p <= a.target;
    if (hit) fired.push(a);
  }
  return fired;
}

/** Adaptive suggested target value so sub-cent tokens never round to 0. */
function suggestTarget(curPrice: number, dir: 'above' | 'below'): string {
  const scaled = curPrice * (dir === 'above' ? 1.05 : 0.95);
  const dec = curPrice >= 1 ? 2 : curPrice >= 0.01 ? 5 : 8;
  return String(Number(scaled.toFixed(dec)));
}

/** Synthesize a clean three-note cyberpunk chime via Web Audio (one AudioContext per batch). */
function playAlertChime(up: boolean): void {
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ac = new Ctor();
    const now = ac.currentTime;
    const freqs = up ? [587.33, 880, 1174.66] : [523.25, 392, 293.66];
    freqs.forEach((f, idx) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.08);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.08 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.08 + 0.34);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.36);
    });
    window.setTimeout(() => void ac.close().catch(() => undefined), 900);
  } catch {
    /* ignore audio blocked */
  }
}

let toastStack: HTMLElement | null = null;
function ensureToastStack(): HTMLElement {
  if (toastStack && toastStack.isConnected) return toastStack;
  toastStack = el('div', { class: 'nx-toasts', role: 'region', 'aria-label': 'Price alerts' });
  document.body.appendChild(toastStack);
  return toastStack;
}

export function showAlertToast(alert: PriceAlert, livePrice: number): void {
  const stack = ensureToastStack();
  const up = alert.direction === 'above';
  const closeBtn = el('button', {
    class: 'nx-toast__close',
    type: 'button',
    'aria-label': 'Dismiss alert',
    text: '✕'
  });
  const card = el(
    'div',
    { class: `nx-toast nx-toast--${up ? 'up' : 'down'}` },
    el(
      'div',
      { class: 'nx-toast__body' },
      el('div', { class: 'nx-toast__tag', text: `PRICE ALERT // ${alert.symbol}` }),
      el('div', {
        class: 'nx-toast__msg',
        text: `${alert.symbol} ${up ? 'crossed above' : 'dropped below'} ${formatPrice(alert.target)} (now ${formatPrice(livePrice)})`
      })
    ),
    closeBtn
  );
  const dismiss = (): void => {
    card.classList.add('is-out');
    window.setTimeout(() => card.remove(), 220);
  };
  closeBtn.addEventListener('click', dismiss);
  stack.appendChild(card);
  window.setTimeout(dismiss, 11_000);
}

/** Open the compact Price Alert creation modal for a given asset. */
export function openAlertPrompt(
  ctx: AppContext,
  info: { key: string; symbol: string; price?: number | null }
): void {
  if (typeof document === 'undefined') return;
  closeOpenAlert?.();

  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const curPrice = typeof info.price === 'number' && Number.isFinite(info.price) ? info.price : null;
  let direction: 'above' | 'below' = 'above';
  let userEditedInput = false;
  let saving = false;

  const aboveBtn = el('button', { class: 'nx-alert-dir is-active', type: 'button', text: 'ABOVE ▲' });
  const belowBtn = el('button', { class: 'nx-alert-dir', type: 'button', text: 'BELOW ▼' });

  const input = el('input', {
    class: 'nx-alert-input',
    type: 'number',
    step: 'any',
    placeholder: curPrice != null ? String(curPrice) : 'Target USD price',
    value: curPrice != null ? suggestTarget(curPrice, 'above') : ''
  }) as HTMLInputElement;
  input.addEventListener('input', () => {
    userEditedInput = true;
  });

  const syncDir = (): void => {
    aboveBtn.classList.toggle('is-active', direction === 'above');
    belowBtn.classList.toggle('is-active', direction === 'below');
    if (!userEditedInput && curPrice != null) {
      input.value = suggestTarget(curPrice, direction);
    }
  };
  aboveBtn.addEventListener('click', () => {
    direction = 'above';
    syncDir();
  });
  belowBtn.addEventListener('click', () => {
    direction = 'below';
    syncDir();
  });

  const saveBtn = el('button', { class: 'nx-alert-save', type: 'button', text: 'ARM ALERT' }) as HTMLButtonElement;
  const closeBtn = el('button', { class: 'nx-alert-close', type: 'button', text: '✕', 'aria-label': 'Close' });

  const card = el(
    'div',
    { class: 'nx-alert-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Set alert for ${info.symbol}` },
    el(
      'div',
      { class: 'nx-alert-head' },
      el('span', { class: 'nx-alert-title', text: `PRICE ALERT // ${info.symbol}` }),
      closeBtn
    ),
    curPrice != null
      ? el('div', { class: 'nx-alert-sub', text: `Current price: ${formatPrice(curPrice)}` })
      : el('div', { class: 'nx-alert-sub', text: 'Fires a neon HUD toast + chime on cross.' }),
    el('div', { class: 'nx-alert-dirs' }, aboveBtn, belowBtn),
    input,
    saveBtn
  );

  const backdrop = el('div', { class: 'nx-alert-backdrop' }, card);

  const close = (): void => {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (closeOpenAlert === close) closeOpenAlert = null;
    if (prevFocus && prevFocus.isConnected) {
      try {
        prevFocus.focus();
      } catch {
        /* ignore */
      }
    }
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  async function commit(): Promise<void> {
    if (saving) return;
    const val = Number(input.value);
    if (!Number.isFinite(val) || val <= 0) {
      input.focus();
      return;
    }
    saving = true;
    saveBtn.disabled = true;
    const existing = Array.isArray(ctx.settings?.alerts) ? [...ctx.settings.alerts] : [];
    const nextAlert: PriceAlert = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      key: info.key,
      symbol: info.symbol.toUpperCase(),
      target: val,
      direction,
      triggered: false,
      createdAt: Date.now()
    };
    const nextList = [...existing, nextAlert].slice(-30);
    try {
      await ctx.updateSettings({ alerts: nextList });
    } catch {
      ctx.settings = { ...ctx.settings, alerts: nextList };
    }
    emit(ALERTS_CHANGED);
    close();
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void commit();
    }
  });
  closeBtn.addEventListener('click', close);
  saveBtn.addEventListener('click', () => void commit());
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  closeOpenAlert = close;
  input.focus();
  input.select();
}

/** Mount the live price alert watcher (idempotent; tears down any prior mount). */
export function mountAlerts(ctx: AppContext): void {
  alertsCleanup?.();
  const firedSessionIds = new Set<string>();

  const check = (): void => {
    const alerts = ctx?.settings?.alerts;
    if (!Array.isArray(alerts) || alerts.length === 0) return;

    const map = new Map<string, AssetQuote>();
    for (const q of ctx.store.get('crypto') ?? []) {
      if (q && q.key) {
        map.set(q.key, q);
        map.set(q.key.toLowerCase(), q);
      }
    }
    for (const q of ctx.store.get('stocks') ?? []) {
      if (q && q.key) {
        map.set(q.key, q);
        map.set(q.key.toLowerCase(), q);
      }
    }

    const fired = evaluateAlerts(alerts, map).filter((a) => !firedSessionIds.has(a.id));
    if (fired.length === 0) return;

    const firedIds = new Set(fired.map((f) => f.id));
    for (const id of firedIds) firedSessionIds.add(id);

    const nextList = alerts.map((a) => (firedIds.has(a.id) ? { ...a, triggered: true } : a));
    ctx.settings = { ...ctx.settings, alerts: nextList };
    void ctx.updateSettings({ alerts: nextList }).catch(() => undefined);
    emit(ALERTS_CHANGED);

    // One chime per tick batch avoids spawning multiple concurrent AudioContexts.
    playAlertChime(fired.some((f) => f.direction === 'above'));
    for (const f of fired) {
      const q = map.get(f.key) ?? map.get(f.key.toLowerCase());
      showAlertToast(f, q?.price ?? f.target);
    }
  };

  const onPrompt = (e: Event): void => {
    const d = (e as CustomEvent<{ key?: string; symbol?: string; price?: number | null }>).detail;
    if (d && d.key && d.symbol) openAlertPrompt(ctx, { key: d.key, symbol: d.symbol, price: d.price });
  };

  const unsubCrypto = ctx.store.subscribe('crypto', check);
  const unsubStocks = ctx.store.subscribe('stocks', check);
  window.addEventListener(ALERTS_CHANGED, check);
  window.addEventListener(ALERT_PROMPT, onPrompt);

  alertsCleanup = () => {
    unsubCrypto?.();
    unsubStocks?.();
    window.removeEventListener(ALERTS_CHANGED, check);
    window.removeEventListener(ALERT_PROMPT, onPrompt);
  };
}
