// GEMINI NEON visual & tactical subsystem for the NEXUS-7 Globe.
// Pure Canvas 2D, allocation-free per frame:
//   - Live global market open/closed status for the 10 financial hubs
//   - Geomagnetic polar auroras (North + South) reacting to F&G mood & audio bass
//   - Volumetric orbital meridian radar sweep
//   - Rising holographic light spires on OPEN financial exchanges
//   - Cyberpunk tactical targeting reticle (hover/lock on hubs, satellites, planets)
//   - Solar-system twin-tail comet
//   - Phase 9 SINGULARITY: Gargantua-style relativistic Kerr black hole with
//     gravitationally lensed upper/lower accretion arches, Doppler beaming,
//     Einstein photon ring, polar jets and 220 spiraling plasma particles.

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;
const NEON_MONO_FONT = '9px "Share Tech Mono", ui-monospace, monospace';
const SING_PALETTE = [
  'rgba(0, 240, 255, 1)',
  'rgba(180, 110, 255, 1)',
  'rgba(255, 43, 214, 1)',
  'rgba(255, 224, 140, 1)'
] as const;

// ------------------------------------------------ live global market statuses

export interface HubMeta {
  city: string;
  exchange: string;
  tz: string;
  /** Regular session open/close in local minutes from midnight (Mon-Fri). */
  openMin: number;
  closeMin: number;
}

export interface HubStatus {
  open: boolean;
  clock: string;
  label: string;
}

/** Order matches HUBS in globe.ts verbatim. */
export const HUB_META: ReadonlyArray<HubMeta> = [
  { city: 'NEW YORK', exchange: 'NYSE', tz: 'America/New_York', openMin: 9 * 60 + 30, closeMin: 16 * 60 },
  { city: 'SAN FRANCISCO', exchange: 'WEST', tz: 'America/Los_Angeles', openMin: 6 * 60 + 30, closeMin: 13 * 60 },
  { city: 'LONDON', exchange: 'LSE', tz: 'Europe/London', openMin: 8 * 60, closeMin: 16 * 60 + 30 },
  { city: 'FRANKFURT', exchange: 'XETRA', tz: 'Europe/Berlin', openMin: 9 * 60, closeMin: 17 * 60 + 30 },
  { city: 'DUBAI', exchange: 'DFM', tz: 'Asia/Dubai', openMin: 10 * 60, closeMin: 14 * 60 + 45 },
  { city: 'SINGAPORE', exchange: 'SGX', tz: 'Asia/Singapore', openMin: 9 * 60, closeMin: 17 * 60 },
  { city: 'HONG KONG', exchange: 'HKEX', tz: 'Asia/Hong_Kong', openMin: 9 * 60 + 30, closeMin: 16 * 60 },
  { city: 'TOKYO', exchange: 'TSE', tz: 'Asia/Tokyo', openMin: 9 * 60, closeMin: 15 * 60 + 30 },
  { city: 'SYDNEY', exchange: 'ASX', tz: 'Australia/Sydney', openMin: 10 * 60, closeMin: 16 * 60 },
  { city: 'SAO PAULO', exchange: 'B3', tz: 'America/Sao_Paulo', openMin: 10 * 60, closeMin: 17 * 60 }
];

const hubFormatters: Array<Intl.DateTimeFormat | null> = HUB_META.map((m) => {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: m.tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  } catch {
    return null;
  }
});

