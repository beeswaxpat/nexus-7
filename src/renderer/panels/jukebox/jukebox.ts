// Jukebox: free 24/7 internet radio (Nightride FM synthwave + SomaFM electro/ambient)
// with a real Web Audio API 24-bar FFT spectrum visualizer, peak-hold caps,
// live track/artist metadata readout, non-CORS audio fallback, and audioBus output.

import './jukebox.css';
import type { AppContext } from '../../app-context';
import { el, mount } from '../../core/dom';
import { audioBus, resetAudioBus } from '../../core/audio-bus';
import { AUDIO_REACTIVE_CHANGED, JUKEBOX_COMMAND } from '../../core/events';

interface Station {
  name: string;
  genre: string;
  url: string;
}

export const STATIONS: Station[] = [
  { name: 'Nightride FM', genre: 'Synthwave', url: 'https://stream.nightride.fm/nightride.mp3' },
  { name: 'Chillsynth', genre: 'Chill Synth', url: 'https://stream.nightride.fm/chillsynth.mp3' },
  { name: 'Datawave', genre: 'Darksynth', url: 'https://stream.nightride.fm/datawave.mp3' },
  { name: 'Space Station', genre: 'Space Electronica', url: 'https://ice1.somafm.com/spacestation-128-mp3' },
  { name: 'Synphaera', genre: 'Space Ambient', url: 'https://ice1.somafm.com/synphaera-128-mp3' },
  { name: 'Drone Zone', genre: 'Deep Ambient', url: 'https://ice1.somafm.com/dronezone-128-mp3' },
  { name: 'Groove Salad', genre: 'Downtempo', url: 'https://ice1.somafm.com/groovesalad-128-mp3' },
  { name: 'Lush', genre: 'Chill Vocals', url: 'https://ice1.somafm.com/lush-128-mp3' },
  { name: 'Vaporwaves', genre: 'Vaporwave', url: 'https://ice1.somafm.com/vaporwaves-128-mp3' },
  { name: 'Fluid', genre: 'Liquid Beats', url: 'https://ice1.somafm.com/fluid-128-mp3' },
  { name: 'Beat Blender', genre: 'Deep House', url: 'https://ice1.somafm.com/beatblender-128-mp3' },
  { name: 'DEF CON Radio', genre: 'Electro / Hacker', url: 'https://ice1.somafm.com/defcon-128-mp3' }
];

const BARS = 24;
const pad2 = (n: number): string => String(n).padStart(2, '0');

const MEMORY_KEY = 'nexus7.jukebox';
interface JukeboxMemory {
  station?: number;
  stationName?: string;
  favorite?: string;
  volume?: number;
}
const stationIndex = (name: string | undefined): number =>
  typeof name === 'string' ? STATIONS.findIndex((s) => s.name === name) : -1;

function readLocal(): JukeboxMemory {
  try {
    const raw = localStorage.getItem(MEMORY_KEY);
    const m = raw ? (JSON.parse(raw) as JukeboxMemory) : {};
    return m && typeof m === 'object' ? m : {};
  } catch {
    return {};
  }
}

function readMemory(ctx: AppContext | undefined): JukeboxMemory {
  const local = readLocal();
  const j = ctx?.settings?.jukebox;
  if (!j) return local;
  return {
    ...local,
    stationName: j.station || local.stationName,
    favorite: typeof j.favorite === 'string' ? j.favorite : local.favorite,
    volume: typeof j.volume === 'number' && Number.isFinite(j.volume) ? j.volume : local.volume
  };
}

function writeMemory(ctx: AppContext | undefined, patch: JukeboxMemory): void {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ ...readLocal(), ...patch }));
  } catch {
    /* ignore */
  }
  const j: Partial<{ station: string; favorite: string; volume: number }> = {};
  if ('stationName' in patch) j.station = patch.stationName ?? '';
  if ('favorite' in patch) j.favorite = patch.favorite ?? '';
  if (typeof patch.volume === 'number') j.volume = patch.volume;
  if (Object.keys(j).length === 0 || typeof ctx?.updateSettings !== 'function') return;
  const p = ctx.updateSettings({ jukebox: j } as Parameters<typeof ctx.updateSettings>[0]);
  if (p && typeof p.then === 'function') {
    p.catch(() => undefined);
  }
}

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v.length > 0 ? v : fallback;
}

