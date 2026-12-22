// Fetch helper used by every main-process adapter. Uses Node/Electron global fetch
// with a timeout that covers BOTH headers AND body consumption, one backoff retry,
// a 5 MB body ceiling and a desktop UA so public APIs answer reliably.

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 NEXUS-7';

const TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

export interface HttpOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  maxBytes?: number;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readTextBounded(res: Response, maxBytes: number): Promise<string> {
  const lenHeader = res.headers.get('content-length');
  if (lenHeader) {
    const n = Number(lenHeader);
    if (Number.isFinite(n) && n > maxBytes) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Response exceeds ${maxBytes} bytes`);
    }
  }
  if (!res.body) return await res.text();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Response exceeds ${maxBytes} bytes`);
      }
      out += decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
    return out;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* ignore */
    }
  }
}

async function fetchWithTimeout(
  url: string,
  opts: HttpOptions,
  consumeBody: boolean
): Promise<{ res: Response; text?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': DESKTOP_UA,
        Accept: 'application/json,text/*;q=0.9,*/*;q=0.8',
        ...opts.headers
      },
      signal: controller.signal
    });
    if (!consumeBody) return { res };
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { res };
    }
    const text = await readTextBounded(res, opts.maxBytes ?? MAX_BODY_BYTES);
    return { res, text };
  } finally {
    clearTimeout(timer);
  }
}

async function runWithRetries(
  url: string,
  opts: HttpOptions,
  consumeBody: boolean
): Promise<{ res: Response; text?: string }> {
  const retries = opts.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    let result: { res: Response; text?: string };
    try {
      result = await fetchWithTimeout(url, opts, consumeBody);
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await delay(500 * Math.pow(2, attempt));
      continue;
    }
    if (result.res.ok) return result;
    if (result.res.status !== 429 && result.res.status < 500) {
      await result.res.body?.cancel().catch(() => undefined);
      throw new Error(`HTTP ${result.res.status} for ${url}`);
    }
    await result.res.body?.cancel().catch(() => undefined);
    lastErr = new Error(`HTTP ${result.res.status} for ${url}`);
    if (attempt < retries) await delay(500 * Math.pow(2, attempt));
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/** Fetch with timeout + one backoff retry. Throws on non-2xx or network error. */
export async function httpGet(url: string, opts: HttpOptions = {}): Promise<Response> {
  const { res } = await runWithRetries(url, opts, false);
  return res;
}

/** Convenience: GET + return text (timeout covers both headers and body). */
export async function httpText(url: string, opts: HttpOptions = {}): Promise<string> {
  const { text } = await runWithRetries(url, opts, true);
  return text ?? '';
}

/** Convenience: GET + parse JSON (timeout covers both headers and body). */
export async function httpJson<T = unknown>(url: string, opts: HttpOptions = {}): Promise<T> {
  const txt = await httpText(url, opts);
  return JSON.parse(txt) as T;
}
