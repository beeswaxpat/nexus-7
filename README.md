# NEXUS-7

> Cyberpunk Windows desktop cockpit for crypto and stocks. Live prices, multi-asset candlestick charts, a 9-phase cosmic globe to Kerr singularity, 24 live webcams and TV feeds, FFT synthwave radio, Night City skyline and encrypted group chat.

[![Release](https://img.shields.io/github/v/release/beeswaxpat/nexus-7?color=00f0ff&label=Release)](https://github.com/beeswaxpat/nexus-7/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-39ff14.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2064--bit-0db9d7.svg)](#download)
[![Built with Electron](https://img.shields.io/badge/Electron-44-47848f.svg)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)](https://www.typescriptlang.org/)

NEXUS-7 is a standalone Windows desktop dashboard for people who keep a market screen open. It pulls from public APIs only with no accounts and no API keys, and ships as a single portable executable with no installer.

![NEXUS-7 v0.2.0 Gemini Neon dashboard showing Earth orbital command, live markets, multi-asset BTC/USD chart, Nightride FM FFT spectrum and Night City](./docs/screenshot.png)

## Download

Grab the latest portable Windows 64-bit build from the [Releases page](https://github.com/beeswaxpat/nexus-7/releases/latest):

- **[Download NEXUS-7-0.2.4.exe](https://github.com/beeswaxpat/nexus-7/releases/download/v0.2.4/NEXUS-7-0.2.4.exe)** (portable exe, ~99 MB, no installer, no admin prompt)

Double-click to run. Settings persist in `%APPDATA%\NEXUS-7`. Because the build is unsigned, Windows SmartScreen warns once on first launch: click **More info** and then **Run anyway**.

## Visual tour

| Phase 9 Singularity + NVDA 15m chart + Crypto News | Phase 8 Stacked Branes (dual 4D tesseract) |
| --- | --- |
| ![Phase 9 Kerr Singularity black hole with NVDA 15m candlestick chart and live Crypto News](./docs/media/v020-singularity.png) | ![Phase 8 Dimensional Branes dual counter-rotating 4D tesseract](./docs/media/v020-branes.png) |

![Ctrl+K cyberpunk Command Palette](./docs/media/v020-command-palette.png)

## Controls and shortcuts

| Action | How |
| --- | --- |
| Open Command Palette | Press `Ctrl+K` or click `CTRL+K` in the titlebar |
| Toggle true fullscreen | Press `F11` or click the fullscreen icon |
| Chart any stock or coin | Click any symbol in `STONKS`, `CRYPTO` or the bottom ticker |
| Switch chart timeframe or EMA | Click `1m`, `5m`, `15m`, `1H`, `4H`, `1D` or `EMA` on the chart header |
| Arm a local price alert | Hover any asset row and click the bell icon |
| Enter holdings for portfolio total | Click an asset row's market cap cell and type units held (`0` clears) |
| Blur dollar balances | Click the eye icon on either asset box |
| Inspect or track on the Globe | Hover hubs, live satellites or planets, click a hub or satellite to lock camera, scroll to zoom through 9 phases or click `TOUR` |
| Trigger Night City effects | Click the skyline for fireworks or `Shift+Click` for lightning |
| Rearrange or resize panels | Drag any panel's grip to swap slots or drag the dividers between left boxes |

## Features

### Markets, portfolio and multi-asset chart

- **STONKS and CRYPTO boxes** Editable watchlists with live prices, price tick flashes and 24h / 7d moves. Click `+` to add any stock, crypto coin or DEX pair, click a title to rename a box, or click any market cap cell to enter holdings. All bags start at zero and `TOTAL` stays hidden until you enter quantities.
- **Command center** Featured center asset (Bitcoin by default, re-pointable), live Fear and Greed gauge, gold second-slot card (SpaceX `SPCX` by default, re-pointable) and a bottom scrolling market ticker covering the top 50 non-stablecoin crypto assets.
- **Multi-asset candlestick chart** Powered by `lightweight-charts` v5 across `1m`, `5m`, `15m`, `1H`, `4H` and `1D` with volume histogram and a toggleable neon EMA-20 overlay. Bitcoin on `1m` streams live ticks over Coinbase WebSocket.
- **Local price alerts** Set above or below price targets on any asset to fire a synthesized Web Audio chime and neon HUD toast when crossed. Manage armed alerts in Settings.

### Ambient scenes

- **GLOBE** Pure Canvas 2D wireframe Earth with dot-matrix continents in live day and night, city lights along the terminator, geomagnetic polar auroras, orbital meridian radar sweep, rising neon light spires on currently open global exchanges, real Celestrak satellites and the ISS, an interactive tactical targeting reticle and a 9-phase `TOUR` autopilot. Scroll out through 9 cosmic phases:
  1. Earth Orbital Command
  2. Cislunar space (Moon, orbit trail, Lagrange points)
  3. Solar System (live planet ephemeris, asteroid and Kuiper belts, twin-tail comet)
  4. Milky Way Galaxy
  5. Local Group Cluster
  6. Observable Universe cosmic web
  7. Multiverse bubble foam
  8. Dimensional Branes (dual counter-rotating 4D tesseract with quantum conduits)
  9. `SINGULARITY` (relativistic Kerr black hole with warped lensed accretion arches, Doppler beaming, Einstein photon ring, polar plasma jets and 220 spiraling particles)
- **NIGHT CITY** Animated 3D dual-faceted cyberpunk skyline with a stepped arcology pyramid, elevated skybridges, gliding canyon traffic lanes, industrial flare stacks, layered glyph neon signs, twin crossing searchlights, audio-reactive beat pulses, rare UFO flyovers, click fireworks and `Shift+Click` lightning. Toggle ULTRA synthwave or classic noir in Settings or on hover.
- Either scene can be swapped between the center and corner slots or hidden completely.

### Right panel tabs

- **MONITOR** 12 live 24/7 city, skyline and space webcams (Tokyo Shinjuku, Tokyo Shibuya, Osaka Dotonbori, Seoul Skyline, Hong Kong Peak, Taipei 101, Times Square, London Abbey Rd, ISS Live Earth, Arctic Aurora, Venice Rialto and Namibia Desert) backed by a self-healing main-process YouTube live resolver, scrollable preset strip, `Next` and 45-second `Scan` auto-cycling.
- **TV** 12 live 24/7 finance and world news streams (Yahoo Finance, Bloomberg, Bitcoin Live, Sky News, DW News, France 24, Al Jazeera, NHK World, CNA Asia, LiveNOW FOX, NBC News and Euronews) with custom URL support.
- **Jukebox** Free 24/7 internet radio (Nightride FM synthwave plus SomaFM channels) with a live 24-bar Web Audio FFT spectrum analyzer, peak-hold caps, real-time artist and track metadata, favorite star, volume persistence and non-CORS fallback. Bass and highs pulse Night City and the Globe when audio-reactive mode is enabled.
- **Crypto News and US Economy** Live RSS headlines with persisted read state.

### Encrypted group chat (COMMS)

- Built-in **PUBLIC** room shared by everyone running NEXUS-7 and **PRIVATE** rooms gated by any shared passphrase.
- End-to-end AES-GCM encryption via WebCrypto with keys and MQTT topics derived client-side via PBKDF2.
- The MQTT transport runs in the Electron main process so chat works on restricted networks, while encryption stays strictly client-side.

### Themes, Settings and chaos

- **4 cyberpunk themes** Switch between Gemini Neon, Classic Cyan, Noir Amber and Phosphor Grid in Settings or via `Ctrl+K`. Market pump, dump and LFG accent shifts stay layered on top.
- **Chaos and overlays** Price-driven banners, HACKED / LFG takeovers, CRT scanlines, optional auto-message and custom user-uploaded meme overlays (multi-select, auto-downscaled).
- **Health LEDs** Five status LEDs in the titlebar report live feed health on hover. Respects `prefers-reduced-motion`.

## Run locally

Requirements: Node 22 or newer on Windows.

```bash
npm install
npm run dev
```

`npm run dev` starts Vite and Electron together for the full desktop app.

For a standalone browser preview using mocked feeds:

```bash
npm run dev:web
```

Note: features that run in the Electron main process (MQTT relay, YouTube live stream resolver, multi-asset candle proxy and file-backed settings) use browser fallbacks in `dev:web`.

## Build a portable exe

```bash
npm run build:exe
```

Writes `dist/NEXUS-7-<version>.exe` as a single self-extracting portable executable. `scripts/check-seed.mjs` runs automatically before packaging and refuses to bundle any personal `resources/seed-settings.json`.

## Tests

```bash
npm test
```

Runs the offline Vitest suite (7 files, 115 tests) plus strict TypeScript checks via `npx tsc --noEmit` and `npx tsc -p tsconfig.main.json --noEmit`.

```bash
npm run selftest
```

Runs live checks against real external data sources (requires an internet connection).

## First-run seed (optional)

On first launch, if `%APPDATA%\NEXUS-7\settings.json` does not exist yet, NEXUS-7 checks for `resources/seed-settings.json` and otherwise uses its built-in defaults (empty holdings). A neutral demo template ships as `resources/seed-settings.example.json`. Personal seed files are gitignored so they are never published.

## Privacy and security

- **No accounts, no API keys, no app telemetry** NEXUS-7 includes zero analytics, crash reporting or phone-home code.
- **DPAPI-encrypted private chat passphrases** Private room passphrases are encrypted locally with Windows DPAPI via Electron `safeStorage` and are never written to `settings.json`, `localStorage` or logs.
- **Client-side E2E chat** The PUBLIC room uses a built-in shared key so any NEXUS-7 user can join. Use a PRIVATE room with an out-of-band passphrase for private conversations.
- **External feeds** The app connects directly to public market APIs, public MQTT brokers, radio streams and embedded YouTube live players (TV and MONITOR tabs). Those third-party services receive normal client network requests. See [SECURITY.md](SECURITY.md) for the full threat model and Electron isolation details.

## Tech stack and data sources

- **App** Electron 44, Vite 8, TypeScript 7 strict, lightweight-charts v5, mqtt, yahoo-finance2, rss-parser, Vitest 5 and electron-builder.
- **Data sources (all keyless public feeds)** CoinGecko and DexScreener (crypto), Coinbase Exchange (multi-timeframe crypto candles and live BTC WebSocket), Yahoo Finance (stocks and fallback multi-timeframe candles), Alternative.me (Fear and Greed), Celestrak (satellite orbital elements), RSS feeds (Cointelegraph, Decrypt, CoinDesk, CNBC, MarketWatch, Yahoo Finance), Nightride FM and SomaFM (radio streams and track metadata) and YouTube live embeds.

## Contributors

- **[beeswaxpat](https://github.com/beeswaxpat)** creator and maintainer
- **Gemini Neon** (Google Antigravity) v0.2.0 overhaul, Globe Singularity, live stream resolver, FFT Jukebox, multi-asset chart, Command Palette, price alerts and hardening

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

## License

MIT. See [LICENSE](LICENSE). The copyright line reads `2026 beeswaxpat`, so change it to your own name if you fork this.