/** Refresh real local time + OPEN/CLOSED exchange status for all 10 hubs (1 Hz). */
export function refreshHubStatuses(out: HubStatus[], now: Date = new Date()): void {
  for (let i = 0; i < HUB_META.length; i++) {
    const meta = HUB_META[i];
    const fmt = hubFormatters[i];
    let open = false;
    let clockStr = '--:--';
    if (fmt) {
      try {
        const parts = fmt.formatToParts(now);
        let wk = '';
        let hr = 0;
        let mn = 0;
        for (const p of parts) {
          if (p.type === 'weekday') wk = p.value;
          else if (p.type === 'hour') hr = parseInt(p.value, 10) % 24;
          else if (p.type === 'minute') mn = parseInt(p.value, 10);
        }
        const isWeekend = wk === 'Sat' || wk === 'Sun';
        const mins = hr * 60 + mn;
        open = !isWeekend && mins >= meta.openMin && mins < meta.closeMin;
        clockStr = `${String(hr).padStart(2, '0')}:${String(mn).padStart(2, '0')}`;
      } catch {
        /* ignore */
      }
    }
    const label = `${meta.city} // ${meta.exchange} [${open ? 'OPEN' : 'CLOSED'}] ${clockStr}`;
    if (out[i]) {
      out[i].open = open;
      out[i].clock = clockStr;
      out[i].label = label;
    } else {
      out[i] = { open, clock: clockStr, label };
    }
  }
}

// ------------------------------------------------ geomagnetic polar auroras

const AURORA_STEPS = 44;
const AURORA_LAT_DEG = 67.5;

/**
 * Undulating multi-ribbon polar auroral ovals around North and South magnetic
 * poles, brightest on the night hemisphere and intensifying with volatility or bass.
 */
export function drawAuroras(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  Rearth: number,
  cosT: number,
  sinT: number,
  cosP: number,
  sinP: number,
  sunX: number,
  sunY: number,
  sunZ: number,
  clock: number,
  aE: number,
  intensity: number,
  reducedMotion: boolean
): void {
  if (aE < 0.05 || Rearth < 24) return;
  const t = reducedMotion ? 0 : clock;
  const boost = 0.72 + Math.min(0.9, intensity * 0.75);

  g.save();
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';

  for (let pole = -1; pole <= 1; pole += 2) {
    // Two stacked curtains: emerald-cyan base + violet-magenta upper fringe
    for (let layer = 0; layer < 2; layer++) {
      const lift = layer === 0 ? 1.018 : 1.046;
      const baseLat = pole * (AURORA_LAT_DEG + (layer === 0 ? 0 : 2.1)) * D2R;
      const stroke =
        layer === 0
          ? 'rgba(38, 255, 178, 1)'
          : 'rgba(176, 92, 255, 1)';
      g.strokeStyle = stroke;
      g.lineWidth = (layer === 0 ? 2.4 : 1.6) * (Rearth / 120);

      let prevVis = false;
      let px = 0;
      let py = 0;

      for (let i = 0; i <= AURORA_STEPS; i++) {
        const u = (i / AURORA_STEPS) * TAU;
        // Organic geomagnetic ripple along the auroral oval
        const wave =
          Math.sin(u * 3 + t * 0.65 + pole) * 0.032 +
          Math.sin(u * 7 - t * 1.15 + layer * 1.7) * 0.015;
        const lat = baseLat + wave;
        const cl = Math.cos(lat);
        const sl = Math.sin(lat);
        const x = cl * Math.cos(u);
        const y = sl;
        const z = cl * Math.sin(u);

        const x1 = x * cosT + z * sinT;
        const z1 = -x * sinT + z * cosT;
        const y2 = y * cosP - z1 * sinP;
        const z2 = y * sinP + z1 * cosP;

        const vis = z2 > -0.04;
        const rad = Rearth * (lift + 0.012 * Math.sin(u * 5 + t * 1.4));
        const sx = cx + x1 * rad;
        const sy = cy - y2 * rad;

        if (vis && prevVis) {
          // Brightest on night side, softer shimmer on day side
          const sunDot = x * sunX + y * sunY + z * sunZ;
          const nightWeight = Math.max(0.18, Math.min(1, 0.55 - sunDot * 0.7));
          const shimmer = 0.65 + 0.35 * Math.sin(u * 6 + t * 2.1 + layer);
          const alpha = (layer === 0 ? 0.34 : 0.22) * nightWeight * shimmer * boost * aE;
          if (alpha > 0.01) {
            g.globalAlpha = Math.min(0.75, alpha);
            g.beginPath();
            g.moveTo(px, py);
            g.lineTo(sx, sy);
            g.stroke();
          }
        }
        prevVis = vis;
        px = sx;
        py = sy;
      }
    }
  }

  g.globalAlpha = 1;
  g.restore();
}

