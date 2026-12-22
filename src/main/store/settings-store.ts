// Persists Settings to app.getPath('userData')/settings.json. Defaults come from
// constants.defaultSettings(); saved values are sanitized and merged over them so
// new fields added later get sane defaults and malformed IPC/disk payloads cannot
// corrupt settings or cause unbounded disk/network bloat.

import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  defaultSettings,
  DEFAULT_BOX_TITLES,
  DEFAULT_FRIEND_KEYS,
  DEFAULT_OWNER_KEYS,
  LEGACY_BOX_TITLES,
  LEGACY_FRIEND_KEYS,
  LEGACY_OWNER_KEYS
} from '../../shared/constants';
import type { ChartInterval, PriceAlert, Settings, ThemeId } from '../../shared/types';

let cached: Settings | null = null;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_THEMES = new Set<ThemeId>(['gemini-neon', 'classic-cyan', 'blade-amber', 'toxic-matrix']);
const VALID_INTERVALS = new Set<ChartInterval>(['1m', '5m', '15m', '1h', '4h', '1d']);
const VALID_RIGHT_TABS = new Set<Settings['activeRightTab']>(['news', 'econ', 'live', 'jukebox', 'monitor']);
const MAX_ASSETS = 100;
const MAX_HOLDINGS = 200;
const MAX_ALERTS = 30;
const MAX_CUSTOM_IMAGES = 24;
const MAX_IMAGE_DATA_CHARS = 300_000;
const MAX_VISITED = 300;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function safeString(v: unknown, fallback: string, maxLen = 512): string {
  return typeof v === 'string' ? v.slice(0, maxLen) : fallback;
}

function safeOptionalString(v: unknown, fallback: string | undefined, maxLen = 512): string | undefined {
  if (v === undefined) return fallback;
  return typeof v === 'string' ? v.slice(0, maxLen) : fallback;
}

function safeBool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function safeNum(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

function sanitizeAssetList(v: unknown, fallback: string[]): string[] {
  if (!Array.isArray(v)) return fallback;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 128);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_ASSETS) break;
  }
  return out;
}

function sanitizeHoldings(base: Record<string, number>, patch: unknown): Record<string, number> {
  const out: Record<string, number> = { ...base };
  if (!isPlainObject(patch)) return out;
  for (const [k, val] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(k) || k.length === 0 || k.length > 128) continue;
    if (val === null || val === 0) {
      delete out[k];
    } else if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      out[k] = val;
    }
  }
  const keys = Object.keys(out);
  if (keys.length > MAX_HOLDINGS) {
    const trimmed: Record<string, number> = {};
    for (const k of keys.slice(0, MAX_HOLDINGS)) trimmed[k] = out[k];
    return trimmed;
  }
  return out;
}

function sanitizeAlerts(v: unknown, fallback: PriceAlert[] | undefined): PriceAlert[] {
  if (!Array.isArray(v)) return fallback ?? [];
  const out: PriceAlert[] = [];
  for (const raw of v) {
    if (!isPlainObject(raw)) continue;
    const id = typeof raw.id === 'string' && raw.id.length > 0 ? raw.id.slice(0, 64) : '';
    const key = typeof raw.key === 'string' && raw.key.length > 0 ? raw.key.slice(0, 128) : '';
    const symbol = typeof raw.symbol === 'string' && raw.symbol.length > 0 ? raw.symbol.slice(0, 24) : '';
    const direction = raw.direction === 'above' || raw.direction === 'below' ? raw.direction : null;
    const target = typeof raw.target === 'number' && Number.isFinite(raw.target) && raw.target > 0 ? raw.target : null;
    const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
    if (!id || !key || !symbol || !direction || target === null) continue;
    out.push({
      id,
      key,
      symbol,
      direction,
      target,
      createdAt,
      triggered: raw.triggered === true ? true : undefined
    });
    if (out.length >= MAX_ALERTS) break;
  }
  return out;
}

function sanitizeImages(base: Settings['images'], patch: unknown): { custom: string[] } {
  const prev = Array.isArray(base?.custom) ? base.custom : [];
  if (!isPlainObject(patch) || !Array.isArray(patch.custom)) return { custom: prev };
  const custom = patch.custom
    .filter(
      (s): s is string =>
        typeof s === 'string' &&
        s.startsWith('data:image/') &&
        s.length <= MAX_IMAGE_DATA_CHARS
    )
    .slice(0, MAX_CUSTOM_IMAGES);
  return { custom };
}

function sanitizeLayout(v: unknown, fallback: Record<string, string> | undefined): Record<string, string> | undefined {
  if (v === undefined) return fallback;
  if (!isPlainObject(v)) return fallback;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (FORBIDDEN_KEYS.has(k) || typeof val !== 'string') continue;
    out[k.slice(0, 48)] = val.slice(0, 48);
  }
  return out;
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

