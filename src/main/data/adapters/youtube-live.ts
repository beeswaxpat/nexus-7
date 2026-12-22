// Main-process YouTube live stream resolver.
// Accepts a YouTube video URL, /embed/<id>, /live/<id>, bare UC... channel id,
// or @handle, fetches the watch / channel /live HTML, parses ytInitialPlayerResponse
// JSON cleanly, verifies playabilityStatus.status === 'OK', playableInEmbed !== false,
// and (for channel /live URLs) isLive === true, returning the active embeddable videoId.
// Features: bounded LRU cache (64), negative short TTL (30s), in-flight deduplication.

import type { LiveStreamResolveResult } from '../../../shared/types';
import { httpText } from '../http';

const POSITIVE_TTL_MS = 10 * 60_000;
const NEGATIVE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 64;

const cache = new Map<string, { res: LiveStreamResolveResult; at: number; ttl: number }>();
const inFlight = new Map<string, Promise<LiveStreamResolveResult>>();

const BARE_CHANNEL_RE = /^UC[\w-]{22}$/;
const HANDLE_RE = /^@[\w.-]{2,32}$/;
const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

interface InspectTarget {
  url: string;
  isChannelLive: boolean;
}

/** Build a canonical YouTube watch or channel /live page URL to inspect. */
function inspectUrlFor(raw: string): InspectTarget | null {
  const input = raw.trim();
  if (!input || input.length > 512) return null;
  if (BARE_CHANNEL_RE.test(input)) {
    return { url: `https://www.youtube.com/channel/${input}/live`, isChannelLive: true };
  }
  if (HANDLE_RE.test(input)) {
    return { url: `https://www.youtube.com/@${encodeURIComponent(input.slice(1))}/live`, isChannelLive: true };
  }
  if (VIDEO_ID_RE.test(input)) {
    return { url: `https://www.youtube.com/watch?v=${input}`, isChannelLive: false };
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'youtu.be') {
    const id = url.pathname.replace(/^\/+/, '').split('/')[0] ?? '';
    return VIDEO_ID_RE.test(id) ? { url: `https://www.youtube.com/watch?v=${id}`, isChannelLive: false } : null;
  }
  if (host !== 'youtube.com' && host !== 'm.youtube.com' && host !== 'youtube-nocookie.com') {
    return null;
  }
  if (url.pathname === '/watch') {
    const v = url.searchParams.get('v') ?? '';
    return VIDEO_ID_RE.test(v) ? { url: `https://www.youtube.com/watch?v=${v}`, isChannelLive: false } : null;
  }
  if (url.pathname.startsWith('/embed/')) {
    const tail = url.pathname.slice('/embed/'.length).split('/')[0] ?? '';
    if (tail === 'live_stream') {
      const ch = url.searchParams.get('channel') ?? '';
      return BARE_CHANNEL_RE.test(ch)
        ? { url: `https://www.youtube.com/channel/${ch}/live`, isChannelLive: true }
        : null;
    }
    return VIDEO_ID_RE.test(tail) ? { url: `https://www.youtube.com/watch?v=${tail}`, isChannelLive: false } : null;
  }
  if (url.pathname.startsWith('/live/')) {
    const id = url.pathname.slice('/live/'.length).split('/')[0] ?? '';
    return VIDEO_ID_RE.test(id) ? { url: `https://www.youtube.com/watch?v=${id}`, isChannelLive: false } : null;
  }
  const segs = url.pathname.replace(/^\/+|\/+$/g, '').split('/');
  if (segs[0] === 'channel' && BARE_CHANNEL_RE.test(segs[1] ?? '')) {
    return { url: `https://www.youtube.com/channel/${segs[1]}/live`, isChannelLive: true };
  }
  if (segs[0] && HANDLE_RE.test(segs[0])) {
    return { url: `https://www.youtube.com/@${encodeURIComponent(segs[0].slice(1))}/live`, isChannelLive: true };
  }
  return null;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function buildEmbedUrl(videoId: string): string {
  const u = new URL(`https://www.youtube.com/embed/${videoId}`);
  u.searchParams.set('autoplay', '1');
  u.searchParams.set('mute', '1');
  u.searchParams.set('playsinline', '1');
  u.searchParams.set('enablejsapi', '1');
  u.searchParams.set('rel', '0');
  return u.toString();
}

interface PlayerResponse {
  playabilityStatus?: {
    status?: string;
    playableInEmbed?: boolean;
    reason?: string;
  };
  videoDetails?: {
    videoId?: string;
    title?: string;
    isLive?: boolean;
    isLiveContent?: boolean;
  };
  microformat?: {
    playerMicroformatRenderer?: {
      liveBroadcastDetails?: {
        isLiveNow?: boolean;
      };
    };
  };
}

/** Extract ytInitialPlayerResponse JSON via a bounded balanced-brace scan. */
function extractPlayerResponse(html: string): PlayerResponse | null {
  const marker = 'ytInitialPlayerResponse';
  let pos = 0;
  while (pos < html.length) {
    const idx = html.indexOf(marker, pos);
    if (idx < 0) return null;
    const eq = html.indexOf('=', idx + marker.length);
    if (eq < 0 || eq - idx > 40) {
      pos = idx + marker.length;
      continue;
    }
    let start = eq + 1;
    while (start < html.length && /\s/.test(html[start])) start++;
    if (html[start] !== '{') {
      pos = idx + marker.length;
      continue;
    }
    let depth = 0;
    let inStr = false;
    let esc = false;
    const limit = Math.min(html.length, start + 2_000_000);
    for (let i = start; i < limit; i++) {
      const ch = html[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') {
        inStr = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(start, i + 1)) as PlayerResponse;
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }
  return null;
}

function setCache(key: string, res: LiveStreamResolveResult, ttl: number): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { res, at: Date.now(), ttl });
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

async function probeSingle(raw: string): Promise<LiveStreamResolveResult> {
  const target = inspectUrlFor(raw);
  if (!target) {
    return { ok: false, reason: 'Unsupported YouTube source' };
  }

  let html: string;
  try {
    html = await httpText(target.url, {
      timeoutMs: 9000,
      retries: 1,
      headers: {
        'Accept-Language': 'en-US,en;q=0.9',
        Accept: 'text/html,application/xhtml+xml',
        // Minimal consent cookie avoids EU consent.youtube.com interstitials.
        Cookie: 'SOCS=CAI'
      }
    });
  } catch (err) {
    return { ok: false, watchUrl: target.url, reason: err instanceof Error ? err.message : 'Network error' };
  }

  const pr = extractPlayerResponse(html);
  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  const fallbackTitle = titleMatch
    ? decodeHtmlEntities(titleMatch[1]).replace(/\s*-\s*YouTube\s*$/i, '').trim()
    : '';

  const canonicalVideo =
    html.match(/<link[^>]+rel="canonical"[^>]+href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"/i)?.[1] ??
    html.match(/<link[^>]+href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"[^>]+rel="canonical"/i)?.[1];

  const videoId = pr?.videoDetails?.videoId ?? canonicalVideo;
  const status = pr?.playabilityStatus?.status ?? '';
  const playableInEmbed = pr?.playabilityStatus?.playableInEmbed !== false;
  const isLive =
    pr?.videoDetails?.isLive === true ||
    pr?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails?.isLiveNow === true;
  const title = (pr?.videoDetails?.title ?? fallbackTitle).trim();

  if (!videoId || !VIDEO_ID_RE.test(videoId) || status !== 'OK') {
    return {
      ok: false,
      watchUrl: target.url,
      title: title || undefined,
      reason: status ? `Stream unavailable (${status})` : 'Channel currently offline'
    };
  }

  // On a channel /live endpoint, reject non-live trailers/VOD redirects.
  if (target.isChannelLive && !isLive) {
    return {
      ok: false,
      videoId,
      watchUrl: target.url,
      title: title || undefined,
      isLive: false,
      reason: 'Channel currently offline'
    };
  }

  if (!playableInEmbed) {
    return {
      ok: false,
      videoId,
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      title: title || undefined,
      isLive,
      reason: 'Stream owner disabled embedding'
    };
  }

  return {
    ok: true,
    videoId,
    embedUrl: buildEmbedUrl(videoId),
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
    title: title || undefined,
    isLive
  };
}

/**
 * Resolve a YouTube live source to a verified, currently-embeddable iframe URL.
 * Canonicalizes cache keys, deduplicates concurrent requests and tries fallback on miss.
 */
export async function resolveLiveStream(
  src: string,
  fallbackSrc?: string
): Promise<LiveStreamResolveResult> {
  const c1 = inspectUrlFor(src ?? '')?.url ?? (src ?? '').trim();
  const c2 = fallbackSrc ? (inspectUrlFor(fallbackSrc)?.url ?? fallbackSrc.trim()) : '';
  const key = `${c1}|${c2}`;

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) {
    return hit.res;
  }

  const existing = inFlight.get(key);
  if (existing) return existing;

  const job = (async (): Promise<LiveStreamResolveResult> => {
    const primary = await probeSingle(src);
    if (primary.ok) {
      setCache(key, primary, POSITIVE_TTL_MS);
      return primary;
    }

    if (fallbackSrc && fallbackSrc.trim() && c2 !== c1) {
      const fb = await probeSingle(fallbackSrc);
      if (fb.ok) {
        setCache(key, fb, POSITIVE_TTL_MS);
        return fb;
      }
      // Prefer whichever candidate gave a concrete watchUrl/videoId for "open on YouTube".
      const bestFail = !primary.videoId && fb.watchUrl ? fb : primary;
      setCache(key, bestFail, NEGATIVE_TTL_MS);
      return bestFail;
    }

    setCache(key, primary, NEGATIVE_TTL_MS);
    return primary;
  })();

  inFlight.set(key, job);
  try {
    return await job;
  } finally {
    inFlight.delete(key);
  }
}