// ------------------------------------------------ volumetric orbital radar sweep

const SWEEP_STEPS = 28;

/** Rotating holographic meridian scanline beam sweeping across the Earth sphere. */
export function drawRadarSweep(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  Rearth: number,
  cosT: number,
  sinT: number,
  cosP: number,
  sinP: number,
  clock: number,
  aE: number,
  accent: string,
  bass: number,
  reducedMotion: boolean
): void {
  if (reducedMotion || aE < 0.05 || Rearth < 24) return;
  // Sweeps one full rotation every 14 seconds
  const sweepLon = (clock * TAU) / 14;

  g.save();
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';

  // Draw the sharp leading meridian + 4 fading trailing meridian echoes
  for (let echo = 0; echo < 5; echo++) {
    const lon = sweepLon - echo * 0.055;
    const clLon = Math.cos(lon);
    const slLon = Math.sin(lon);
    const fade = (1 - echo / 5) * (1 - echo / 5);
    g.strokeStyle = echo === 0 ? 'rgba(210, 252, 255, 1)' : accent;
    g.lineWidth = echo === 0 ? 1.5 : 1.0;
    g.globalAlpha = (echo === 0 ? 0.38 : 0.16 * fade) * (1 + bass * 0.45) * aE;

    let started = false;
    g.beginPath();
    for (let i = 0; i <= SWEEP_STEPS; i++) {
      const lat = -Math.PI * 0.48 + (i / SWEEP_STEPS) * Math.PI * 0.96;
      const cl = Math.cos(lat);
      const x = cl * clLon;
      const y = Math.sin(lat);
      const z = cl * slLon;

      const x1 = x * cosT + z * sinT;
      const z1 = -x * sinT + z * cosT;
      const y2 = y * cosP - z1 * sinP;
      const z2 = y * sinP + z1 * cosP;

      if (z2 > 0.02) {
        const sx = cx + x1 * Rearth * 1.005;
        const sy = cy - y2 * Rearth * 1.005;
        if (!started) {
          g.moveTo(sx, sy);
          started = true;
        } else {
          g.lineTo(sx, sy);
        }
      } else {
        started = false;
      }
    }
    g.stroke();
  }

  g.globalAlpha = 1;
  g.restore();
}

// -------------------------------------------- live open-market hub holo spires

/**
 * Draw rising vertical holographic uplink spires out of OPEN financial exchanges
 * and record front-hemisphere screen coordinates into hubSX / hubSY for hover/click.
 */
export function drawHubSpires(
  g: CanvasRenderingContext2D,
  hubV: Float32Array,
  hubCount: number,
  hubStatuses: HubStatus[],
  hubSX: Float32Array,
  hubSY: Float32Array,
  hubVis: Uint8Array,
  cx: number,
  cy: number,
  Rearth: number,
  cosT: number,
  sinT: number,
  cosP: number,
  sinP: number,
  clock: number,
  aE: number,
  bass: number,
  reducedMotion: boolean
): void {
  if (aE <= 0.01) return;
  g.save();
  g.globalCompositeOperation = 'lighter';

  for (let i = 0; i < hubCount; i++) {
    const x = hubV[i * 3];
    const y = hubV[i * 3 + 1];
    const z = hubV[i * 3 + 2];
    const x1 = x * cosT + z * sinT;
    const z1 = -x * sinT + z * cosT;
    const y2 = y * cosP - z1 * sinP;
    const z2 = y * sinP + z1 * cosP;

    if (z2 <= 0.04) {
      hubVis[i] = 0;
      continue;
    }
    hubVis[i] = 1;
    const px = cx + x1 * Rearth;
    const py = cy - y2 * Rearth;
    hubSX[i] = px;
    hubSY[i] = py;

    const st = hubStatuses[i];
    if (st && st.open) {
      // Rising vertical radial spire for an OPEN exchange
      const pulse = reducedMotion ? 0.8 : 0.72 + 0.28 * Math.sin(clock * 3.1 + i * 1.4);
      const spireMul = 1.07 + (0.06 + bass * 0.04) * pulse;
      const tipX = cx + x1 * Rearth * spireMul;
      const tipY = cy - y2 * Rearth * spireMul;

      g.strokeStyle = 'rgba(34, 255, 170, 1)';
      g.lineWidth = 1.5;
      g.globalAlpha = 0.72 * pulse * aE;
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(tipX, tipY);
      g.stroke();

      // Glowing beacon tip
      g.fillStyle = 'rgba(220, 255, 240, 1)';
      g.globalAlpha = 0.9 * aE;
      g.fillRect(tipX - 1.3, tipY - 1.3, 2.6, 2.6);
    }
  }

  g.globalAlpha = 1;
  g.restore();
}

