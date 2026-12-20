/**
 * THE APP ICONS, MADE FROM THE REAL LOGO RATHER THAN DRAWN BY HAND.
 *
 * Run from `apps/junk`:  node scripts/make-icons.mjs
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE PHOENIX IS RECOLOURED
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `public/bpb-phoenix-logo.png` is a BLACK bird with a thin orange outline on a
 * transparent background. That reads beautifully on the white website and is
 * invisible as an app icon: iOS does not support transparency in app icons at
 * all — it flattens alpha onto black — so a straight export would be a black
 * bird on a black square, with only the hairline outline surviving.
 *
 * So every opaque pixel becomes Black Phoenix orange and the background becomes
 * Black Phoenix black. The artwork's detail is carried by the TRANSPARENT gaps
 * between the feather shapes, not by the fill, so inverting the fill keeps every
 * line: the gaps become black lines across an orange bird. Both brand colours,
 * the real mark, and legible at 60px on a home screen.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A SCRIPT AND NOT THREE COMMITTED MYSTERY FILES
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Binary assets with no recipe are the ones nobody dares change. This way the
 * icons can be regenerated when the logo changes, and the decisions below —
 * which safe zone, which background, which colour — are written down next to
 * the code that applies them rather than lost in an image editor.
 *
 * It uses no image library because there is none installed and none is worth
 * adding for three files: PNG is zlib-compressed scanlines, and `node:zlib` is
 * built in. Only what this needs is implemented — 8-bit, non-interlaced, which
 * is what the source is.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { inflateSync, deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, '..');
const repoRoot = join(appRoot, '..', '..');

const ORANGE = [0xea, 0x58, 0x0c];   // #ea580c
const BLACK = [0x0a, 0x0a, 0x0a];    // #0a0a0a

/* ── PNG, only as much of it as this needs ───────────────────────────────── */

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  let at = 8;
  let header = null;
  const idat = [];

  while (at < buf.length) {
    const length = buf.readUInt32BE(at);
    const type = buf.toString('ascii', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    at += 12 + length;
  }

  if (!header) throw new Error('no IHDR');
  if (header.bitDepth !== 8 || header.interlace !== 0) {
    throw new Error(`only 8-bit non-interlaced PNG is handled (got depth ${header.bitDepth}, interlace ${header.interlace})`);
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[header.colorType];
  if (!channels) throw new Error(`colour type ${header.colorType} is not handled`);

  const raw = inflateSync(Buffer.concat(idat));
  const { width, height } = header;
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  const line = Buffer.alloc(stride);
  const previous = Buffer.alloc(stride);

  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    raw.copy(line, 0, pos, pos + stride);
    pos += stride;

    /* Un-filter in place. The five are defined by the PNG spec and each one
       refers to the pixel left, above, or both. */
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = previous[i];
      const c = i >= channels ? previous[i - channels] : 0;
      let value = line[i];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        value += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = value & 0xff;
    }
    line.copy(previous);

    for (let x = 0; x < width; x++) {
      const from = x * channels;
      const to = (y * width + x) * 4;
      if (channels === 4) {
        out[to] = line[from]; out[to + 1] = line[from + 1];
        out[to + 2] = line[from + 2]; out[to + 3] = line[from + 3];
      } else if (channels === 3) {
        out[to] = line[from]; out[to + 1] = line[from + 1];
        out[to + 2] = line[from + 2]; out[to + 3] = 255;
      } else if (channels === 2) {
        out[to] = out[to + 1] = out[to + 2] = line[from];
        out[to + 3] = line[from + 1];
      } else {
        out[to] = out[to + 1] = out[to + 2] = line[from];
        out[to + 3] = 255;
      }
    }
  }
  return { width, height, rgba: out };
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** `alpha: false` writes RGB with no alpha channel at all — Apple's rule. */
function encodePng({ width, height, rgba }, { alpha = true } = {}) {
  const channels = alpha ? 4 : 3;
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);

  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; /* filter None: these are small and clarity wins */
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = y * (stride + 1) + 1 + x * channels;
      raw[to] = rgba[from];
      raw[to + 1] = rgba[from + 1];
      raw[to + 2] = rgba[from + 2];
      if (alpha) raw[to + 3] = rgba[from + 3];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ── the three operations ────────────────────────────────────────────────── */

/**
 * Every opaque pixel becomes one colour, alpha untouched.
 *
 * Done BEFORE the resize so the downscale antialiases the final colour rather
 * than blending black and orange into a muddy edge.
 */
