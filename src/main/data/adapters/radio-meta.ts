// Live track/artist metadata adapter for Jukebox stations (Nightride FM + SomaFM).
// Runs in the main process with a short TTL cache, in-flight deduplication, proper
// SSE line buffering, bounded memory and last-good track preservation on transient errors.

import type { RadioNowPlaying } from '../../../shared/types';
import { httpJson } from '../http';

const CACHE_TTL_MS = 18_000;
const DEGRADED_TTL_MS = 5_000;
const MAX_SSE_CHARS = 65_536;

let cached: { data: RadioNowPlaying; ttl: number } | null = null;
let inFlight: Promise<RadioNowPlaying> | null = null;

interface SomaChannel {
  id?: string;
  lastPlaying?: string;
}
interface SomaResponse {
  channels?: SomaChannel[];
}

interface NightrideItem {
  station?: string;
  title?: string;
  artist?: string;
}

const SOMA_MAP: Record<string, string> = {
  spacestation: 'Space Station',
  synphaera: 'Synphaera',
  dronezone: 'Drone Zone',
  groovesalad: 'Groove Salad',
  lush: 'Lush',
  vaporwaves: 'Vaporwaves',
  fluid: 'Fluid',
  beatblender: 'Beat Blender',
  defcon: 'DEF CON Radio'
};

const NIGHTRIDE_MAP: Record<string, string> = {
  nightride: 'Nightride FM',
  chillsynth: 'Chillsynth',
  datawave: 'Datawave'
};

async function fetchSomaTracks(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  try {
    const data = await httpJson<SomaResponse>('https://somafm.com/channels.json', {
      timeoutMs: 6000,
      retries: 0
    });
    for (const ch of data?.channels ?? []) {
      const id = (ch.id ?? '').toLowerCase();
      const stationName = SOMA_MAP[id];
      const track = (ch.lastPlaying ?? '').trim();
      if (stationName && track) out[stationName] = track;
    }
  } catch {
    /* best-effort */
  }
  return out;
}

async function fetchNightrideTracks(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const res = await fetch('https://nightride.fm/meta', {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined);
      return out;
    }
    reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let totalChars = 0;

    // Nightride emits an immediate SSE snapshot covering all stations across the first few chunks.
    while (totalChars < MAX_SSE_CHARS && Object.keys(out).length < 3) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      totalChars += chunk.length;
      buf += chunk;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === 'keepalive') continue;
        try {
          const parsed = JSON.parse(raw) as NightrideItem[] | NightrideItem;
          const items = Array.isArray(parsed) ? parsed : [parsed];
          for (const it of items) {
            const st = NIGHTRIDE_MAP[(it.station ?? '').toLowerCase()];
            if (!st) continue;
            const artist = (it.artist ?? '').trim();
            const title = (it.title ?? '').trim();
            if (artist && title) out[st] = `${artist} - ${title}`;
            else if (title) out[st] = title;
          }
        } catch {
          /* ignore non-JSON SSE data frames */
        }
      }
    }
  } catch {
    /* best-effort */
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (reader) {
      await reader.cancel().catch(() => undefined);
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  }
  return out;
}

export async function fetchRadioNowPlaying(): Promise<RadioNowPlaying> {
  if (cached && Date.now() - cached.data.asOf < cached.ttl) {
    return cached.data;
  }
  if (inFlight) return inFlight;

  inFlight = (async (): Promise<RadioNowPlaying> => {
    const [soma, nightride] = await Promise.all([fetchSomaTracks(), fetchNightrideTracks()]);
    const prev = cached?.data.tracks ?? {};
    const tracks = { ...prev, ...soma, ...nightride };
    const degraded = Object.keys(soma).length === 0 || Object.keys(nightride).length === 0;
    const data: RadioNowPlaying = { tracks, asOf: Date.now() };
    cached = { data, ttl: degraded ? DEGRADED_TTL_MS : CACHE_TTL_MS };
    return data;
  })();

  try {
    return await inFlight;
  } finally {
    inFlight = null;
  }
}
