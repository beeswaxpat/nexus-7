// Ctrl+K Cyberpunk Command Palette.
// Keyboard launcher for jumping Globe cosmic phases, toggling Cosmic Tour,
// switching Neon themes, switching right tabs, charting any asset/timeframe,
// controlling Jukebox radio and toggling dashboard modes without touching menus.

import './command-palette.css';
import type { AppContext } from '../app-context';
import type { ChartInterval } from '../../shared/types';
import { defaultSettings } from '../../shared/constants';
import { el } from './dom';
import {
  AUDIO_REACTIVE_CHANGED,
  CHART_SELECT,
  CHAOS_CHANGED,
  GLOBE_COMMAND,
  JUKEBOX_COMMAND,
  LAYOUT_RESET,
  SCENES_CHANGED,
  TAB_SELECT,
  emit
} from './events';
import { isPrivate, setPrivate } from './privacy';
import { THEMES, setTheme } from './theme';
import { openSettings } from './settings-panel';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint: string;
  run: () => void;
}

const RADIO_STATION_NAMES: ReadonlyArray<string> = [
  'Nightride FM',
  'Chillsynth',
  'Datawave',
  'Space Station',
  'Synphaera',
  'Drone Zone',
  'Groove Salad',
  'Lush',
  'Vaporwaves',
  'Fluid',
  'Beat Blender',
  'DEF CON Radio'
];

let closeOpen: (() => void) | null = null;
let shortcutBound = false;