function seedPath(): string {
  return join(app.getAppPath(), 'resources', 'seed-settings.json');
}

function readJsonFile<T>(file: string): T {
  const raw = readFileSync(file, 'utf-8');
  const txt = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  return JSON.parse(txt) as T;
}

function backupCorruptFile(file: string): void {
  try {
    if (existsSync(file)) {
      const bak = `${file}.bak`;
      renameSync(file, bak);
      console.error('[settings] unparseable settings backed up to', bak);
    }
  } catch (err) {
    console.error('[settings] could not back up corrupt settings:', err);
  }
}

function mergeLeftFlex(base: Settings['leftFlex'], saved: unknown): Settings['leftFlex'] {
  const b = base ?? defaultSettings().leftFlex ?? { friend: 1, owner: 1, chart: 1.25 };
  if (!isPlainObject(saved)) return { friend: b.friend, owner: b.owner, chart: b.chart };
  return {
    friend: safeNum(saved.friend, b.friend, 0.2, 10),
    owner: safeNum(saved.owner, b.owner, 0.2, 10),
    chart: safeNum(saved.chart, b.chart, 0.2, 10)
  };
}

export function deepMerge(base: Settings, rawSaved: unknown): Settings {
  const saved = isPlainObject(rawSaved) ? rawSaved : {};
  const rawChaos = isPlainObject(saved.chaos) ? saved.chaos : {};
  const rawTitles = isPlainObject(saved.boxTitles) ? saved.boxTitles : {};
  const rawScenes = isPlainObject(saved.scenes) ? saved.scenes : {};
  const rawJuke = isPlainObject(saved.jukebox) ? saved.jukebox : {};

  const visited = Array.isArray(saved.visitedNews)
    ? saved.visitedNews.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 1024).slice(-MAX_VISITED)
    : (base.visitedNews ?? []);

  const theme =
    typeof saved.theme === 'string' && VALID_THEMES.has(saved.theme as ThemeId)
      ? (saved.theme as ThemeId)
      : (base.theme ?? 'gemini-neon');

  const chartInterval =
    typeof saved.chartInterval === 'string' && VALID_INTERVALS.has(saved.chartInterval as ChartInterval)
      ? (saved.chartInterval as ChartInterval)
      : (base.chartInterval ?? '1m');

  const activeRightTab =
    typeof saved.activeRightTab === 'string' && VALID_RIGHT_TABS.has(saved.activeRightTab as Settings['activeRightTab'])
      ? (saved.activeRightTab as Settings['activeRightTab'])
      : base.activeRightTab;

  const chatRoom =
    saved.chatRoom === 'public' || saved.chatRoom === 'private'
      ? saved.chatRoom
      : (base.chatRoom ?? 'public');

  return {
    friendAssets: sanitizeAssetList(saved.friendAssets, base.friendAssets),
    ownerAssets: sanitizeAssetList(saved.ownerAssets, base.ownerAssets),
    username: safeString(saved.username, base.username, 32),
    liveTvUrl: safeString(saved.liveTvUrl, base.liveTvUrl, 512),
    monitorUrl: safeString(saved.monitorUrl, base.monitorUrl, 512),
    activeRightTab,
    jukebox: {
      station: safeString(rawJuke.station, base.jukebox.station, 64),
      favorite: safeString(rawJuke.favorite, base.jukebox.favorite, 64),
      volume: safeNum(rawJuke.volume, base.jukebox.volume, 0, 100)
    },
    chaos: {
      wormhole: safeBool(rawChaos.wormhole, base.chaos.wormhole),
      banners: safeBool(rawChaos.banners, base.chaos.banners),
      scanlines: safeBool(rawChaos.scanlines, base.chaos.scanlines),
      autoMessage: safeBool(rawChaos.autoMessage, base.chaos.autoMessage)
    },
    boxTitles: {
      friend: safeString(rawTitles.friend, base.boxTitles.friend, 48),
      owner: safeString(rawTitles.owner, base.boxTitles.owner, 48)
    },
    centerAsset: safeString(saved.centerAsset, base.centerAsset, 128),
    secondaryAsset: safeOptionalString(saved.secondaryAsset, base.secondaryAsset, 128),
    holdings: sanitizeHoldings(base.holdings ?? {}, saved.holdings),
    scenes: {
      swapped: safeBool(rawScenes.swapped, base.scenes.swapped),
      showWormhole: safeBool(rawScenes.showWormhole, base.scenes.showWormhole),
      showNightCity: safeBool(rawScenes.showNightCity, base.scenes.showNightCity),
      ultraCity: safeBool(rawScenes.ultraCity, base.scenes.ultraCity)
    },
    layout: sanitizeLayout(saved.layout, base.layout),
    leftFlex: mergeLeftFlex(base.leftFlex, saved.leftFlex),
    privateMode: safeBool(saved.privateMode, Boolean(base.privateMode)),
    bugNutLabel: safeOptionalString(saved.bugNutLabel, base.bugNutLabel, 48),
    images: sanitizeImages(base.images, saved.images),
    theme,
    audioReactive: safeBool(saved.audioReactive, base.audioReactive !== false),
    chatRoom,
    visitedNews: visited,
    chartAsset: safeOptionalString(saved.chartAsset, base.chartAsset, 128),
    chartInterval,
    chartShowEma: safeBool(saved.chartShowEma, base.chartShowEma !== false),
    alerts: sanitizeAlerts(saved.alerts, base.alerts)
  };
}

