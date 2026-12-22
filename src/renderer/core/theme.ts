// Cyberpunk theme preset manager. Drives document.documentElement.dataset.theme
// so every panel and canvas scene recolors cleanly with zero layout shift.
// Market-reactive [data-btc='pump' | 'dump' | 'lfg'] overrides stay layered on top.

import type { AppContext } from '../app-context';
import type { ThemeId } from '../../shared/types';
import { THEME_CHANGED, emit } from './events';

export interface ThemeMeta {
  id: ThemeId;
  label: string;
  sub: string;
  swatchA: string;
  swatchB: string;
}

export const THEMES: ReadonlyArray<ThemeMeta> = [
  {
    id: 'gemini-neon',
    label: 'Gemini Neon',
    sub: 'Hyper cyan, plasma violet and hot magenta prism',
    swatchA: '#00f0ff',
    swatchB: '#ff2bd6'
  },
  {
    id: 'classic-cyan',
    label: 'Classic Cyan',
    sub: 'Original NEXUS-7 steel blue and neon cyan',
    swatchA: '#22e3ff',
    swatchB: '#ff3df0'
  },
  {
    id: 'blade-amber',
    label: 'Noir Amber',
    sub: 'Rain-soaked amber sodium lights and cool cyan mist',
    swatchA: '#ff9e2c',
    swatchB: '#38d9ff'
  },
  {
    id: 'toxic-matrix',
    label: 'Phosphor Grid',
    sub: 'Acid phosphor green and electric teal terminal',
    swatchA: '#39ff14',
    swatchB: '#00f5d4'
  }
];

const VALID_THEMES = new Set<string>(THEMES.map((t) => t.id));
let themeSeq = 0;
let activeListener: ((e: Event) => void) | null = null;

export function normalizeTheme(raw: unknown): ThemeId {
  return typeof raw === 'string' && VALID_THEMES.has(raw) ? (raw as ThemeId) : 'gemini-neon';
}

export function applyTheme(theme: ThemeId): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = normalizeTheme(theme);
}

export function initTheme(ctx: AppContext): void {
  applyTheme(normalizeTheme(ctx?.settings?.theme));
  if (activeListener) window.removeEventListener(THEME_CHANGED, activeListener);
  activeListener = (e: Event) => {
    const detail = (e as CustomEvent<{ theme?: ThemeId }>).detail;
    applyTheme(normalizeTheme(detail?.theme ?? ctx?.settings?.theme));
  };
  window.addEventListener(THEME_CHANGED, activeListener);
}

export async function setTheme(ctx: AppContext, theme: ThemeId): Promise<void> {
  const seq = ++themeSeq;
  const next = normalizeTheme(theme);
  applyTheme(next);
  try {
    if (ctx?.updateSettings) {
      await ctx.updateSettings({ theme: next });
    } else if (ctx?.settings) {
      ctx.settings.theme = next;
    }
  } catch {
    if (ctx?.settings) ctx.settings.theme = next;
  }
  if (seq !== themeSeq) return;
  emit(THEME_CHANGED, { theme: next });
}