// ----------------------------------------- cyberpunk tactical targeting reticle

export interface ReticleTarget {
  x: number;
  y: number;
  title: string;
  sub: string;
  accent: string;
  locked: boolean;
}

/** Paint an animated cyberpunk targeting reticle + leader line + HUD callout card. */
export function drawReticle(
  g: CanvasRenderingContext2D,
  target: ReticleTarget,
  w: number,
  h: number,
  clock: number,
  reducedMotion: boolean
): void {
  const { x, y, title, sub, accent, locked } = target;
  const spin = reducedMotion ? 0 : clock * (locked ? 1.8 : 0.9);
  const rad = locked ? 13 : 11;

  g.save();
  g.globalCompositeOperation = 'lighter';

  // Rotating dashed lock ring
  g.strokeStyle = accent;
  g.lineWidth = locked ? 1.5 : 1.1;
  g.globalAlpha = locked ? 0.92 : 0.72;
  for (let k = 0; k < 4; k++) {
    const a0 = spin + (k * Math.PI) / 2 + 0.18;
    const a1 = a0 + Math.PI / 2 - 0.36;
    g.beginPath();
    g.arc(x, y, rad, a0, a1);
    g.stroke();
  }

  // Four crisp corner ticks
  const tick = 4;
  g.beginPath();
  g.moveTo(x - rad - tick, y);
  g.lineTo(x - rad + 2, y);
  g.moveTo(x + rad - 2, y);
  g.lineTo(x + rad + tick, y);
  g.moveTo(x, y - rad - tick);
  g.lineTo(x, y - rad + 2);
  g.moveTo(x, y + rad - 2);
  g.lineTo(x, y + rad + tick);
  g.stroke();

  // HUD callout card positioned away from viewport edges
  g.globalCompositeOperation = 'source-over';
  g.font = NEON_MONO_FONT;
  const tw = Math.max(g.measureText(title).width, g.measureText(sub).width);
  const boxW = Math.ceil(tw + 16);
  const boxH = 30;

  const rightSide = x < w * 0.56;
  const elbowX = x + (rightSide ? 20 : -20);
  const rawElbowY = y < h * 0.35 ? y + 18 : y - 18;
  const bx = Math.max(8, Math.min(w - boxW - 8, rightSide ? elbowX + 6 : elbowX - boxW - 6));
  const by = Math.max(24, Math.min(h - boxH - 22, rawElbowY - boxH / 2));
  const elbowY = Math.max(by + 4, Math.min(by + boxH - 4, rawElbowY));

  // Diagonal leader line
  g.strokeStyle = accent;
  g.lineWidth = 1;
  g.globalAlpha = 0.7;
  g.beginPath();
  g.moveTo(x + (rightSide ? rad * 0.7 : -rad * 0.7), y + (elbowY > y ? rad * 0.7 : -rad * 0.7));
  g.lineTo(elbowX, elbowY);
  g.lineTo(rightSide ? bx : bx + boxW, elbowY);
  g.stroke();

  // Translucent dark-glass readout box
  g.globalAlpha = 0.9;
  g.fillStyle = 'rgba(5, 8, 20, 0.88)';
  g.fillRect(bx, by, boxW, boxH);
  g.strokeStyle = accent;
  g.globalAlpha = 0.75;
  g.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

  // Left accent bar
  g.fillStyle = accent;
  g.globalAlpha = 1;
  g.fillRect(bx, by, 2.5, boxH);

  g.textBaseline = 'top';
  g.fillStyle = '#eaf6ff';
  g.fillText(title, bx + 8, by + 5);
  g.fillStyle = accent;
  g.globalAlpha = 0.88;
  g.fillText(sub, bx + 8, by + 16);

  g.restore();
}

