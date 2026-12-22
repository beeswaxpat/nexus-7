// Minimal static file server for the built renderer. The packaged app loads the
// renderer over http://127.0.0.1:<port> instead of file:// so that embedded YouTube
// players get a valid origin and stop throwing Error 153. Localhost-only, no external
// exposure, GET/HEAD only, nosniff header, clean close handle.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8'
};

export interface RendererServer {
  url: string;
  close: () => void;
}

/** Start a localhost static server rooted at rootDir; resolves to its URL + close handle. */
export function startRendererServer(rootDir: string): Promise<RendererServer> {
  const root = normalize(rootDir);
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      void (async () => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.statusCode = 405;
          res.setHeader('Allow', 'GET, HEAD');
          res.end('method not allowed');
          return;
        }
        let urlPath: string;
        try {
          urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
        } catch {
          res.statusCode = 400;
          res.end('bad request');
          return;
        }
        try {
          const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
          let target = normalize(join(root, rel));
          if (target !== root && !target.startsWith(root + sep)) {
            res.statusCode = 403;
            res.end('forbidden');
            return;
          }
          if (!existsSync(target) || statSync(target).isDirectory()) target = join(root, 'index.html');
          const data = await readFile(target);
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME[extname(target).toLowerCase()] ?? 'application/octet-stream');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (req.method === 'HEAD') res.end();
          else res.end(data);
        } catch {
          res.statusCode = 500;
          res.end('error');
        }
      })();
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve({
          url: `http://127.0.0.1:${addr.port}`,
          close: () => {
            try {
              server.close();
            } catch {
              /* ignore */
            }
          }
        });
      } else {
        reject(new Error('renderer server: no address'));
      }
    });
  });
}