function paint({ width, height, rgba }, [r, g, b]) {
  const out = Buffer.from(rgba);
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] > 0) { out[i] = r; out[i + 1] = g; out[i + 2] = b; }
  }
  return { width, height, rgba: out };
}

/**
 * Box downscale, averaging in PREMULTIPLIED alpha.
 *
 * Averaging straight RGBA pulls the colour of fully transparent pixels into
 * every edge — here that is a dark halo round each feather, which at icon size
 * reads as a smudge. Premultiplying first is what makes the edges clean.
 */
function resize(image, size) {
  const { width, height, rgba } = image;
  const out = Buffer.alloc(size * size * 4);
  const scaleX = width / size;
  const scaleY = height / size;

  for (let y = 0; y < size; y++) {
    const y0 = Math.floor(y * scaleY), y1 = Math.max(y0 + 1, Math.floor((y + 1) * scaleY));
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor(x * scaleX), x1 = Math.max(x0 + 1, Math.floor((x + 1) * scaleX));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = y0; sy < y1 && sy < height; sy++) {
        for (let sx = x0; sx < x1 && sx < width; sx++) {
          const i = (sy * width + sx) * 4;
          const alpha = rgba[i + 3] / 255;
          r += rgba[i] * alpha; g += rgba[i + 1] * alpha; b += rgba[i + 2] * alpha;
          a += rgba[i + 3];
          n++;
        }
      }
      const to = (y * size + x) * 4;
      const meanAlpha = a / n;
      const un = meanAlpha > 0 ? 255 / meanAlpha : 0;
      out[to] = Math.min(255, Math.round((r / n) * un));
      out[to + 1] = Math.min(255, Math.round((g / n) * un));
      out[to + 2] = Math.min(255, Math.round((b / n) * un));
      out[to + 3] = Math.round(meanAlpha);
    }
  }
  return { width: size, height: size, rgba: out };
}

/** The mark centred on a square canvas at `fraction` of its width. */
function place(mark, size, fraction, background) {
  const canvas = Buffer.alloc(size * size * 4);
  if (background) {
    for (let i = 0; i < canvas.length; i += 4) {
      canvas[i] = background[0]; canvas[i + 1] = background[1];
      canvas[i + 2] = background[2]; canvas[i + 3] = 255;
    }
  }

  const inner = Math.round(size * fraction);
  const small = resize(mark, inner);
  const offset = Math.round((size - inner) / 2);

  for (let y = 0; y < inner; y++) {
    for (let x = 0; x < inner; x++) {
      const from = (y * inner + x) * 4;
      const alpha = small.rgba[from + 3] / 255;
      if (alpha === 0) continue;
      const to = ((y + offset) * size + (x + offset)) * 4;
      for (let c = 0; c < 3; c++) {
        canvas[to + c] = Math.round(small.rgba[from + c] * alpha + canvas[to + c] * (1 - alpha));
      }
      canvas[to + 3] = Math.round(alpha * 255 + canvas[to + 3] * (1 - alpha));
    }
  }
  return { width: size, height: size, rgba: canvas };
}

/* ── make them ───────────────────────────────────────────────────────────── */

const source = decodePng(readFileSync(join(repoRoot, 'public', 'bpb-phoenix-logo.png')));
const mark = paint(source, ORANGE);
const assets = join(appRoot, 'assets');
mkdirSync(assets, { recursive: true });

const written = [];
const write = (name, image, options) => {
  const file = join(assets, name);
  writeFileSync(file, encodePng(image, options));
  written.push(`${name}  ${image.width}x${image.height}  ${options?.alpha === false ? 'no alpha' : 'RGBA'}`);
};

/*
 * THE APP ICON HAS NO ALPHA CHANNEL AT ALL.
 *
 * Not "alpha that happens to be 255" — App Store Connect rejects an icon that
 * merely HAS the channel, so this is encoded as RGB. 0.82 leaves a margin that
 * survives iOS's rounded-corner mask without the wings being clipped.
 */
write('icon.png', place(mark, 1024, 0.82, BLACK), { alpha: false });

/*
 * Android's adaptive icon is masked to a circle on many launchers and the outer
 * ~33% can be cropped entirely, so the mark sits inside the safe zone and the
 * background comes from `android.adaptiveIcon.backgroundColor` in app.json.
 */
write('adaptive-icon.png', place(mark, 1024, 0.62, null), { alpha: true });

/* Splash: `resizeMode: contain` over `#0a0a0a`, so smaller and transparent. */
write('splash.png', place(mark, 1024, 0.55, null), { alpha: true });

console.log('wrote:\n  ' + written.join('\n  '));