// --------------------------------------------------- solar-system neon comet

/** Animated twin-tail neon comet sweeping across the Solar System (Phase 3). */
export function drawSolarComet(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  K: number,
  eclipticAz: number,
  solarTilt: number,
  clock: number,
  aS: number,
  reducedMotion: boolean
): void {
  if (aS < 0.05) return;
  const t = reducedMotion ? 1.2 : clock * 0.28;
  // Eccentric inclined path around the Sun
  const orbR = K * (1.1 + 1.55 * (0.5 + 0.5 * Math.sin(t * 0.55)));
  const ang = t + 0.8;
  const px3 = Math.cos(ang) * orbR;
  const py3 = Math.sin(ang) * orbR;
  const pz3 = Math.sin(ang * 1.1) * orbR * 0.24;

  const cy2 = Math.cos(eclipticAz);
  const sy2 = Math.sin(eclipticAz);
  const cp = Math.cos(solarTilt);
  const sp = Math.sin(solarTilt);

  const rx = px3 * cy2 - py3 * sy2;
  const ry = px3 * sy2 + py3 * cy2;
  const y2 = ry * cp - pz3 * sp;
  const sx = cx + rx;
  const sy = cy - y2;

  // Anti-solar unit vector (tails always blow directly away from Sol)
  const dx = sx - cx;
  const dy = sy - cy;
  const d = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / d;
  const uy = dy / d;

  const ionLen = Math.min(48, Math.max(18, orbR * 0.35));
  const dustLen = ionLen * 0.72;

  g.save();
  g.globalCompositeOperation = 'lighter';

  // Straight cyan ion tail
  const ionGrad = g.createLinearGradient(sx, sy, sx + ux * ionLen, sy + uy * ionLen);
  ionGrad.addColorStop(0, `rgba(90, 240, 255, ${(0.75 * aS).toFixed(3)})`);
  ionGrad.addColorStop(1, 'rgba(90, 240, 255, 0)');
  g.strokeStyle = ionGrad;
  g.lineWidth = 1.6;
  g.beginPath();
  g.moveTo(sx, sy);
  g.lineTo(sx + ux * ionLen, sy + uy * ionLen);
  g.stroke();

  // Slightly curved warm dust tail
  const tx = ux * 0.92 - uy * 0.36;
  const ty = uy * 0.92 + ux * 0.36;
  const dustGrad = g.createLinearGradient(sx, sy, sx + tx * dustLen, sy + ty * dustLen);
  dustGrad.addColorStop(0, `rgba(255, 224, 170, ${(0.45 * aS).toFixed(3)})`);
  dustGrad.addColorStop(1, 'rgba(255, 224, 170, 0)');
  g.strokeStyle = dustGrad;
  g.lineWidth = 2.6;
  g.beginPath();
  g.moveTo(sx, sy);
  g.lineTo(sx + tx * dustLen, sy + ty * dustLen);
  g.stroke();

  // Bright icy coma nucleus
  g.fillStyle = `rgba(235, 252, 255, ${(0.95 * aS).toFixed(3)})`;
  g.beginPath();
  g.arc(sx, sy, 2.0, 0, TAU);
  g.fill();

  g.restore();
}

