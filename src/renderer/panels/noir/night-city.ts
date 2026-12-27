// NIGHT CITY: the ambient noir panel (bottom-right by default). A pure-canvas
// cyberpunk nightscape: layered parallax skyline with lit windows, flickering
// neon signage, three depths of wind-blown rain, drifting fog, blinking rooftop
// beacons, passing spinners (flying cars), a sweeping searchlight, neon storm
// lightning (real bolts + cloud crawlers; rare when green, raging on a dump),
// and a wet-street reflection strip along the bottom.
//
// MARKET ROCKETS + FIREWORKS: when the featured center asset or SPCX pumps 5%+
// in 24h, rockets blast off the rooftops and fly to the moon ("to the moon").
// Independently, any positive 24h change sets off fireworks over the skyline,
// brighter and faster the greener it gets. One intro moon rocket always launches
// a few seconds in so the easter egg is seen at least once. A 5%+ dump still
// brews the neon lightning storm.
//
// This replaced the old rotating "transmissions" quote generator; this panel is
// visual only (assets/quotes.json remains as data for the open-source release).
//
// Perf notes: the three skyline silhouettes are pre-rendered to offscreen canvases
// on resize, so a frame is mostly drawImage + a few hundred line strokes. The rAF
// loop pauses when the document is hidden. DPR capped at 2. The scene recolors with
// the reactive theme by sampling --accent/--accent-2 once a second.

import './night-city.css';
import type { AppContext } from '../../app-context';
import type { AssetQuote } from '../../../shared/types';
import { el, mount } from '../../core/dom';
import { findCenterQuote } from '../../core/center';
import { reactiveBass } from '../../core/audio-bus';

// ----------------------------------------------------------------- scene types

interface Drop {
  x: number;
  y: number;
  len: number;
  sp: number;
  layer: 0 | 1 | 2; // 0 = far (thin/slow) .. 2 = near (long/fast)
}

interface Star {
  x: number; // 0..1 of width
  y: number; // 0..1 of sky height
  r: number;
  phase: number;
  speed: number;
}

interface LiveWindow {
  x: number;
  y: number;
  w: number;
  h: number;
  warm: boolean;
  bg: string;
  phase: number; // flicker timing offset
  period: number; // seconds between state flips
  on: boolean;
}

interface NeonSign {
  x: number;
  y: number;
  w: number;
  h: number;
  vertical: boolean;
  color: 'accent' | 'accent2' | 'amber';
  phase: number;
  buzzy: boolean; // buzzy signs cut out at random; steady signs just breathe
  glyphs: number[]; // fractional bar widths/heights for cyberpunk sign strokes
}

interface Beacon {
  x: number;
  y: number;
  phase: number;
  r: number;
}

interface FlareStack {
  x: number;
  y: number;
  phase: number;
  size: number;
}

interface TrafficCar {
  x: number;
  y: number;
  vx: number;
  len: number;
  head: boolean; // true = cyan/white headlight, false = ruby taillight
  lane: 0 | 1; // 0 = far canyon (between layers 0 & 1), 1 = mid canyon (between layers 1 & 2)
  alpha: number;
}

interface Spinner {
  x: number;
  y: number;
  vx: number;
  bobPhase: number;
  born: number;
}

/**
 * A rare off-world ship drifting across the upper sky band (Part A). Dark hull,
 * thin neon rim, three sequenced underglow lights, slow ominous crossing. Many
 * cross together in a loose staggered formation; the towers occlude them since
 * the flyover draws before the skyline layers.
 */
interface Ship {
  x: number; // current center x
  y: number; // base center y (bob added per frame)
  vx: number; // px/s, sign sets crossing direction
  hw: number; // hull half-width (px); full hull is 2*hw
  bobPhase: number; // sinusoidal bob offset
  blinkPhase: number; // underglow blink-sequence offset
  tint: string; // neon rim color (accent or accent2)
  beamAt: number; // scene time the scan beam fires (-1 = no beam this crossing)
  active: boolean; // false once it has cleared the far edge
}

interface Ripple {
  x: number;
  born: number;
}

interface Bolt {
  /** The main jagged channel, cloud level downward (strike) or across (crawler). */
  main: Array<{ x: number; y: number }>;
  /** Shorter forks off the main channel. */
  branches: Array<Array<{ x: number; y: number }>>;
  color: string;
  born: number; // scene seconds
  dur: number; // visible lifetime, seconds
  kind: 'strike' | 'crawler';
  /** Center of the soft local sky illumination. */
  cx: number;
  cy: number;
}

interface Rocket {
  /** Launch pad (a rooftop). */
  sx: number;
  sy: number;
  /** Quadratic-bezier control point (vertical ascent bending toward the moon). */
  cx: number;
  cy: number;
  born: number; // scene seconds
  dur: number; // seconds of powered flight to the moon
  mode: 'moon';
  /** Set when the flight ends (lunar arrival); drives the outro. */
  endedAt: number;
}

interface FwShell {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number; // scene seconds
  fuse: number; // seconds of ascent before the burst
  hue: 'accent' | 'accent2' | 'amber' | 'gold' | 'white';
  power: number; // 0..1 launch intensity, drives burst size
}

interface FwSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number; // scene seconds
  life: number; // seconds before it fades out
  color: string;
  size: number;
  twinkle: number; // phase offset for the shimmer
}

interface SkylineLayer {
  canvas: HTMLCanvasElement;
  liveWindows: LiveWindow[];
  signs: NeonSign[];
  beacons: Beacon[];
  flares: FlareStack[];
  reflectors: Array<{ x: number; w: number; color: 'accent' | 'accent2' | 'amber' }>;
}

// --------------------------------------------------------------- tiny helpers

const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

/** Resolve a CSS custom property to a concrete color (with a safe fallback). */
function cssColor(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v.length > 0 ? v : fallback;
}

