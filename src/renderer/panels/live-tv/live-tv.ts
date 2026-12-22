// Live-stream player behind BOTH the TV tab and the MONITOR tab.
// Gemini Neon v0.2 upgrade:
//   - Preflights every channel/video through the main-process YouTube resolver
//     (bridge.resolveLiveStream) so bare UC... IDs and @handles resolve straight
//     to the CURRENT active embeddable videoId (eliminating broken /embed/live_stream
//     and expired 24/7 video IDs).
//   - Auto-heals via optional per-preset fallback channels when a fixed video restarts.
//   - Adds NEXT and SCAN (45s auto-cycle) controls + active preset highlight.
//   - Keeps toEmbedUrl / toWatchUrl 100% compatible with existing unit tests.

import './live-tv.css';

import type { AppContext } from '../../app-context';
import { el, mount } from '../../core/dom';
import { DEFAULT_LIVE_TV_URL } from '../../../shared/constants';

const LOAD_TIMEOUT_MS = 9000;
const AUTO_SCAN_MS = 45_000;

export interface LivePreset {
  label: string;
  src: string;
  fallback?: string;
}

export function toEmbedUrl(raw: string | null | undefined): string | null {
  const input = (raw ?? '').trim();
  if (!input) return null;

  // Bare channel id (e.g. "UCvJJ_dzjViJCoLf5uKUTwoA")
  if (/^UC[\w-]{20,}$/.test(input)) {
    return withPlaybackParams(
      `https://www.youtube.com/embed/live_stream?channel=${encodeURIComponent(input)}`
    );
  }

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const isYouTube =
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'youtu.be';
  if (!isYouTube) return null;

  if (host === 'youtu.be') {
    const id = url.pathname.replace(/^\/+/, '').split('/')[0];
    return id ? withPlaybackParams(`https://www.youtube.com/embed/${id}`) : null;
  }

  if (url.pathname.startsWith('/embed/')) {
    return withPlaybackParams(`https://www.youtube.com${url.pathname}${url.search}`);
  }

  if (url.pathname === '/watch') {
    const id = url.searchParams.get('v');
    return id ? withPlaybackParams(`https://www.youtube.com/embed/${id}`) : null;
  }

  if (url.pathname.startsWith('/live/')) {
    const id = url.pathname.slice('/live/'.length).split('/')[0];
    return id ? withPlaybackParams(`https://www.youtube.com/embed/${id}`) : null;
  }

  return null;
}

function withPlaybackParams(embed: string): string {
  let url: URL;
  try {
    url = new URL(embed);
  } catch {
    return embed;
  }
  url.searchParams.set('autoplay', '1');
  url.searchParams.set('mute', '1');
  url.searchParams.set('playsinline', '1');
  url.searchParams.set('enablejsapi', '1');
  if (!url.searchParams.has('rel')) url.searchParams.set('rel', '0');
  return url.toString();
}

export interface LiveTvOptions {
  settingsKey: 'liveTvUrl' | 'monitorUrl';
  defaultUrl: string;
  presets: ReadonlyArray<LivePreset>;
  title?: string;
}