// ----------------------------------------- Phase 9: SINGULARITY (Kerr Black Hole)

const SING_PARTICLES = 220;
const spAng = new Float32Array(SING_PARTICLES);
const spRad = new Float32Array(SING_PARTICLES);
const spSpeed = new Float32Array(SING_PARTICLES);
const spSize = new Float32Array(SING_PARTICLES);
const spHue = new Uint8Array(SING_PARTICLES); // 0=cyan, 1=violet, 2=magenta, 3=gold

// Deterministic seeded init so the accretion plasma always looks sculpted
{
  let s = 0x77b1ac01;
  const rng = (): number => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < SING_PARTICLES; i++) {
    spAng[i] = rng() * TAU;
    // Denser near the ISCO photon boundary, feathering outward
    const u = rng();
    spRad[i] = 1.24 + u * u * 2.55;
    // Keplerian angular velocity: faster closer to the horizon
    spSpeed[i] = 0.72 / Math.pow(spRad[i], 1.35);
    spSize[i] = 1.0 + rng() * 1.9;
    spHue[i] = i % 11 === 0 ? 3 : i % 3 === 0 ? 2 : i % 2 === 0 ? 1 : 0;
  }
}

/**
 * Draw Phase 9: SINGULARITY — a Gargantua-inspired relativistic spinning Kerr
 * black hole with gravitationally lensed upper/lower accretion arches, Doppler
 * beaming (blazing cyan-white approaching limb, hot magenta-amber receding limb),
 * relativistic polar jets, Einstein photon ring and spiraling plasma particles.
 */
