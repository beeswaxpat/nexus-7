// Encrypted MQTT chat panel: status light, message list, input + Send, emoji
// quick-send (poop/rocket/crying x5), username + passphrase prompts (passphrase
// LOCAL ONLY, never logged/sent), optional auto-message when chaos.autoMessage.
// Uses createMqttClient + the crypto helpers. Signature FROZEN.
//
// ROOMS: a room IS a passphrase (everyone who types the same phrase derives the
// same key + hidden topic, so any number of people can share one room). The
// header button hops between your PRIVATE room (your saved passphrase) and the
// built-in PUBLIC room, whose phrase ships in the app: every NEXUS-7 user who
// joins it lands in the same chatroom. Messages there are readable by anyone
// running the app (the "encryption" key is public by definition); there is no
// history and no moderation. The room choice persists locally.
//
// Defensive throughout: also runs in a plain browser (dev:web) where crypto.subtle
// is available; the bridge/settings are mocked, so every ctx access is guarded.

import type { AppContext } from '../../app-context';
import { el, mount } from '../../core/dom';
import { formatClock } from '../../core/format';
import { CHAOS_CHANGED, PASSPHRASE_RESET, USERNAME_CHANGED } from '../../core/events';
import { deriveKey, deriveTopic, encryptMsg, decryptMsg } from './crypto';
import type { ChatMessage } from './crypto';
import { createMqttClient } from './mqtt-client';
import type { ConnectionStatus, MqttClient } from './mqtt-client';
import './chat-panel.css';

// localStorage key for the shared passphrase. LOCAL ONLY: never sent, never logged,
// never written to the persisted settings file.
const PASSPHRASE_KEY = 'nexus7.chat.passphrase';

// localStorage key for which room is active ('private' | 'public').
const ROOM_KEY = 'nexus7.chat.room';
type ChatRoom = 'private' | 'public';

// The PUBLIC room's shared phrase. Baked into the app on purpose: it is what
// makes the room public (every copy of NEXUS-7 derives the same topic + key).
const PUBLIC_PASSPHRASE = 'NEXUS-7 // PUBLIC SQUAWK BOX // v1';

// Quick-send emoji (sent repeated x3, like the old app).
const QUICK_EMOJI: ReadonlyArray<{ emoji: string; label: string }> = [
  { emoji: '\u{1F4A9}', label: 'poop' }, // pile of poo
  { emoji: '\u{1F680}', label: 'rocket' }, // rocket
  { emoji: '\u{1F62D}', label: 'crying' }, // loudly crying face
  { emoji: '\u{1F480}', label: 'skull' },
  { emoji: '\u{1F911}', label: 'money' },
  { emoji: '\u{1F631}', label: 'shocked' },
  { emoji: '\u{1F60F}', label: 'smug' },
  { emoji: '\u{1F336}\u{FE0F}', label: 'pepper' },
  { emoji: '\u{1F47D}', label: 'alien' },
  { emoji: '\u{1F525}', label: 'fire' }
];
const QUICK_REPEAT = 3;

// Optional chaos auto-message (default OFF). The old app shouted this on a timer.
const AUTO_MESSAGE_INTERVAL_MS = 15 * 60 * 1000;
const AUTO_MESSAGE_SUFFIX = ' NOT REAL';

// Cap rendered rows so a long-running session never grows unbounded.
const MAX_RENDERED = 300;

// Incoming flood guard. The public room rides a shared broker anyone can publish
// to, so a stranger could fire a firehose of payloads; each one would otherwise
// schedule an AES-GCM decrypt plus a DOM append and a forced reflow. We accept up
// to INCOMING_MAX messages per INCOMING_WINDOW_MS rolling window, then drop the
// rest until the window resets. The cap sits far above any human two-person
// cadence (including the quick-send emoji bursts, which are outbound anyway), so
// legitimate traffic is never throttled.
const INCOMING_WINDOW_MS = 2000;
const INCOMING_MAX = 30;

