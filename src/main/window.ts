// Creates the single fullscreen, frameless main window. Dev loads the Vite server
// at :5173; prod loads the built renderer from dist-renderer. Security hardened:
// contextIsolation on, nodeIntegration off, webviewTag off, preload bridge only,
// strict top-frame origin pinning to the exact ephemeral renderer server origin.

import { app, BrowserWindow, shell } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startRendererServer, type RendererServer } from './server';

const DEV_URL = 'http://localhost:5173';

function isDev(): boolean {
  if (app.isPackaged) return false;
  return process.env.VITE_DEV_SERVER !== '0';
}

export function createMainWindow(): BrowserWindow {
  const iconPath = join(__dirname, '../../assets/icon.png');
  const win = new BrowserWindow({
    frame: false,
    backgroundColor: '#05060a',
    show: false,
    minWidth: 1024,
    minHeight: 640,
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // sandbox MUST be false: preload is tsc-compiled CommonJS that requires
      // ../shared/ipc-channels. Isolation stays strong via contextIsolation + nodeIntegration:false.
      sandbox: false,
      webviewTag: false
    }
  });

  win.once('ready-to-show', () => win.show());

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password) {
        void shell.openExternal(parsed.href);
      }
    } catch {
      // ignore malformed url
    }
    return { action: 'deny' };
  });

  // Pin top-frame navigation strictly to the exact booted origin (never arbitrary
  // localhost ports or arbitrary file:// paths).
  let allowedOrigin: string | null = isDev() ? new URL(DEV_URL).origin : null;
  let allowedFileUrl: string | null = null;
  let rendererServer: RendererServer | null = null;

  const guardNavigation = (e: Electron.Event, url: string): void => {
    try {
      const target = new URL(url);
      const okOrigin = allowedOrigin !== null && target.origin === allowedOrigin;
      const okFile = allowedFileUrl !== null && target.href === allowedFileUrl;
      if (!okOrigin && !okFile) e.preventDefault();
    } catch {
      e.preventDefault();
    }
  };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);

  win.on('closed', () => {
    rendererServer?.close();
    rendererServer = null;
  });

  if (isDev()) {
    void win.loadURL(DEV_URL);
  } else {
    const root = join(__dirname, '../../dist-renderer');
    const fallbackIndex = join(root, 'index.html');
    startRendererServer(root)
      .then((srv) => {
        rendererServer = srv;
        allowedOrigin = new URL(srv.url).origin;
        if (!win.isDestroyed()) return win.loadURL(srv.url);
        srv.close();
        return undefined;
      })
      .catch((err) => {
        console.error('[window] renderer server failed, using file://', err);
        allowedFileUrl = pathToFileURL(fallbackIndex).href;
        if (!win.isDestroyed()) void win.loadFile(fallbackIndex);
      });
  }

  win.maximize();
  return win;
}
