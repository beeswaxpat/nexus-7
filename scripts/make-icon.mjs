// Packages the NEXUS-7 master icon (assets/icon-source.png) into all runtime and
// build icon artifacts with zero external dependencies (pure node:fs + node:zlib):
//   - build/icon.ico                 : multi-resolution Windows .ico
//                                      (256 PNG + 128/64/48/32/16 32-bit BGRA DIB)
//   - build/icon.png                 : 256x256 RGBA PNG (electron-builder fallback)
//   - assets/icon.png                : 256x256 RGBA PNG (BrowserWindow icon in dev + prod)
//   - src/renderer/public/favicon.png: 64x64 RGBA PNG (browser/Vite favicon)

import { deflateSync, inflateSync } from 'node:zlib';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const SOURCE_PNG = join(ROOT, 'assets', 'icon-source.png');
const OUT_DIR = join(ROOT, 'build');

const ICO_SIZES = [256, 128, 64, 48, 32, 16];
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ---- minimal 8-bit RGBA PNG decoder (supports all 5 PNG filter modes) --------

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgba(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('icon-source.png is not a valid PNG file');
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      const interlace = buf[dataStart + 12];
      if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || interlace !== 0) {
        throw new Error(`Unsupported PNG format (depth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`);
      }
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!width || !height || idatChunks.length === 0) {
    throw new Error('Malformed PNG: missing IHDR or IDAT');
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const recon = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const f = raw[srcRow + x];
      const a = x >= bpp ? recon[dstRow + x - bpp] : 0;
      const b = y > 0 ? recon[prevRow + x] : 0;
      const c = y > 0 && x >= bpp ? recon[prevRow + x - bpp] : 0;
      let val = f;
      if (filter === 1) val = (f + a) & 0xff;
      else if (filter === 2) val = (f + b) & 0xff;
      else if (filter === 3) val = (f + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (f + paethPredictor(a, b, c)) & 0xff;
      else if (filter !== 0) throw new Error(`Unsupported PNG filter ${filter}`);
      recon[dstRow + x] = val;
    }
  }

  if (bpp === 4) return { width, height, rgba: recon };

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, rgba };
}

// ---- premultiplied-alpha area-averaging downscaler ---------------------------

function resizeRgba(srcRgba, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) return Uint8Array.from(srcRgba);
  const dst = new Uint8Array(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let dy = 0; dy < dstH; dy++) {
    const sy0 = dy * scaleY;
    const sy1 = (dy + 1) * scaleY;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(srcH, Math.ceil(sy1));

    for (let dx = 0; dx < dstW; dx++) {
      const sx0 = dx * scaleX;
      const sx1 = (dx + 1) * scaleX;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(srcW, Math.ceil(sx1));

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let sumW = 0;

      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        const rowOff = sy * srcW * 4;
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          const w = wx * wy;
          if (w <= 0) continue;
          const idx = rowOff + sx * 4;
          const a = srcRgba[idx + 3] / 255;
          sumR += srcRgba[idx] * a * w;
          sumG += srcRgba[idx + 1] * a * w;
          sumB += srcRgba[idx + 2] * a * w;
          sumA += a * w;
          sumW += w;
        }
      }

      const outIdx = (dy * dstW + dx) * 4;
      const avgA = sumW > 0 ? sumA / sumW : 0;
      if (avgA > 1e-6 && sumA > 0) {
        dst[outIdx] = Math.min(255, Math.round(sumR / sumA));
        dst[outIdx + 1] = Math.min(255, Math.round(sumG / sumA));
        dst[outIdx + 2] = Math.min(255, Math.round(sumB / sumA));
        dst[outIdx + 3] = Math.min(255, Math.round(avgA * 255));
      }
    }
  }
  return dst;
}

