# NEXUS-7

> A crypto and stock dashboard for Windows with a cyberpunk look. Live prices, a globe, radio, webcams, and an encrypted chat room.

[![License: MIT](https://img.shields.io/badge/License-MIT-39ff14.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows-0db9d7.svg)](#quick-start)
[![Built with Electron](https://img.shields.io/badge/Built%20with-Electron-47848f.svg)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)](https://www.typescriptlang.org/)

NEXUS-7 is a desktop app for people who keep a market screen open. It shows live crypto and stock prices, a Bitcoin chart, a wireframe globe that tracks real satellites and scrolls out to the edge of the universe, an encrypted group chat, free internet radio, public webcams and TV, and an animated synthwave skyline. It uses public APIs only. No accounts, no API keys, no telemetry.

![NEXUS-7 dashboard](./docs/screenshot.png)

Built with Electron, Vite, and TypeScript. Ships as a single portable Windows executable (no installer).

## Features

### Asset boxes (STONKS and CRYPTO)

- Two editable boxes: STONKS for stocks and CRYPTO for crypto, with live prices, price tick flashes and 24h / 7d changes.
- Click any asset symbol to load it directly into the candlestick chart, or hover and click the bell icon to arm a local price alert.
- Click to add, remove or re-point any asset.
- Editable holdings (quantity per asset) feed a combined-portfolio TOTAL cell. Everything starts at zero; click a row's market-cap cell to enter what you hold.
- Privacy mode blurs dollar values and the portfolio total while leaving prices and percentages visible.

### Command center

- A featured asset (Bitcoin by default, re-pointable) with a big live price, market cap and 24h / 7d change.
- A live Fear and Greed gauge.
- An interactive multi-asset candlestick chart powered by lightweight-charts with 1m / 5m / 15m / 1H / 4H / 1D timeframes, volume histogram and toggleable neon EMA-20 line.
- A bottom scrolling market ticker (click any coin to chart it).
- A gold "second slot" card (SpaceX SPCX by default, re-pointable).
- A `Ctrl+K` command palette for jumping to any globe phase, theme, tab, chart asset, timeframe or radio station.

### Ambient scenes

- GLOBE: a wireframe Earth with dot-matrix continents in real day and night, city lights along the terminator, geomagnetic polar auroras, orbital meridian radar sweep, rising light spires on currently open global exchanges, real satellites and the ISS, an interactive tactical targeting reticle (hover to inspect hubs, satellites or planets; click to track) and a Cosmic Tour autopilot (`▶ TOUR`). Scroll through 9 cosmic phases: Earth, cislunar space, the solar system (with animated twin-tail comet), the Milky Way, the Local Group, the observable universe, the multiverse, dimensional branes (dual counter-rotating 4D tesseract with quantum conduits) and Phase 9 `SINGULARITY` (a relativistic Kerr black hole with gravitational lensing, Doppler beaming and polar plasma jets).
- NIGHT CITY: a synthwave skyline with a towering central arcology pyramid, twin crossing searchlights, a live holographic asset billboard, audio-reactive beat pulses, click-to-launch fireworks and Shift+Click lightning. ULTRA synthwave mode is on by default; the scene controls or Settings switch it off.
- Either scene can be swapped or hidden.

### Right panel tabs

- Crypto News and US Economy: live RSS feeds with persisted read state.
- Jukebox: free 24/7 internet radio (Nightride FM synthwave plus SomaFM stations) with a live 24-bar Web Audio FFT spectrum analyzer, peak-hold caps and real-time artist/track metadata. Audio bass and highs pulse Night City and the Globe when audio-reactive mode is enabled.
- TV: 12 verified 24/7 finance and world news streams resolved live in the main process, plus Next and 45-second auto-Scan controls.
- MONITOR: 12 verified 24/7 global city, skyline and space live cams (Tokyo Shinjuku, Shibuya, Osaka, Seoul, Hong Kong, Taipei, Times Square, London, ISS Earth, Arctic Aurora, Venice and Namibia) with self-healing channel resolution. A fresh install opens here on Tokyo Shinjuku.

### Encrypted group chat (COMMS)

- A built-in PUBLIC room shared by everyone running NEXUS-7.
- PRIVATE rooms gated by a shared passphrase.
- AES-GCM end-to-end encryption via WebCrypto, transported over public MQTT brokers.
- The MQTT socket runs in the Electron main process, so chat works on restricted networks. Encryption stays client-side.
- Quick-send emoji.

### Settings, themes and alerts

- Settings gear in the titlebar: 4 cyberpunk themes (Gemini Neon, Classic Cyan, Noir Amber and Phosphor Grid), audio-reactive scenes toggle, local price alerts (synthesized Web Audio chime + HUD toast), callsign and DPAPI-encrypted private-room passphrase reset, chaos toggles (banners, HACKED / LFG takeover, scanlines, auto message), scene arrangement and Night City ULTRA, layout resets and your own overlay images (multi-select, auto-downscaled).
- Five LEDs in the titlebar show the health of each data source (hover for the last update); a red LED means the panels are showing last-known values.
- "Chaos" effects: price-driven banners, accent recolor on pumps and dumps, and your uploaded images drifting in as overlays. None of it moves the layout.
- Respects `prefers-reduced-motion`.

## Quick Start

Requirements: Node 22 or newer, on Windows.

```bash
npm install
npm run dev
```

`npm run dev` launches Vite and the Electron shell together (the full desktop app).

For a browser-only preview (no Electron shell, useful for quick UI work):

```bash
npm run dev:web
```

Note: features that depend on the Electron main process (the MQTT chat socket, settings persistence) are limited or unavailable in the browser-only preview.

## Build a portable .exe

```bash
npm run build:exe
```

The portable Windows executable is written to `dist/NEXUS-7-<version>.exe`. It is a single self-extracting exe: double-click to run, with no installer and no admin prompt. Settings persist in `%APPDATA%\NEXUS-7`.

The build is unsigned, so Windows SmartScreen may show a "Windows protected your PC" prompt the first time you run it. Click "More info" and then "Run anyway". That is the standard prompt for any exe without a code-signing certificate.

## Tests

```bash
npm test
```

`npm test` runs the unit suite (Vitest). The unit tests use no network.

```bash
npm run selftest
```

`npm run selftest` runs live checks against the real data sources (CoinGecko, Yahoo Finance, RSS feeds, Celestrak, and so on). These need an internet connection and may be flaky if an upstream source is down, so they are kept separate from the unit tests.

## Configuration

Most configuration happens in place on the dashboard:

- Assets: the + button on each asset box opens a search for any coin or ticker; click the featured asset name (or the gold second-slot card) in the command center to re-point it; click a row's market-cap cell to enter how many units you hold.
- Images: the app ships with no images; add your own to the overlay pool from Settings (multi-select, auto-downscaled). They drift in over the dashboard and appear on big BTC moves.
- Chat rooms: the COMMS header names the room you are in; GO PRIVATE / GO PUBLIC switches. A private room is just a shared passphrase: everyone who types the same phrase lands in the same encrypted channel. Your callsign and a passphrase reset live in Settings.
- Scenes: hover a scene for its swap / hide / ULTRA controls, or use the SCENES section in Settings. Privacy: the eye icon in either asset box blurs every dollar value. Layout: drag a panel's grip to swap it with another, drag the dividers between the left boxes to resize them.

### First-run seed (optional)

On first launch the app looks for `resources/seed-settings.json`. If that file is absent (the normal case for a fresh checkout), the app falls back to its built-in defaults and boots fine. A neutral demo seed ships as `resources/seed-settings.example.json`. To start from it, copy it to `resources/seed-settings.json` before running or building. Personal seed files are gitignored so they never get published.

## Privacy and Security

- No telemetry, no accounts, no API keys. NEXUS-7 does not phone home. All market data comes from public APIs.
- The PUBLIC chat room's key ships inside the app. By design, every copy of NEXUS-7 derives the same key and topic, so anyone running NEXUS-7 can read messages in the public room. There is no history and no moderation. For anything sensitive, use a PRIVATE room with a passphrase you share out of band.
- Private rooms use AES-GCM with a key and topic derived from your passphrase via PBKDF2 (WebCrypto). The passphrase is stored locally and is never sent or logged. Encryption happens client-side.
- The app embeds remote YouTube iframes (the TV and MONITOR tabs) and connects to public MQTT brokers for chat. See [SECURITY.md](SECURITY.md) for details.

## Tech stack

- Electron 44
- Vite 8
- TypeScript 7 (strict mode)
- lightweight-charts (candlestick chart)
- mqtt (encrypted chat over WSS)
- yahoo-finance2, rss-parser (data adapters)
- Vitest (unit tests)
- electron-builder (portable Windows build)

### Data sources

All public APIs, no keys required:

- CoinGecko and DexScreener (crypto)
- Yahoo Finance (stocks)
- Alternative.me (Fear and Greed index)
- Celestrak (satellite orbital data)
- Coinbase (live BTC price)
- RSS feeds (news and economy), plus Nightride FM and SomaFM (radio)

## Contributors

- **[beeswaxpat](https://github.com/beeswaxpat)** creator and maintainer
- **Gemini Neon** (Google Antigravity) v0.2.0 overhaul, Globe Singularity, live stream resolver, FFT Jukebox, multi-asset chart, Command Palette, price alerts and hardening

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

## License

MIT. See [LICENSE](LICENSE). The copyright line reads "2026 beeswaxpat"; change it to your own name if you fork this.
