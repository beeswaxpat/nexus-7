// Tabbed right panel: Crypto News | US Economy | Jukebox | TV | Monitor.
// The two news tabs render store.news filtered by item.category (title + source
// + age via core/format.formatAge), clickable -> ctx.bridge.openExternal(url);
// visited headlines recolor neon violet (crypto) / neon gold (econ). TV and
// Monitor both delegate to mountLiveTv (Monitor = public city/surveillance webcams via
// the same YouTube embed). Active tab persists via ctx.updateSettings({ activeRightTab }).
// Signature FROZEN.
//
// Defensive throughout: also runs in a plain browser (dev:web) with mocked data,
// so every store read is null-coalesced and every URL/field is validated.

import type { AppContext } from '../../app-context';
import type { NewsCategory, NewsItem } from '../../../shared/types';
import { el, mount } from '../../core/dom';
import { formatAge } from '../../core/format';
import { isVisited, markVisited } from '../../core/visited';
import { mountLiveTv, type LivePreset } from '../live-tv/live-tv';
import { mountJukebox } from '../jukebox/jukebox';
import { DEFAULT_MONITOR_URL } from '../../../shared/constants';
import { TAB_SELECT } from '../../core/events';
import './news-panel.css';

type RightTab = 'news' | 'econ' | 'live' | 'jukebox' | 'monitor';

interface TabDef {
  id: RightTab;
  label: string;
}

const TABS: TabDef[] = [
  { id: 'news', label: 'Crypto News' },
  { id: 'econ', label: 'US Economy' },
  { id: 'jukebox', label: 'Jukebox' },
  { id: 'live', label: 'TV' },
  { id: 'monitor', label: 'MONITOR' }
];

// Verified live & embeddable 24/7 cyberpunk city & global surveillance webcams.
// Presets with a fallback channel auto-heal via main-process live resolution if
// YouTube rotates a 24/7 video ID.
const MONITOR_PRESETS: ReadonlyArray<LivePreset> = [
  { label: 'TOKYO · SHINJUKU', src: 'https://www.youtube.com/embed/DjdUEyjx8GM' },
  { label: 'TOKYO · SHIBUYA', src: 'https://www.youtube.com/embed/dfVK7ld38Ys', fallback: 'UCoQBJMzcwmXrRSHBFAlTsIw' },
  { label: 'OSAKA · DOTONBORI', src: 'https://www.youtube.com/embed/SBZ2KTUSsSA', fallback: 'UCQ2mmGKtrBp6rL8tSMJCCwA' },
  { label: 'SEOUL · SKYLINE', src: 'https://www.youtube.com/embed/vk5BHoDxXf0', fallback: 'UC4ueDZiC-xHAwql4QxVNQZg' },
  { label: 'HONG KONG · PEAK', src: 'UCNcY1o1xGgTX_19w0cXes9g' },
  { label: 'TAIPEI · 101', src: 'https://www.youtube.com/embed/z_fY1pj1VBw', fallback: 'UCJLjpq7pTJRbP3vtx0LxB9Q' },
  { label: 'NEW YORK · TIMES SQ', src: 'https://www.youtube.com/embed/ZxCeWQ3Lcig', fallback: '@EarthCam' },
  { label: 'LONDON · ABBEY RD', src: 'https://www.youtube.com/embed/zMCea32gpmg', fallback: '@EarthCam' },
  { label: 'ISS · LIVE EARTH', src: '@NASA', fallback: 'https://www.youtube.com/embed/fO9e9jnhYK8' },
  { label: 'ARCTIC · AURORA', src: 'https://www.youtube.com/embed/ccTVAhJU5lg', fallback: 'UC-whuqv4HIi1O9hh9CHpPJg' },
  { label: 'VENICE · RIALTO', src: '@ILoveYouVenice', fallback: 'https://www.youtube.com/embed/nviU2HYj-Jc' },
  { label: 'NAMIBIA · DESERT', src: 'https://www.youtube.com/embed/ydYDqZQpim8' }
];