// Mild unsharp pass for small taskbar sizes (<= 32px) so glow and "7" edges stay crisp.
function sharpenSmallRgba(rgba, size, amount = 0.25) {
  const out = Uint8Array.from(rgba);
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const idx = (y * size + x) * 4;
      if (rgba[idx + 3] < 200) continue;
      for (let c = 0; c < 3; c++) {
        const center = rgba[idx + c];
        const avg =
          (rgba[((y - 1) * size + x) * 4 + c] +
            rgba[((y + 1) * size + x) * 4 + c] +
            rgba[(y * size + (x - 1)) * 4 + c] +
            rgba[(y * size + (x + 1)) * 4 + c]) *
          0.25;
        const v = Math.round(center + (center - avg) * amount);
        out[idx + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
  return out;
}

// ---- PNG encoder (RGBA, 8-bit, no interlace) ---------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const srcBuf = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    srcBuf.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([PNG_SIG, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ---- Multi-size Windows ICO encoder (256 PNG + <=128 32-bit BGRA DIB) --------

function encodeDibEntry(size, rgba) {
  const xorSize = size * size * 4;
  const andStride = Math.ceil(size / 32) * 4;
  const andSize = andStride * size;
  const buf = Buffer.alloc(40 + xorSize + andSize);

  // BITMAPINFOHEADER
  buf.writeUInt32LE(40, 0); // biSize
  buf.writeInt32LE(size, 4); // biWidth
  buf.writeInt32LE(size * 2, 8); // biHeight (XOR + AND)
  buf.writeUInt16LE(1, 12); // biPlanes
  buf.writeUInt16LE(32, 14); // biBitCount
  buf.writeUInt32LE(0, 16); // biCompression = BI_RGB
  buf.writeUInt32LE(xorSize + andSize, 20); // biSizeImage

  // XOR bitmap: bottom-up BGRA straight alpha
  let xorOff = 40;
  for (let y = size - 1; y >= 0; y--) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      buf[xorOff] = rgba[i + 2]; // B
      buf[xorOff + 1] = rgba[i + 1]; // G
      buf[xorOff + 2] = rgba[i]; // R
      buf[xorOff + 3] = rgba[i + 3]; // A
      xorOff += 4;
    }
  }

  // AND mask: bottom-up 1bpp, 1 = fully transparent
  const andBase = 40 + xorSize;
  for (let y = size - 1; y >= 0; y--) {
    const rowOff = andBase + (size - 1 - y) * andStride;
    for (let x = 0; x < size; x++) {
      const a = rgba[(y * size + x) * 4 + 3];
      if (a === 0) {
        buf[rowOff + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return buf;
}

function encodeMultiIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(frames.length, 4);

  const dirEntries = [];
  let offset = 6 + frames.length * 16;
  for (const frame of frames) {
    const entry = Buffer.alloc(16);
    entry[0] = frame.size >= 256 ? 0 : frame.size;
    entry[1] = frame.size >= 256 ? 0 : frame.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(frame.payload.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += frame.payload.length;
  }
  return Buffer.concat([header, ...dirEntries, ...frames.map((f) => f.payload)]);
}

// ---- build all outputs from assets/icon-source.png ---------------------------

const master = decodePngRgba(readFileSync(SOURCE_PNG));
const bySize = new Map();
for (const size of ICO_SIZES) {
  let scaled = resizeRgba(master.rgba, master.width, master.height, size, size);
  if (size <= 32) scaled = sharpenSmallRgba(scaled, size, 0.22);
  bySize.set(size, scaled);
}

const png256 = encodePng(256, 256, bySize.get(256));
const png64 = encodePng(64, 64, bySize.get(64));

const icoFrames = ICO_SIZES.map((size) => ({
  size,
  payload: size >= 256 ? png256 : encodeDibEntry(size, bySize.get(size))
}));
const ico = encodeMultiIco(icoFrames);

mkdirSync(OUT_DIR, { recursive: true });
const pngPath = join(OUT_DIR, 'icon.png');
const icoPath = join(OUT_DIR, 'icon.ico');
const runtimePngPath = join(ROOT, 'assets', 'icon.png');
const faviconPath = join(ROOT, 'src', 'renderer', 'public', 'favicon.png');

writeFileSync(pngPath, png256);
writeFileSync(icoPath, ico);
writeFileSync(runtimePngPath, png256);
mkdirSync(dirname(faviconPath), { recursive: true });
writeFileSync(faviconPath, png64);

console.log(`source ${SOURCE_PNG} (${master.width}x${master.height})`);
console.log(`wrote ${pngPath} (${png256.length} bytes)`);
console.log(`wrote ${icoPath} (${ico.length} bytes, sizes: ${ICO_SIZES.join('/')})`);
console.log(`wrote ${runtimePngPath} (${png256.length} bytes)`);
console.log(`wrote ${faviconPath} (${png64.length} bytes)`);