function buildCommands(ctx: AppContext): CommandItem[] {
  const cmds: CommandItem[] = [];

  // --- Globe 9-phase cosmic ladder + tour ---
  cmds.push({
    id: 'globe-tour',
    group: 'GLOBE',
    label: 'Toggle Cosmic Tour Autopilot',
    hint: 'Glides through all 9 phases to Singularity',
    run: () => emit(GLOBE_COMMAND, { action: 'tour' })
  });
  const phases: Array<[string, string]> = [
    ['E', 'Earth Orbital Command'],
    ['C', 'Cislunar Space & Luna'],
    ['S', 'Solar System Ephemeris'],
    ['G', 'Milky Way Galaxy'],
    ['X', 'Local Group Cluster'],
    ['U', 'Observable Universe Web'],
    ['M', 'Multiverse Bubble Foam'],
    ['P', 'Dimensional Branes & 4D Tesseract'],
    ['K', 'Kerr Singularity // Event Horizon']
  ];
  for (const [reg, title] of phases) {
    cmds.push({
      id: `globe-${reg}`,
      group: 'GLOBE',
      label: `Jump to ${title}`,
      hint: `Phase ${reg}`,
      run: () => emit(GLOBE_COMMAND, { action: 'jump', reg })
    });
  }

  // --- Neon Themes ---
  for (const th of THEMES) {
    cmds.push({
      id: `theme-${th.id}`,
      group: 'THEME',
      label: `Theme: ${th.label}`,
      hint: th.sub,
      run: () => void setTheme(ctx, th.id)
    });
  }

  // --- Right Panel Tabs ---
  const tabs: Array<[string, string]> = [
    ['monitor', 'MONITOR Surveillance Cams'],
    ['live', 'TV Live Finance & News'],
    ['jukebox', 'Jukebox Radio & FFT Spectrum'],
    ['news', 'Crypto News Headlines'],
    ['econ', 'US Economy Headlines']
  ];
  for (const [tab, label] of tabs) {
    cmds.push({
      id: `tab-${tab}`,
      group: 'TABS',
      label: `Open ${label}`,
      hint: 'Right panel',
      run: () => emit(TAB_SELECT, { tab })
    });
  }

  // --- Jukebox (synchronous emit preserves user-gesture activation for Web Audio) ---
  cmds.push({
    id: 'juke-toggle',
    group: 'JUKEBOX',
    label: 'Play / Pause Jukebox Radio',
    hint: 'Audio stream',
    run: () => {
      emit(TAB_SELECT, { tab: 'jukebox' });
      emit(JUKEBOX_COMMAND, { action: 'toggle' });
    }
  });
  for (const st of RADIO_STATION_NAMES) {
    cmds.push({
      id: `juke-${st}`,
      group: 'JUKEBOX',
      label: `Tune Radio: ${st}`,
      hint: '24/7 stream',
      run: () => {
        emit(TAB_SELECT, { tab: 'jukebox' });
        emit(JUKEBOX_COMMAND, { action: 'station', name: st });
      }
    });
  }

  // --- Chart Timeframes & Watched Assets ---
  const tfs: ChartInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
  for (const tf of tfs) {
    cmds.push({
      id: `tf-${tf}`,
      group: 'CHART',
      label: `Chart Timeframe: ${tf.toUpperCase()}`,
      hint: 'Candlestick interval',
      run: () => emit(CHART_SELECT, { interval: tf })
    });
  }
  const allQuotes = [...(ctx.store.get('crypto') ?? []), ...(ctx.store.get('stocks') ?? [])];
  const seen = new Set<string>();
  for (const q of allQuotes) {
    if (!q?.key || seen.has(q.key)) continue;
    seen.add(q.key);
    cmds.push({
      id: `chart-${q.key}`,
      group: 'CHART',
      label: `Chart ${q.symbol} (${q.name})`,
      hint: q.kind.toUpperCase(),
      run: () => emit(CHART_SELECT, { key: q.key, symbol: q.symbol, name: q.name })
    });
  }

  const def = defaultSettings();
  const curScenes = { ...def.scenes, ...(ctx.settings?.scenes ?? {}) };
  const curChaos = { ...def.chaos, ...(ctx.settings?.chaos ?? {}) };

  // --- System Controls ---
  cmds.push(
    {
      id: 'sys-privacy',
      group: 'SYSTEM',
      label: isPrivate(ctx) ? 'Disable Privacy Blur' : 'Enable Privacy Blur',
      hint: 'Blur bag totals',
      run: () => setPrivate(ctx, !isPrivate(ctx))
    },
    {
      id: 'sys-fullscreen',
      group: 'SYSTEM',
      label: 'Toggle Fullscreen (F11)',
      hint: 'Window',
      run: () => ctx.bridge.toggleFullscreen?.()
    },
    {
      id: 'sys-reactive',
      group: 'SYSTEM',
      label: ctx.settings?.audioReactive !== false ? 'Disable Audio-Reactive Scenes' : 'Enable Audio-Reactive Scenes',
      hint: 'Jukebox -> Globe + Night City',
      run: () => {
        const next = !(ctx.settings?.audioReactive !== false);
        void ctx
          .updateSettings({ audioReactive: next })
          .catch(() => {
            ctx.settings = { ...ctx.settings, audioReactive: next };
          })
          .finally(() => emit(AUDIO_REACTIVE_CHANGED));
      }
    },
    {
      id: 'sys-swap-scenes',
      group: 'SYSTEM',
      label: 'Swap Globe and Night City Positions',
      hint: 'Scenes',
      run: () => {
        const swapped = !curScenes.swapped;
        void ctx
          .updateSettings({ scenes: { ...curScenes, swapped } })
          .catch(() => {
            ctx.settings = { ...ctx.settings, scenes: { ...curScenes, swapped } };
          })
          .finally(() => emit(SCENES_CHANGED));
      }
    },
    {
      id: 'sys-ultra-city',
      group: 'SYSTEM',
      label: curScenes.ultraCity ? 'Night City: Switch to Classic Noir' : 'Night City: Enable ULTRA Synthwave',
      hint: 'Scenes',
      run: () => {
        const ultraCity = !curScenes.ultraCity;
        void ctx
          .updateSettings({ scenes: { ...curScenes, ultraCity } })
          .catch(() => {
            ctx.settings = { ...ctx.settings, scenes: { ...curScenes, ultraCity } };
          })
          .finally(() => emit(SCENES_CHANGED));
      }
    },
    {
      id: 'sys-scanlines',
      group: 'SYSTEM',
      label: curChaos.scanlines ? 'Turn CRT Scanlines Off' : 'Turn CRT Scanlines On',
      hint: 'Effects',
      run: () => {
        const scanlines = !curChaos.scanlines;
        void ctx
          .updateSettings({ chaos: { ...curChaos, scanlines } })
          .catch(() => {
            ctx.settings = { ...ctx.settings, chaos: { ...curChaos, scanlines } };
          })
          .finally(() => emit(CHAOS_CHANGED));
      }
    },
    {
      id: 'sys-settings',
      group: 'SYSTEM',
      label: 'Open Settings Panel',
      hint: 'Gear',
      run: () => openSettings(ctx)
    },
    {
      id: 'sys-reset-layout',
      group: 'SYSTEM',
      label: 'Reset Panel Arrangement',
      hint: 'Layout',
      run: () => emit(LAYOUT_RESET)
    }
  );

  return cmds;
}