export function mountChatPanel(container: HTMLElement, ctx: AppContext): void {
  if (!container) return;

  // teardown any previous mount (re-mount safety)
  const host = container as HTMLElement & { __chatCleanup?: () => void };
  host.__chatCleanup?.();

  // --- runtime state -------------------------------------------------------
  let username = (ctx?.settings?.username ?? '').trim();
  let key: CryptoKey | null = null;
  let mqtt: MqttClient | null = null;
  let status: ConnectionStatus = 'connecting';
  let autoTimer: ReturnType<typeof setInterval> | null = null;
  let disposed = false;

  // incoming flood-guard state: fixed-window counter over the receive path only
  let incomingWindowStart = 0;
  let incomingCount = 0;
  let incomingNotified = false;

  let room: ChatRoom = readRoom(ctx);

  // --- structure -----------------------------------------------------------
  const dot = el('span', { class: 'chat__dot', 'aria-hidden': 'true' });
  const statusText = el('span', { class: 'chat__status-text', text: 'connecting' });
  // The room you are IN is stated plainly; the button next to it is the action.
  const roomLabel = el('span', { class: 'chat__room-label' });
  const roomBtn = el('button', {
    class: 'chat__btn chat__room',
    type: 'button'
  }) as HTMLButtonElement;
  const header = el('div', { class: 'chat__header' },
    el('span', { class: 'chat__title', text: 'COMMS' }),
    roomLabel,
    roomBtn,
    el('span', { class: 'chat__status' }, dot, statusText)
  );

  function refreshRoomBtn(): void {
    const inPublic = room === 'public';
    roomLabel.textContent = inPublic ? 'PUBLIC ROOM' : 'PRIVATE ROOM';
    roomLabel.classList.toggle('chat__room-label--public', inPublic);
    roomLabel.title = inPublic
      ? 'Shared by everyone running NEXUS-7. No history, no moderation.'
      : 'Only people with your passphrase can read this room.';
    roomBtn.textContent = inPublic ? 'GO PRIVATE' : 'GO PUBLIC';
    roomBtn.title = inPublic
      ? 'Switch to your private passphrase room'
      : 'Switch to the public room shared by every NEXUS-7 user';
  }
  refreshRoomBtn();

  let connSeq = 0;
  let pendingUsernamePrompt: Promise<string | null> | null = null;

  /** Tear down the socket and rejoin on the current room's topic/key. */
  function rejoin(note: string): void {
    connSeq++;
    stopAutoMessage();
    try {
      mqtt?.disconnect();
    } catch {
      /* ignore */
    }
    mqtt = null;
    key = null;
    // Drop only passphrase prompts from the old room (leave any callsign prompt intact).
    list.querySelectorAll('.chat__prompt--pass').forEach((c) => c.remove());
    setStatus('connecting');
    if (note) addSystem(note);
    void connect();
  }

  roomBtn.addEventListener('click', () => {
    room = room === 'private' ? 'public' : 'private';
    saveRoom(ctx, room);
    refreshRoomBtn();
    rejoin(
      room === 'public'
        ? 'joining the PUBLIC room (visible to every NEXUS-7 user, no history)'
        : 'back to your PRIVATE room'
    );
  });

  // --- signals from the Settings modal --------------------------------------
  const onUsernameChanged = (e: Event): void => {
    const name = (e as CustomEvent<{ name?: string }>).detail?.name;
    const next = typeof name === 'string' ? name.trim().slice(0, 24) : '';
    if (next === username) return;
    username = next;
    addSystem(next ? `callsign set to ${next}` : 'callsign cleared, you will be asked on the next send');
  };
  const onPassphraseReset = (): void => {
    void (async () => {
      await clearPassphrase(ctx);
      if (disposed) return;
      if (room === 'private') {
        rejoin('private passphrase cleared, enter a new one to rejoin');
      } else {
        addSystem('private passphrase cleared');
      }
    })();
  };
  const onChaosChanged = (): void => startAutoMessage(); // re-reads chaos.autoMessage
  window.addEventListener(USERNAME_CHANGED, onUsernameChanged);
  window.addEventListener(PASSPHRASE_RESET, onPassphraseReset);
  window.addEventListener(CHAOS_CHANGED, onChaosChanged);

  const list = el('div', { class: 'chat__list', role: 'log', 'aria-live': 'polite' });

  const input = el('input', {
    class: 'chat__input',
    type: 'text',
    placeholder: 'transmit a message',
    autocomplete: 'off',
    spellcheck: true,
    'aria-label': 'Message'
  }) as HTMLInputElement;

  const sendBtn = el('button', {
    class: 'chat__btn chat__send',
    type: 'button',
    title: 'Send'
  }, 'Send') as HTMLButtonElement;

  const inputRow = el('div', { class: 'chat__input-row' }, input, sendBtn);

  // quick-send controls
  const quickRow = el('div', { class: 'chat__quick' });
  for (const q of QUICK_EMOJI) {
    const b = el('button', {
      class: 'chat__btn chat__quick-btn',
      type: 'button',
      title: `Send ${q.label} x${QUICK_REPEAT}`,
      'aria-label': `Send ${q.label} times ${QUICK_REPEAT}`
    }, q.emoji) as HTMLButtonElement;
    b.addEventListener('click', () => void send(q.emoji.repeat(QUICK_REPEAT)));
    quickRow.append(b);
  }

  const root = el('div', { class: 'chat' }, header, list, quickRow, inputRow);
  mount(container, root);

  // --- wire input ----------------------------------------------------------
  const submit = (): void => {
    const text = input.value.trim();
    if (!text) return;
    void send(text).then((sent) => {
      if (sent && input.value.trim() === text) input.value = '';
    });
  };
  sendBtn.addEventListener('click', submit);
  input.addEventListener('keydown', (ev) => {
    if ((ev as KeyboardEvent).key === 'Enter') {
      ev.preventDefault();
      submit();
    }
  });

  // --- status light --------------------------------------------------------
  function setStatus(next: ConnectionStatus): void {
    status = next;
    dot.classList.remove('is-connecting', 'is-connected', 'is-error');
    dot.classList.add(
      next === 'connected' ? 'is-connected' : next === 'error' ? 'is-error' : 'is-connecting'
    );
    statusText.textContent = next;
  }
  // Initial 'connecting' state is already reflected: status defaults to 'connecting'
  // and statusText is constructed with that text. The first real onStatus drives the dot.

  // --- message rendering ---------------------------------------------------
  function addSystem(text: string): void {
    const row = el('div', { class: 'chat__msg chat__msg--system' },
      el('span', { class: 'chat__text', text })
    );
    appendRow(row);
  }

  function addMessage(msg: ChatMessage): void {
    const mine = msg.user === username && username.length > 0;
    const row = el('div', {
      class: 'chat__msg' + (mine ? ' chat__msg--mine' : '')
    },
      el('div', { class: 'chat__meta' },
        el('span', { class: 'chat__user', text: msg.user || 'anon' }),
        // a fixed clock time, not a relative age: the row is never re-rendered, so
        // a relative label would read "just now" forever
        el('span', { class: 'chat__time', text: formatClock(msg.ts), title: new Date(msg.ts).toLocaleString() })
      ),
      el('span', { class: 'chat__text', text: msg.text })
    );
    appendRow(row);
  }

  function appendRow(row: HTMLElement): void {
    // autoscroll only if the user is already near the bottom
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    list.append(row);
    while (list.childElementCount > MAX_RENDERED && list.firstElementChild) {
      list.firstElementChild.remove();
    }
    if (nearBottom) list.scrollTop = list.scrollHeight;
  }

  // --- send path -----------------------------------------------------------
  async function send(text: string): Promise<boolean> {
    const body = (text ?? '').trim();
    if (!body || disposed) return false;

    // first-send: ensure we have a username
    if (!username) {
      const name = await promptUsername();
      if (!name || disposed) return false;
      username = name;
      persistUsername(name);
    }
    if (!key || !mqtt) {
      addSystem('not connected yet, message not sent');
      return false;
    }

    const msg: ChatMessage = { user: username, text: body, ts: Date.now() };
    try {
      const payload = await encryptMsg(key, msg);
      if (disposed || !mqtt) return false;
      const published = mqtt.publish(payload);
      if (!published) {
        addSystem('not connected, message not sent');
        return false;
      }
      if (status !== 'connected') setStatus('connected');
      addMessage(msg);
      return true;
    } catch (err) {
      console.error('[chat] encrypt/publish failed', err);
      addSystem('could not send that message');
      return false;
    }
  }

  // --- incoming ------------------------------------------------------------
  async function onPayload(payload: Uint8Array, seq: number, activeKey: CryptoKey): Promise<void> {
    if (disposed || seq !== connSeq) return;
    const now = Date.now();
    if (now - incomingWindowStart >= INCOMING_WINDOW_MS) {
      incomingWindowStart = now;
      incomingCount = 0;
      incomingNotified = false;
    }
    incomingCount++;
    if (incomingCount > INCOMING_MAX) {
      if (!incomingNotified) {
        incomingNotified = true;
        addSystem('incoming messages rate-limited');
      }
      return;
    }
    const msg = await decryptMsg(activeKey, payload);
    if (!msg || disposed || seq !== connSeq) return;
    if (status !== 'connected') setStatus('connected');
    if (msg.user === username && username.length > 0) return;
    addMessage(msg);
  }

  // --- connection bootstrap -----------------------------------------------
  async function connect(): Promise<void> {
    const seq = ++connSeq;
    const targetRoom = room;
    const passphrase = targetRoom === 'public' ? PUBLIC_PASSPHRASE : await ensurePassphrase();
    if (disposed || seq !== connSeq) return;
    if (!passphrase) {
      setStatus('error');
      const retryBtn = el('button', { class: 'chat__btn', type: 'button', text: 'Enter passphrase' });
      retryBtn.addEventListener('click', () => rejoin(''));
      const row = el(
        'div',
        { class: 'chat__msg chat__msg--system' },
        el('span', { class: 'chat__text', text: 'no passphrase set, chat is offline ' }),
        retryBtn
      );
      appendRow(row);
      return;
    }

    let derivedKey: CryptoKey;
    let topic: string;
    try {
      derivedKey = await deriveKey(passphrase);
      if (disposed || seq !== connSeq) return;
      topic = await deriveTopic(passphrase);
    } catch (err) {
      if (disposed || seq !== connSeq) return;
      console.error('[chat] key/topic derivation failed', err);
      setStatus('error');
      addSystem('could not derive the chat key');
      return;
    }
    if (disposed || seq !== connSeq) return;

    key = derivedKey;
    if (list.childElementCount === 0) {
      addSystem(
        targetRoom === 'public'
          ? 'PUBLIC room: anyone running NEXUS-7 can read this. GO PRIVATE for a passphrase room.'
          : 'PRIVATE room: only people with your passphrase can read this.'
      );
    }

    mqtt = createMqttClient({
      topic,
      onMessage: (payload) => void onPayload(payload, seq, derivedKey),
      onStatus: (s) => {
        if (!disposed && seq === connSeq) setStatus(s);
      }
    });

    startAutoMessage();
  }

  // --- optional chaos auto-message ----------------------------------------
  function startAutoMessage(): void {
    stopAutoMessage();
    if (!ctx?.settings?.chaos?.autoMessage) return;
    autoTimer = setInterval(() => {
      if (!username) return; // never auto-send before a username exists
      void send(username + AUTO_MESSAGE_SUFFIX);
    }, AUTO_MESSAGE_INTERVAL_MS);
  }
  function stopAutoMessage(): void {
    if (autoTimer != null) {
      clearInterval(autoTimer);
      autoTimer = null;
    }
  }

  // --- prompts -------------------------------------------------------------

  /** Read the saved passphrase, or show the first-run inline prompt to set one. */
  async function ensurePassphrase(): Promise<string | null> {
    const saved = await readPassphrase(ctx);
    if (saved) return saved;
    const entered = await promptPassphrase();
    if (entered) await savePassphrase(ctx, entered);
    return entered;
  }

  /**
   * Inline first-run passphrase prompt rendered INTO the message list area:
   * masked field with a reveal toggle, persisted to localStorage only.
   */
  function promptPassphrase(): Promise<string | null> {
    return new Promise((resolve) => {
      const field = el('input', {
        class: 'chat__prompt-input',
        type: 'password',
        placeholder: 'shared passphrase',
        autocomplete: 'off',
        spellcheck: false,
        'aria-label': 'Shared passphrase'
      }) as HTMLInputElement;

      const reveal = el('button', {
        class: 'chat__btn chat__reveal',
        type: 'button',
        title: 'Show or hide the passphrase',
        'aria-label': 'Toggle passphrase visibility'
      }, 'Show') as HTMLButtonElement;
      reveal.addEventListener('click', () => {
        const showing = field.type === 'text';
        field.type = showing ? 'password' : 'text';
        reveal.textContent = showing ? 'Show' : 'Hide';
        field.focus();
      });

      const ok = el('button', {
        class: 'chat__btn chat__prompt-ok',
        type: 'button'
      }, 'Connect') as HTMLButtonElement;

      const card = el('div', { class: 'chat__prompt chat__prompt--pass' },
        el('div', { class: 'chat__prompt-title', text: 'Enter the shared passphrase' }),
        el('div', {
          class: 'chat__prompt-note',
          text: 'Both of you type the same phrase. Stored on this device only, never sent.'
        }),
        el('div', { class: 'chat__prompt-row' }, field, reveal),
        ok
      );

      const finish = (value: string | null): void => {
        card.remove();
        resolve(value);
      };
      ok.addEventListener('click', () => finish(field.value.trim() || null));
      field.addEventListener('keydown', (ev) => {
        if ((ev as KeyboardEvent).key === 'Enter') {
          ev.preventDefault();
          finish(field.value.trim() || null);
        }
      });

      list.append(card);
      list.scrollTop = list.scrollHeight;
      field.focus();
    });
  }

  /** Inline username prompt (first send, deduplicated). */
  function promptUsername(): Promise<string | null> {
    if (pendingUsernamePrompt) return pendingUsernamePrompt;
    pendingUsernamePrompt = new Promise((resolve) => {
      const field = el('input', {
        class: 'chat__prompt-input',
        type: 'text',
        placeholder: 'callsign',
        autocomplete: 'off',
        maxlength: '24',
        'aria-label': 'Username'
      }) as HTMLInputElement;

      const ok = el('button', {
        class: 'chat__btn chat__prompt-ok',
        type: 'button'
      }, 'Set') as HTMLButtonElement;

      const card = el('div', { class: 'chat__prompt chat__prompt--user' },
        el('div', { class: 'chat__prompt-title', text: 'Pick a callsign' }),
        el('div', { class: 'chat__prompt-note', text: 'Shown next to your messages.' }),
        el('div', { class: 'chat__prompt-row' }, field, ok)
      );

      const finish = (value: string | null): void => {
        pendingUsernamePrompt = null;
        card.remove();
        resolve(value);
      };
      ok.addEventListener('click', () => finish(field.value.trim().slice(0, 24) || null));
      field.addEventListener('keydown', (ev) => {
        if ((ev as KeyboardEvent).key === 'Enter') {
          ev.preventDefault();
          finish(field.value.trim().slice(0, 24) || null);
        }
      });

      list.append(card);
      list.scrollTop = list.scrollHeight;
      field.focus();
    });
    return pendingUsernamePrompt;
  }

  function persistUsername(name: string): void {
    // canonical store is settings; tolerate failure (dev:web / odd contexts)
    try {
      if (ctx?.updateSettings) void ctx.updateSettings({ username: name }).catch(() => {});
    } catch {
      /* best-effort */
    }
  }

  // --- teardown ------------------------------------------------------------
  host.__chatCleanup = () => {
    disposed = true;
    connSeq++;
    window.removeEventListener(USERNAME_CHANGED, onUsernameChanged);
    window.removeEventListener(PASSPHRASE_RESET, onPassphraseReset);
    window.removeEventListener(CHAOS_CHANGED, onChaosChanged);
    stopAutoMessage();
    try {
      mqtt?.disconnect();
    } catch {
      /* ignore */
    }
    mqtt = null;
    key = null;
  };

  // go
  void connect();
}