export function mountNewsPanel(container: HTMLElement, ctx: AppContext): void {
  if (!container) return;

  // Start from the persisted tab, defaulting to Crypto News if absent/invalid.
  const savedTab = ctx?.settings?.activeRightTab;
  let active: RightTab =
    savedTab === 'econ' ||
    savedTab === 'live' ||
    savedTab === 'jukebox' ||
    savedTab === 'monitor'
      ? savedTab
      : 'news';

  const tabBar = el('div', { class: 'tabs', role: 'tablist' });
  const newsBody = el('div', { class: 'news-panel__body news-panel__news' });
  const econBody = el('div', { class: 'news-panel__body news-panel__news' });
  const liveBody = el('div', { class: 'news-panel__body news-panel__live' });
  const jukeBody = el('div', { class: 'news-panel__body news-panel__juke' });
  const monitorBody = el('div', { class: 'news-panel__body news-panel__live' });
  const root = el(
    'div',
    { class: 'news-panel' },
    tabBar,
    newsBody,
    econBody,
    liveBody,
    jukeBody,
    monitorBody
  );

  // --- tab buttons ---------------------------------------------------------
  const tabButtons = new Map<RightTab, HTMLButtonElement>();
  for (const def of TABS) {
    const btn = el('button', {
      class: 'tab',
      type: 'button',
      role: 'tab',
      text: def.label,
      'data-tab': def.id
    }) as HTMLButtonElement;
    btn.addEventListener('click', () => void selectTab(def.id));
    tabButtons.set(def.id, btn);
    tabBar.append(btn);
  }

  // Release any prior subscription BEFORE creating the new one, so a re-mount
  // does not leave two 'news' subscriptions live at once.
  (container as HTMLElement & { __newsPanelCleanup?: () => void }).__newsPanelCleanup?.();

  // --- News tabs: subscribe once, render each category into its body -------
  const unsubNews = ctx.store.subscribe('news', (items) => {
    renderNews(newsBody, items, ctx, 'crypto');
    renderNews(econBody, items, ctx, 'econ');
  });

  // Lazy-mount each heavy player (TV / Jukebox / Monitor) the first time its tab is shown.
  let liveMounted = false;
  const ensureLive = (): void => {
    if (liveMounted) return;
    liveMounted = true;
    try {
      mountLiveTv(liveBody, ctx);
    } catch (err) {
      liveMounted = false;
      liveBody.replaceChildren(
        el('div', { class: 'news-panel__empty', text: 'TV failed to load.' })
      );
      console.error('[news-panel] mountLiveTv failed', err);
    }
  };

  let jukeMounted = false;
  const ensureJukebox = (): void => {
    if (jukeMounted) return;
    jukeMounted = true;
    try {
      mountJukebox(jukeBody, ctx);
    } catch (err) {
      jukeMounted = false;
      jukeBody.replaceChildren(
        el('div', { class: 'news-panel__empty', text: 'Jukebox failed to load.' })
      );
      console.error('[news-panel] mountJukebox failed', err);
    }
  };

  let monitorMounted = false;
  const ensureMonitor = (): void => {
    if (monitorMounted) return;
    monitorMounted = true;
    try {
      mountLiveTv(monitorBody, ctx, {
        settingsKey: 'monitorUrl',
        defaultUrl: DEFAULT_MONITOR_URL,
        presets: MONITOR_PRESETS,
        title: 'SURVEILLANCE'
      });
    } catch (err) {
      monitorMounted = false;
      monitorBody.replaceChildren(
        el('div', { class: 'news-panel__empty', text: 'Monitor failed to load.' })
      );
      console.error('[news-panel] mountLiveTv (monitor) failed', err);
    }
  };

  async function selectTab(id: RightTab): Promise<void> {
    if (id === active) {
      applyActive(); // still ensure DOM matches (e.g. first paint)
      return;
    }
    active = id;
    applyActive();
    // Persist; ignore failures so the UI stays responsive (dev:web safe).
    try {
      await ctx.updateSettings({ activeRightTab: id });
    } catch (err) {
      console.warn('[news-panel] could not persist activeRightTab', err);
    }
  }

  function applyActive(): void {
    for (const [id, btn] of tabButtons) {
      const on = id === active;
      btn.classList.toggle('tab--active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    if (active === 'live') ensureLive();
    if (active === 'jukebox') ensureJukebox();
    if (active === 'monitor') ensureMonitor();
    newsBody.hidden = active !== 'news';
    econBody.hidden = active !== 'econ';
    liveBody.hidden = active !== 'live';
    jukeBody.hidden = active !== 'jukebox';
    monitorBody.hidden = active !== 'monitor';
  }

  applyActive();
  mount(container, root);

  const onTabSelect = (e: Event): void => {
    const tab = (e as CustomEvent<{ tab?: RightTab }>).detail?.tab;
    if (tab && tabButtons.has(tab)) void selectTab(tab);
  };
  window.addEventListener(TAB_SELECT, onTabSelect);

  // Stash teardown so a future re-mount cleans up store sub + lazy TV/Monitor/Jukebox players.
  (container as HTMLElement & { __newsPanelCleanup?: () => void }).__newsPanelCleanup = () => {
    unsubNews();
    window.removeEventListener(TAB_SELECT, onTabSelect);
    (liveBody as HTMLElement & { __liveTvDispose?: () => void }).__liveTvDispose?.();
    (monitorBody as HTMLElement & { __liveTvDispose?: () => void }).__liveTvDispose?.();
    (jukeBody as HTMLElement & { __jukeboxDispose?: () => void }).__jukeboxDispose?.();
  };
}

// --- rendering helpers ------------------------------------------------------

function renderNews(
  body: HTMLElement,
  items: NewsItem[] | null | undefined,
  ctx: AppContext,
  category: NewsCategory
): void {
  // Old caches/mocks may lack item.category; those default to the crypto tab.
  const list = (Array.isArray(items) ? items : []).filter(
    (i) => i && (i.category ?? 'crypto') === category
  );
  if (list.length === 0) {
    body.replaceChildren(
      el('div', { class: 'news-panel__empty', text: 'No headlines yet.' })
    );
    return;
  }

  const now = Date.now();
  const ul = el('ul', { class: 'news-list' });
  for (const item of list) {
    if (!item) continue;
    ul.append(newsRow(item, now, ctx, category));
  }
  // A push lands every few minutes; rebuilding the list must not yank a reader
  // back to the top. Keep the scroll offset across the swap (clamped by the browser).
  const scrollTop = body.scrollTop;
  body.replaceChildren(ul);
  if (scrollTop > 0) body.scrollTop = scrollTop;
}

function newsRow(item: NewsItem, now: number, ctx: AppContext, category: NewsCategory): HTMLElement {
  const title = (item.title ?? '').trim() || 'Untitled';
  const source = (item.source ?? '').trim();
  const age = formatAge(item.publishedAt, now);
  const url = typeof item.url === 'string' ? item.url.trim() : '';

  const meta: Array<Node | string> = [];
  if (source) meta.push(el('span', { class: 'news-item__source', text: source }));
  if (age) meta.push(el('span', { class: 'news-item__age', text: age }));

  const row = el(
    'li',
    { class: 'news-item' },
    el('button', { class: `news-item__link news-item__link--${category}`, type: 'button', title }, title),
    el('div', { class: 'news-item__meta' }, ...meta)
  );

  const link = row.querySelector<HTMLButtonElement>('.news-item__link');

  const open = async (): Promise<void> => {
    if (!url) return;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
    try {
      const res = await ctx.bridge.openExternal(parsed.href);
      if (res && res.ok === false) return;
      markVisited(url);
      link?.classList.add('news-item__link--visited');
    } catch (err) {
      console.error('[news-panel] openExternal failed', err);
    }
  };

  if (link) {
    if (!url) link.disabled = true;
    if (url && isVisited(url)) link.classList.add('news-item__link--visited');
    link.addEventListener('click', () => void open());
  }

  return row;
}
