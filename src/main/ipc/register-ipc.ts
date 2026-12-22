// Registers all request/response IPC handlers. Push channels are emitted by the
// scheduler, not here. Renderer talks to these via the preload `window.nexus`.
// Idempotent across window recreation (macOS activate) and validates sender frame
// + argument shapes at the Electron IPC boundary.

import { BrowserWindow, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '../../shared/ipc-channels';
import type { ChartInterval, Settings } from '../../shared/types';
import { cache } from '../data/cache';
import { resolveAsset } from '../data/asset-resolver';
import { resolveLiveStream } from '../data/adapters/youtube-live';
import { fetchAssetCandles } from '../data/adapters/chart-candles';
import { fetchRadioNowPlaying } from '../data/adapters/radio-meta';
import { addAsset, getSettings, removeAsset, setSettings } from '../store/settings-store';
import { clearChatPassphrase, getChatPassphrase, setChatPassphrase } from '../store/secret-store';
import { notifySettingsChanged } from '../data/scheduler';
import { createChatRelay } from '../chat-relay';

const VALID_INTERVALS = new Set<ChartInterval>(['1m', '5m', '15m', '1h', '4h', '1d']);
const HANDLE_CHANNELS = [
  IPC.DATA_GET_SNAPSHOT,
  IPC.DATA_REFRESH,
  IPC.ASSET_RESOLVE,
  IPC.YOUTUBE_RESOLVE_LIVE,
  IPC.CHART_FETCH_HISTORY,
  IPC.RADIO_NOW_PLAYING,
  IPC.CHAT_PASSPHRASE_GET,
  IPC.CHAT_PASSPHRASE_SET,
  IPC.CHAT_PASSPHRASE_CLEAR,
  IPC.ASSET_ADD,
  IPC.ASSET_REMOVE,
  IPC.SETTINGS_GET,
  IPC.SETTINGS_SET,
  IPC.OPEN_EXTERNAL,
  IPC.WINDOW_GET_STATE
] as const;

const ON_CHANNELS = [
  IPC.WINDOW_MINIMIZE,
  IPC.WINDOW_MAXIMIZE_TOGGLE,
  IPC.WINDOW_CLOSE,
  IPC.WINDOW_FULLSCREEN_TOGGLE,
  IPC.CHAT_CONNECT,
  IPC.CHAT_PUBLISH,
  IPC.CHAT_DISCONNECT
] as const;

/** Verify an IPC call originated from our top-level dashboard frame, never an iframe. */
function isMainFrame(win: BrowserWindow, e: IpcMainInvokeEvent | IpcMainEvent): boolean {
  if (win.isDestroyed()) return false;
  return e.senderFrame === win.webContents.mainFrame;
}

/** Wire every ipcMain.handle and ipcMain.on cleanly. Idempotent across window recreation. */
export function registerIpc(win: BrowserWindow): void {
  for (const ch of HANDLE_CHANNELS) ipcMain.removeHandler(ch);
  for (const ch of ON_CHANNELS) ipcMain.removeAllListeners(ch);

  ipcMain.handle(IPC.DATA_GET_SNAPSHOT, (e) => {
    if (!isMainFrame(win, e)) return cache.snapshot();
    return cache.snapshot();
  });

  ipcMain.handle(IPC.DATA_REFRESH, (e) => {
    if (!isMainFrame(win, e)) return { ok: false };
    const snap = cache.snapshot();
    if (!win.isDestroyed()) {
      win.webContents.send(IPC.PUSH_CRYPTO, snap.crypto);
      win.webContents.send(IPC.PUSH_STOCKS, snap.stocks);
      if (snap.fng) win.webContents.send(IPC.PUSH_FNG, snap.fng);
      win.webContents.send(IPC.PUSH_NEWS, snap.news);
      win.webContents.send(IPC.PUSH_TICKER, snap.ticker);
      win.webContents.send(IPC.PUSH_CANDLES_INIT, snap.candles);
      win.webContents.send(IPC.PUSH_SATS, snap.sats);
    }
    return { ok: true };
  });

  ipcMain.handle(IPC.ASSET_RESOLVE, (e, query: unknown) => {
    if (!isMainFrame(win, e) || typeof query !== 'string') {
      return { ok: false, error: 'Invalid query' };
    }
    const clean = query.trim().slice(0, 128);
    if (!clean) return { ok: false, error: 'Empty query' };
    return resolveAsset(clean);
  });

  ipcMain.handle(IPC.YOUTUBE_RESOLVE_LIVE, (e, src: unknown, fallbackSrc?: unknown) => {
    if (!isMainFrame(win, e)) return { ok: false, reason: 'Blocked frame' };
    return resolveLiveStream(
      typeof src === 'string' ? src.slice(0, 512) : '',
      typeof fallbackSrc === 'string' ? fallbackSrc.slice(0, 512) : undefined
    );
  });

  ipcMain.handle(IPC.CHART_FETCH_HISTORY, (e, key: unknown, symbol: unknown, interval: unknown) => {
    if (!isMainFrame(win, e)) {
      return { ok: false, key: '', symbol: '', interval: '1m', candles: [], liveCapable: false, source: 'none' };
    }
    const safeKey = typeof key === 'string' ? key.slice(0, 128) : 'coingecko:bitcoin';
    const safeSym = typeof symbol === 'string' ? symbol.slice(0, 32) : '';
    const safeInt: ChartInterval =
      typeof interval === 'string' && VALID_INTERVALS.has(interval as ChartInterval)
        ? (interval as ChartInterval)
        : '1m';
    return fetchAssetCandles(safeKey, safeSym, safeInt);
  });

  ipcMain.handle(IPC.RADIO_NOW_PLAYING, (e) => {
    if (!isMainFrame(win, e)) return { tracks: {}, asOf: Date.now() };
    return fetchRadioNowPlaying();
  });

  ipcMain.handle(IPC.CHAT_PASSPHRASE_GET, (e) => (isMainFrame(win, e) ? getChatPassphrase() : ''));
  ipcMain.handle(IPC.CHAT_PASSPHRASE_SET, (e, passphrase: unknown) =>
    isMainFrame(win, e) && typeof passphrase === 'string' ? setChatPassphrase(passphrase) : false
  );
  ipcMain.handle(IPC.CHAT_PASSPHRASE_CLEAR, (e) => (isMainFrame(win, e) ? clearChatPassphrase() : false));

  ipcMain.handle(IPC.ASSET_ADD, (e, key: unknown): Settings => {
    if (!isMainFrame(win, e) || typeof key !== 'string') return getSettings();
    const next = addAsset(key);
    notifySettingsChanged();
    return next;
  });

  ipcMain.handle(IPC.ASSET_REMOVE, (e, key: unknown): Settings => {
    if (!isMainFrame(win, e) || typeof key !== 'string') return getSettings();
    const next = removeAsset(key);
    notifySettingsChanged();
    return next;
  });

  ipcMain.handle(IPC.SETTINGS_GET, (): Settings => getSettings());

  ipcMain.handle(IPC.SETTINGS_SET, (e, patch: unknown): Settings => {
    if (!isMainFrame(win, e)) return getSettings();
    const next = setSettings((patch ?? {}) as Partial<Settings>);
    const refetchKeys = ['friendAssets', 'ownerAssets', 'centerAsset', 'secondaryAsset'];
    if (patch && typeof patch === 'object' && refetchKeys.some((k) => Object.prototype.hasOwnProperty.call(patch, k))) {
      notifySettingsChanged();
    }
    return next;
  });

  ipcMain.handle(IPC.OPEN_EXTERNAL, async (e, url: unknown) => {
    if (!isMainFrame(win, e) || typeof url !== 'string' || url.length === 0 || url.length > 4096) {
      return { ok: false, error: 'Invalid URL' };
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'Blocked non-http(s) URL' };
      }
      if (parsed.username || parsed.password) {
        return { ok: false, error: 'Blocked URL with embedded credentials' };
      }
      await shell.openExternal(parsed.href);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  // --- window controls (frameless custom titlebar) -------------------------
  ipcMain.handle(IPC.WINDOW_GET_STATE, (e) => {
    if (!isMainFrame(win, e)) return { maximized: false, fullscreen: false };
    return { maximized: win.isMaximized(), fullscreen: win.isFullScreen() };
  });
  ipcMain.on(IPC.WINDOW_MINIMIZE, (e) => {
    if (isMainFrame(win, e)) win.minimize();
  });
  ipcMain.on(IPC.WINDOW_MAXIMIZE_TOGGLE, (e) => {
    if (!isMainFrame(win, e)) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on(IPC.WINDOW_CLOSE, (e) => {
    if (isMainFrame(win, e)) win.close();
  });
  const sendWindowStates = (): void => {
    if (win.isDestroyed()) return;
    win.webContents.send(IPC.WINDOW_MAXIMIZE_STATE, win.isMaximized());
    win.webContents.send(IPC.WINDOW_FULLSCREEN_STATE, win.isFullScreen());
  };
  win.on('maximize', sendWindowStates);
  win.on('unmaximize', sendWindowStates);
  win.webContents.on('did-finish-load', sendWindowStates);

  ipcMain.on(IPC.WINDOW_FULLSCREEN_TOGGLE, (e) => {
    if (isMainFrame(win, e)) win.setFullScreen(!win.isFullScreen());
  });
  win.on('enter-full-screen', () => {
    if (!win.isDestroyed()) win.webContents.send(IPC.WINDOW_FULLSCREEN_STATE, true);
  });
  win.on('leave-full-screen', () => {
    if (!win.isDestroyed()) win.webContents.send(IPC.WINDOW_FULLSCREEN_STATE, false);
  });

  // --- encrypted chat transport (MQTT runs here in MAIN; crypto stays in renderer) ---
  const chat = createChatRelay(win);
  ipcMain.on(IPC.CHAT_CONNECT, (e, topic: unknown) => {
    if (isMainFrame(win, e) && typeof topic === 'string') chat.connect(topic);
  });
  ipcMain.on(IPC.CHAT_PUBLISH, (e, wireB64: unknown) => {
    if (isMainFrame(win, e) && typeof wireB64 === 'string') chat.publish(wireB64);
  });
  ipcMain.on(IPC.CHAT_DISCONNECT, (e) => {
    if (isMainFrame(win, e)) chat.disconnect();
  });
  win.on('closed', () => chat.dispose());
}