// --- module helpers ---------------------------------------------------------

/**
 * Read the active room. Defaults to 'public' so the chat connects on first launch
 * (no passphrase coordination needed); an explicit prior choice of 'private' is
 * honored. The private room is the passphrase-gated channel the user opts into.
 */
function readRoom(ctx: AppContext): ChatRoom {
  const fromSettings = ctx?.settings?.chatRoom;
  if (fromSettings === 'private' || fromSettings === 'public') return fromSettings;
  try {
    return localStorage.getItem(ROOM_KEY) === 'private' ? 'private' : 'public';
  } catch {
    return 'public';
  }
}

function saveRoom(ctx: AppContext, room: ChatRoom): void {
  try {
    localStorage.setItem(ROOM_KEY, room);
  } catch {
    /* ignore */
  }
  try {
    if (ctx?.updateSettings) {
      void ctx.updateSettings({ chatRoom: room }).then(
        (next) => {
          if (next) ctx.settings = next;
        },
        () => undefined
      );
    }
  } catch {
    /* ignore */
  }
}

/** Read the locally stored passphrase (Electron safeStorage first, localStorage fallback). */
async function readPassphrase(ctx: AppContext): Promise<string> {
  try {
    if (ctx?.bridge?.getChatPassphrase) {
      const s = await ctx.bridge.getChatPassphrase();
      if (typeof s === 'string' && s.trim().length > 0) return s.trim();
    }
  } catch {
    /* fallback to localStorage */
  }
  try {
    return (localStorage.getItem(PASSPHRASE_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

async function savePassphrase(ctx: AppContext, value: string): Promise<void> {
  if (ctx?.bridge?.setChatPassphrase) {
    try {
      const ok = await ctx.bridge.setChatPassphrase(value);
      if (ok) {
        // Never leave a plaintext copy in localStorage once DPAPI safeStorage succeeded.
        try {
          localStorage.removeItem(PASSPHRASE_KEY);
        } catch {
          /* ignore */
        }
        return;
      }
    } catch {
      /* ignore */
    }
    // In Electron, do not silently downgrade to plaintext localStorage.
    return;
  }
  // Browser-only dev:web fallback (no Electron safeStorage available).
  try {
    localStorage.setItem(PASSPHRASE_KEY, value);
  } catch {
    /* ignore */
  }
}

/** Forget the stored passphrase (Settings: reset private room). */
async function clearPassphrase(ctx: AppContext): Promise<void> {
  try {
    localStorage.removeItem(PASSPHRASE_KEY);
  } catch {
    /* ignore */
  }
  try {
    if (ctx?.bridge?.clearChatPassphrase) {
      await ctx.bridge.clearChatPassphrase();
    }
  } catch {
    /* ignore */
  }
}