export function mountJukebox(container: HTMLElement, ctx: AppContext): void {
  if (!container) return;

  const host = container as HTMLElement & { __jukeboxDispose?: () => void };
  host.__jukeboxDispose?.();

  const remembered = readMemory(ctx);
  const startVolume =
    typeof remembered.volume === 'number' && Number.isFinite(remembered.volume)
      ? Math.max(0, Math.min(100, Math.round(remembered.volume)))
      : 80;

  audioBus.enabled = ctx?.settings?.audioReactive !== false;

  // Primary CORS-enabled audio element (feeds Web Audio AnalyserNode).
  // If a stream ever drops ACAO headers, we seamlessly fall back to an un-captured
  // plain <audio> element so audio still plays with the synthetic spectrum.
  let audio = createAudioEl(true, startVolume / 100);
  let usingCorsAudio = true;
  let triedPlainFallback = false;

  let current = -1;
  let playing = false;
  let errorHops = 0;
  let userPaused = false;
  let playToken = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let tracksMap: Record<string, string> = {};
  let disposed = false;

  function createAudioEl(withCors: boolean, volume: number): HTMLAudioElement {
    const a = el('audio', withCors ? { preload: 'none', crossorigin: 'anonymous' } : { preload: 'none' }) as HTMLAudioElement;
    if (withCors) a.crossOrigin = 'anonymous';
    a.volume = volume;
    return a;
  }

  const clearRetry = (): void => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  // --- deck (now playing) ---------------------------------------------------
  const disc = el(
    'div',
    { class: 'jukebox__disc', 'aria-hidden': 'true' },
    el('span', { class: 'jukebox__disc-hub' })
  );
  const nowChannel = el('div', { class: 'jukebox__now-ch', text: 'CH --' });
  const nowName = el('div', { class: 'jukebox__now-name', text: 'Select a station' });
  const nowGenre = el('div', { class: 'jukebox__now-genre', text: 'free 24/7 radio' });
  const nowTrack = el('div', { class: 'jukebox__now-track', text: '' });
  const onAir = el('span', { class: 'jukebox__onair', text: 'ON AIR' });
  const deck = el(
    'div',
    { class: 'jukebox__deck' },
    disc,
    el('div', { class: 'jukebox__now-text' }, nowChannel, nowName, nowGenre, nowTrack),
    onAir
  );

  // --- real 24-bar FFT spectrum canvas with floating peak-hold caps ---------
  const eqCanvas = el('canvas', { class: 'jukebox__eq-canvas', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const eqWrap = el('div', { class: 'jukebox__eq-wrap' }, eqCanvas);

  // --- transport ------------------------------------------------------------
  const playBtn = el(
    'button',
    { class: 'jukebox__play', type: 'button', title: 'Play / Pause', 'aria-label': 'Play or pause' },
    el('span', { class: 'jukebox__play-glyph', text: '▶' })
  );
  const vol = el('input', {
    class: 'jukebox__vol',
    type: 'range',
    min: '0',
    max: '100',
    value: String(startVolume),
    'aria-label': 'Volume'
  }) as HTMLInputElement;
  const volVal = el('span', { class: 'jukebox__vol-val', text: `VOL ${startVolume}` });

  // --- station list ---------------------------------------------------------
  const list = el('div', { class: 'jukebox__list' });
  let favorite = stationIndex(remembered.favorite || undefined);
  const starBtns: HTMLButtonElement[] = [];
  const stationBtns = STATIONS.map((s, i) => {
    const star = el('button', {
      class: 'jukebox__star',
      type: 'button',
      title: 'Star this station: it is selected every time NEXUS-7 opens',
      'aria-label': `Star ${s.name}`,
      'aria-pressed': 'false',
      text: '★'
    }) as HTMLButtonElement;
    starBtns.push(star);
    const b = el(
      'div',
      { class: 'jukebox__station', role: 'button', tabindex: '0', 'aria-label': `Play ${s.name}` },
      el('span', { class: 'jukebox__station-idx', text: pad2(i + 1) }),
      el('span', { class: 'jukebox__station-name', text: s.name }),
      el('span', { class: 'jukebox__station-genre', text: s.genre }),
      star
    );
    b.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.jukebox__star')) return;
      selectStation(i, true);
    });
    b.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).closest('.jukebox__star')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectStation(i, true);
      }
    });
    star.addEventListener('click', (e) => {
      e.stopPropagation();
      favorite = favorite === i ? -1 : i;
      writeMemory(ctx, { favorite: favorite >= 0 ? STATIONS[favorite].name : '' });
      renderStars();
    });
    return b;
  });

  function renderStars(): void {
    stationBtns.forEach((b, i) => {
      const on = i === favorite;
      b.classList.toggle('is-fav', on);
      starBtns[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  renderStars();
  list.append(...stationBtns);

  const root = el(
    'div',
    { class: 'jukebox' },
    deck,
    eqWrap,
    el('div', { class: 'jukebox__controls' }, playBtn, vol, volVal),
    list,
    audio
  );
  mount(container, root);

  // --- Web Audio API AnalyserNode setup (lazy on first user play) -----------
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let fftBuf: Uint8Array<ArrayBuffer> | null = null;
  let mediaSourceBound = false;
  let webAudioReady = false;
  let silentFrames = 0;

  async function ensureWebAudio(): Promise<void> {
    if (!usingCorsAudio) return;
    if (webAudioReady) {
      if (audioCtx && audioCtx.state === 'suspended') {
        try {
          await audioCtx.resume();
        } catch {
          /* ignore */
        }
      }
      return;
    }
    if (mediaSourceBound) return;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    let freshCtx: AudioContext | null = null;
    try {
      freshCtx = new Ctor();
      const src = freshCtx.createMediaElementSource(audio);
      mediaSourceBound = true;
      const an = freshCtx.createAnalyser();
      an.fftSize = 256;
      an.smoothingTimeConstant = 0.78;
      src.connect(an);
      an.connect(freshCtx.destination);
      audioCtx = freshCtx;
      analyser = an;
      fftBuf = new Uint8Array(new ArrayBuffer(an.frequencyBinCount));
      webAudioReady = true;
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => undefined);
      }
    } catch {
      webAudioReady = false;
      if (freshCtx) void freshCtx.close().catch(() => undefined);
    }
  }

  // --- Cached canvas geometry + gradient (zero getBoundingClientRect per frame) ---
  const reducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const peaks = new Float32Array(BARS);
  const smoothed = new Float32Array(BARS);
  let eqRaf = 0;
  let eqClock = 0;
  let lastEqTs = 0;
  let accentA = '#00f0ff';
  let accentB = '#ff2bd6';
  let accentC = '#a855f7';
  let eqW = 0;
  let eqH = 0;
  let eqCtx: CanvasRenderingContext2D | null = null;
  let eqGrad: CanvasGradient | null = null;

  const rebuildEqGradient = (): void => {
    if (!eqCtx || eqH <= 0) {
      eqGrad = null;
      return;
    }
    const grad = eqCtx.createLinearGradient(0, eqH, 0, 0);
    grad.addColorStop(0, accentA);
    grad.addColorStop(0.55, accentC);
    grad.addColorStop(1, accentB);
    eqGrad = grad;
  };

  const syncEqSize = (w: number, h: number): void => {
    if (w <= 4 || h <= 4) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    eqW = w;
    eqH = h;
    if (eqCanvas.width !== cw || eqCanvas.height !== ch) {
      eqCanvas.width = cw;
      eqCanvas.height = ch;
    }
    eqCtx = eqCanvas.getContext('2d');
    if (eqCtx) eqCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    rebuildEqGradient();
    if (!eqRaf) paintEqFrame();
  };

  const eqRo =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((entries) => {
          for (const entry of entries) {
            syncEqSize(entry.contentRect.width, entry.contentRect.height);
          }
        })
      : null;
  eqRo?.observe(eqCanvas);

  const sampleColors = (): void => {
    const nextA = cssVar('--accent', '#00f0ff');
    const nextB = cssVar('--accent-2', '#ff2bd6');
    const nextC = cssVar('--accent-3', '#a855f7');
    if (nextA !== accentA || nextB !== accentB || nextC !== accentC) {
      accentA = nextA;
      accentB = nextB;
      accentC = nextC;
      rebuildEqGradient();
      if (!eqRaf) paintEqFrame();
    }
  };
  sampleColors();
  const colorTimer = window.setInterval(sampleColors, 1500);

  function paintEqFrame(): void {
    if (!eqCtx || eqW <= 4 || eqH <= 4) return;
    const g = eqCtx;
    g.clearRect(0, 0, eqW, eqH);
    const gap = eqW < 120 ? 1.5 : 3;
    const bw = Math.max(1, (eqW - gap * (BARS - 1)) / BARS);
    if (!eqGrad) rebuildEqGradient();

    for (let i = 0; i < BARS; i++) {
      const x = i * (bw + gap);
      const v = reducedMotion && playing ? 0.38 : Math.max(0.08, smoothed[i]);
      const bh = Math.max(2, v * (eqH - 4));
      const y = eqH - bh;

      g.globalAlpha = playing ? 0.92 : 0.28;
      g.fillStyle = eqGrad ?? accentA;
      g.fillRect(x, y, bw, bh);

      if (playing && !reducedMotion && peaks[i] > 0.12) {
        const py = Math.max(1, eqH - peaks[i] * (eqH - 4) - 2);
        g.globalAlpha = 0.95;
        g.fillStyle = '#eef8ff';
        g.fillRect(x, py, bw, 1.8);
      }
    }
    g.globalAlpha = 1;
  }

  function renderEq(ts: number): void {
    if (disposed || document.hidden) {
      eqRaf = 0;
      return;
    }
    const dt = lastEqTs ? Math.min(0.05, (ts - lastEqTs) / 1000) : 0.016;
    lastEqTs = ts;
    eqClock += dt;

    let bassSum = 0;
    let midSum = 0;
    let highSum = 0;
    let gotRealSignal = false;
    const audible = audio.volume > 0.005;

    if (playing && usingCorsAudio && analyser && fftBuf && audioCtx?.state === 'running') {
      analyser.getByteFrequencyData(fftBuf);
      let total = 0;
      for (let i = 0; i < 48; i++) total += fftBuf[i];
      if (total > 8) {
        silentFrames = 0;
        gotRealSignal = true;
      } else {
        silentFrames++;
      }
    }

    if (playing && !reducedMotion) {
      audioBus.playing = audible;
      audioBus.liveFft = gotRealSignal;
      const useSynthetic =
        audible && (!usingCorsAudio || !webAudioReady || audioCtx?.state !== 'running' || silentFrames > 60);
      for (let i = 0; i < BARS; i++) {
        let val = 0;
        if (gotRealSignal && fftBuf) {
          const b0 = Math.floor(Math.pow(i / BARS, 1.45) * 64);
          const b1 = Math.max(b0 + 1, Math.floor(Math.pow((i + 1) / BARS, 1.45) * 64));
          let sum = 0;
          for (let b = b0; b < b1 && b < fftBuf.length; b++) sum += fftBuf[b];
          val = Math.min(1, (sum / Math.max(1, b1 - b0)) / 230);
        } else if (useSynthetic) {
          const beat = 0.5 + 0.5 * Math.sin(eqClock * 7.8);
          const wave = 0.5 + 0.5 * Math.sin(eqClock * (2.6 + i * 0.27) + i * 0.7);
          const roll = 1 - (i / BARS) * 0.45;
          val = Math.min(1, (0.18 + 0.58 * wave * (0.65 + 0.35 * beat)) * roll);
        }
        smoothed[i] += (val - smoothed[i]) * Math.min(1, dt * 16);
        audioBus.bins[i] = smoothed[i];
        if (smoothed[i] > peaks[i]) peaks[i] = smoothed[i];
        else peaks[i] = Math.max(0, peaks[i] - dt * 0.55);

        if (i < 5) bassSum += smoothed[i];
        else if (i < 14) midSum += smoothed[i];
        else highSum += smoothed[i];
      }
      const bass = bassSum / 5;
      const mid = midSum / 9;
      const high = highSum / (BARS - 14);
      audioBus.bass += (bass - audioBus.bass) * Math.min(1, dt * 14);
      audioBus.mid += (mid - audioBus.mid) * Math.min(1, dt * 12);
      audioBus.high += (high - audioBus.high) * Math.min(1, dt * 12);
      audioBus.energy = audioBus.bass * 0.5 + audioBus.mid * 0.3 + audioBus.high * 0.2;
    } else {
      audioBus.playing = false;
      audioBus.liveFft = false;
      audioBus.bass *= 0.85;
      audioBus.mid *= 0.85;
      audioBus.high *= 0.85;
      audioBus.energy *= 0.85;
      for (let i = 0; i < BARS; i++) {
        smoothed[i] *= 0.86;
        peaks[i] = Math.max(0, peaks[i] - dt * 0.8);
        audioBus.bins[i] = smoothed[i];
      }
    }

    paintEqFrame();

    if ((playing && !reducedMotion) || audioBus.energy > 0.005) {
      eqRaf = requestAnimationFrame(renderEq);
    } else {
      eqRaf = 0;
    }
  }

  const kickEq = (): void => {
    if (disposed || document.hidden) return;
    if (reducedMotion) {
      paintEqFrame();
      return;
    }
    if (!eqRaf) {
      lastEqTs = 0;
      eqRaf = requestAnimationFrame(renderEq);
    }
  };
  const onVisibility = (): void => {
    if (document.hidden && eqRaf) {
      cancelAnimationFrame(eqRaf);
      eqRaf = 0;
    } else if (!document.hidden && playing) {
      kickEq();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);
  kickEq();

  // --- live track/artist metadata poller ------------------------------------
  function paintTrack(): void {
    if (current < 0 || current >= STATIONS.length) {
      nowTrack.textContent = '';
      return;
    }
    const name = STATIONS[current].name;
    const t = tracksMap[name] ?? '';
    nowTrack.textContent = t;
    nowTrack.title = t;
  }

  async function refreshTracks(): Promise<void> {
    if (disposed || !ctx?.bridge?.getRadioNowPlaying) return;
    try {
      const res = await ctx.bridge.getRadioNowPlaying();
      if (!disposed && res && res.tracks) {
        tracksMap = res.tracks;
        paintTrack();
      }
    } catch {
      /* best-effort */
    }
  }
  void refreshTracks();
  const metaTimer = window.setInterval(() => {
    if (playing && !document.hidden) void refreshTracks();
  }, 20_000);

  // --- behavior -------------------------------------------------------------
  function setPlayingUI(on: boolean): void {
    playing = on;
    const glyph = playBtn.querySelector('.jukebox__play-glyph');
    if (glyph) glyph.textContent = on ? '❚❚' : '▶';
    root.classList.toggle('is-playing', on);
    if (on) {
      silentFrames = 0;
      kickEq();
      void refreshTracks();
    } else {
      audioBus.playing = false;
      audioBus.liveFft = false;
      if (audioCtx && audioCtx.state === 'running') {
        void audioCtx.suspend().catch(() => undefined);
      }
      kickEq();
    }
  }

  function highlight(): void {
    stationBtns.forEach((b, i) => b.classList.toggle('is-active', i === current));
  }

  function bindAudioEvents(elAudio: HTMLAudioElement): void {
    elAudio.addEventListener('playing', () => {
      if (elAudio !== audio || disposed) return;
      errorHops = 0;
      setPlayingUI(true);
    });
    elAudio.addEventListener('pause', () => {
      if (elAudio !== audio || disposed) return;
      setPlayingUI(false);
    });
    elAudio.addEventListener('error', () => {
      if (elAudio !== audio || disposed) return;
      setPlayingUI(false);
      if (userPaused || current < 0) return;
      // Non-CORS fallback: if a station drops ACAO headers, retry on a plain un-captured <audio>
      // element before hopping stations so audio never dies silently.
      if (usingCorsAudio && !triedPlainFallback) {
        triedPlainFallback = true;
        usingCorsAudio = false;
        const old = audio;
        old.pause();
        old.removeAttribute('src');
        old.load();
        audio = createAudioEl(false, old.volume);
        bindAudioEvents(audio);
        old.replaceWith(audio);
        audio.src = STATIONS[current].url;
        play();
        return;
      }
      if (errorHops >= STATIONS.length - 1) {
        nowGenre.textContent = 'stream error, try another station';
        return;
      }
      errorHops += 1;
      const next = (current + 1) % STATIONS.length;
      clearRetry();
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!disposed && !userPaused) selectStation(next, true, false);
      }, 400);
    });
  }
  bindAudioEvents(audio);

  function play(): void {
    const token = ++playToken;
    silentFrames = 0;
    void (async () => {
      await ensureWebAudio();
      if (disposed || token !== playToken) return;
      try {
        await audio.play();
        if (!disposed && token === playToken) setPlayingUI(true);
      } catch (err) {
        if (disposed || token !== playToken) return;
        // Ignore AbortError from rapid station switching; only clear UI on real failures.
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setPlayingUI(false);
      }
    })();
  }

  function selectStation(i: number, autoplay: boolean, manual = true): void {
    clearRetry();
    if (manual) errorHops = 0;
    userPaused = false;
    silentFrames = 0;
    current = i;
    highlight();
    const s = STATIONS[i];
    nowChannel.textContent = `CH ${pad2(i + 1)}`;
    nowName.textContent = s.name;
    nowGenre.textContent = s.genre;
    paintTrack();
    audio.src = s.url;
    if (manual) writeMemory(ctx, { station: i, stationName: s.name });
    if (autoplay) play();
  }

  function startStation(): number {
    if (favorite >= 0) return favorite;
    const byName = stationIndex(remembered.stationName);
    if (byName >= 0) return byName;
    return typeof remembered.station === 'number' && remembered.station >= 0 && remembered.station < STATIONS.length
      ? remembered.station
      : -1;
  }

  {
    const start = startStation();
    if (start >= 0) selectStation(start, false, false);
  }

  const togglePlay = (): void => {
    clearRetry();
    if (current < 0) {
      selectStation(Math.max(0, startStation()), true);
      return;
    }
    if (playing) {
      userPaused = true;
      playToken++;
      audio.pause();
      setPlayingUI(false);
    } else {
      errorHops = 0;
      userPaused = false;
      play();
    }
  };
  playBtn.addEventListener('click', togglePlay);

  vol.addEventListener('input', () => {
    const v = Math.max(0, Math.min(100, Number(vol.value)));
    audio.volume = v / 100;
    volVal.textContent = `VOL ${v}`;
  });
  vol.addEventListener('change', () => writeMemory(ctx, { volume: Number(vol.value) }));

  const onReactive = (): void => {
    audioBus.enabled = ctx?.settings?.audioReactive !== false;
  };
  const onJukeboxCmd = (e: Event): void => {
    const detail = (e as CustomEvent<{ action?: string; name?: string }>).detail;
    if (!detail) return;
    if (detail.action === 'toggle') togglePlay();
    else if (detail.action === 'station' && detail.name) {
      const idx = stationIndex(detail.name);
      if (idx >= 0) selectStation(idx, true);
    }
  };
  window.addEventListener(AUDIO_REACTIVE_CHANGED, onReactive);
  window.addEventListener(JUKEBOX_COMMAND, onJukeboxCmd);

  host.__jukeboxDispose = () => {
    disposed = true;
    playToken++;
    try {
      window.removeEventListener(AUDIO_REACTIVE_CHANGED, onReactive);
      window.removeEventListener(JUKEBOX_COMMAND, onJukeboxCmd);
      document.removeEventListener('visibilitychange', onVisibility);
      eqRo?.disconnect();
      window.clearInterval(colorTimer);
      window.clearInterval(metaTimer);
      if (eqRaf) cancelAnimationFrame(eqRaf);
      clearRetry();
      resetAudioBus();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      void audioCtx?.close().catch(() => undefined);
    } catch {
      /* ignore */
    }
  };
}