function migrateLegacyTitles(s: Settings): Settings {
  const friend = s.boxTitles.friend === LEGACY_BOX_TITLES.friend ? DEFAULT_BOX_TITLES.friend : s.boxTitles.friend;
  const owner = s.boxTitles.owner === LEGACY_BOX_TITLES.owner ? DEFAULT_BOX_TITLES.owner : s.boxTitles.owner;
  if (friend === s.boxTitles.friend && owner === s.boxTitles.owner) return s;
  return { ...s, boxTitles: { friend, owner } };
}

function sameKeys(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}

function migrateLegacyAssetDefaults(s: Settings): Settings {
  const friendIsLegacy = sameKeys(s.friendAssets ?? [], LEGACY_FRIEND_KEYS);
  const ownerIsLegacy = sameKeys(s.ownerAssets ?? [], LEGACY_OWNER_KEYS);
  if (!friendIsLegacy && !ownerIsLegacy) return s;
  return {
    ...s,
    friendAssets: friendIsLegacy ? [...DEFAULT_FRIEND_KEYS] : s.friendAssets,
    ownerAssets: ownerIsLegacy ? [...DEFAULT_OWNER_KEYS] : s.ownerAssets
  };
}

function load(): Settings {
  if (cached) return cached;
  const base = defaultSettings();
  const file = settingsPath();
  if (existsSync(file)) {
    try {
      const raw = readJsonFile<unknown>(file);
      if (!isPlainObject(raw)) {
        throw new Error('settings.json root is not a JSON object');
      }
      cached = migrateLegacyAssetDefaults(migrateLegacyTitles(deepMerge(base, raw)));
    } catch (err) {
      console.error('[settings] existing profile unparseable, backing up + using defaults:', err);
      backupCorruptFile(file);
      cached = base;
    }
    return cached;
  }
  try {
    const seed = loadSeed();
    if (seed) {
      cached = migrateLegacyAssetDefaults(migrateLegacyTitles(deepMerge(base, seed)));
      persist(cached);
    } else {
      cached = base;
    }
  } catch (err) {
    console.error('[settings] load failed, using defaults:', err);
    cached = base;
  }
  return cached;
}

function loadSeed(): Partial<Settings> | null {
  try {
    const file = seedPath();
    if (!existsSync(file)) return null;
    const parsed = readJsonFile<unknown>(file);
    return isPlainObject(parsed) ? (parsed as Partial<Settings>) : null;
  } catch (err) {
    console.error('[settings] seed load failed, using defaults:', err);
    return null;
  }
}

function persist(next: Settings): void {
  cached = next;
  try {
    const file = settingsPath();
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    try {
      writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8');
      renameSync(tmp, file);
    } catch (err) {
      try {
        if (existsSync(tmp)) rmSync(tmp);
      } catch {
        /* ignore cleanup failure */
      }
      throw err;
    }
  } catch (err) {
    console.error('[settings] save failed:', err);
  }
}

/** Return the current settings (loads + caches on first call). */
export function getSettings(): Settings {
  return load();
}

/** Patch settings safely, persist atomically, and return the result. */
export function setSettings(patch: Partial<Settings>): Settings {
  const p = isPlainObject(patch) ? patch : {};
  const next = deepMerge(load(), p);
  persist(next);
  return next;
}

/** Add an asset key to the friend box (no duplicates, bounded), persist, return settings. */
export function addAsset(key: string): Settings {
  const cur = load();
  if (typeof key !== 'string') return cur;
  const clean = key.trim().slice(0, 128);
  if (!clean || cur.friendAssets.includes(clean) || cur.friendAssets.length >= MAX_ASSETS) return cur;
  return setSettings({ friendAssets: [...cur.friendAssets, clean] });
}

/** Remove an asset key from the friend box, persist, return settings. */
export function removeAsset(key: string): Settings {
  const cur = load();
  if (typeof key !== 'string' || key.length === 0) return cur;
  return setSettings({ friendAssets: cur.friendAssets.filter((k) => k !== key) });
}