export function openCommandPalette(ctx: AppContext): void {
  if (typeof document === 'undefined') return;
  if (closeOpen) {
    closeOpen();
    return;
  }

  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const all = buildCommands(ctx);
  let filtered = all;
  let activeIdx = 0;

  const input = el('input', {
    class: 'nx-cmd-input',
    type: 'text',
    role: 'combobox',
    'aria-expanded': 'true',
    'aria-autocomplete': 'list',
    placeholder: 'Type a command, cosmic phase, ticker, station or theme...',
    autocomplete: 'off',
    spellcheck: false,
    'aria-label': 'Command palette search'
  }) as HTMLInputElement;

  const list = el('div', { class: 'nx-cmd-list', role: 'listbox' });
  const foot = el('div', {
    class: 'nx-cmd-foot',
    text: '↑↓ navigate · Enter run · Esc close'
  });

  const card = el(
    'div',
    { class: 'nx-cmd-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'NEXUS-7 Command Palette' },
    el(
      'div',
      { class: 'nx-cmd-head' },
      el('span', { class: 'nx-cmd-badge', text: 'NEXUS-7 // CMD' }),
      input
    ),
    list,
    foot
  );
  const backdrop = el('div', { class: 'nx-cmd-backdrop' }, card);

  const close = (restoreFocus = true): void => {
    window.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    if (closeOpen === close) closeOpen = null;
    if (restoreFocus && prevFocus && prevFocus.isConnected) {
      try {
        prevFocus.focus();
      } catch {
        /* ignore */
      }
    }
  };

  const runSelected = (): void => {
    const item = filtered[activeIdx];
    close(false);
    if (item) item.run();
  };

  const renderList = (): void => {
    list.replaceChildren();
    if (filtered.length === 0) {
      list.appendChild(el('div', { class: 'nx-cmd-empty', text: 'No matching commands.' }));
      return;
    }
    filtered.forEach((item, i) => {
      const row = el(
        'button',
        {
          class: `nx-cmd-row${i === activeIdx ? ' is-active' : ''}`,
          type: 'button',
          role: 'option',
          'aria-selected': i === activeIdx ? 'true' : 'false'
        },
        el('span', { class: 'nx-cmd-group', text: item.group }),
        el('span', { class: 'nx-cmd-label', text: item.label }),
        el('span', { class: 'nx-cmd-hint', text: item.hint })
      );
      row.addEventListener('mouseenter', () => {
        activeIdx = i;
        syncActive();
      });
      row.addEventListener('click', () => {
        activeIdx = i;
        runSelected();
      });
      list.appendChild(row);
    });
  };

  const syncActive = (): void => {
    const rows = list.querySelectorAll<HTMLElement>('.nx-cmd-row');
    rows.forEach((r, i) => {
      const on = i === activeIdx;
      r.classList.toggle('is-active', on);
      r.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) r.scrollIntoView({ block: 'nearest' });
    });
  };

  const onInput = (): void => {
    const q = input.value.trim().toLowerCase();
    if (!q) {
      filtered = all;
    } else {
      const terms = q.split(/\s+/);
      filtered = all.filter((c) => {
        const hay = `${c.group} ${c.label} ${c.hint}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    }
    activeIdx = 0;
    renderList();
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const max = filtered.length - 1;
      if (max >= 0) {
        activeIdx = (activeIdx + 1) % (max + 1);
        syncActive();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const max = filtered.length - 1;
      if (max >= 0) {
        activeIdx = activeIdx <= 0 ? max : activeIdx - 1;
        syncActive();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      runSelected();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      input.focus();
    }
  };

  input.addEventListener('input', onInput);
  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) close();
  });
  window.addEventListener('keydown', onKey, true);

  renderList();
  document.body.appendChild(backdrop);
  closeOpen = close;
  input.focus();
}

/** Register global Ctrl+K / Cmd+K shortcut (idempotent). */
export function initCommandPalette(ctx: AppContext): void {
  if (shortcutBound) return;
  shortcutBound = true;
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCommandPalette(ctx);
    }
  });
}