export function drawSingularity(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  clock: number,
  aK: number,
  eclipticAz: number,
  bass: number,
  reducedMotion: boolean
): void {
  if (aK <= 0.003 || w < 24 || h < 24) return;
  const t = reducedMotion ? 0 : clock;
  const effBass = reducedMotion ? 0 : bass;
  const half = Math.min(w, h) * 0.5;
  // Event horizon shadow radius scales cleanly even on compact/swapped slots
  const rs = Math.max(8, Math.min(half * 0.42, Math.max(24, half * 0.255))) * (1 + effBass * 0.045);
  const tilt = -0.22 + Math.sin(eclipticAz * 0.6) * 0.14;

  g.save();
  g.translate(cx, cy);
  g.rotate(tilt);

  // 1) Deep outer gravitational-lensing nebula glow
  g.globalCompositeOperation = 'lighter';
  const outer = g.createRadialGradient(0, 0, rs * 0.9, 0, 0, rs * 4.2);
  outer.addColorStop(0, `rgba(140, 80, 255, ${(0.22 * aK).toFixed(3)})`);
  outer.addColorStop(0.35, `rgba(0, 220, 255, ${(0.11 * aK).toFixed(3)})`);
  outer.addColorStop(0.7, `rgba(255, 43, 214, ${(0.05 * aK).toFixed(3)})`);
  outer.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = outer;
  g.beginPath();
  g.arc(0, 0, rs * 4.2, 0, TAU);
  g.fill();

  // 2) Twin relativistic polar jets along spin axis (skip if slot too short to avoid inversion)
  {
    const jetLen = Math.min(half * 1.15, rs * 3.8);
    if (jetLen > rs * 1.25) {
      for (let dir = -1; dir <= 1; dir += 2) {
        const jg = g.createLinearGradient(0, dir * rs * 0.85, 0, dir * jetLen);
        jg.addColorStop(0, `rgba(180, 245, 255, ${(0.42 * aK).toFixed(3)})`);
        jg.addColorStop(0.35, `rgba(140, 90, 255, ${(0.18 * aK).toFixed(3)})`);
        jg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        g.fillStyle = jg;
        g.beginPath();
        g.moveTo(-rs * 0.06, dir * rs * 0.9);
        g.lineTo(rs * 0.06, dir * rs * 0.9);
        g.lineTo(rs * 0.28, dir * jetLen);
        g.lineTo(-rs * 0.28, dir * jetLen);
        g.closePath();
        g.fill();

        if (!reducedMotion) {
          for (let k = 0; k < 3; k++) {
            const frac = (t * 0.55 + k / 3) % 1;
            const jy = dir * (rs * 1.0 + frac * (jetLen - rs * 1.1));
            const ka = (1 - frac) * 0.55 * aK;
            g.fillStyle = `rgba(210, 250, 255, ${ka.toFixed(3)})`;
            g.beginPath();
            g.ellipse(0, jy, 1.5 + frac * 2.5, 4 + frac * 6, 0, 0, TAU);
            g.fill();
          }
        }
      }
    }
  }

  // 3) Gravitationally lensed UPPER and LOWER warped accretion arches
  for (let band = 0; band < 7; band++) {
    const u = band / 6;
    const rBand = rs * (1.07 + u * 0.72);
    const alpha = (0.34 - u * 0.24) * (1 + effBass * 0.35) * aK;
    const archGrad = g.createLinearGradient(-rBand, 0, rBand, 0);
    archGrad.addColorStop(0, `rgba(210, 252, 255, ${(alpha * 1.35).toFixed(3)})`);
    archGrad.addColorStop(0.35, `rgba(0, 240, 255, ${(alpha * 1.05).toFixed(3)})`);
    archGrad.addColorStop(0.68, `rgba(176, 85, 255, ${(alpha * 0.85).toFixed(3)})`);
    archGrad.addColorStop(1, `rgba(255, 65, 165, ${(alpha * 0.6).toFixed(3)})`);
    g.strokeStyle = archGrad;
    g.lineWidth = 3.4 - u * 1.7;
    g.beginPath();
    g.ellipse(0, -rs * 0.05, rBand * 1.03, rBand * 0.96, 0, Math.PI * 1.04, Math.PI * 1.96);
    g.stroke();
    g.globalAlpha = 0.68;
    g.beginPath();
    g.ellipse(0, rs * 0.04, rBand * 0.98, rBand * 0.76, 0, Math.PI * 0.08, Math.PI * 0.92);
    g.stroke();
    g.globalAlpha = 1;
  }

  // 4) Back half of the equatorial accretion disc (behind event horizon)
  const drawDiskHalf = (front: boolean): void => {
    const startA = front ? 0 : Math.PI;
    const endA = front ? Math.PI : TAU;
    for (let ring = 0; ring < 10; ring++) {
      const u = ring / 9;
      const rx = rs * (1.28 + u * 2.15);
      const ry = rx * 0.245;
      const shimmer = 0.82 + 0.18 * Math.sin(t * 2.4 - ring * 0.9);
      const a = (front ? 0.44 : 0.22) * (1 - u * 0.68) * shimmer * (1 + effBass * 0.4) * aK;
      const grad = g.createLinearGradient(-rx, 0, rx, 0);
      grad.addColorStop(0, `rgba(235, 253, 255, ${(a * 1.45).toFixed(3)})`);
      grad.addColorStop(0.24, `rgba(0, 240, 255, ${(a * 1.25).toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(168, 85, 247, ${(a * 0.95).toFixed(3)})`);
      grad.addColorStop(0.82, `rgba(255, 43, 214, ${(a * 0.72).toFixed(3)})`);
      grad.addColorStop(1, `rgba(255, 164, 64, ${(a * 0.48).toFixed(3)})`);
      g.strokeStyle = grad;
      g.lineWidth = (front ? 4.2 : 2.6) * (1 - u * 0.45);
      g.beginPath();
      g.ellipse(0, 0, rx, ry, 0, startA, endA);
      g.stroke();
    }
  };
  drawDiskHalf(false);

  // 5) Pitch-black Event Horizon shadow
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = `rgba(1, 2, 6, ${Math.min(1, aK * 1.15).toFixed(3)})`;
  g.beginPath();
  g.arc(0, 0, rs * 0.99, 0, TAU);
  g.fill();

  // 6) Razor-sharp Einstein Photon Ring
  g.globalCompositeOperation = 'lighter';
  const ringGrad = g.createLinearGradient(-rs, 0, rs, 0);
  ringGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * aK).toFixed(3)})`);
  ringGrad.addColorStop(0.35, `rgba(0, 245, 255, ${(0.78 * aK).toFixed(3)})`);
  ringGrad.addColorStop(0.7, `rgba(192, 110, 255, ${(0.62 * aK).toFixed(3)})`);
  ringGrad.addColorStop(1, `rgba(255, 90, 180, ${(0.52 * aK).toFixed(3)})`);
  g.strokeStyle = ringGrad;
  g.lineWidth = 2.0;
  g.beginPath();
  g.arc(0, 0, rs * 1.01, 0, TAU);
  g.stroke();

  g.strokeStyle = `rgba(255, 255, 255, ${(0.55 * aK).toFixed(3)})`;
  g.lineWidth = 0.9;
  g.beginPath();
  g.arc(0, 0, rs * 0.98, 0, TAU);
  g.stroke();

  // 7) Foreground half of the relativistic accretion disk
  drawDiskHalf(true);

  // 8) 220 spiraling relativistic plasma particles (hoisted palette, zero dead fillStyle writes)
  for (let i = 0; i < SING_PARTICLES; i++) {
    const ang = spAng[i] + t * spSpeed[i];
    const rad = spRad[i] * rs;
    const x = Math.cos(ang) * rad;
    const sinA = Math.sin(ang);
    const y = sinA * rad * 0.245;
    if (sinA < 0 && x * x + y * y < rs * rs * 0.98) continue;
    const doppler = 0.65 + 0.55 * Math.max(0, -x / (rs * 2.5));
    g.globalAlpha = Math.min(1, 0.55 * doppler * aK);
    const vx = -Math.sin(ang) * 4.5 * spSpeed[i];
    const vy = Math.cos(ang) * 4.5 * spSpeed[i] * 0.245;
    g.lineWidth = spSize[i] * 0.85;
    g.strokeStyle = SING_PALETTE[spHue[i]];
    g.beginPath();
    g.moveTo(x - vx, y - vy);
    g.lineTo(x + vx, y + vy);
    g.stroke();
  }

  g.globalAlpha = 1;
  g.restore();

  // Deep label once fully in the Singularity regime (skip on tiny slots)
  if (aK > 0.85 && h >= 110) {
    g.save();
    g.globalCompositeOperation = 'source-over';
    g.font = NEON_MONO_FONT;
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#d6f5ff';
    g.globalAlpha = (aK - 0.85) / 0.15;
    g.fillText('KERR SINGULARITY // EVENT HORIZON', 12, 46);
    g.restore();
  }
}

/** Inter-brane quantum conduits + nested plasma inner tesseract for Phase 8 (BRANES). */
export function drawBraneConduits(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  half: number,
  clock: number,
  aP: number,
  bass: number,
  reducedMotion: boolean
): void {
  if (aP <= 0.05) return;
  const t = reducedMotion ? 0 : clock;
  g.save();
  g.globalCompositeOperation = 'lighter';
  const span = half * 0.58;
  for (let i = 0; i < 6; i++) {
    const ang = t * 0.18 + (i * TAU) / 6;
    const x = cx + Math.cos(ang) * span * 0.52;
    const y0 = cy - span * 0.72;
    const y1 = cy + span * 0.72;
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.2 + i * 1.1);
    const grad = g.createLinearGradient(x, y0, x, y1);
    grad.addColorStop(0, 'rgba(0, 240, 255, 0)');
    grad.addColorStop(0.5, `rgba(255, 43, 214, ${(0.22 * pulse * (1 + bass * 0.6) * aP).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(168, 85, 247, 0)');
    g.strokeStyle = grad;
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(x, y0);
    g.lineTo(x, y1);
    g.stroke();
  }
  g.restore();
}