// Verified live & embeddable 24/7 finance and world news feeds.
// Channel IDs / @handles auto-resolve in main to the exact live videoId.
const TV_PRESETS: ReadonlyArray<LivePreset> = [
  { label: 'Yahoo Finance', src: '@YahooFinance', fallback: 'https://www.youtube.com/embed/KQp-e_XQnDE' },
  { label: 'Bloomberg', src: 'UCIALMKvObZNtJ6AmdCLP7Lg' },
  { label: 'Bitcoin Live', src: 'UCObE3J0qQ0DzcouV1w4DlGg' },
  { label: 'Sky News', src: 'UCoMdktPbSTixAyNGwb-UYkQ' },
  { label: 'DW News', src: 'UCknLrEdhRCp1aegoMqRaCZg' },
  { label: 'France 24', src: 'UCQfwfsi5VrQ8yKZ-UWmAEFg' },
  { label: 'Al Jazeera', src: 'UCNye-wNBqNL5ZzHSJj3l8Bg' },
  { label: 'NHK World', src: '@NHKWORLDJAPAN', fallback: 'UCSPEjw8F2nQDtmHAPMMT7_A' },
  { label: 'CNA Asia', src: '@channelnewsasia', fallback: 'UCo8bcnLyZH8tBIH9V1mLgqQ' },
  { label: 'LiveNOW FOX', src: 'UCJg9wBPyKMNA5sRDnvzmkdg' },
  { label: 'NBC News', src: '@NBCNews', fallback: 'UCeY0bbntWzzVIaj2z3QigXg' },
  { label: 'Euronews', src: '@euronews', fallback: 'UCSrZ3UV4jOidv8ppoVuvW9Q' }
];

function safeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