/** `rgba()` from a hex color + alpha; tolerates already-rgb() strings. */
function withAlpha(color: string, alpha: number): string {
  if (color.startsWith('#')) {
    const hex = color.length === 4
      ? color.slice(1).split('').map((c) => c + c).join('')
      : color.slice(1, 7);
    const n = parseInt(hex, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  const m = color.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const [r, g, b] = m[1].split(',').map((s) => parseFloat(s));
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
}

// ----------------------------------------------------------- skyline building

/**
 * Pre-render one 3D dual-faceted cyberpunk skyline band into a HiDPI offscreen
 * canvas using native ULTRA or Classic Noir palettes (no muddy CSS filter pass).
 * Shares the ziggurat's architectural language: shadowed west flanks, sunlit or
 * moonlit east faces, stepped setbacks, angled roofs, structural buttress ribs,
 * elevated skybridges, tight micro-window galleries, rooftop spires and flare stacks.
 * depth 0 = far smog-veiled, 1 = mid canyon, 2 = near obsidian foreground.
 */
function buildSkyline(
  w: number,
  h: number,
  dpr: number,
  depth: 0 | 1 | 2,
  horizonY: number,
  ultraCity: boolean
): SkylineLayer {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  const g = canvas.getContext('2d');
  const layer: SkylineLayer = { canvas, liveWindows: [], signs: [], beacons: [], flares: [], reflectors: [] };
  if (!g) return layer;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (w < 4 || horizonY < 8) return layer;

  // Native 3D palettes per depth matching the stepped ziggurat pyramid lighting.
  const pal = ultraCity
    ? [
        {
          westTop: '#19072d',
          westBot: '#120422',
          eastTop: '#260c42',
          eastBot: '#17062a',
          rimEast: 'rgba(255, 150, 128, 0.16)',
          rimWest: 'rgba(130, 62, 200, 0.14)',
          ridge: 'rgba(220, 130, 215, 0.12)',
          rib: 'rgba(255, 175, 120, 0.08)',
          parapet: 'rgba(255, 168, 118, 0.24)',
          winDark: '#1b0832',
          winAlpha: 0.22
        },
        {
          westTop: '#0e041c',
          westBot: '#070210',
          eastTop: '#19082c',
          eastBot: '#0c0418',
          rimEast: 'rgba(255, 168, 120, 0.30)',
          rimWest: 'rgba(142, 74, 214, 0.18)',
          ridge: 'rgba(240, 148, 215, 0.16)',
          rib: 'rgba(255, 180, 120, 0.13)',
          parapet: 'rgba(255, 184, 118, 0.38)',
          winDark: '#110520',
          winAlpha: 0.36
        },
        {
          westTop: '#06020e',
          westBot: '#020107',
          eastTop: '#10061e',
          eastBot: '#05020c',
          rimEast: 'rgba(255, 182, 122, 0.46)',
          rimWest: 'rgba(145, 82, 224, 0.24)',
          ridge: 'rgba(255, 158, 218, 0.22)',
          rib: 'rgba(255, 188, 124, 0.18)',
          parapet: 'rgba(255, 196, 124, 0.54)',
          winDark: '#080312',
          winAlpha: 0.54
        }
      ][depth]
    : [
        {
          westTop: '#091024',
          westBot: '#060b18',
          eastTop: '#111d3a',
          eastBot: '#0a1226',
          rimEast: 'rgba(155, 212, 255, 0.14)',
          rimWest: 'rgba(55, 110, 175, 0.12)',
          ridge: 'rgba(130, 196, 255, 0.12)',
          rib: 'rgba(170, 216, 255, 0.08)',
          parapet: 'rgba(185, 224, 255, 0.22)',
          winDark: '#0c1428',
          winAlpha: 0.2
        },
        {
          westTop: '#050916',
          westBot: '#03050d',
          eastTop: '#0c162c',
          eastBot: '#060c1a',
          rimEast: 'rgba(170, 220, 255, 0.26)',
          rimWest: 'rgba(62, 130, 195, 0.16)',
          ridge: 'rgba(145, 208, 255, 0.16)',
          rib: 'rgba(195, 222, 255, 0.12)',
          parapet: 'rgba(255, 198, 125, 0.34)',
          winDark: '#070e1d',
          winAlpha: 0.34
        },
        {
          westTop: '#02050c',
          westBot: '#010207',
          eastTop: '#081022',
          eastBot: '#03060f',
          rimEast: 'rgba(185, 228, 255, 0.40)',
          rimWest: 'rgba(65, 152, 222, 0.22)',
          ridge: 'rgba(150, 218, 255, 0.22)',
          rib: 'rgba(205, 228, 255, 0.16)',
          parapet: 'rgba(255, 202, 128, 0.46)',
          winDark: '#040814',
          winAlpha: 0.52
        }
      ][depth];

  const hMin = [0.22, 0.32, 0.38][depth];
  const hMax = [0.46, 0.62, 0.76][depth];
  const wMin = [14, 22, 30][depth];
  const wMax = [30, 46, 68][depth];

  // Deterministic PRNG per depth so resizing keeps a cohesive architectural skyline.
  let seed = (depth + 1) * 4127 + (ultraCity ? 313 : 97);
  const rng = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const rRange = (a: number, b: number): number => a + rng() * (b - a);

  /** Paint one dual-faceted 3D architectural shaft + ribs + micro-window galleries. */
  const drawTowerTier = (
    tx: number,
    ty: number,
    tw: number,
    th: number,
    splitRatio: number,
    slant: number, // >0 slopes down left-to-right, <0 slopes up left-to-right
    hasRibs: boolean,
    hasElevator: boolean,
    isCrown: boolean
  ): void => {
    if (tw < 4 || th < 4) return;
    const ridgeX = tx + tw * splitRatio;
    const topL = ty + (slant < 0 ? -slant : 0);
    const topR = ty + (slant > 0 ? slant : 0);
    const topM = topL + (topR - topL) * splitRatio;
    const botY = ty + th;

    // 1) West shadowed flank
    const wGrad = g.createLinearGradient(tx, topL, ridgeX, botY);
    wGrad.addColorStop(0, pal.westTop);
    wGrad.addColorStop(1, pal.westBot);
    g.fillStyle = wGrad;
    g.beginPath();
    g.moveTo(tx, topL);
    g.lineTo(ridgeX, topM);
    g.lineTo(ridgeX, botY);
    g.lineTo(tx, botY);
    g.closePath();
    g.fill();

    // 2) East sunlit/moonlit grand face
    const eGrad = g.createLinearGradient(ridgeX, topM, tx + tw, botY);
    eGrad.addColorStop(0, pal.eastTop);
    eGrad.addColorStop(1, pal.eastBot);
    g.fillStyle = eGrad;
    g.beginPath();
    g.moveTo(ridgeX, topM);
    g.lineTo(tx + tw, topR);
    g.lineTo(tx + tw, botY);
    g.lineTo(ridgeX, botY);
    g.closePath();
    g.fill();

    // 3) Architectural vertical buttress ribs (matching the ziggurat's recessed grooves)
    const eastW = tx + tw - ridgeX;
    if (hasRibs && eastW >= 12) {
      const ribCount = Math.max(2, Math.min(5, Math.floor(eastW / 8)));
      for (let i = 1; i < ribCount; i++) {
        const rx = ridgeX + (eastW * i) / ribCount;
        const rTop = topM + ((topR - topM) * i) / ribCount;
        g.strokeStyle = 'rgba(0, 0, 0, 0.55)';
        g.lineWidth = depth === 2 ? 1.8 : 1.2;
        g.beginPath();
        g.moveTo(rx, rTop + 1);
        g.lineTo(rx, botY);
        g.stroke();
        g.strokeStyle = pal.rib;
        g.lineWidth = 0.7;
        g.beginPath();
        g.moveTo(rx + 1, rTop + 1);
        g.lineTo(rx + 1, botY);
        g.stroke();
      }
    }

    // 4) Recessed glowing vertical glass elevator shaft on select mid/near towers
    let elevX = -1;
    let elevW = 0;
    if (hasElevator && depth >= 1 && eastW >= 14 && th > 28) {
      elevW = depth === 2 ? 2.6 : 1.8;
      elevX = ridgeX + eastW * rRange(0.28, 0.68);
      const eTop = topM + ((topR - topM) * (elevX - ridgeX)) / Math.max(1, eastW) + 5;
      const shaftGrad = g.createLinearGradient(elevX, eTop, elevX, botY);
      const warmShaft = rng() < 0.55;
      if (warmShaft) {
        shaftGrad.addColorStop(0, `rgba(255, 198, 112, ${(depth === 2 ? 0.36 : 0.22).toFixed(2)})`);
        shaftGrad.addColorStop(1, 'rgba(255, 165, 80, 0.04)');
      } else {
        shaftGrad.addColorStop(0, `rgba(110, 232, 255, ${(depth === 2 ? 0.34 : 0.2).toFixed(2)})`);
        shaftGrad.addColorStop(1, 'rgba(70, 195, 255, 0.04)');
      }
      g.fillStyle = shaftGrad;
      g.fillRect(elevX, eTop, elevW, Math.max(0, botY - eTop - 2));
    }

    // 5) Architectural micro-window galleries & recessed floor-plate grooves
    const winStart = Math.max(topL, topR) + 4;
    const rowStep = depth === 2 ? 4.4 : depth === 1 ? 4.0 : 3.8;
    const winW = depth === 2 ? 2.2 : 1.8;
    const winH = depth === 2 ? 1.7 : 1.4;
    const colStep = depth === 2 ? 4.2 : 3.6;

    // Pick a warm/cool personality per tower so the city reads as distinct districts
    const towerWarmBias = rng() < 0.55 ? 0.72 : 0.35;
    let rowIdx = 0;
    for (let wy = winStart; wy < botY - 4; wy += rowStep, rowIdx++) {
      // Subtle floor-plate shadow groove every 2nd floor
      if (depth >= 1 && rowIdx % 2 === 0) {
        g.fillStyle = 'rgba(0, 0, 0, 0.36)';
        g.fillRect(tx + 1, wy - 1, tw - 2, 0.9);
      }

      // Mechanical / dark equipment floors break up monotonous grids
      const isMechanicalFloor = rowIdx > 1 && rowIdx % 7 === 0;
      if (isMechanicalFloor) continue;

      const isPenthouse = rowIdx === 0 && (isCrown || rng() < 0.45);
      const isLitBand = isPenthouse || rng() < (depth === 2 ? 0.35 : 0.25);

      // West shadowed flank: sparser, cooler micro-windows
      if (ridgeX - tx >= 7) {
        const wDens = isPenthouse ? 0.48 : isLitBand ? 0.3 : 0.14;
        for (let wx = tx + 2.5; wx < ridgeX - winW - 1.5; wx += colStep) {
          if (rng() > wDens) continue;
          const warm = rng() < towerWarmBias * 0.65;
          const a = pal.winAlpha * 0.55 * rRange(0.45, 0.95);
          g.fillStyle = warm
            ? `rgba(255, 184, 96, ${a.toFixed(2)})`
            : `rgba(118, 214, 255, ${a.toFixed(2)})`;
          g.fillRect(wx, wy, winW * 0.9, winH);
        }
      }

      // East grand face: crisp micro-window galleries & golden penthouse ribbons
      const eDens = isPenthouse ? 0.78 : isLitBand ? 0.52 : depth === 2 ? 0.26 : 0.2;
      for (let wx = ridgeX + 2.5; wx < tx + tw - winW - 2; wx += colStep) {
        if (elevX >= 0 && wx >= elevX - 1.5 && wx <= elevX + elevW + 1.5) continue;
        if (rng() > eDens) continue;
        const warm = isPenthouse ? rng() < 0.85 : rng() < towerWarmBias;
        const a = pal.winAlpha * (isPenthouse ? 1.2 : 1) * rRange(0.45, 1);
        const clampedA = Math.min(0.92, a);
        g.fillStyle = warm
          ? `rgba(255, 196, 108, ${clampedA.toFixed(2)})`
          : `rgba(124, 232, 255, ${clampedA.toFixed(2)})`;
        g.fillRect(wx, wy, isPenthouse ? winW + 0.6 : winW, winH);

        if (depth === 2 && !isPenthouse && rng() < 0.035 && layer.liveWindows.length < 28) {
          layer.liveWindows.push({
            x: wx,
            y: wy,
            w: winW,
            h: winH,
            warm,
            bg: pal.winDark,
            phase: rRange(0, 10),
            period: rRange(1.8, 7.5),
            on: rng() < 0.5
          });
        }
      }
    }

    // 6) Crisp 3D rim highlights matching the ziggurat (west shadow rim, corner ridge, east sunlit bevel)
    g.strokeStyle = pal.rimWest;
    g.lineWidth = 0.85;
    g.beginPath();
    g.moveTo(tx + 0.5, topL);
    g.lineTo(tx + 0.5, botY);
    g.stroke();

    g.strokeStyle = pal.ridge;
    g.lineWidth = 0.9;
    g.beginPath();
    g.moveTo(ridgeX, topM);
    g.lineTo(ridgeX, botY);
    g.stroke();

    g.strokeStyle = pal.rimEast;
    g.lineWidth = depth === 2 ? 1.15 : 0.95;
    g.beginPath();
    g.moveTo(tx + tw - 0.5, topR);
    g.lineTo(tx + tw - 0.5, botY);
    g.stroke();

    // Lit horizontal / angled cornice parapet along the roofline
    g.strokeStyle = pal.parapet;
    g.lineWidth = depth === 2 ? 1.2 : 0.95;
    g.beginPath();
    g.moveTo(ridgeX, topM + 0.5);
    g.lineTo(tx + tw, topR + 0.5);
    g.stroke();
    g.strokeStyle = pal.rimWest;
    g.lineWidth = 0.9;
    g.beginPath();
    g.moveTo(tx, topL + 0.5);
    g.lineTo(ridgeX, topM + 0.5);
    g.stroke();
  };

  interface PrevTower {
    right: number;
    top: number;
    bh: number;
  }
  let prev: PrevTower | null = null;
  let x = -rRange(0, 10);

  while (x < w + 8) {
    const bw = rRange(wMin, wMax);
    const centerFrac = (x + bw * 0.5) / Math.max(1, w);
    // Downtown vista corridor framing the central stepped ziggurat pyramid
    const distFromVista = Math.abs(centerFrac - 0.49);
    const vistaFactor = depth > 0 && distFromVista < 0.165 ? 0.66 + (distFromVista / 0.165) * 0.34 : 1;
    const bh = (horizonY - 4) * rRange(hMin, hMax) * vistaFactor;
    const top = horizonY - bh;

    // 4 architectural tower archetypes
    const archetype = Math.floor(rng() * 4);
    const splitRatio = rRange(0.24, 0.36);

    // Draw elevated skybridge connecting previous tower to this one across narrow canyons
    if (depth >= 1 && prev && x - prev.right >= 3 && x - prev.right <= 18 && rng() < 0.38) {
      const sharedTop = Math.max(prev.top, top) + 12;
      const sharedBot = horizonY - 18;
      if (sharedBot - sharedTop > 16) {
        const by = rRange(sharedTop, sharedTop + (sharedBot - sharedTop) * 0.65);
        const bridgeH = depth === 2 ? 4.2 : 3;
        const bx0 = prev.right - 1;
        const bx1 = x + 1;
        g.fillStyle = pal.westBot;
        g.fillRect(bx0, by, bx1 - bx0, bridgeH);
        // Illuminated walkway dots + neon underside rail
        g.fillStyle = pal.parapet;
        for (let wx = bx0 + 2; wx < bx1 - 2; wx += 3.5) {
          g.fillRect(wx, by + 1, 1.5, 1.3);
        }
        g.fillStyle = pal.rimWest;
        g.fillRect(bx0, by + bridgeH, bx1 - bx0, 0.8);
      }
    }

    let crownTop = top;
    let crownX = x;
    let crownW = bw;

    if (archetype === 0 && bw >= 24 && bh > 36) {
      // Archetype 0: Stepped art-deco setback megatower (base + upper setback tier)
      const baseH = bh * rRange(0.58, 0.72);
      const baseTop = horizonY - baseH;
      drawTowerTier(x, baseTop, bw, baseH, splitRatio, 0, true, false, false);
      const insetL = bw * rRange(0.1, 0.18);
      const insetR = bw * rRange(0.1, 0.18);
      crownX = x + insetL;
      crownW = Math.max(10, bw - insetL - insetR);
      crownTop = top;
      drawTowerTier(crownX, crownTop, crownW, baseTop - crownTop + 1, splitRatio, 0, depth === 2, rng() < 0.5, true);
    } else if (archetype === 1 && bw >= 18) {
      // Archetype 1: Beveled angled-roof megatower catching sun/moon along slanted crown
      const slant = (rng() < 0.55 ? 1 : -1) * Math.min(14, bw * rRange(0.16, 0.28));
      drawTowerTier(x, top, bw, bh, splitRatio, slant, rng() < 0.5, rng() < 0.4, true);
      crownTop = top + Math.abs(slant) * 0.5;
    } else if (archetype === 2) {
      // Archetype 2: Brutalist ribbed buttress monolith
      drawTowerTier(x, top, bw, bh, splitRatio, 0, true, rng() < 0.35, true);
    } else {
      // Archetype 3: Corporate tower with recessed glowing elevator shaft & mechanical crown
      drawTowerTier(x, top, bw, bh, splitRatio, 0, rng() < 0.4, true, false);
      const capW = bw * rRange(0.36, 0.56);
      const capH = rRange(4, depth === 2 ? 11 : 7);
      const capX = x + (bw - capW) * rRange(0.35, 0.65);
      drawTowerTier(capX, top - capH, capW, capH + 1, 0.3, 0, false, false, true);
      crownTop = top - capH;
      crownX = capX;
      crownW = capW;
    }

    // Rooftop details: spires, antennas, helipad corner lights, aviation beacons
    if (depth > 0 && rng() < 0.45) {
      const twin = depth === 2 && crownW > 18 && rng() < 0.42;
      const spires = twin ? [crownX + crownW * 0.3, crownX + crownW * 0.72] : [crownX + crownW * rRange(0.3, 0.75)];
      for (const ax of spires) {
        const ah = rRange(8, depth === 2 ? 26 : 15);
        g.strokeStyle = pal.eastTop;
        g.lineWidth = depth === 2 ? 1.5 : 1;
        g.beginPath();
        g.moveTo(ax, crownTop);
        g.lineTo(ax, crownTop - ah);
        g.stroke();
        // Faint metallic highlight on spire mast
        g.strokeStyle = pal.rimEast;
        g.lineWidth = 0.6;
        g.beginPath();
        g.moveTo(ax + 0.6, crownTop);
        g.lineTo(ax + 0.6, crownTop - ah);
        g.stroke();
        if (rng() < (depth === 2 ? 0.68 : 0.45)) {
          layer.beacons.push({ x: ax, y: crownTop - ah - 0.8, phase: rRange(0, TAU), r: depth === 2 ? 1.35 : 1.0 });
        }
      }
    } else if (depth === 2 && crownW > 20 && rng() < 0.35) {
      // Rooftop helipad perimeter beacons
      g.fillStyle = pal.parapet;
      g.fillRect(crownX + 3, crownTop - 1.5, 2, 1.5);
      g.fillRect(crownX + crownW - 5, crownTop - 1.5, 2, 1.5);
    }

    // Distant industrial gas flare stacks on far/mid towers (kept clear of the central ziggurat)
    if (depth <= 1 && distFromVista > 0.22 && layer.flares.length < (depth === 0 ? 2 : 1) && rng() < 0.14) {
      const fx = crownX + crownW * 0.5;
      const fh = rRange(7, 13);
      g.strokeStyle = pal.westBot;
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(fx, crownTop);
      g.lineTo(fx, crownTop - fh);
      g.stroke();
      layer.flares.push({ x: fx, y: crownTop - fh, phase: rRange(0, TAU), size: depth === 0 ? 0.8 : 1.0 });
    }

    // Layered cyberpunk neon signage on near foreground buildings
    if (depth === 2 && bw > 30 && bh > h * 0.3 && rng() < 0.45 && layer.signs.length < 6) {
      const vertical = rng() < 0.68;
      const colors = ['accent', 'accent2', 'amber'] as const;
      const color = colors[Math.floor(rng() * colors.length)];
      const sw = vertical ? rRange(4.5, 6.5) : rRange(16, Math.min(30, bw - 10));
      const sh = vertical ? rRange(24, Math.min(54, bh * 0.42)) : rRange(5.5, 8);
      const count = vertical ? Math.max(4, Math.floor(sh / 5.5)) : Math.max(4, Math.floor(sw / 5));
      const glyphs: number[] = [];
      for (let gi = 0; gi < count; gi++) glyphs.push(rRange(0.45, 0.96));
      // Place sign cleanly on the east face so it feels mounted to the 3D architecture
      const eastStart = x + bw * splitRatio + 2;
      const signX =
        x + bw - eastStart > sw + 4
          ? rRange(eastStart, x + bw - sw - 2.5)
          : x + rRange(3, Math.max(4, bw - sw - 3));
      layer.signs.push({
        x: signX,
        y: top + rRange(10, Math.max(12, bh * 0.44 - sh)),
        w: sw,
        h: sh,
        vertical,
        color,
        phase: rRange(0, TAU),
        buzzy: rng() < 0.45,
        glyphs
      });
    }

    // Bright facades reflect onto the wet asphalt / neon horizon below
    if (depth === 2 && rng() < 0.55) {
      const colors = ['accent', 'accent2', 'amber'] as const;
      layer.reflectors.push({
        x: x + bw * 0.6,
        w: bw * rRange(0.45, 0.85),
        color: colors[Math.floor(rng() * colors.length)]
      });
    }

    prev = { right: x + bw, top: Math.min(top, crownTop), bh };
    x += bw + rRange(2, depth === 2 ? 9 : 5);
  }

  return layer;
}

// ----------------------------------------------------------------- the scene

/** Mount the animated nightscape onto a canvas. Returns a dispose function. */
function mountScene(canvas: HTMLCanvasElement, ctx?: AppContext): () => void {
  const g = canvas.getContext('2d');
  if (!g) return () => {};

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ULTRA mode (Settings.scenes.ultraCity): the city inverts into synthwave.
  // Violet sky, a striped retro sun where the moon was, hue-shifted skyline, and
  // the wet street becomes a scrolling neon perspective grid. The scene manager
  // remounts this panel when the user toggles it, so a mount-time read is enough.
  const ultraCity = ctx?.settings?.scenes?.ultraCity === true;

  let w = 0;
  let h = 0;
  let horizonY = 0;
  let raf = 0;
  let running = false;
  let last = 0;
  let t = 0; // scene clock, seconds

  let layers: SkylineLayer[] = [];
  let arcologyLayer: {
    canvas: HTMLCanvasElement;
    ax: number;
    topY: number;
    archH: number;
    baseW: number;
    beacons: Array<{ x: number; y: number; phase: number }>;
    shimmer: Array<{ x: number; y: number; w: number; h: number; warm: boolean; phase: number; speed: number }>;
    ledges: Array<{ y: number; x0: number; x1: number; ridgeX: number }>;
  } | null = null;
  let drops: Drop[] = [];
  let stars: Star[] = [];
  let spinners: Spinner[] = [];
  let traffic: TrafficCar[] = [];
  let ships: Ship[] = []; // alien flyover, capped 3, reused across crossings
  let ripples: Ripple[] = [];
  let rockets: Rocket[] = [];
  let fwShells: FwShell[] = [];
  let fwSparks: FwSpark[] = [];
  let nextVolleyAt = Infinity;
  let nextSpinnerAt = rand(2, 6);
  let nextAlienAt = rand(30, 75); // first off-world flyover within the first minute or so (the intro rocket is the early guaranteed sighting)
  let nextLightningAt = rand(20, 60);
  let bolts: Bolt[] = [];
  let searchBase = 0; // x of the searchlight source (picked on resize)

  // --- market rocket triggers (center asset + SPCX, 24h change vs +/-5%) -----
  let pumpActive = false;
  let dumpActive = false;
  /** Featured asset 24h % change; a falling market brews the lightning storm. */
  let centerChange = 0;
  const introAt = rand(6, 10); // guaranteed early sighting, once per session
  let introDone = false;
  let nextMoonAt = Infinity;

  let lastCrypto: AssetQuote[] | null = null;
  let lastStocks: AssetQuote[] | null = null;
  const marketUnsubs: Array<() => void> = [];

  const updateTriggers = (): void => {
    const center = findCenterQuote(lastCrypto, lastStocks);
    const cch = center?.change24h;
    centerChange = typeof cch === 'number' && Number.isFinite(cch) ? cch : 0;
    const watch: Array<AssetQuote | null> = [center];
    if (Array.isArray(lastStocks)) {
      watch.push(
        lastStocks.find((q) => q && typeof q.symbol === 'string' && q.symbol.toUpperCase() === 'SPCX') ?? null
      );
    }
    let up = false;
    let down = false;
    for (const q of watch) {
      const ch = q?.change24h;
      if (typeof ch !== 'number' || !Number.isFinite(ch)) continue;
      if (ch >= 5) up = true;
      if (ch <= -5) down = true;
    }
    // arm the moon cadence on a rising edge so a fresh pump answers quickly
    if (up && !pumpActive) nextMoonAt = t + rand(4, 12);
    pumpActive = up;
    dumpActive = down;
  };

  if (ctx?.store && typeof ctx.store.subscribe === 'function') {
    marketUnsubs.push(
      ctx.store.subscribe('crypto', (c) => {
        lastCrypto = c;
        updateTriggers();
      }),
      ctx.store.subscribe('stocks', (s) => {
        lastStocks = s;
        updateTriggers();
      })
    );
  }
  const onCenterChanged = (): void => updateTriggers();
  window.addEventListener('nexus:center-changed', onCenterChanged);
  marketUnsubs.push(() => window.removeEventListener('nexus:center-changed', onCenterChanged));

  // theme colors, re-sampled on an interval so pump/dump recolors the city
  let accent = '#22e3ff';
  let accent2 = '#ff3df0';
  const amber = '#ffb02e';
  const sampleTheme = (): void => {
    accent = cssColor('--accent', '#22e3ff');
    accent2 = cssColor('--accent-2', '#ff3df0');
  };
  sampleTheme();
  const themeId = window.setInterval(sampleTheme, 1000);

  const signColor = (c: NeonSign['color']): string =>
    c === 'accent' ? accent : c === 'accent2' ? accent2 : amber;

  function resize(): void {
    const r = canvas.getBoundingClientRect();
    w = Math.max(1, Math.round(r.width));
    h = Math.max(1, Math.round(r.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    g!.setTransform(dpr, 0, 0, dpr, 0, 0);

    horizonY = Math.round(h * 0.86); // street strip below

    layers = [
      buildSkyline(w, horizonY, dpr, 0, horizonY, ultraCity),
      buildSkyline(w, horizonY, dpr, 1, horizonY, ultraCity),
      buildSkyline(w, horizonY, dpr, 2, horizonY, ultraCity)
    ];
    arcologyLayer = buildArcology(w, horizonY, dpr);
    searchBase = w * rand(0.2, 0.8);

    // Elevated spinner traffic streams gliding through the mid and far tower canyons
    traffic = [];
    const laneDefs: Array<{ lane: 0 | 1; yFrac: number; dir: 1 | -1; speed: number; count: number; alpha: number }> = [
      { lane: 0, yFrac: 0.66, dir: 1, speed: 12, count: Math.max(5, Math.round(w / 95)), alpha: 0.42 },
      { lane: 0, yFrac: 0.72, dir: -1, speed: 15, count: Math.max(5, Math.round(w / 90)), alpha: 0.48 },
      { lane: 1, yFrac: 0.56, dir: 1, speed: 22, count: Math.max(6, Math.round(w / 85)), alpha: 0.68 },
      { lane: 1, yFrac: 0.63, dir: -1, speed: 26, count: Math.max(6, Math.round(w / 82)), alpha: 0.74 },
      { lane: 1, yFrac: 0.77, dir: 1, speed: 30, count: Math.max(5, Math.round(w / 95)), alpha: 0.64 }
    ];
    for (const ld of laneDefs) {
      for (let i = 0; i < ld.count; i++) {
        traffic.push({
          x: Math.random() * (w + 40) - 20,
          y: horizonY * ld.yFrac + rand(-2.2, 2.2),
          vx: ld.dir * ld.speed * rand(0.82, 1.2),
          len: ld.lane === 0 ? rand(6, 11) : rand(9, 16),
          head: ld.dir > 0,
          lane: ld.lane,
          alpha: ld.alpha * rand(0.65, 1)
        });
      }
    }

    // rain: density scales with area, split across three depth layers
    const base = Math.round((w * h) / 4200);
    const n = Math.max(30, Math.min(240, reducedMotion ? Math.round(base / 2) : base));
    drops = Array.from({ length: n }, (_, i) => {
      const layer = (i % 3) as 0 | 1 | 2;
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        len: [5, 9, 15][layer] * rand(0.8, 1.3),
        sp: [120, 210, 330][layer] * rand(0.85, 1.2),
        layer
      };
    });

    stars = Array.from({ length: 50 }, () => ({
      x: Math.random(),
      y: Math.random() * 0.5,
      r: rand(0.4, 1.1),
      phase: rand(0, TAU),
      speed: rand(0.4, 1.6)
    }));

    spinners = [];
    ships = []; // in-flight crossings are sized to the old canvas; respawn fresh
    ripples = [];
    rockets = []; // in-flight paths are sized to the old canvas; relaunch fresh
    fwShells = [];
    fwSparks = [];
    nextVolleyAt = Infinity;
  }

  // ------------------------------------------------------------ frame pieces

  function drawSky(): void {
    if (ultraCity) {
      drawSynthSky();
      return;
    }
    const sky = g!.createLinearGradient(0, 0, 0, horizonY);
    sky.addColorStop(0, '#010208');
    sky.addColorStop(0.55, '#040818');
    sky.addColorStop(0.85, '#0a1228');
    sky.addColorStop(1, '#101a36');
    g!.fillStyle = sky;
    g!.fillRect(0, 0, w, horizonY);

    // city light pollution: a broad warm-violet dome low on the horizon
    const dome = g!.createRadialGradient(w * 0.5, horizonY, 0, w * 0.5, horizonY, w * 0.55);
    dome.addColorStop(0, withAlpha(accent2, 0.07));
    dome.addColorStop(0.6, withAlpha(accent, 0.04));
    dome.addColorStop(1, 'rgba(0,0,0,0)');
    g!.fillStyle = dome;
    g!.fillRect(0, 0, w, horizonY);

    for (const s of stars) {
      const a = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
      g!.fillStyle = `rgba(190, 215, 255, ${a})`;
      g!.fillRect(s.x * w, s.y * horizonY, s.r, s.r);
    }

    // the moon: high, hazy, partially veiled
    const mx = w * 0.76;
    const my = horizonY * 0.2;
    const mr = Math.max(10, Math.min(w, h) * 0.055);
    const halo = g!.createRadialGradient(mx, my, mr * 0.4, mx, my, mr * 4);
    halo.addColorStop(0, 'rgba(215, 228, 255, 0.16)');
    halo.addColorStop(1, 'rgba(215, 228, 255, 0)');
    g!.fillStyle = halo;
    g!.fillRect(mx - mr * 4, my - mr * 4, mr * 8, mr * 8);
    g!.fillStyle = 'rgba(225, 234, 252, 0.85)';
    g!.beginPath();
    g!.arc(mx, my, mr, 0, TAU);
    g!.fill();
    g!.fillStyle = 'rgba(150, 165, 200, 0.3)'; // craters, vaguely
    g!.beginPath();
    g!.arc(mx - mr * 0.3, my - mr * 0.15, mr * 0.22, 0, TAU);
    g!.arc(mx + mr * 0.25, my + mr * 0.3, mr * 0.15, 0, TAU);
    g!.fill();
  }

  /** ULTRA sky: violet gradient, hot magenta horizon, striped retro sun. */
  function drawSynthSky(): void {
    const sky = g!.createLinearGradient(0, 0, 0, horizonY);
    sky.addColorStop(0, '#0d0118');
    sky.addColorStop(0.5, '#1c0533');
    sky.addColorStop(0.82, '#3a0a55');
    sky.addColorStop(1, '#6d1260');
    g!.fillStyle = sky;
    g!.fillRect(0, 0, w, horizonY);

    for (const s of stars) {
      const a = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
      g!.fillStyle = `rgba(255, 205, 245, ${a})`;
      g!.fillRect(s.x * w, s.y * horizonY, s.r, s.r);
    }

    // the retro sun: gold at the top melting into hot pink, sliced by widening
    // horizontal gaps across the lower half (drawn as 1.5px disc rows), pulsing with Jukebox bass
    const bass = reducedMotion ? 0 : reactiveBass();
    const mx = w * 0.76;
    const my = horizonY * 0.26;
    const mr = Math.max(16, Math.min(w, h) * 0.095) * (1 + bass * 0.08);
    const haloR = mr * (3.4 + bass * 1.1);
    const halo = g!.createRadialGradient(mx, my, mr * 0.4, mx, my, haloR);
    halo.addColorStop(0, `rgba(255, 80, 175, ${(0.22 + bass * 0.16).toFixed(3)})`);
    halo.addColorStop(1, 'rgba(255, 80, 175, 0)');
    g!.fillStyle = halo;
    g!.fillRect(mx - haloR, my - haloR, haloR * 2, haloR * 2);
    for (let yy = -mr; yy < mr; yy += 1.5) {
      const frac = (yy + mr) / (2 * mr); // 0 top .. 1 bottom
      if (frac > 0.5) {
        const k = (frac - 0.5) / 0.5;
        const period = 9;
        const gap = 1.5 + k * 4.5; // gaps thicken downward
        if ((yy + mr) % period < gap) continue;
      }
      const half = Math.sqrt(Math.max(0, mr * mr - yy * yy));
      const gc = Math.round(214 - frac * 150);
      const bc = Math.round(96 + frac * 84);
      g!.fillStyle = `rgb(255, ${gc}, ${bc})`;
      g!.fillRect(mx - half, my + yy, half * 2, 1.5);
    }
  }

  function drawFog(yFrac: number, alpha: number, speed: number, phase: number): void {
    if (w < 4) return;
    const y = horizonY * yFrac;
    const bandH = h * 0.07;
    const span = w * 2;
    const off = ((((t * speed + phase) % span) + span) % span) - w;
    for (const ox of [off, off + span]) {
      const fog = g!.createLinearGradient(0, y - bandH, 0, y + bandH);
      fog.addColorStop(0, 'rgba(70, 90, 130, 0)');
      fog.addColorStop(0.5, `rgba(70, 90, 130, ${alpha})`);
      fog.addColorStop(1, 'rgba(70, 90, 130, 0)');
      g!.fillStyle = fog;
      g!.fillRect(ox - w * 0.5, y - bandH, w * 2, bandH * 2);
    }
  }

  /**
   * Pre-render the monumental 3-tier stepped arcology ziggurat onto an offscreen
   * HiDPI canvas: dual-faceted 3D shading (deep shadow west flank + rim-lit east
   * face), sloped structural buttresses, terraced setback ledges, recessed light
   * trenches, golden penthouse crown and dense micro-window galleries.
   */
  function buildArcology(cw: number, hy: number, dpr: number) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(cw * dpr));
    canvas.height = Math.max(1, Math.round(hy * dpr));
    const ag = canvas.getContext('2d');
    const ax = cw * 0.49;
    const archH = hy * 0.82;
    const baseW = Math.min(cw * 0.58, Math.max(190, hy * 1.72));
    const topY = hy - archH;
    const beacons: Array<{ x: number; y: number; phase: number }> = [];
    const shimmer: Array<{ x: number; y: number; w: number; h: number; warm: boolean; phase: number; speed: number }> = [];
    const ledges: Array<{ y: number; x0: number; x1: number; ridgeX: number }> = [];

    if (!ag || cw < 40 || hy < 40) {
      return { canvas, ax, topY, archH, baseW, beacons, shimmer, ledges };
    }
    ag.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Deterministic PRNG so the architectural facade stays crisp and rock-steady.
    let seed = 7019;
    const rng = (): number => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    // 3 stepped ziggurat tiers from crown (f=0) down to horizon (f=1).
    const tiers = [
      { f0: 0.0, f1: 0.15, w0: 0.115, w1: 0.155 }, // penthouse crown citadel
      { f0: 0.15, f1: 0.46, w0: 0.19, w1: 0.305 }, // upper stepped ziggurat
      { f0: 0.46, f1: 1.0, w0: 0.348, w1: 0.5 } // monumental base flanks
    ] as const;

    // 3D corner ridge sits left-of-center so the right grand face catches the
    // warm retro sun / cool moon glow while the left flank falls into deep shadow.
    const ridgeFrac = -0.28;
    const tierX = (hw: number) => ({
      left: ax - hw,
      ridge: ax + hw * ridgeFrac,
      right: ax + hw
    });

    // Subtle stepped parapet crown cap above f=0
    const capW = baseW * 0.085;
    const capH = Math.max(4, archH * 0.045);
    ag.fillStyle = ultraCity ? '#0b0518' : '#060a18';
    ag.fillRect(ax - capW, topY - capH, capW * 2, capH + 1);
    // Crown spire antennas
    const spireH = Math.max(8, archH * 0.085);
    ag.strokeStyle = ultraCity ? 'rgba(210, 150, 255, 0.45)' : 'rgba(130, 195, 255, 0.42)';
    ag.lineWidth = 1;
    for (const sx of [ax - capW * 0.65, ax + capW * 0.65]) {
      ag.beginPath();
      ag.moveTo(sx, topY - capH);
      ag.lineTo(sx, topY - capH - spireH);
      ag.stroke();
      beacons.push({ x: sx, y: topY - capH - spireH - 0.5, phase: rng() * TAU });
    }

    // Draw each stepped tier from top to bottom
    for (let ti = 0; ti < tiers.length; ti++) {
      const tier = tiers[ti];
      const y0 = topY + tier.f0 * archH;
      const y1 = topY + tier.f1 * archH;
      const hw0 = baseW * tier.w0;
      const hw1 = baseW * tier.w1;
      const p0 = tierX(hw0);
      const p1 = tierX(hw1);

      ledges.push({ y: y0, x0: p0.left, x1: p0.right, ridgeX: p0.ridge });

      // Shoulder aviation beacons on the stepped setbacks
      if (ti > 0) {
        beacons.push({ x: p0.left + 1.5, y: y0 - 1.5, phase: rng() * TAU });
        beacons.push({ x: p0.right - 1.5, y: y0 - 1.5, phase: rng() * TAU });
      }

      // 1) Left shadowed facet (deep obsidian monolith)
      const leftGrad = ag.createLinearGradient(p0.left, y0, p1.ridge, y1);
      if (ultraCity) {
        leftGrad.addColorStop(0, '#090313');
        leftGrad.addColorStop(1, '#04010a');
      } else {
        leftGrad.addColorStop(0, '#040814');
        leftGrad.addColorStop(1, '#02040a');
      }
      ag.fillStyle = leftGrad;
      ag.beginPath();
      ag.moveTo(p0.left, y0);
      ag.lineTo(p0.ridge, y0);
      ag.lineTo(p1.ridge, y1);
      ag.lineTo(p1.left, y1);
      ag.closePath();
      ag.fill();

      // 2) Right grand sloped facet (dark architectural obsidian with subtle warm/cool grazing light)
      const rightGrad = ag.createLinearGradient(p0.ridge, y0, p1.right, y1);
      if (ultraCity) {
        rightGrad.addColorStop(0, '#140824');
        rightGrad.addColorStop(0.55, '#0c0519');
        rightGrad.addColorStop(1, '#06020e');
      } else {
        rightGrad.addColorStop(0, '#0b1328');
        rightGrad.addColorStop(0.6, '#070c1b');
        rightGrad.addColorStop(1, '#03060f');
      }
      ag.fillStyle = rightGrad;
      ag.beginPath();
      ag.moveTo(p0.ridge, y0);
      ag.lineTo(p0.right, y0);
      ag.lineTo(p1.right, y1);
      ag.lineTo(p1.ridge, y1);
      ag.closePath();
      ag.fill();

      // 3) Sloped architectural buttress ribs converging upward along both faces
      const ribsLeft = ti === 0 ? 2 : 3;
      const ribsRight = ti === 0 ? 4 : 6;
      ag.lineWidth = 1;
      for (let i = 1; i < ribsLeft; i++) {
        const u = i / ribsLeft;
        ag.strokeStyle = ultraCity ? 'rgba(95, 55, 145, 0.24)' : 'rgba(70, 120, 180, 0.22)';
        ag.beginPath();
        ag.moveTo(p0.left + (p0.ridge - p0.left) * u, y0);
        ag.lineTo(p1.left + (p1.ridge - p1.left) * u, y1);
        ag.stroke();
      }
      for (let i = 1; i < ribsRight; i++) {
        const u = i / ribsRight;
        const xTop = p0.ridge + (p0.right - p0.ridge) * u;
        const xBot = p1.ridge + (p1.right - p1.ridge) * u;
        // Recessed dark structural trench
        ag.strokeStyle = 'rgba(0, 0, 0, 0.62)';
        ag.lineWidth = 2.2;
        ag.beginPath();
        ag.moveTo(xTop, y0);
        ag.lineTo(xBot, y1);
        ag.stroke();
        // Warm amber-gold architectural edge highlight (stronger on the two grand flanking ribs)
        const majorRib = i === 1 || i === ribsRight - 1;
        ag.strokeStyle = majorRib
          ? ultraCity
            ? 'rgba(255, 186, 112, 0.34)'
            : 'rgba(255, 202, 128, 0.28)'
          : ultraCity
            ? 'rgba(255, 175, 110, 0.18)'
            : 'rgba(255, 198, 125, 0.15)';
        ag.lineWidth = majorRib ? 1.05 : 0.8;
        ag.beginPath();
        ag.moveTo(xTop + 1.2, y0);
        ag.lineTo(xBot + 1.2, y1);
        ag.stroke();
      }

      // 4) Dense horizontal architectural micro-window galleries inside the sloped faces
      const rowStep = ti === 0 ? 3.5 : 4.2;
      const winH = ti === 0 ? 1.5 : 1.7;
      for (let y = y0 + 3; y < y1 - 2; y += rowStep) {
        const frac = (y - y0) / Math.max(1, y1 - y0);
        const curHw = hw0 + (hw1 - hw0) * frac;
        const cur = tierX(curHw);

        // Recessed dark architectural floor-plate groove
        ag.fillStyle = 'rgba(0, 0, 0, 0.42)';
        ag.fillRect(cur.left + 1, y - 1, cur.right - cur.left - 2, 1);

        // Executive penthouse glowing warm-amber band right under the crown
        const isPenthouseBand = ti === 0 && frac > 0.22 && frac < 0.52;
        // Occasional continuous warm gallery strip on upper tier
        const isGalleryStrip = ti === 1 && frac > 0.08 && frac < 0.22;

        // Left shadowed face: cooler dimmer micro-windows
        for (let wx = cur.left + 3; wx < cur.ridge - 3; wx += 4) {
          const density = isPenthouseBand ? 0.62 : ti === 0 ? 0.42 : ti === 1 ? 0.28 : 0.18;
          if (rng() > density) continue;
          const warm = isPenthouseBand ? rng() < 0.78 : rng() < 0.48;
          const alpha = (isPenthouseBand ? 0.55 : 0.28) * (0.55 + rng() * 0.45);
          ag.fillStyle = warm
            ? `rgba(255, 182, 92, ${alpha.toFixed(2)})`
            : `rgba(110, 215, 255, ${alpha.toFixed(2)})`;
          ag.fillRect(wx, y, 2, winH);
        }

        // Right grand face: warm golden-amber + cool cyan illuminated bays
        for (let wx = cur.ridge + 3; wx < cur.right - 3; wx += 3.8) {
          const density = isPenthouseBand ? 0.82 : isGalleryStrip ? 0.65 : ti === 0 ? 0.55 : ti === 1 ? 0.4 : 0.26;
          if (rng() > density) continue;
          const warm = isPenthouseBand || isGalleryStrip ? rng() < 0.85 : rng() < 0.68;
          const alpha = (isPenthouseBand ? 0.82 : isGalleryStrip ? 0.58 : 0.44) * (0.5 + rng() * 0.5);
          const ww = isPenthouseBand ? 2.6 : 2.1;
          ag.fillStyle = warm
            ? `rgba(255, 194, 102, ${alpha.toFixed(2)})`
            : `rgba(120, 232, 255, ${alpha.toFixed(2)})`;
          ag.fillRect(wx, y, ww, winH);

          // Collect a few upper-facade windows for live gentle shimmer
          if (ti < 2 && shimmer.length < 18 && rng() < 0.05) {
            shimmer.push({
              x: wx,
              y,
              w: ww,
              h: winH,
              warm,
              phase: rng() * TAU,
              speed: 0.7 + rng() * 1.4
            });
          }
        }
      }

      // 5) Crisp 3D ridge bevel & sunlit/moonlit right slope rim (replaces flat wireframe!)
      // Central 3D corner ridge highlight
      ag.strokeStyle = ultraCity ? 'rgba(255, 150, 210, 0.22)' : 'rgba(140, 210, 255, 0.2)';
      ag.lineWidth = 1;
      ag.beginPath();
      ag.moveTo(p0.ridge, y0);
      ag.lineTo(p1.ridge, y1);
      ag.stroke();

      // Sun/moon-kissed right sloped outer bevel (warm gold-rose in ULTRA, pale ice-gold in Noir)
      ag.strokeStyle = ultraCity ? 'rgba(255, 162, 118, 0.52)' : 'rgba(185, 224, 255, 0.36)';
      ag.lineWidth = 1.2;
      ag.beginPath();
      ag.moveTo(p0.right, y0);
      ag.lineTo(p1.right, y1);
      ag.stroke();

      // Whisper-subtle cool shadow rim on far left edge so it separates from deep night sky
      ag.strokeStyle = ultraCity ? 'rgba(125, 70, 200, 0.32)' : 'rgba(60, 125, 195, 0.22)';
      ag.lineWidth = 0.9;
      ag.beginPath();
      ag.moveTo(p0.left, y0);
      ag.lineTo(p1.left, y1);
      ag.stroke();

      // Lit stepped horizontal terrace parapet (warm amber glow on right, cool neon accent on left)
      ag.fillStyle = ultraCity ? 'rgba(255, 188, 112, 0.62)' : 'rgba(255, 200, 122, 0.48)';
      ag.fillRect(p0.ridge, y0, p0.right - p0.ridge, 1.5);
      ag.fillStyle = ultraCity ? 'rgba(175, 110, 255, 0.38)' : 'rgba(95, 200, 255, 0.34)';
      ag.fillRect(p0.left, y0, p0.ridge - p0.left, 1.2);
    }

    return { canvas, ax, topY, archH, baseW, beacons, shimmer, ledges };
  }

  /** Draw the monumental stepped arcology ziggurat + smog backlight + live beacons. */
  function drawArcology(): void {
    const arc = arcologyLayer;
    if (!arc || w < 40 || horizonY < 40) return;

    const bass = reducedMotion ? 0 : reactiveBass();
    const { ax, topY, archH, baseW } = arc;

    g!.save();

    // 1) Warm atmospheric smog backlight halo behind the ziggurat so the dark
    // obsidian stepped silhouette pops cleanly with cinematic depth against the sky.
    const haloR = Math.max(baseW * 0.85, archH * 0.95);
    const halo = g!.createRadialGradient(
      ax + baseW * 0.1,
      topY + archH * 0.48,
      baseW * 0.08,
      ax,
      topY + archH * 0.55,
      haloR
    );
    if (ultraCity) {
      halo.addColorStop(0, `rgba(255, 130, 88, ${(0.18 + bass * 0.1).toFixed(3)})`);
      halo.addColorStop(0.45, `rgba(195, 48, 175, ${(0.12 + bass * 0.08).toFixed(3)})`);
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    } else {
      halo.addColorStop(0, `rgba(255, 165, 82, ${(0.11 + bass * 0.08).toFixed(3)})`);
      halo.addColorStop(0.45, withAlpha(accent, 0.07 + bass * 0.05));
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    }
    g!.fillStyle = halo;
    g!.fillRect(ax - haloR, Math.max(0, topY - haloR * 0.35), haloR * 2, horizonY);

    // 2) Stamp the pre-rendered HiDPI 3D stepped ziggurat monolith
    g!.drawImage(arc.canvas, 0, 0, w, horizonY);

    // 3) Subtle live architectural uplight beams + bass-reactive terrace glow
    g!.globalCompositeOperation = 'lighter';
    const beamAlpha = 0.045 + bass * 0.055;
    for (const dir of [-1, 1]) {
      const bx = ax + dir * baseW * 0.24;
      const beam = g!.createLinearGradient(bx, horizonY, bx - dir * baseW * 0.14, topY + archH * 0.08);
      beam.addColorStop(0, ultraCity ? `rgba(255, 150, 90, ${beamAlpha.toFixed(3)})` : withAlpha(accent, beamAlpha));
      beam.addColorStop(1, 'rgba(255, 150, 90, 0)');
      g!.fillStyle = beam;
      g!.beginPath();
      g!.moveTo(bx - 6, horizonY);
      g!.lineTo(bx + 6, horizonY);
      g!.lineTo(bx - dir * baseW * 0.1 + 14, topY + archH * 0.08);
      g!.lineTo(bx - dir * baseW * 0.18 - 6, topY + archH * 0.08);
      g!.closePath();
      g!.fill();
    }

    // Bass-reactive penthouse & terrace rim shimmer
    if (bass > 0.04) {
      for (const ledge of arc.ledges) {
        g!.fillStyle = `rgba(255, 190, 108, ${(bass * 0.35).toFixed(3)})`;
        g!.fillRect(ledge.ridgeX, ledge.y - 0.5, ledge.x1 - ledge.ridgeX, 1.8);
      }
    }

    // Gentle executive window shimmer
    for (const sw of arc.shimmer) {
      const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * sw.speed + sw.phase));
      g!.fillStyle = sw.warm
        ? `rgba(255, 212, 128, ${(0.55 * pulse).toFixed(2)})`
        : `rgba(140, 240, 255, ${(0.5 * pulse).toFixed(2)})`;
      g!.fillRect(sw.x, sw.y, sw.w, sw.h);
    }

    // 4) Pulsing crimson aviation beacons on crown spires & stepped shoulders
    for (const b of arc.beacons) {
      const a = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(t * 1.9 + b.phase));
      g!.shadowColor = `rgba(255, 58, 96, ${a.toFixed(2)})`;
      g!.shadowBlur = 6;
      g!.fillStyle = `rgba(255, 78, 112, ${a.toFixed(2)})`;
      g!.beginPath();
      g!.arc(b.x, b.y, 1.4, 0, TAU);
      g!.fill();
    }
    g!.shadowBlur = 0;

    // 5) Distant atmospheric depth haze wrapping the base of the megastructure so
    // it sits authentically far behind the foreground skyscrapers.
    g!.globalCompositeOperation = 'source-over';
    const hazeTop = topY + archH * 0.52;
    const haze = g!.createLinearGradient(0, hazeTop, 0, horizonY);
    if (ultraCity) {
      haze.addColorStop(0, 'rgba(58, 12, 86, 0)');
      haze.addColorStop(1, 'rgba(92, 18, 96, 0.36)');
    } else {
      haze.addColorStop(0, 'rgba(14, 24, 52, 0)');
      haze.addColorStop(1, 'rgba(18, 30, 62, 0.38)');
    }
    g!.fillStyle = haze;
    g!.fillRect(ax - baseW * 0.55, hazeTop, baseW * 1.1, horizonY - hazeTop);

    g!.restore();
  }

  function drawSearchlight(): void {
    const bass = reactiveBass();
    const beams = [
      { sx: searchBase, angle: -Math.PI / 2 + Math.sin(t * 0.21) * 0.55, color: '190, 220, 255' },
      { sx: w - searchBase, angle: -Math.PI / 2 - Math.cos(t * 0.17) * 0.48, color: ultraCity ? '255, 110, 230' : '110, 235, 255' }
    ];
    const sy = horizonY * 0.995;
    const len = h * 1.15;
    const half = 0.042;
    g!.save();
    g!.globalCompositeOperation = 'lighter';
    for (const b of beams) {
      const ex = b.sx + Math.cos(b.angle) * len;
      const ey = sy + Math.sin(b.angle) * len;
      const grad = g!.createLinearGradient(b.sx, sy, ex, ey);
      grad.addColorStop(0, `rgba(${b.color}, ${(0.09 + bass * 0.07).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${b.color}, 0)`);
      g!.fillStyle = grad;
      g!.beginPath();
      g!.moveTo(b.sx, sy);
      g!.lineTo(b.sx + Math.cos(b.angle - half) * len, sy + Math.sin(b.angle - half) * len);
      g!.lineTo(b.sx + Math.cos(b.angle + half) * len, sy + Math.sin(b.angle + half) * len);
      g!.closePath();
      g!.fill();
    }
    g!.restore();
  }

  function drawSpinners(dt: number): void {
    if (!reducedMotion && t >= nextSpinnerAt && spinners.length < 3) {
      const ltr = Math.random() < 0.5;
      spinners.push({
        x: ltr ? -20 : w + 20,
        y: horizonY * rand(0.12, 0.45),
        vx: (ltr ? 1 : -1) * rand(22, 60),
        bobPhase: rand(0, TAU),
        born: t
      });
      nextSpinnerAt = t + rand(5, 13);
    }
    spinners = spinners.filter((s) => s.x > -40 && s.x < w + 40);
    for (const s of spinners) {
      s.x += s.vx * dt;
      const y = s.y + Math.sin(t * 0.9 + s.bobPhase) * 2.5;
      const dir = Math.sign(s.vx);
      // light trail
      const trail = g!.createLinearGradient(s.x - dir * 26, y, s.x, y);
      trail.addColorStop(0, 'rgba(255, 90, 90, 0)');
      trail.addColorStop(1, 'rgba(255, 90, 90, 0.30)');
      g!.strokeStyle = trail;
      g!.lineWidth = 1.2;
      g!.beginPath();
      g!.moveTo(s.x - dir * 26, y);
      g!.lineTo(s.x, y);
      g!.stroke();
      // rear strobe (red, blinking) + forward lamp (white)
      const blink = Math.sin(t * 7 + s.bobPhase) > 0 ? 0.9 : 0.25;
      g!.fillStyle = `rgba(255, 80, 80, ${blink})`;
      g!.fillRect(s.x - dir * 3, y - 1, 2, 2);
      g!.fillStyle = 'rgba(235, 245, 255, 0.9)';
      g!.fillRect(s.x + dir * 2, y - 1, 2.4, 2.4);
    }
  }

  // ----------------------------------------------------------- alien flyover
  // Rare off-world traffic crossing the upper sky: a loose staggered formation of
  // 1 to 3 dark saucer hulls, thin neon rims, sequenced underglow, drifting slow
  // and ominous. Scheduled like the lightning (a treat, every 7 to 17 min) and
  // moved like the spinners (full-width sky crossing). Drawn before the skyline so
  // the towers occlude them. Off-world flavor: no flash, low alphas.

  const ALIEN_MARGIN = 60; // px of off-screen runway on each side of a crossing

  /** Spawn a flyover now: normally a single UFO; a 2-3 ship formation is a rare treat. n clamps 1..3. */
  function spawnAlienFlyover(n?: number): void {
    let count: number;
    if (typeof n === 'number' && Number.isFinite(n)) {
      count = Math.max(1, Math.min(3, Math.round(n)));
    } else if (ultraCity) {
      const r = Math.random(); // ULTRA: mostly 1, sometimes 2. 1 ship 55%, 2 ships 35%, 3 ships 10%
      count = r < 0.55 ? 1 : r < 0.9 ? 2 : 3;
    } else {
      const r = Math.random(); // NORMAL: almost always a single UFO. 1 ship 85%, 2 ships 12%, 3 ships 3%
      count = r < 0.85 ? 1 : r < 0.97 ? 2 : 3;
    }
    const ltr = Math.random() < 0.5;
    const dir = ltr ? 1 : -1;
    const span = w + ALIEN_MARGIN * 2; // distance to traverse, edge to edge
    const speed = span / rand(14, 22); // ~14-22 s for the full slow crossing
    // hull half-width scales with the canvas, clamped to the spec's 26..44 px range
    const scale = Math.min(1, Math.max(0.55, Math.min(w, h) / 520));
    const lead = ltr ? -ALIEN_MARGIN : w + ALIEN_MARGIN; // lead-ship entry x
    const baseY = horizonY * rand(0.08, 0.34); // the upper sky band
    const beamShip = Math.random() < 0.5 ? Math.floor(Math.random() * count) : -1;

    ships.length = 0; // reuse the module array (capped 3, no per-frame alloc)
    for (let i = 0; i < count; i++) {
      const hw = (rand(26, 44) * scale) / 2;
      // stagger: each follower trails behind and rides a slightly different lane
      const back = i * rand(70, 120);
      const x = lead - dir * back;
      const y = baseY + (i === 0 ? 0 : rand(-14, 14));
      ships.push({
        x,
        y,
        vx: dir * speed,
        hw,
        bobPhase: rand(0, TAU),
        blinkPhase: rand(0, TAU),
        tint: Math.random() < 0.6 ? accent : accent2,
        beamAt: i === beamShip ? t + rand(2, 6) : -1,
        active: true
      });
    }
  }

  /** Draw one ship at (cx, cy). Allocation-free apart from the small glow gradients. */
  function drawShip(s: Ship, cx: number, cy: number): void {
    const dir = Math.sign(s.vx) || 1;
    const hw = s.hw;
    const hh = hw * 0.42; // hull half-height (a flattened lens)
    // ULTRA brightens the neon rims / underglow so the hulls read even when a tower
    // partly occludes them; NORMAL keeps the subtle off-world alphas (mul = 1).
    const lum = ultraCity ? 1.8 : 1;

    // faint underglow halo beneath the hull (soft, low alpha, no flash)
    const halo = g!.createRadialGradient(cx, cy + hh * 0.6, 0, cx, cy + hh * 0.6, hw * 1.5);
    halo.addColorStop(0, withAlpha(s.tint, 0.09 * lum));
    halo.addColorStop(1, withAlpha(s.tint, 0));
    g!.fillStyle = halo;
    g!.fillRect(cx - hw * 1.6, cy - hh, hw * 3.2, hh * 3.4);

    // short light-trail behind the hull (fades from the rim color to nothing)
    const tx = cx - dir * hw * 2.1;
    const trail = g!.createLinearGradient(tx, cy, cx, cy);
    if (dir > 0) {
      trail.addColorStop(0, withAlpha(s.tint, 0));
      trail.addColorStop(1, withAlpha(s.tint, 0.22 * lum));
    } else {
      trail.addColorStop(0, withAlpha(s.tint, 0.22 * lum));
      trail.addColorStop(1, withAlpha(s.tint, 0));
    }
    g!.strokeStyle = trail;
    g!.lineWidth = 1.1;
    g!.beginPath();
    g!.moveTo(tx, cy);
    g!.lineTo(cx, cy);
    g!.stroke();

    // dark saucer hull: near-black fill, thin neon rim stroke
    g!.fillStyle = 'rgba(3, 5, 11, 0.95)';
    g!.beginPath();
    g!.ellipse(cx, cy, hw, hh, 0, 0, TAU);
    g!.fill();
    g!.strokeStyle = withAlpha(s.tint, Math.min(1, 0.6 * lum));
    g!.lineWidth = 1;
    g!.beginPath();
    g!.ellipse(cx, cy, hw, hh, 0, 0, TAU);
    g!.stroke();

    // low dome / fin riding the hull's top, same dark fill + faint rim
    const domeW = hw * 0.5;
    const domeH = hh * 1.3;
    g!.fillStyle = 'rgba(4, 6, 13, 0.95)';
    g!.beginPath();
    g!.ellipse(cx, cy - hh * 0.45, domeW, domeH, 0, Math.PI, TAU);
    g!.fill();
    g!.strokeStyle = withAlpha(s.tint, Math.min(1, 0.45 * lum));
    g!.lineWidth = 0.8;
    g!.beginPath();
    g!.ellipse(cx, cy - hh * 0.45, domeW, domeH, 0, Math.PI, TAU);
    g!.stroke();

    // three underglow running lights blinking in sequence along the belly
    for (let i = 0; i < 3; i++) {
      const lx = cx + (i - 1) * hw * 0.55;
      const ly = cy + hh * 0.7;
      // each light leads the next by a third of the cycle -> a running blink
      const blink = 0.5 + 0.5 * Math.sin(t * 5 + s.blinkPhase + i * (TAU / 3));
      const a = Math.min(1, (0.2 + 0.7 * Math.max(0, blink)) * lum);
      g!.fillStyle = withAlpha(s.tint, a);
      g!.beginPath();
      g!.arc(lx, ly, 1.2, 0, TAU);
      g!.fill();
    }

    // optional brief scan beam: thin, angled down, very low alpha, ~1.5 s
    if (s.beamAt >= 0 && t >= s.beamAt && t < s.beamAt + 1.5) {
      const bk = (t - s.beamAt) / 1.5; // 0..1 over the beam's life
      const env = Math.sin(bk * Math.PI); // fade in then out
      const ba = 0.1 * env; // capped at <= 0.10
      const beamLen = horizonY * 0.5;
      const ang = Math.PI / 2 - dir * 0.32; // angled down, leaning forward
      const ex = cx + Math.cos(ang) * beamLen;
      const ey = cy + Math.sin(ang) * beamLen;
      const beam = g!.createLinearGradient(cx, cy, ex, ey);
      beam.addColorStop(0, withAlpha(s.tint, ba));
      beam.addColorStop(1, withAlpha(s.tint, 0));
      g!.strokeStyle = beam;
      g!.lineWidth = 1.4;
      g!.beginPath();
      g!.moveTo(cx, cy + hh * 0.6);
      g!.lineTo(ex, ey);
      g!.stroke();
    }
  }

  function drawAlienShips(dt: number): void {
    if (reducedMotion) return; // ships never spawn under reduced motion

    // rare scheduler (lightning model): fire a flyover, reschedule on completion
    if (t >= nextAlienAt && ships.length === 0) {
      spawnAlienFlyover();
    }

    if (ships.length === 0) return;

    let allCleared = true;
    g!.save();
    g!.lineJoin = 'round';
    g!.lineCap = 'round';
    for (const s of ships) {
      s.x += s.vx * dt;
      const dir = Math.sign(s.vx) || 1;
      // off the far edge once the whole hull has cleared the margin
      if (dir > 0 ? s.x - s.hw > w + ALIEN_MARGIN : s.x + s.hw < -ALIEN_MARGIN) {
        s.active = false;
        continue;
      }
      allCleared = false;
      const cy = s.y + Math.sin(t * 0.5 + s.bobPhase) * 2.5; // slow +-2.5 px bob
      drawShip(s, s.x, cy);
    }
    g!.restore();

    // crossing done: clear the array and schedule the next rare window
    if (allCleared) {
      ships.length = 0;
      // catchable but still special: ULTRA ~1.5-3.7 min, NORMAL ~2.5-6 min
      nextAlienAt = t + (ultraCity ? rand(90, 220) : rand(150, 360));
    }
  }

  // ------------------------------------------------------------ market rockets

  const ROCKET_OUTRO = 1.15; // seconds of lunar-arrival glow

  // fireworks: skyline celebration that scales with how green the center asset is
  const FW_MAX_SHELLS = 6;
  const FW_MAX_SPARKS = 320;
  const FW_GRAVITY = 60; // px/s^2, pulls shells and sparks back down
  const FW_DRAG = 0.86; // per-second velocity retention, applied as pow(FW_DRAG, dt)
  const FW_SHELL_ASCENT = [0.55, 0.95]; // seconds of rise before the burst
  const FW_SPARK_LIFE = [0.9, 1.7]; // seconds a spark lives

  /** Quadratic bezier component: start a, control c, end b, progress u in [0,1]. */
  function bez(a: number, c: number, b: number, u: number): number {
    const v = 1 - u;
    return v * v * a + 2 * v * u * c + u * u * b;
  }

  function spawnRocket(): void {
    if (rockets.length >= 2) return;
    const mx = w * 0.76;
    const my = horizonY * 0.2;
    const sx = w * rand(0.1, 0.58); // launch from the city, left of the moon
    const sy = horizonY * rand(0.52, 0.8); // a rooftop
    rockets.push({
      sx,
      sy,
      // control point: nearly straight up off the pad, bending toward the moon late
      cx: sx + (mx - sx) * 0.18,
      cy: Math.max(6, my - h * 0.2),
      born: t,
      dur: rand(6.5, 9.5),
      mode: 'moon',
      endedAt: -1
    });
  }

  // dev-only QA hook: lets dev:web force a rocket without waiting on market data
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__ncitySpawn = () => spawnRocket();
    (window as unknown as Record<string, unknown>).__ncityFireworks = (change?: number) => {
      if (typeof change === 'number') centerChange = change;
      else if (centerChange <= 0.1) centerChange = 8;
      launchVolley();
    };
    (window as unknown as Record<string, unknown>).__ncityBolt = (change?: number) => {
      if (typeof change === 'number') centerChange = change;
      spawnBolt();
    };
    (window as unknown as Record<string, unknown>).__ncityAlien = (n?: number) => spawnAlienFlyover(n);
    (window as unknown as Record<string, unknown>).__ncityResize = () => resize();
    (window as unknown as Record<string, unknown>).__ncityDebug = () => ({
      t,
      running,
      reducedMotion,
      w,
      h,
      horizonY,
      rockets: rockets.map((r) => ({ ...r })),
      fwShells: fwShells.length,
      fwSparks: fwSparks.length,
      nextVolleyAt
    });
  }

  function drawRockets(dt: number): void {
    void dt;
    if (reducedMotion) return;

    // spawn: one guaranteed intro moon rocket early in the session, then pump
    // cadence. Pumps answer often ("to the moon").
    if (!introDone && t >= introAt) {
      spawnRocket();
      introDone = true;
    }
    if (pumpActive && t >= nextMoonAt) {
      spawnRocket();
      nextMoonAt = t + rand(35, 75);
    }

    if (rockets.length === 0) return;
    const mx = w * 0.76;
    const my = horizonY * 0.2;
    rockets = rockets.filter((r) => r.endedAt < 0 || t - r.endedAt < ROCKET_OUTRO);

    for (const r of rockets) {
      const uRaw = Math.min(1, (t - r.born) / r.dur);
      const u = uRaw * uRaw * (3 - 2 * uRaw); // smoothstep: slow lift, gentle cruise
      const p = u;
      if (r.endedAt < 0 && u >= 1) r.endedAt = t;

      const x = bez(r.sx, r.cx, mx, p);
      const y = bez(r.sy, r.cy, my, p);

      // ---- outro: touchdown glow on the moon ---------------------------------
      if (r.endedAt >= 0) {
        const k = Math.min(1, (t - r.endedAt) / ROCKET_OUTRO); // 0..1
        g!.save();
        g!.globalCompositeOperation = 'lighter';
        // made it: a brief gold halo + expanding ring on the moon
        const glow = g!.createRadialGradient(mx, my, 0, mx, my, 20);
        glow.addColorStop(0, `rgba(255, 226, 140, ${0.5 * (1 - k)})`);
        glow.addColorStop(1, 'rgba(255, 226, 140, 0)');
        g!.fillStyle = glow;
        g!.beginPath();
        g!.arc(mx, my, 20, 0, TAU);
        g!.fill();
        g!.strokeStyle = `rgba(255, 226, 140, ${0.6 * (1 - k)})`;
        g!.lineWidth = 1.1;
        g!.beginPath();
        g!.arc(mx, my, 3 + k * 14, 0, TAU);
        g!.stroke();
        g!.restore();
        continue;
      }

      // ---- exhaust trail: the last stretch of flown path, fading out ---------
      g!.save();
      g!.globalCompositeOperation = 'lighter';
      const steps = 8;
      const pTail = Math.max(0, p - 0.2);
      let px = bez(r.sx, r.cx, mx, pTail);
      let py = bez(r.sy, r.cy, my, pTail);
      for (let i = 1; i <= steps; i++) {
        const q = pTail + ((p - pTail) * i) / steps;
        const qx = bez(r.sx, r.cx, mx, q);
        const qy = bez(r.sy, r.cy, my, q);
        const fade = i / steps; // brighter near the ship
        g!.strokeStyle = `rgba(160, 215, 255, ${0.05 + 0.2 * fade})`;
        g!.lineWidth = 0.6 + fade * 1.1;
        g!.beginPath();
        g!.moveTo(px, py);
        g!.lineTo(qx, qy);
        g!.stroke();
        px = qx;
        py = qy;
      }

      // ---- the ship (shrinks with distance) -----------------------------------
      // heading from the bezier derivative; local +y is "behind" the rocket
      const dx = 2 * (1 - p) * (r.cx - r.sx) + 2 * p * (mx - r.cx);
      const dy = 2 * (1 - p) * (r.cy - r.sy) + 2 * p * (my - r.cy);
      const s = 1 - 0.45 * p;
      g!.translate(x, y);
      g!.rotate(Math.atan2(dy, dx) + Math.PI / 2);
      g!.scale(s, s);
      // flame: flickering two-tone plume
      const flick = 0.75 + 0.5 * (0.5 + 0.5 * Math.sin(t * 23 + r.born * 7));
      g!.fillStyle = 'rgba(255, 170, 60, 0.85)';
      g!.beginPath();
      g!.moveTo(-1.7, 5);
      g!.lineTo(0, 5 + 8 * flick);
      g!.lineTo(1.7, 5);
      g!.closePath();
      g!.fill();
      g!.fillStyle = 'rgba(255, 245, 215, 0.9)';
      g!.beginPath();
      g!.moveTo(-0.8, 5);
      g!.lineTo(0, 5 + 4.5 * flick);
      g!.lineTo(0.8, 5);
      g!.closePath();
      g!.fill();
      // body + nose + fins + porthole
      g!.fillStyle = 'rgba(215, 226, 243, 0.95)';
      g!.fillRect(-2, -5, 4, 10);
      g!.fillStyle = withAlpha(accent2, 0.95);
      g!.beginPath();
      g!.moveTo(-2, -5);
      g!.lineTo(0, -10);
      g!.lineTo(2, -5);
      g!.closePath();
      g!.fill();
      g!.beginPath(); // fins
      g!.moveTo(-2, 5);
      g!.lineTo(-4, 7);
      g!.lineTo(-2, 2);
      g!.moveTo(2, 5);
      g!.lineTo(4, 7);
      g!.lineTo(2, 2);
      g!.closePath();
      g!.fill();
      g!.fillStyle = withAlpha(accent, 0.95);
      g!.beginPath();
      g!.arc(0, -1.5, 1.1, 0, TAU);
      g!.fill();
      g!.restore();
    }
  }

  // ------------------------------------------------------------ fireworks
  // Independent of the rockets: the greener the featured asset is, the bigger and
  // more frequent the volleys. Driven entirely by the existing centerChange var.

  /** Celebration intensity 0..1: idle below +0.1%, full at +15%, then capped. */
  function fwLevel(): number {
    if (centerChange <= 0.1) return 0;
    return Math.min(1, (centerChange - 0.1) / 14.9);
  }

  /** Stand down when red/flat; arm a first volley on the rising edge into green. */
  function maybeArmVolley(): void {
    const L = fwLevel();
    if (L <= 0) {
      nextVolleyAt = Infinity;
      return;
    }
    if (nextVolleyAt === Infinity && L > 0) {
      nextVolleyAt = t + rand(0.3, 1.2);
    }
  }

  /** Fire a clutch of shells off the skyline, then schedule the next volley. */
  function launchVolley(): void {
    const L = fwLevel();
    const shells = Math.min(1 + Math.round(L * 2), FW_MAX_SHELLS - fwShells.length);
    for (let i = 0; i < shells; i++) {
      const sx = w * rand(0.08, 0.92);
      const sy = horizonY * rand(0.55, 0.82);
      const targetY = horizonY * (0.5 - 0.32 * L) * rand(0.9, 1.1);
      const fuse = rand(FW_SHELL_ASCENT[0], FW_SHELL_ASCENT[1]);
      const rise = targetY - sy;
      // vy chosen so the shell coasts to targetY exactly when the fuse burns out
      const vy = rise / fuse - 0.5 * FW_GRAVITY * fuse;
      const vx = rand(-12, 12);
      const r = Math.random();
      const hue: FwShell['hue'] =
        r < 0.34 ? 'accent' : r < 0.55 ? 'accent2' : r < 0.74 ? 'amber' : r < 0.92 ? 'gold' : 'white';
      fwShells.push({ x: sx, y: sy, vx, vy, born: t, fuse, hue, power: L });
    }
    nextVolleyAt = t + (4.5 - 3.4 * L) * rand(0.85, 1.15);
  }

  function fwColor(hue: FwShell['hue']): string {
    return hue === 'accent'
      ? accent
      : hue === 'accent2'
        ? accent2
        : hue === 'amber'
          ? amber
          : hue === 'gold'
            ? '#ffd76b'
            : '#eef7ff';
  }

  /** Detonate a shell into a ring of sparks (respecting the global spark cap). */
  function burst(shell: FwShell): void {
    const L = shell.power;
    const room = FW_MAX_SPARKS - fwSparks.length;
    if (room <= 0) return;
    const count = Math.min(Math.round(26 + 44 * L), room);
    const base = fwColor(shell.hue);
    for (let i = 0; i < count; i++) {
      const speed = (70 + 80 * L) * rand(0.6, 1.05);
      const angle = (i / count) * TAU + rand(-0.08, 0.08);
      const color = Math.random() < 0.12 ? '#fff7e6' : base;
      const life = rand(FW_SPARK_LIFE[0], FW_SPARK_LIFE[1]) * (0.5 + 0.5 * L) * rand(0.7, 1);
      fwSparks.push({
        x: shell.x,
        y: shell.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        born: t,
        life,
        color,
        size: rand(1, 2.4),
        twinkle: rand(0, TAU)
      });
    }
  }

  function drawFireworks(dt: number): void {
    if (reducedMotion) return;

    maybeArmVolley();
    if (nextVolleyAt !== Infinity && t >= nextVolleyAt) launchVolley();

    // integrate shells: gravity-only ascent; detonate when the fuse burns out
    if (fwShells.length > 0) {
      const survivors: FwShell[] = [];
      for (const s of fwShells) {
        s.vy += FW_GRAVITY * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (t - s.born >= s.fuse) burst(s);
        else survivors.push(s);
      }
      fwShells = survivors;
    }

    // integrate sparks: gravity + air drag; drop them at end of life
    if (fwSparks.length > 0) {
      const retain = Math.pow(FW_DRAG, dt);
      const survivors: FwSpark[] = [];
      for (const p of fwSparks) {
        p.vy += FW_GRAVITY * dt;
        p.vx *= retain;
        p.vy *= retain;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (t - p.born < p.life) survivors.push(p);
      }
      fwSparks = survivors;
    }

    if (fwShells.length === 0 && fwSparks.length === 0) return;

    g!.save();
    g!.globalCompositeOperation = 'lighter';

    // rising shells: a short hot trail plus a white-hot head
    for (const s of fwShells) {
      const flick = 0.7 + 0.3 * Math.sin(t * 30 + s.born * 11);
      const c = fwColor(s.hue);
      g!.strokeStyle = withAlpha(c, 0.25 * flick);
      g!.lineWidth = 1;
      g!.beginPath();
      g!.moveTo(s.x, s.y);
      g!.lineTo(s.x - s.vx * 0.03, s.y - s.vy * 0.03);
      g!.stroke();
      g!.fillStyle = withAlpha('#fff7e6', 0.9 * flick);
      g!.fillRect(s.x - 0.8, s.y - 0.8, 1.6, 1.6);
    }

    // burst sparks: fading, twinkling embers
    for (const p of fwSparks) {
      const age = (t - p.born) / p.life; // 0..1
      const fade = (1 - age) * (1 - age);
      const tw = 0.75 + 0.25 * Math.sin(t * 18 + p.twinkle);
      const alpha = fade * tw;
      if (alpha <= 0.02) continue;
      g!.fillStyle = withAlpha(p.color, alpha);
      g!.fillRect(p.x, p.y, p.size, p.size);
    }

    g!.restore();
  }

  function drawLayerExtras(layer: SkylineLayer): void {
    // flickering micro-windows (matched to each tower's exact obsidian facade)
    for (const lw of layer.liveWindows) {
      const cycle = Math.sin((t + lw.phase) * (TAU / lw.period));
      lw.on = cycle > -0.2;
      if (!lw.on) {
        g!.fillStyle = lw.bg;
        g!.fillRect(lw.x - 0.4, lw.y - 0.4, lw.w + 0.8, lw.h + 0.8);
      } else {
        const a = 0.36 + 0.24 * cycle;
        g!.fillStyle = lw.warm ? `rgba(255, 206, 118, ${a.toFixed(2)})` : `rgba(136, 236, 255, ${a.toFixed(2)})`;
        g!.fillRect(lw.x, lw.y, lw.w, lw.h);
      }
    }

    // distant industrial rooftop gas flare stacks (warm flickering flame + amber haze)
    const bass = reducedMotion ? 0 : reactiveBass();
    if (layer.flares.length > 0) {
      g!.save();
      g!.globalCompositeOperation = 'lighter';
      for (const fl of layer.flares) {
        const flick = 0.72 + 0.28 * Math.sin(t * 11 + fl.phase) * Math.cos(t * 4.3 + fl.phase * 1.7);
        const r = (14 + bass * 8) * fl.size * flick;
        const glow = g!.createRadialGradient(fl.x, fl.y - 2, 0, fl.x, fl.y - 2, r);
        glow.addColorStop(0, `rgba(255, 196, 95, ${(0.55 * flick).toFixed(2)})`);
        glow.addColorStop(0.35, `rgba(255, 102, 42, ${(0.24 * flick).toFixed(2)})`);
        glow.addColorStop(1, 'rgba(255, 80, 30, 0)');
        g!.fillStyle = glow;
        g!.fillRect(fl.x - r, fl.y - r - 2, r * 2, r * 2);

        // flickering flame plume tongue drifting slightly right with the wind
        const flameH = (4.5 + 2.5 * flick) * fl.size;
        g!.fillStyle = `rgba(255, 224, 145, ${(0.88 * flick).toFixed(2)})`;
        g!.beginPath();
        g!.moveTo(fl.x - 1.3 * fl.size, fl.y);
        g!.lineTo(fl.x + 1.8 * fl.size * flick, fl.y - flameH);
        g!.lineTo(fl.x + 1.3 * fl.size, fl.y);
        g!.closePath();
        g!.fill();
      }
      g!.restore();
    }

    // layered cyberpunk neon signage: wall spill halo + dark frame + stacked glyph bars
    for (const sign of layer.signs) {
      const breathe = 0.65 + 0.22 * Math.sin(t * 1.7 + sign.phase) + bass * 0.3;
      let a = breathe;
      if (sign.buzzy) {
        const buzz = Math.sin(t * 13 + sign.phase) * Math.sin(t * 0.47 + sign.phase * 2);
        if (buzz > 0.93) a *= 0.16; // hard dropout
      }
      const c = signColor(sign.color);
      const clampedA = Math.min(1, a);

      g!.save();
      // Soft radial neon light spill washing across the adjacent dark tower wall
      g!.globalCompositeOperation = 'lighter';
      const spillR = Math.max(sign.w, sign.h) * 0.85 + 8 + bass * 6;
      const sx = sign.x + sign.w * 0.5;
      const sy = sign.y + sign.h * 0.5;
      const spill = g!.createRadialGradient(sx, sy, 1, sx, sy, spillR);
      spill.addColorStop(0, withAlpha(c, clampedA * 0.22));
      spill.addColorStop(1, withAlpha(c, 0));
      g!.fillStyle = spill;
      g!.fillRect(sx - spillR, sy - spillR, spillR * 2, spillR * 2);

      // Dark signboard housing with thin glowing neon trim
      g!.globalCompositeOperation = 'source-over';
      g!.fillStyle = 'rgba(4, 3, 10, 0.88)';
      g!.fillRect(sign.x - 0.8, sign.y - 0.8, sign.w + 1.6, sign.h + 1.6);
      g!.strokeStyle = withAlpha(c, clampedA * 0.68);
      g!.lineWidth = 0.8;
      g!.strokeRect(sign.x - 0.5, sign.y - 0.5, sign.w + 1, sign.h + 1);

      // Crisp inner stacked neon glyph strokes
      g!.globalCompositeOperation = 'lighter';
      g!.shadowColor = withAlpha(c, clampedA);
      g!.shadowBlur = 6 + bass * 6;
      g!.fillStyle = withAlpha(c, clampedA);
      const n = Math.max(1, sign.glyphs.length);
      if (sign.vertical) {
        const cellH = (sign.h - 2) / n;
        for (let i = 0; i < n; i++) {
          const gw = Math.max(1.8, (sign.w - 1.6) * sign.glyphs[i]);
          const gx = sign.x + (sign.w - gw) * 0.5;
          const gy = sign.y + 1 + i * cellH;
          g!.fillRect(gx, gy, gw, Math.max(1.3, cellH - 1.8));
        }
      } else {
        const cellW = (sign.w - 2) / n;
        for (let i = 0; i < n; i++) {
          const gh = Math.max(1.8, (sign.h - 1.6) * sign.glyphs[i]);
          const gy = sign.y + (sign.h - gh) * 0.5;
          const gx = sign.x + 1 + i * cellW;
          g!.fillRect(gx, gy, Math.max(1.3, cellW - 1.6), gh);
        }
      }
      g!.restore();
    }

    // rooftop aviation beacons (slow crimson pulse, scaled by depth)
    for (const b of layer.beacons) {
      const a = 0.25 + 0.68 * (0.5 + 0.5 * Math.sin(t * 1.4 + b.phase));
      g!.save();
      g!.shadowColor = `rgba(255, 65, 90, ${a.toFixed(2)})`;
      g!.shadowBlur = b.r * 4.5;
      g!.fillStyle = `rgba(255, 80, 102, ${a.toFixed(2)})`;
      g!.beginPath();
      g!.arc(b.x, b.y, b.r, 0, TAU);
      g!.fill();
      g!.restore();
    }
  }

  /** Elevated aerial spinner traffic streams gliding through the tower canyons. */
  function drawTraffic(lane: 0 | 1, dt: number): void {
    if (traffic.length === 0) return;
    g!.save();
    g!.globalCompositeOperation = 'lighter';
    for (const car of traffic) {
      if (car.lane !== lane) continue;
      if (!reducedMotion) {
        car.x += car.vx * dt;
        if (car.vx > 0 && car.x > w + 24) car.x = -24;
        else if (car.vx < 0 && car.x < -24) car.x = w + 24;
      }
      const dir = car.vx >= 0 ? 1 : -1;
      const tailX = car.x - dir * car.len;
      const trail = g!.createLinearGradient(tailX, car.y, car.x, car.y);
      if (car.head) {
        trail.addColorStop(0, 'rgba(140, 232, 255, 0)');
        trail.addColorStop(1, `rgba(175, 240, 255, ${(car.alpha * 0.55).toFixed(2)})`);
      } else {
        trail.addColorStop(0, 'rgba(255, 62, 102, 0)');
        trail.addColorStop(1, `rgba(255, 76, 114, ${(car.alpha * 0.65).toFixed(2)})`);
      }
      g!.strokeStyle = trail;
      g!.lineWidth = lane === 0 ? 0.85 : 1.1;
      g!.beginPath();
      g!.moveTo(tailX, car.y);
      g!.lineTo(car.x, car.y);
      g!.stroke();

      g!.fillStyle = car.head
        ? `rgba(225, 248, 255, ${car.alpha.toFixed(2)})`
        : `rgba(255, 96, 128, ${car.alpha.toFixed(2)})`;
      const dot = lane === 0 ? 1.1 : 1.5;
      g!.fillRect(car.x - dot * 0.5, car.y - dot * 0.5, dot, dot);
    }
    g!.restore();
  }

  /** ULTRA street: the scrolling neon perspective grid. */
  function drawGridStreet(): void {
    const streetH = h - horizonY;
    const floor = g!.createLinearGradient(0, horizonY, 0, h);
    floor.addColorStop(0, '#170230');
    floor.addColorStop(1, '#05010d');
    g!.fillStyle = floor;
    g!.fillRect(0, horizonY, w, streetH);

    const bass = reactiveBass();
    g!.save();
    g!.globalCompositeOperation = 'lighter';

    // Grounded neon reflection pools where foreground megatowers & signs meet the grid
    const near = layers[2];
    if (near) {
      for (const s of near.signs) {
        const cx = s.x + s.w * 0.5;
        const rw = Math.max(18, s.w * 3.2);
        const grad = g!.createRadialGradient(cx, horizonY, 0, cx, horizonY, rw);
        grad.addColorStop(0, withAlpha(signColor(s.color), 0.16 + bass * 0.08));
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        g!.fillStyle = grad;
        g!.fillRect(cx - rw, horizonY, rw * 2, Math.min(streetH, rw * 0.7));
      }
    }
    // Subtle warm golden-magenta reflection under the central ziggurat boulevard
    const zigGlow = g!.createRadialGradient(w * 0.49, horizonY, 0, w * 0.49, horizonY, w * 0.22);
    zigGlow.addColorStop(0, `rgba(255, 165, 110, ${(0.12 + bass * 0.08).toFixed(3)})`);
    zigGlow.addColorStop(1, 'rgba(255, 165, 110, 0)');
    g!.fillStyle = zigGlow;
    g!.fillRect(w * 0.27, horizonY, w * 0.44, streetH);

    // hot horizon edge (pulses with Jukebox bass)
    g!.shadowColor = 'rgba(255, 61, 240, 0.9)';
    g!.shadowBlur = 8 + bass * 10;
    g!.fillStyle = `rgba(255, 61, 240, ${(0.55 + bass * 0.35).toFixed(2)})`;
    g!.fillRect(0, horizonY, w, 1.4 + bass * 1.2);
    g!.shadowBlur = 0;

    g!.strokeStyle = `rgba(255, 61, 240, ${(0.55 + bass * 0.3).toFixed(2)})`;
    g!.lineWidth = 1;
    // horizontal lines accelerate toward the viewer (perspective scroll)
    const phase = (t * 0.45) % 1;
    for (let j = 0; j < 9; j++) {
      const u = (j + phase) / 9;
      const y = horizonY + streetH * u * u;
      g!.globalAlpha = 0.15 + u * 0.4;
      g!.beginPath();
      g!.moveTo(0, y);
      g!.lineTo(w, y);
      g!.stroke();
    }
    // verticals converge on the vanishing point at the horizon center
    const vpx = w * 0.5;
    for (let i = 0; i <= 14; i++) {
      const xb = (i / 14) * w * 1.6 - w * 0.3; // bottom x, spread past the edges
      g!.globalAlpha = 0.12 + 0.25 * Math.min(1, Math.abs(xb - vpx) / w);
      g!.beginPath();
      g!.moveTo(vpx + (xb - vpx) * 0.04, horizonY);
      g!.lineTo(xb, h);
      g!.stroke();
    }
    g!.globalAlpha = 1;
    g!.restore();
  }

  function drawStreet(): void {
    if (ultraCity) {
      drawGridStreet();
      return;
    }
    // wet asphalt
    const street = g!.createLinearGradient(0, horizonY, 0, h);
    street.addColorStop(0, '#0b101f');
    street.addColorStop(1, '#04060c');
    g!.fillStyle = street;
    g!.fillRect(0, horizonY, w, h - horizonY);
    // a thin bright kerb line right at the horizon
    g!.fillStyle = withAlpha(accent, 0.22);
    g!.fillRect(0, horizonY, w, 1);

    // neon smears: every reflector + sign mirrors as a wobbling vertical streak
    g!.save();
    g!.globalCompositeOperation = 'lighter';
    const sources: Array<{ x: number; w: number; c: string; a: number }> = [];
    const near = layers[2];
    if (near) {
      for (const r of near.reflectors) sources.push({ x: r.x, w: r.w, c: signColor(r.color), a: 0.05 });
      for (const s of near.signs) {
        sources.push({ x: s.x + s.w / 2, w: Math.max(6, s.w * 1.4), c: signColor(s.color), a: 0.1 });
      }
    }
    sources.push({ x: w * 0.76, w: 26, c: '#cdd9f5', a: 0.07 }); // the moon
    // each smear is a radial glow squashed to the strip: soft edges on every side,
    // so reflections read as wet-street light pools (no hard-edged color slabs).
    const streetH = h - horizonY;
    for (const src of sources) {
      const wob = Math.sin(t * 1.1 + src.x) * 1.5;
      g!.save();
      g!.translate(src.x + wob, horizonY);
      g!.scale(Math.max(0.1, src.w / 2 / 40), Math.max(0.1, streetH / 40));
      const grad = g!.createRadialGradient(0, 0, 0, 0, 0, 40);
      grad.addColorStop(0, withAlpha(src.c, src.a * 2));
      grad.addColorStop(0.55, withAlpha(src.c, src.a * 0.9));
      grad.addColorStop(1, withAlpha(src.c, 0));
      g!.fillStyle = grad;
      g!.fillRect(-40, 0, 80, 40);
      g!.restore();
    }
    g!.restore();

    // rain ripples on the street
    const now = t;
    ripples = ripples.filter((r) => now - r.born < 0.5);
    g!.strokeStyle = 'rgba(160, 200, 240, 0.22)';
    g!.lineWidth = 0.8;
    for (const r of ripples) {
      const age = (now - r.born) / 0.5; // 0..1
      const ry = horizonY + (h - horizonY) * 0.45;
      g!.globalAlpha = 1 - age;
      g!.beginPath();
      g!.ellipse(r.x, ry, 1 + age * 7, (1 + age * 7) * 0.32, 0, 0, TAU);
      g!.stroke();
    }
    g!.globalAlpha = 1;
  }

  function drawRain(dt: number): void {
    const gust = Math.sin(t * 0.13) * 0.5 + Math.sin(t * 0.041) * 0.3; // wandering wind
    const alphas = [0.1, 0.17, 0.3];
    for (let layerIdx = 0; layerIdx < 3; layerIdx++) {
      g!.strokeStyle = `rgba(140, 190, 230, ${alphas[layerIdx]})`;
      g!.lineWidth = layerIdx === 2 ? 1.2 : 1;
      g!.beginPath();
      for (const d of drops) {
        if (d.layer !== layerIdx) continue;
        const wind = d.sp * (0.1 + gust * 0.14) * dt;
        d.y += d.sp * dt;
        d.x += wind;
        if (d.y > h) {
          if (d.layer === 2 && ripples.length < 14 && Math.random() < 0.3) {
            ripples.push({ x: d.x, born: t });
          }
          d.y = -d.len;
          d.x = Math.random() * (w * 1.2) - w * 0.1;
        }
        const tilt = 1.2 + gust * 2.2;
        g!.moveTo(d.x, d.y);
        g!.lineTo(d.x - tilt, d.y - d.len);
      }
      g!.stroke();
    }
  }

  // -------------------------------------------------------------- lightning
  // No full-screen strobe: each event is an actual bolt (cloud-to-skyline strike
  // or chain lightning crawling across the cloud deck) in a neon color, with a
  // soft LOCAL sky glow around it. Calm markets keep it rare; the storm picks up
  // while the featured asset is red and rages during a 5%+ dump.

  /** Seconds until the next bolt, scaled by how red the featured asset is. */
  function lightningDelay(): number {
    if (centerChange <= -5) return rand(10, 26); // dump: the sky answers
    if (centerChange < 0) return rand(24, 60); // drifting down: occasional
    return rand(50, 110); // green/flat: rare mood flashes
  }

  /** Midpoint-displacement jagged path between two points. */
  function jaggedPath(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    rough: number
  ): Array<{ x: number; y: number }> {
    let pts = [
      { x: x0, y: y0 },
      { x: x1, y: y1 }
    ];
    for (let level = 0; level < 5; level++) {
      const next: Array<{ x: number; y: number }> = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        next.push(
          {
            x: (a.x + b.x) / 2 + (Math.random() - 0.5) * segLen * rough,
            y: (a.y + b.y) / 2 + (Math.random() - 0.5) * segLen * rough
          },
          b
        );
      }
      pts = next;
    }
    return pts;
  }

  function spawnBolt(): void {
    const dumping = centerChange <= -5;
    // neon storm palette: ice blue / teal / violet / magenta; dumps skew hot
    const palette = dumping
      ? ['#ff3df0', '#b86bff', '#ff5d7a', '#9fd8ff']
      : ['#9fd8ff', '#7dffea', '#b86bff', '#ff3df0'];
    const color = palette[Math.floor(Math.random() * palette.length)];

    if (Math.random() < 0.42) {
      // chain lightning crawling sideways through the cloud deck
      const y0 = horizonY * rand(0.06, 0.2);
      const x0 = w * rand(0.05, 0.55);
      const x1 = x0 + w * rand(0.22, 0.42);
      const main = jaggedPath(x0, y0, x1, y0 + horizonY * rand(-0.05, 0.06), 0.34);
      const branches: Array<Array<{ x: number; y: number }>> = [];
      const twigs = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < twigs; i++) {
        const at = main[Math.floor(rand(0.15, 0.85) * main.length)];
        branches.push(
          jaggedPath(
            at.x,
            at.y,
            at.x + w * rand(-0.05, 0.05),
            at.y + horizonY * rand(0.05, 0.14),
            0.4
          )
        );
      }
      bolts.push({
        main,
        branches,
        color,
        born: t,
        dur: rand(0.5, 0.8),
        kind: 'crawler',
        cx: (x0 + x1) / 2,
        cy: y0
      });
      return;
    }

    // a strike: cloud level down toward the skyline (it dies behind the towers)
    const x0 = w * rand(0.12, 0.88);
    const y0 = horizonY * rand(0.02, 0.1);
    const x1 = x0 + w * rand(-0.08, 0.08);
    const y1 = horizonY * rand(0.45, 0.72);
    const main = jaggedPath(x0, y0, x1, y1, 0.2);
    const branches: Array<Array<{ x: number; y: number }>> = [];
    const forks = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < forks; i++) {
      const at = main[Math.floor(rand(0.25, 0.65) * main.length)];
      branches.push(
        jaggedPath(
          at.x,
          at.y,
          at.x + w * rand(-0.09, 0.09),
          at.y + (y1 - at.y) * rand(0.35, 0.7),
          0.3
        )
      );
    }
    bolts.push({
      main,
      branches,
      color,
      born: t,
      dur: rand(0.3, 0.5),
      kind: 'strike',
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2
    });
  }

  function strokeBoltPath(pts: Array<{ x: number; y: number }>, width: number, style: string): void {
    if (pts.length < 2) return;
    g!.strokeStyle = style;
    g!.lineWidth = width;
    g!.beginPath();
    g!.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g!.lineTo(pts[i].x, pts[i].y);
    g!.stroke();
  }

  function drawLightning(): void {
    if (reducedMotion) return;
    if (t >= nextLightningAt) {
      spawnBolt();
      nextLightningAt = t + lightningDelay();
    }
    if (bolts.length === 0) return;

    g!.save();
    g!.globalCompositeOperation = 'lighter';
    g!.lineJoin = 'round';
    g!.lineCap = 'round';
    for (const b of bolts) {
      const k = (t - b.born) / b.dur; // 0..1 life
      if (k >= 1) continue;
      // envelope: fast attack, decaying flicker (re-strike shimmer, no strobe)
      const attack = k < 0.08 ? k / 0.08 : 1;
      const flick = 0.65 + 0.35 * Math.sin((t - b.born) * 52 + b.cx);
      const a = (1 - k) * attack * flick;

      // soft local illumination around the bolt only (the subtle flash)
      const r = Math.max(w, horizonY) * 0.26;
      const lum = g!.createRadialGradient(b.cx, b.cy, 0, b.cx, b.cy, r);
      lum.addColorStop(0, withAlpha(b.color, 0.055 * a));
      lum.addColorStop(1, 'rgba(0,0,0,0)');
      g!.fillStyle = lum;
      g!.fillRect(b.cx - r, b.cy - r, r * 2, r * 2);

      // glow pass, then the hot core
      const coreW = b.kind === 'strike' ? 1.4 : 1.1;
      strokeBoltPath(b.main, coreW * 3.2, withAlpha(b.color, 0.28 * a));
      strokeBoltPath(b.main, coreW, withAlpha('#eef7ff', 0.8 * a));
      for (const br of b.branches) {
        strokeBoltPath(br, coreW * 2.2, withAlpha(b.color, 0.2 * a));
        strokeBoltPath(br, coreW * 0.7, withAlpha('#eef7ff', 0.55 * a));
      }
    }
    g!.restore();
    bolts = bolts.filter((b) => t - b.born < b.dur);
  }

  // ------------------------------------------------------------------- loop

  function drawDepthMist(yFrac: number, alpha: number): void {
    const y0 = horizonY * yFrac;
    const mist = g!.createLinearGradient(0, y0, 0, horizonY);
    if (ultraCity) {
      mist.addColorStop(0, 'rgba(54, 10, 82, 0)');
      mist.addColorStop(1, `rgba(104, 22, 102, ${alpha.toFixed(3)})`);
    } else {
      mist.addColorStop(0, 'rgba(10, 18, 42, 0)');
      mist.addColorStop(1, `rgba(18, 32, 66, ${alpha.toFixed(3)})`);
    }
    g!.fillStyle = mist;
    g!.fillRect(0, y0, w, horizonY - y0);
  }

  function frame(ts: number): void {
    if (!running) return;
    const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
    last = ts;
    t += dt;

    drawSky();
    // off-world ships ride the upper sky band; drawn here so every skyline layer
    // paints over them and the towers occlude their crossing (depth)
    drawAlienShips(dt);
    drawArcology();
    if (layers[0]) {
      g!.drawImage(layers[0].canvas, 0, 0, w, horizonY);
      drawLayerExtras(layers[0]);
    }
    drawDepthMist(0.54, 0.28);
    drawTraffic(0, dt);
    drawFog(0.72, 0.055, 5, 0);
    if (layers[1]) {
      g!.drawImage(layers[1].canvas, 0, 0, w, horizonY);
      drawLayerExtras(layers[1]);
    }
    drawDepthMist(0.66, 0.2);
    drawTraffic(1, dt);
    drawSpinners(dt);
    drawSearchlight();
    if (layers[2]) {
      g!.drawImage(layers[2].canvas, 0, 0, w, horizonY);
      drawLayerExtras(layers[2]);
    }
    drawRockets(dt);
    drawFireworks(dt);
    drawFog(0.93, 0.07, -3.4, w);
    drawStreet();
    drawRain(dt);
    drawLightning();

    raf = requestAnimationFrame(frame);
  }

  const start = (): void => {
    if (running || document.hidden) return;
    running = true;
    last = 0;
    raf = requestAnimationFrame(frame);
  };
  const stop = (): void => {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  };
  const onVis = (): void => {
    if (document.hidden) stop();
    else start();
  };
  document.addEventListener('visibilitychange', onVis);

  // debounce ResizeObserver rebuilds (~150 ms trailing) so dragging the window
  // edge does not re-prerender the three skylines on every frame
  const RESIZE_DEBOUNCE_MS = 150;
  let resizeTimer: number | null = null;
  const debouncedResize = (): void => {
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = null;
      resize();
    }, RESIZE_DEBOUNCE_MS);
  };

  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => debouncedResize());
    ro.observe(canvas);
  }

  // Interactive Night City: click sky to detonate neon fireworks; Shift+Click for lightning!
  const onCanvasClick = (e: MouseEvent): void => {
    if (reducedMotion) return;
    const rect = canvas.getBoundingClientRect();
    const cxClick = e.clientX - rect.left;
    const cyClick = e.clientY - rect.top;
    if (e.shiftKey) {
      spawnBolt();
      return;
    }
    const hues: Array<FwShell['hue']> = ['accent', 'accent2', 'amber', 'gold', 'white'];
    burst({
      x: cxClick,
      y: Math.min(horizonY * 0.72, cyClick),
      vx: 0,
      vy: 0,
      born: t,
      fuse: 0,
      hue: hues[Math.floor(Math.random() * hues.length)],
      power: 0.75
    });
  };
  canvas.addEventListener('click', onCanvasClick);

  resize(); // immediate first build at mount
  start();

  return () => {
    stop();
    canvas.removeEventListener('click', onCanvasClick);
    window.clearInterval(themeId);
    if (resizeTimer !== null) {
      window.clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    document.removeEventListener('visibilitychange', onVis);
    ro?.disconnect();
    for (const u of marketUnsubs) u();
    marketUnsubs.length = 0;
  };
}

// ------------------------------------------------------------------- mounting

export function mountNightCity(container: HTMLElement, ctx: AppContext): void {
  const canvas = el('canvas', { class: 'ncity__canvas', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const stage = el('div', { class: 'ncity__stage' }, canvas);

  const head = el(
    'div',
    { class: 'ncity__head' },
    el('span', { class: 'ncity__title', text: 'NIGHT CITY' }),
    el(
      'span',
      { class: 'ncity__feed' },
      el('span', { class: 'ncity__dot', 'aria-hidden': 'true' }),
      el('span', { text: 'SECTOR 7 // LIVE' })
    )
  );

  mount(container, el('div', { class: 'ncity' }, head, stage));

  const dispose = mountScene(canvas, ctx);
  const host = container as HTMLElement & { __ncityDispose?: () => void };
  host.__ncityDispose?.();
  host.__ncityDispose = dispose;
}