export function mountLiveTv(container: HTMLElement, ctx: AppContext, opts?: LiveTvOptions): void {
  if (!container) return;
  const host = container as HTMLElement & { __liveTvDispose?: () => void };
  host.__liveTvDispose?.();

  const settingsKey = opts?.settingsKey ?? 'liveTvUrl';
  const defaultUrl = opts?.defaultUrl ?? DEFAULT_LIVE_TV_URL;
  const PRESETS = opts?.presets ?? TV_PRESETS;
  const savedUrl = (ctx?.settings?.[settingsKey] ?? '').trim();
  // If a legacy saved URL belonged to a dead preset (e.g. old EarthCam IDs), start clean on defaultUrl
  const LEGACY_DEAD = new Set([
    'https://www.youtube.com/embed/z-jYdOIKcTQ',
    'https://www.youtube.com/embed/M3EYAY2MftI',
    'https://www.youtube.com/embed/u4UZ4UvZXrg',
    'https://www.youtube.com/embed/1EiC9bvVGnk',
    'https://www.youtube.com/embed/N609loYkFJo',
    'UC2Sk0aXLq3ADkH_USGPKT_Q',
    'UCrp_UI8XtuYfpiqluWLD7Lw'
  ]);
  const currentRaw = savedUrl && !LEGACY_DEAD.has(savedUrl) ? savedUrl : defaultUrl;

  // --- structure ---------------------------------------------------------
  const frameWrap = el('div', { class: 'live-tv__frame' });
  const chLabel = settingsKey === 'monitorUrl' ? 'CH-03' : 'CH-01';
  const hdPrefix = (opts?.title ?? '').trim() || 'SHIPBOARD RECEIVER';
  const tvOverlay = el('div', { class: 'live-tv__crt', 'aria-hidden': 'true' });
  const hdLabel = el('span', { class: 'live-tv__hd-label', text: hdPrefix + ' // ' + chLabel });
  const tvHeader = el(
    'div',
    { class: 'live-tv__bezel-hd', 'aria-hidden': 'true' },
    el('span', { class: 'live-tv__led' }),
    hdLabel
  );
  const frameInner = el('div', { class: 'live-tv__inner' });
  frameWrap.append(tvOverlay, tvHeader, frameInner);

  const fallback = el('div', { class: 'live-tv__fallback', hidden: true });

  const unmuteBtn = el('button', {
    class: 'live-tv__btn live-tv__unmute',
    type: 'button',
    title: 'Unmute the live stream',
    'aria-label': 'Unmute the live stream'
  }, 'Unmute') as HTMLButtonElement;

  const nextBtn = el('button', {
    class: 'live-tv__btn live-tv__next',
    type: 'button',
    title: 'Next live feed'
  }, 'Next ▸') as HTMLButtonElement;

  const scanBtn = el('button', {
    class: 'live-tv__btn live-tv__scan',
    type: 'button',
    title: 'Auto-cycle feeds every 45 seconds'
  }, 'Scan') as HTMLButtonElement;

  const sourceInput = el('input', {
    class: 'live-tv__source-input',
    type: 'text',
    spellcheck: false,
    autocomplete: 'off',
    placeholder: 'YouTube URL, @handle or channel id',
    'aria-label': 'Live stream source',
    value: currentRaw
  }) as HTMLInputElement;

  const saveBtn = el('button', {
    class: 'live-tv__btn live-tv__save',
    type: 'button',
    title: 'Save this source'
  }, 'Set') as HTMLButtonElement;

  let resolvedWatchUrl: string | null = null;
  const popOutBtn = el('button', {
    class: 'live-tv__btn live-tv__popout',
    type: 'button',
    title: 'Open the current stream on YouTube'
  }, 'Open ↗') as HTMLButtonElement;
  popOutBtn.addEventListener('click', () => {
    const target = resolvedWatchUrl ?? toWatchUrl(sourceInput.value.trim() || defaultUrl);
    if (target && ctx?.bridge?.openExternal) void ctx.bridge.openExternal(target);
  });

  let activePresetIdx = Math.max(0, PRESETS.findIndex((p) => p.src === currentRaw));
  const presetBtns: HTMLButtonElement[] = [];
  const presets = el(
    'div',
    { class: 'live-tv__presets' },
    ...PRESETS.map((preset, idx) => {
      const b = el('button', {
        class: 'live-tv__preset',
        type: 'button',
        title: 'Switch to ' + preset.label
      }, preset.label) as HTMLButtonElement;
      b.addEventListener('click', () => {
        activePresetIdx = idx;
        sourceInput.value = preset.src;
        applySource(preset);
      });
      presetBtns.push(b);
      return b;
    })
  );

  presets.addEventListener(
    'wheel',
    (ev) => {
      if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
        ev.preventDefault();
        presets.scrollLeft += ev.deltaY;
      }
    },
    { passive: false }
  );

  function syncPresetHighlight(src: string): void {
    presetBtns.forEach((b, i) => {
      const on = PRESETS[i].src === src || PRESETS[i].fallback === src;
      b.classList.toggle('is-active', on);
      if (on) {
        activePresetIdx = i;
        b.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
    });
  }

  const controls = el('div', { class: 'live-tv__controls' },
    unmuteBtn,
    nextBtn,
    scanBtn,
    popOutBtn,
    sourceInput,
    saveBtn
  );

  const root = el('div', { class: 'live-tv' },
    frameWrap,
    fallback,
    presets,
    controls
  );

  // --- iframe lifecycle + main-process live resolution -------------------
  let iframe: HTMLIFrameElement | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let scanTimer: ReturnType<typeof setInterval> | null = null;
  let scanning = false;
  let loadSeq = 0;

  const clearWatchdog = (): void => {
    if (watchdog != null) {
      clearTimeout(watchdog);
      watchdog = null;
    }
  };

  const stepPreset = (persistChoice: boolean): void => {
    if (PRESETS.length === 0) return;
    activePresetIdx = (activePresetIdx + 1) % PRESETS.length;
    const p = PRESETS[activePresetIdx];
    sourceInput.value = p.src;
    applySource(p, persistChoice);
  };

  nextBtn.addEventListener('click', () => stepPreset(true));
  scanBtn.addEventListener('click', () => {
    scanning = !scanning;
    scanBtn.classList.toggle('is-active', scanning);
    scanBtn.textContent = scanning ? 'Scan On' : 'Scan';
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    if (scanning) {
      scanTimer = setInterval(() => {
        if (!root.isConnected) {
          if (scanTimer) {
            clearInterval(scanTimer);
            scanTimer = null;
          }
          return;
        }
        if (!document.hidden && !root.closest('[hidden]')) stepPreset(false);
      }, AUTO_SCAN_MS);
    }
  });

  const showFallback = (rawUrl: string, reason?: string): void => {
    clearWatchdog();
    if (iframe) {
      iframe.remove();
      iframe = null;
    }
    frameWrap.hidden = true;
    unmuteBtn.disabled = true;

    const watchUrl = safeHttpUrl(resolvedWatchUrl ?? toWatchUrl(rawUrl));
    const link = el('a', {
      class: 'live-tv__fallback-link',
      href: watchUrl ?? '#',
      rel: 'noopener noreferrer'
    }, 'open on YouTube');
    link.addEventListener('click', (ev) => {
      ev.preventDefault();
      if (watchUrl && ctx?.bridge?.openExternal) {
        void ctx.bridge.openExternal(watchUrl);
      }
    });

    const skipBtn = el('button', {
      class: 'live-tv__btn',
      type: 'button'
    }, 'Try next live feed');
    skipBtn.addEventListener('click', () => stepPreset(true));

    mount(
      fallback,
      el('div', { class: 'live-tv__fallback-icon', 'aria-hidden': 'true' }, 'SIGNAL LOST'),
      el('div', { class: 'live-tv__fallback-msg' }, (reason ? reason + ' · ' : 'stream offline · '), link),
      el('div', { class: 'live-tv__fallback-sub' }, skipBtn)
    );
    fallback.hidden = false;
  };

  const mountEmbedIframe = (embed: string, rawUrl: string): void => {
    clearWatchdog();
    fallback.hidden = true;
    frameWrap.hidden = false;
    unmuteBtn.disabled = false;
    setUnmuteUI(false);

    const next = el('iframe', {
      class: 'live-tv__iframe',
      src: embed,
      title: 'Live stream',
      frameborder: '0',
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin'
    }) as HTMLIFrameElement;

    next.addEventListener('load', () => {
      if (iframe === next) clearWatchdog();
    });
    next.addEventListener('error', () => {
      if (iframe === next) showFallback(rawUrl);
    });

    if (iframe) iframe.remove();
    iframe = next;
    mount(frameInner, next);

    watchdog = setTimeout(() => {
      if (iframe === next) showFallback(rawUrl, 'stream timed out');
    }, LOAD_TIMEOUT_MS);
  };

  const loadStream = async (rawUrl: string, preset?: LivePreset, persistValue?: string): Promise<void> => {
    const seq = ++loadSeq;
    // Immediately clear prior watchdog + unmount prior iframe so old stream audio/timeouts stop.
    clearWatchdog();
    if (iframe) {
      iframe.remove();
      iframe = null;
    }
    setUnmuteUI(false);
    unmuteBtn.disabled = true;

    syncPresetHighlight(rawUrl);
    resolvedWatchUrl = null;
    const baseLabel = preset?.label ? `${hdPrefix} // ${preset.label}` : `${hdPrefix} // ${chLabel}`;
    hdLabel.textContent = `${baseLabel} · TUNING...`;

    const maybePersist = (): void => {
      if (persistValue && persistValue !== (ctx?.settings?.[settingsKey] ?? '') && ctx?.updateSettings) {
        void ctx.updateSettings({ [settingsKey]: persistValue }).catch(() => {});
      }
    };

    // Main-process preflight resolver: turns @handle / UC... into the exact live
    // /embed/<videoId> and catches offline / non-embeddable channels BEFORE loading.
    if (ctx?.bridge?.resolveLiveStream) {
      try {
        const res = await ctx.bridge.resolveLiveStream(rawUrl, preset?.fallback);
        if (seq !== loadSeq) return;
        if (res && res.ok && res.embedUrl) {
          resolvedWatchUrl = res.watchUrl ?? null;
          hdLabel.textContent = preset?.label
            ? `${hdPrefix} // ${preset.label}`
            : res.title
              ? `${hdPrefix} // ${res.title.slice(0, 34)}`
              : `${hdPrefix} // ${chLabel}`;
          mountEmbedIframe(res.embedUrl, rawUrl);
          maybePersist();
          return;
        }
        if (res && res.watchUrl) resolvedWatchUrl = res.watchUrl;
        if (res && res.reason && res.reason !== 'dev:web mock pass-through') {
          hdLabel.textContent = baseLabel;
          showFallback(rawUrl, res.reason);
          return;
        }
      } catch {
        // Network/IPC hiccup: fall through to direct embed URL attempt
      }
    }

    if (seq !== loadSeq) return;
    hdLabel.textContent = baseLabel;
    const embed = toEmbedUrl(rawUrl) ?? (preset?.fallback ? toEmbedUrl(preset.fallback) : null);
    if (!embed) {
      showFallback(rawUrl, 'invalid YouTube source');
      return;
    }
    mountEmbedIframe(embed, rawUrl);
    maybePersist();
  };

  // --- mute / unmute via YouTube IFrame API postMessage ------------------
  let unmuted = false;
  const setUnmuteUI = (on: boolean): void => {
    unmuted = on;
    unmuteBtn.classList.toggle('is-active', on);
    unmuteBtn.textContent = on ? 'Mute' : 'Unmute';
    const label = on ? 'Mute the live stream' : 'Unmute the live stream';
    unmuteBtn.title = label;
    unmuteBtn.setAttribute('aria-label', label);
  };
  unmuteBtn.addEventListener('click', () => {
    const win = iframe?.contentWindow;
    if (!win) return;
    const send = (func: string, args: unknown[] = []): void => {
      try {
        win.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube.com');
      } catch {
        /* ignore */
      }
    };
    if (unmuted) {
      send('mute');
      setUnmuteUI(false);
      return;
    }
    send('unMute');
    send('setVolume', [100]);
    send('playVideo');
    setUnmuteUI(true);
  });

  // --- save / change source ----------------------------------------------
  const applySource = (preset?: LivePreset, persistChoice = true): void => {
    const value = sourceInput.value.trim();
    const rawUrl = value || defaultUrl;
    const matched = preset ?? PRESETS.find((p) => p.src === rawUrl || p.fallback === rawUrl);

    setUnmuteUI(false);
    void loadStream(rawUrl, matched, persistChoice && value ? value : undefined);
  };

  saveBtn.addEventListener('click', () => applySource(undefined, true));
  sourceInput.addEventListener('keydown', (ev) => {
    if ((ev as KeyboardEvent).key === 'Enter') {
      ev.preventDefault();
      applySource(undefined, true);
    }
  });

  host.__liveTvDispose = () => {
    loadSeq++;
    clearWatchdog();
    if (scanTimer) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    scanning = false;
    if (iframe) {
      iframe.remove();
      iframe = null;
    }
  };

  mount(container, root);
  const initialPreset = PRESETS.find((p) => p.src === currentRaw || p.fallback === currentRaw);
  void loadStream(currentRaw, initialPreset);
}

export function toWatchUrl(raw: string | null | undefined): string | null {
  const input = (raw ?? '').trim();
  if (!input) return null;

  if (/^UC[\w-]{20,}$/.test(input)) {
    return `https://www.youtube.com/channel/${encodeURIComponent(input)}/live`;
  }
  if (/^@[\w.-]{2,}$/.test(input)) {
    return `https://www.youtube.com/@${encodeURIComponent(input.slice(1))}/live`;
  }

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return input;
  }

  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'youtu.be') {
    const id = url.pathname.replace(/^\/+/, '').split('/')[0];
    return id ? `https://www.youtube.com/watch?v=${id}` : input;
  }
  if (url.pathname.startsWith('/embed/')) {
    const tail = url.pathname.slice('/embed/'.length);
    if (tail === 'live_stream') {
      const ch = url.searchParams.get('channel');
      return ch
        ? `https://www.youtube.com/channel/${encodeURIComponent(ch)}/live`
        : 'https://www.youtube.com/';
    }
    return tail ? `https://www.youtube.com/watch?v=${tail.split('/')[0]}` : input;
  }
  return input;
}
