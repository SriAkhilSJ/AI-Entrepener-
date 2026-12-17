/**
 * The image (u3-mind, BR2.1, C17): a code-drawn template from the draft's own
 * image brief, rendered to a real JPEG at 1080×1350, stored under an unguessable
 * name, and handed back as `imageRef` — because u1's `enqueue` refuses a post
 * without one.
 *
 * Three rules are mechanical:
 *
 *   1. **The brief never supplies an image or a URL.** It is text, and the
 *      template paints it. Nothing here fetches anything (`image` never fetches).
 *   2. **The name is 128 bits of randomness**, `posts/<32 hex>.jpg`, matching the
 *      public bucket's rule. It is never derived from the brief or the date, so a
 *      guessed URL cannot reach another owner's post.
 *   3. **A render that fails drops the draft.** A post is never queued without an
 *      image; a stored file over 2 MB is a failure, not a post.
 *
 * The JPEG encoder is written here rather than pulled in, because the unit ships
 * on a free host with no paid asset pipeline and no native build.
 */

import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { failWith, ok, type Result } from '../../shared/result';

export const IMAGE_WIDTH = 1080;
export const IMAGE_HEIGHT = 1350;
export const MAX_IMAGE_BYTES = 2_000_000;

/* -------------------------------------------------------------------------- *
 * A 5×7 bitmap font. Uppercase only: the template is a poster, and a poster
 * shouts. Anything outside this set becomes a space.
 * -------------------------------------------------------------------------- */

// prettier-ignore
const GLYPHS: Record<string, string> = {
  A: '.###./#...#/#...#/#####/#...#/#...#/#...#',
  B: '####./#...#/#...#/####./#...#/#...#/####.',
  C: '.###./#...#/#..../#..../#..../#...#/.###.',
  D: '####./#...#/#...#/#...#/#...#/#...#/####.',
  E: '#####/#..../#..../####./#..../#..../#####',
  F: '#####/#..../#..../####./#..../#..../#....',
  G: '.###./#...#/#..../#.###/#...#/#...#/.###.',
  H: '#...#/#...#/#...#/#####/#...#/#...#/#...#',
  I: '.###./..#../..#../..#../..#../..#../.###.',
  J: '..###/...#./...#./...#./...#./#..#./.##..',
  K: '#...#/#..#./#.#../##.../#.#../#..#./#...#',
  L: '#..../#..../#..../#..../#..../#..../#####',
  M: '#...#/##.##/#.#.#/#...#/#...#/#...#/#...#',
  N: '#...#/##..#/#.#.#/#..##/#...#/#...#/#...#',
  O: '.###./#...#/#...#/#...#/#...#/#...#/.###.',
  P: '####./#...#/#...#/####./#..../#..../#....',
  Q: '.###./#...#/#...#/#...#/#.#.#/#..#./.##.#',
  R: '####./#...#/#...#/####./#.#../#..#./#...#',
  S: '.####/#..../#..../.###./....#/....#/####.',
  T: '#####/..#../..#../..#../..#../..#../..#..',
  U: '#...#/#...#/#...#/#...#/#...#/#...#/.###.',
  V: '#...#/#...#/#...#/#...#/#...#/.#.#./..#..',
  W: '#...#/#...#/#...#/#.#.#/#.#.#/##.##/#...#',
  X: '#...#/#...#/.#.#./..#../.#.#./#...#/#...#',
  Y: '#...#/#...#/.#.#./..#../..#../..#../..#..',
  Z: '#####/....#/...#./..#../.#.../#..../#####',
  '0': '.###./#...#/#..##/#.#.#/##..#/#...#/.###.',
  '1': '..#../.##../..#../..#../..#../..#../.###.',
  '2': '.###./#...#/....#/...#./..#../.#.../#####',
  '3': '####./....#/....#/.###./....#/....#/####.',
  '4': '...#./..##./.#.#./#..#./#####/...#./...#.',
  '5': '#####/#..../####./....#/....#/#...#/.###.',
  '6': '.###./#..../#..../####./#...#/#...#/.###.',
  '7': '#####/....#/...#./..#../.#.../.#.../.#...',
  '8': '.###./#...#/#...#/.###./#...#/#...#/.###.',
  '9': '.###./#...#/#...#/.####/....#/....#/.###.',
  ' ': '...../...../...../...../...../...../.....',
  '.': '...../...../...../...../...../..##./..##.',
  ',': '...../...../...../...../..##./..##./.##..',
  '-': '...../...../...../.###./...../...../.....',
  '!': '..#../..#../..#../..#../..#../...../..#..',
  '?': '.###./#...#/....#/...#./..#../...../..#..',
  '&': '.##../#..#./#.#../.#.../#.#.#/#..#./.##.#',
  "'": '..#../..#../...../...../...../...../.....',
};

const GLYPH_W = 5;
const GLYPH_H = 7;

function normalize(text: string): string {
  return text
    .toUpperCase()
    .replaceAll('’', "'")
    .replaceAll(/[^A-Z0-9 .,\-!?&']/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

/** A tiny deterministic hash, so the same brief always draws the same poster. */
function hash(text: string): number {
  let h = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    h ^= text.charCodeAt(index);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const PALETTES: { top: [number, number, number]; bottom: [number, number, number]; ink: [number, number, number]; accent: [number, number, number] }[] = [
  { top: [12, 32, 56], bottom: [31, 74, 92], ink: [255, 248, 235], accent: [244, 196, 92] },
  { top: [44, 26, 44], bottom: [92, 45, 58], ink: [255, 246, 240], accent: [240, 154, 116] },
  { top: [18, 46, 38], bottom: [40, 92, 70], ink: [244, 252, 244], accent: [200, 228, 140] },
  { top: [54, 42, 22], bottom: [114, 88, 44], ink: [255, 250, 236], accent: [246, 214, 132] },
];

export type Canvas = { width: number; height: number; rgb: Uint8Array };

function blank(width: number, height: number): Canvas {
  return { width, height, rgb: new Uint8Array(width * height * 3) };
}

function setPixel(canvas: Canvas, x: number, y: number, color: readonly [number, number, number]): void {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
  const index = (y * canvas.width + x) * 3;
  canvas.rgb[index] = color[0];
  canvas.rgb[index + 1] = color[1];
  canvas.rgb[index + 2] = color[2];
}

function fillRect(
  canvas: Canvas,
  x0: number,
  y0: number,
  w: number,
  h: number,
  color: readonly [number, number, number],
): void {
  for (let y = Math.max(0, y0); y < Math.min(canvas.height, y0 + h); y += 1) {
    for (let x = Math.max(0, x0); x < Math.min(canvas.width, x0 + w); x += 1) {
      setPixel(canvas, x, y, color);
    }
  }
}

function mix(a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function wrapWords(words: readonly string[], maxChars: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (word === '') continue;
    const candidate = current === '' ? word : `${current} ${word}`;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    if (current !== '') lines.push(current);
    current = word.slice(0, maxChars);
    if (lines.length === 3) break;
  }
  if (current !== '' && lines.length < 3) lines.push(current);
  return lines;
}

/** The template's drawing instructions: one design, painted here, written as SVG too. */
export type Template = {
  palette: (typeof PALETTES)[number];
  lines: string[];
  ruleY: number;
  scale: number;
  footer: string;
};

export function templateFor(brief: string): Template {
  const clean = normalize(brief) || 'TODAY';
  const palette = PALETTES[hash(clean) % PALETTES.length] ?? PALETTES[0]!;
  const words = clean.split(' ').filter((word) => word !== '');
  const scale = 14;
  // 1080 wide, 5×14 = 70 px a glyph, one glyph of spacing → 10 characters a line.
  const maxChars = Math.max(6, Math.min(11, Math.floor((IMAGE_WIDTH - 160) / (GLYPH_W + 1) / scale)));
  const lines = wrapWords(words.slice(0, 12), maxChars);
  return {
    palette,
    lines: lines.length === 0 ? ['TODAY'] : lines,
    ruleY: 380,
    scale,
    footer: 'AI FOUNDER',
  };
}

export function drawTemplate(template: Template): Canvas {
  const canvas = blank(IMAGE_WIDTH, IMAGE_HEIGHT);
  const { palette } = template;

  // A vertical gradient, band by band, so the JPEG encoder sees long runs.
  for (let y = 0; y < canvas.height; y += 1) {
    const color = mix(palette.top, palette.bottom, y / (canvas.height - 1));
    fillRect(canvas, 0, y, canvas.width, 1, color);
  }

  // The accent rule and a large quiet block: the poster's one flourish.
  fillRect(canvas, 80, template.ruleY - 24, 240, 14, palette.accent);
  fillRect(canvas, 80, template.ruleY + 40, 920, 4, palette.accent);

  // The brief, in the bitmap font. One glyph is 5×7 cells at `scale`.
  let y = 520;
  for (const line of template.lines) {
    let x = 80;
    for (const character of line) {
      const glyph = GLYPHS[character] ?? GLYPHS[' ']!;
      const rows = glyph.split('/');
      for (let row = 0; row < GLYPH_H; row += 1) {
        const cells = rows[row] ?? '';
        for (let column = 0; column < GLYPH_W; column += 1) {
          if (cells[column] === '#') {
            fillRect(canvas, x + column * template.scale, y + row * template.scale, template.scale, template.scale, palette.ink);
          }
        }
      }
      x += (GLYPH_W + 1) * template.scale;
    }
    y += (GLYPH_H + 2) * template.scale;
  }

  // The footer, at a smaller scale, drawn last so it never collides.
  let fx = 80;
  const footerScale = 6;
  for (const character of template.footer) {
    const glyph = GLYPHS[character] ?? GLYPHS[' ']!;
    const rows = glyph.split('/');
    for (let row = 0; row < GLYPH_H; row += 1) {
      const cells = rows[row] ?? '';
      for (let column = 0; column < GLYPH_W; column += 1) {
        if (cells[column] === '#') {
          fillRect(canvas, fx + column * footerScale, 1230 + row * footerScale, footerScale, footerScale, palette.accent);
        }
      }
    }
    fx += (GLYPH_W + 1) * footerScale;
  }

  return canvas;
}

/**
 * The same template as an SVG string, kept beside the JPEG: the design is
 * inspectable, and the stored artefact is the JPEG Instagram will fetch.
 */
export function templateSvg(brief: string): string {
  const template = templateFor(brief);
  const { palette } = template;
  const hex = (color: readonly [number, number, number]): string =>
    `#${color.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  const text = template.lines
    .map((line, index) => `<text x="80" y="${560 + index * 130}" font-size="96" font-family="sans-serif" fill="${hex(palette.ink)}">${line.replace(/[<&>]/g, ' ')}</text>`)
    .join('');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" viewBox="0 0 ${IMAGE_WIDTH} ${IMAGE_HEIGHT}">`,
    '<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">',
    `<stop offset="0" stop-color="${hex(palette.top)}"/><stop offset="1" stop-color="${hex(palette.bottom)}"/>`,
    '</linearGradient></defs>',
    `<rect width="${IMAGE_WIDTH}" height="${IMAGE_HEIGHT}" fill="url(#bg)"/>`,
    `<rect x="80" y="${template.ruleY - 24}" width="240" height="14" fill="${hex(palette.accent)}"/>`,
    `<rect x="80" y="${template.ruleY + 40}" width="920" height="4" fill="${hex(palette.accent)}"/>`,
    text,
    `<text x="80" y="1260" font-size="36" font-family="sans-serif" fill="${hex(palette.accent)}">${template.footer}</text>`,
    '</svg>',
  ].join('\n');
}

/* -------------------------------------------------------------------------- *
 * A baseline JPEG encoder (Annex K tables, 4:4:4, quality 70).
 * -------------------------------------------------------------------------- */

// prettier-ignore
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

// prettier-ignore
const Q_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];

// prettier-ignore
const Q_CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
];

// prettier-ignore
const DC_LUMA_BITS = [0, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
// prettier-ignore
const DC_CHROMA_BITS = [0, 0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];

// prettier-ignore
const AC_LUMA_BITS = [0, 0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
// prettier-ignore
const AC_LUMA_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

// prettier-ignore
const AC_CHROMA_BITS = [0, 0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
// prettier-ignore
const AC_CHROMA_VALS = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

type HuffmanTable = Map<number, { code: number; length: number }>;

function buildHuffman(bits: readonly number[], values: readonly number[]): HuffmanTable {
  const table: HuffmanTable = new Map();
  let code = 0;
  let k = 0;
  for (let length = 1; length <= 16; length += 1) {
    const count = bits[length] ?? 0;
    for (let index = 0; index < count; index += 1) {
      table.set(values[k] ?? 0, { code, length });
      k += 1;
      code += 1;
    }
    code <<= 1;
  }
  return table;
}

class BitWriter {
  readonly bytes: number[] = [];
  private accumulator = 0;
  private bitCount = 0;

  write(value: number, length: number): void {
    for (let index = length - 1; index >= 0; index -= 1) {
      this.accumulator = (this.accumulator << 1) | ((value >> index) & 1);
      this.bitCount += 1;
      if (this.bitCount === 8) {
        this.pushByte(this.accumulator & 0xff);
        this.accumulator = 0;
        this.bitCount = 0;
      }
    }
  }

  private pushByte(byte: number): void {
    this.bytes.push(byte);
    // Byte stuffing: an 0xFF in entropy-coded data is followed by 0x00.
    if (byte === 0xff) this.bytes.push(0x00);
  }

  /** JPEG pads the final partial byte with 1 bits. */
  flush(): void {
    if (this.bitCount > 0) this.write((1 << (8 - this.bitCount)) - 1, 8 - this.bitCount);
  }
}

const COS: number[][] = Array.from({ length: 8 }, (_, u) =>
  Array.from({ length: 8 }, (_, x) => Math.cos(((2 * x + 1) * u * Math.PI) / 16)),
);
const NORM = [1 / Math.sqrt(2), 1, 1, 1, 1, 1, 1, 1];

/** Separable forward DCT with the 1/4 factor, computed per 8×8 block. */
function transformBlock(plane: Uint8Array, offset: number, stride: number, out: Float64Array): void {
  const temp = new Float64Array(64);
  for (let y = 0; y < 8; y += 1) {
    for (let u = 0; u < 8; u += 1) {
      let sum = 0;
      for (let x = 0; x < 8; x += 1) sum += (plane[offset + y * stride + x]! - 128) * COS[u]![x]!;
      temp[y * 8 + u] = sum * NORM[u]!;
    }
  }
  for (let u = 0; u < 8; u += 1) {
    for (let v = 0; v < 8; v += 1) {
      let sum = 0;
      for (let y = 0; y < 8; y += 1) sum += temp[y * 8 + u]! * COS[v]![y]!;
      out[v * 8 + u] = 0.25 * NORM[v]! * sum;
    }
  }
}

function scaleQuant(base: readonly number[], quality: number): number[] {
  const scale = quality < 50 ? Math.floor(5000 / quality) : 200 - quality * 2;
  return base.map((value) => Math.min(255, Math.max(1, Math.floor((value * scale + 50) / 100))));
}

function magnitude(value: number): { size: number; bits: number } {
  let size = 0;
  let temp = Math.abs(value);
  while (temp !== 0) {
    size += 1;
    temp >>= 1;
  }
  let bits = value;
  if (value < 0) bits = value + (1 << size) - 1;
  return { size, bits };
}

function encodeBlock(
  writer: BitWriter,
  coefficients: Float64Array,
  quant: readonly number[],
  dc: HuffmanTable,
  ac: HuffmanTable,
  previousDc: number,
): number {
  const quantised = new Int32Array(64);
  for (let index = 0; index < 64; index += 1) {
    quantised[index] = Math.round((coefficients[index] ?? 0) / (quant[index] ?? 1));
  }

  const dcValue = quantised[0] ?? 0;
  const diff = dcValue - previousDc;
  const dcInfo = magnitude(diff);
  const dcCode = dc.get(dcInfo.size);
  if (dcCode) writer.write(dcCode.code, dcCode.length);
  if (dcInfo.size > 0) writer.write(dcInfo.bits, dcInfo.size);

  let run = 0;
  for (let position = 1; position < 64; position += 1) {
    const value = quantised[ZIGZAG[position] ?? 0] ?? 0;
    if (value === 0) {
      run += 1;
      continue;
    }
    while (run > 15) {
      const zrl = ac.get(0xf0);
      if (zrl) writer.write(zrl.code, zrl.length);
      run -= 16;
    }
    const info = magnitude(value);
    const symbol = (run << 4) | info.size;
    const code = ac.get(symbol);
    if (code) writer.write(code.code, code.length);
    writer.write(info.bits, info.size);
    run = 0;
  }
  if (run > 0) {
    const eob = ac.get(0x00);
    if (eob) writer.write(eob.code, eob.length);
  }
  return dcValue;
}

type Plane = { data: Uint8Array; width: number; height: number; stride: number };

function lumaPlane(canvas: Canvas): Plane {
  const blockWidth = Math.ceil(canvas.width / 8) * 8;
  const blockHeight = Math.ceil(canvas.height / 8) * 8;
  const data = new Uint8Array(blockWidth * blockHeight);
  for (let y = 0; y < blockHeight; y += 1) {
    const sourceY = Math.min(y, canvas.height - 1);
    for (let x = 0; x < blockWidth; x += 1) {
      const sourceX = Math.min(x, canvas.width - 1);
      const index = (sourceY * canvas.width + sourceX) * 3;
      const r = canvas.rgb[index]!;
      const g = canvas.rgb[index + 1]!;
      const b = canvas.rgb[index + 2]!;
      data[y * blockWidth + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }
  return { data, width: blockWidth, height: blockHeight, stride: blockWidth };
}

function chromaPlane(canvas: Canvas, channel: 'cb' | 'cr'): Plane {
  const blockWidth = Math.ceil(canvas.width / 8) * 8;
  const blockHeight = Math.ceil(canvas.height / 8) * 8;
  const data = new Uint8Array(blockWidth * blockHeight);
  for (let y = 0; y < blockHeight; y += 1) {
    const sourceY = Math.min(y, canvas.height - 1);
    for (let x = 0; x < blockWidth; x += 1) {
      const sourceX = Math.min(x, canvas.width - 1);
      const index = (sourceY * canvas.width + sourceX) * 3;
      const r = canvas.rgb[index]!;
      const g = canvas.rgb[index + 1]!;
      const b = canvas.rgb[index + 2]!;
      data[y * blockWidth + x] =
        channel === 'cb'
          ? Math.round(-0.168736 * r - 0.331264 * g + 0.5 * b + 128)
          : Math.round(0.5 * r - 0.418688 * g - 0.081312 * b + 128);
    }
  }
  return { data, width: blockWidth, height: blockHeight, stride: blockWidth };
}

function push(segments: number[], bytes: readonly number[]): void {
  for (const byte of bytes) segments.push(byte);
}

function pushWord(segments: number[], value: number): void {
  segments.push((value >> 8) & 0xff, value & 0xff);
}

function pushMarker(segments: number[], marker: number): void {
  segments.push(0xff, marker);
}

export function encodeJpeg(canvas: Canvas, quality = 70): Uint8Array {
  const qLuma = scaleQuant(Q_LUMA, quality);
  const qChroma = scaleQuant(Q_CHROMA, quality);

  const dcLuma = buildHuffman(DC_LUMA_BITS, DC_VALS);
  const dcChroma = buildHuffman(DC_CHROMA_BITS, DC_VALS);
  const acLuma = buildHuffman(AC_LUMA_BITS, AC_LUMA_VALS);
  const acChroma = buildHuffman(AC_CHROMA_BITS, AC_CHROMA_VALS);

  const y = lumaPlane(canvas);
  const cb = chromaPlane(canvas, 'cb');
  const cr = chromaPlane(canvas, 'cr');
  const blocksWide = y.width / 8;
  const blocksHigh = y.height / 8;

  const writer = new BitWriter();
  const coefficients = new Float64Array(64);
  let previousY = 0;
  let previousCb = 0;
  let previousCr = 0;

  for (let blockY = 0; blockY < blocksHigh; blockY += 1) {
    for (let blockX = 0; blockX < blocksWide; blockX += 1) {
      const offset = blockY * 8 * y.stride + blockX * 8;
      transformBlock(y.data, offset, y.stride, coefficients);
      previousY = encodeBlock(writer, coefficients, qLuma, dcLuma, acLuma, previousY);
      transformBlock(cb.data, offset, cb.stride, coefficients);
      previousCb = encodeBlock(writer, coefficients, qChroma, dcChroma, acChroma, previousCb);
      transformBlock(cr.data, offset, cr.stride, coefficients);
      previousCr = encodeBlock(writer, coefficients, qChroma, dcChroma, acChroma, previousCr);
    }
  }
  writer.flush();

  const segments: number[] = [];
  pushMarker(segments, 0xd8); // SOI

  // APP0 / JFIF
  pushMarker(segments, 0xe0);
  pushWord(segments, 16);
  push(segments, [0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);

  // DQT
  pushMarker(segments, 0xdb);
  pushWord(segments, 2 + 65 * 2);
  segments.push(0x00);
  for (let index = 0; index < 64; index += 1) segments.push(qLuma[ZIGZAG[index]!]!);
  segments.push(0x01);
  for (let index = 0; index < 64; index += 1) segments.push(qChroma[ZIGZAG[index]!]!);

  // SOF0
  pushMarker(segments, 0xc0);
  pushWord(segments, 8 + 3 * 3);
  segments.push(8);
  pushWord(segments, canvas.height);
  pushWord(segments, canvas.width);
  segments.push(3);
  segments.push(1, 0x11, 0x00);
  segments.push(2, 0x11, 0x01);
  segments.push(3, 0x11, 0x01);

  // DHT, four tables
  const pushHuffman = (tableClass: number, tableId: number, bits: readonly number[], values: readonly number[]): void => {
    pushMarker(segments, 0xc4);
    pushWord(segments, 2 + 1 + 16 + values.length);
    segments.push((tableClass << 4) | tableId);
    for (let length = 1; length <= 16; length += 1) segments.push(bits[length] ?? 0);
    push(segments, values);
  };
  pushHuffman(0, 0, DC_LUMA_BITS, DC_VALS);
  pushHuffman(1, 0, AC_LUMA_BITS, AC_LUMA_VALS);
  pushHuffman(0, 1, DC_CHROMA_BITS, DC_VALS);
  pushHuffman(1, 1, AC_CHROMA_BITS, AC_CHROMA_VALS);

  // SOS
  pushMarker(segments, 0xda);
  pushWord(segments, 6 + 2 * 3);
  segments.push(3);
  segments.push(1, 0x00);
  segments.push(2, 0x11);
  segments.push(3, 0x11);
  segments.push(0, 63, 0);

  push(segments, writer.bytes);
  pushMarker(segments, 0xd9); // EOI

  return Uint8Array.from(segments);
}

/* -------------------------------------------------------------------------- *
 * Storage: a port with two implementations, and the one choice of which to use.
 * -------------------------------------------------------------------------- */

export type ImageStoreKind = 'local' | 'r2' | 'supabase';

export type ImageStore = {
  /** Which implementation this is, so a test can assert the choice without a call. */
  readonly kind: ImageStoreKind;
  put(input: { name: string; bytes: Uint8Array; contentType: string }): Promise<Result<{ imageRef: string }>>;
};

/** `IMAGE_STORE=local` forces the directory even in production; `r2` forces R2. */
export const IMAGE_STORE_ENV = 'IMAGE_STORE';
export const IMAGE_STORE_LOCAL = 'local';
export const IMAGE_STORE_R2 = 'r2';
export const IMAGE_STORE_SUPABASE = 'supabase';
export const SUPABASE_URL_ENV = 'SUPABASE_URL';
export const SUPABASE_SERVICE_ROLE_KEY_ENV = 'SUPABASE_SERVICE_ROLE_KEY';
export const SUPABASE_IMAGE_BUCKET_ENV = 'SUPABASE_IMAGE_BUCKET';
export const DEFAULT_SUPABASE_IMAGE_BUCKET = 'ai-founder-images';

export type ImageStoreEnv = Record<string, string | undefined>;

const IMAGE_STORE_MISSING = 'The image store is not configured, so the post was not queued.';
const IMAGE_STORE_FAILED = 'The image could not be stored, so the post was not queued.';

/** Writes under `<root>/posts/<32 hex>.jpg`; the ref is what u2's URL builder reads. */
export function createLocalImageStore(root = process.env.IMAGE_STORE_DIR ?? '.image-store'): ImageStore {
  return {
    kind: 'local',
    async put({ name, bytes }) {
      try {
        const directory = join(root, 'posts');
        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, name), bytes);
        return ok({ imageRef: `r2://posts/${name}` });
      } catch {
        return failWith('IMAGE_STORE_FAILED', IMAGE_STORE_FAILED);
      }
    },
  };
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function amzDateOf(at: Date): string {
  return at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export type R2PutInput = {
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  key: string;
  contentType: string;
  bytes: Uint8Array;
  at?: Date;
};

/**
 * A SigV4-signed `PUT` for Cloudflare R2's S3 endpoint (u3-mind, repair finding
 * 3). Pure and exported, so the signature can be asserted without a network call:
 * the store itself is never exercised against R2 in a test.
 */
export function r2SignedPut(input: R2PutInput): { url: string; headers: Record<string, string> } {
  const host = `${input.accountId}.r2.cloudflarestorage.com`;
  const path = `/${input.bucket}/${input.key}`;
  const amzDate = amzDateOf(input.at ?? new Date());
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(input.bytes);

  const canonicalHeaders = [
    `content-type:${input.contentType}`,
    `host:${host}`,
    `x-amz-content-sha256:${payloadHash}`,
    `x-amz-date:${amzDate}`,
    '',
  ].join('\n');
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = ['PUT', path, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, dateStamp), 'auto'), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex');

  return {
    url: `https://${host}${path}`,
    headers: {
      'content-type': input.contentType,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

/**
 * The production store. It writes to u2's **public** bucket, because Instagram
 * fetches a post's image anonymously and the private bucket holds product files
 * (S24, S25, infrastructure-specification §"services" row 4). A missing
 * credential is one sentence at `put`, not a quiet write to a directory the host
 * will throw away — which is exactly the failure this finding found.
 */
export function createR2ImageStore(env: ImageStoreEnv = process.env, fetchImpl?: typeof fetch, now?: () => Date): ImageStore {
  const send: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init));

  return {
    kind: 'r2',
    async put({ name, bytes, contentType }) {
      const accountId = (env.R2_ACCOUNT_ID ?? '').trim();
      const accessKeyId = (env.R2_ACCESS_KEY_ID ?? '').trim();
      const secretAccessKey = (env.R2_SECRET_ACCESS_KEY ?? '').trim();
      const bucket = (env.R2_PUBLIC_BUCKET ?? '').trim();
      if (accountId === '' || accessKeyId === '' || secretAccessKey === '' || bucket === '') {
        return failWith('IMAGE_STORE_NOT_CONFIGURED', IMAGE_STORE_MISSING);
      }

      try {
        const signed = r2SignedPut({
          accountId,
          bucket,
          accessKeyId,
          secretAccessKey,
          key: `posts/${name}`,
          contentType,
          bytes,
          ...(now === undefined ? {} : { at: now() }),
        });
        // A copy over a plain ArrayBuffer: that is what `BodyInit` accepts, and it
        // cannot share memory with a view someone else still holds.
        const payload = new Uint8Array(bytes);
        const response = await send(signed.url, {
          method: 'PUT',
          headers: signed.headers,
          body: new Blob([payload], { type: contentType }),
          redirect: 'manual',
        });
        if (!response.ok) return failWith('IMAGE_STORE_FAILED', IMAGE_STORE_FAILED);
        return ok({ imageRef: `r2://posts/${name}` });
      } catch {
        return failWith('IMAGE_STORE_FAILED', IMAGE_STORE_FAILED);
      }
    },
  };
}

/**
 * The choice (repair finding 3): R2 in production, the local directory only where
 * a dev or test flag says so — because on a free host the local path is thrown
 * away, and a render that "succeeds" into it means the post is dropped later and
 * the run reports a quiet day.
 */
/** Supabase Storage image store (public bucket, service-role key stays server-side). */
export function createSupabaseImageStore(env: ImageStoreEnv = process.env, fetchImpl?: typeof fetch): ImageStore {
  const send: typeof fetch = fetchImpl ?? ((input, init) => fetch(input, init));
  return {
    kind: 'supabase',
    async put({ name, bytes, contentType }) {
      const url = (env[SUPABASE_URL_ENV] ?? '').trim().replace(/\/+$/, '');
      const key = (env[SUPABASE_SERVICE_ROLE_KEY_ENV] ?? '').trim();
      const bucket = (env[SUPABASE_IMAGE_BUCKET_ENV] ?? DEFAULT_SUPABASE_IMAGE_BUCKET).trim() || DEFAULT_SUPABASE_IMAGE_BUCKET;
      if (url === '' || key === '' || bucket === '') return failWith('IMAGE_STORE_NOT_CONFIGURED', IMAGE_STORE_MISSING);
      try {
        const payload = new Uint8Array(bytes);
        const response = await send(`${url}/storage/v1/object/${encodeURIComponent(bucket)}/posts/${encodeURIComponent(name)}`, {
          method: 'POST',
          headers: {
            apikey: key,
            authorization: `Bearer ${key}`,
            'content-type': contentType,
            'x-upsert': 'true',
          },
          body: new Blob([payload], { type: contentType }),
          redirect: 'manual',
        });
        if (!response.ok) return failWith('IMAGE_STORE_FAILED', IMAGE_STORE_FAILED);
        return ok({ imageRef: `r2://posts/${name}` });
      } catch {
        return failWith('IMAGE_STORE_FAILED', IMAGE_STORE_FAILED);
      }
    },
  };
}

export function imageStoreFromEnv(env: ImageStoreEnv = process.env, fetchImpl?: typeof fetch): ImageStore {
  const mode = (env[IMAGE_STORE_ENV] ?? '').trim().toLowerCase();
  const root = env.IMAGE_STORE_DIR ?? '.image-store';

  if (mode === IMAGE_STORE_LOCAL) return createLocalImageStore(root);
  if (mode === IMAGE_STORE_R2) return createR2ImageStore(env, fetchImpl);
  if (mode === IMAGE_STORE_SUPABASE) return createSupabaseImageStore(env, fetchImpl);
  if ((env.NODE_ENV ?? '') === 'production') return createR2ImageStore(env, fetchImpl);
  return createLocalImageStore(root);
}

export type RenderDeps = { store: ImageStore; quality?: number };

/**
 * The code path C17 assigns to this unit: brief → template → 1080×1350 JPEG →
 * stored → `imageRef`. A stored file over 2 MB is a failure, never a post.
 */
export async function renderImage(
  brief: string,
  deps: RenderDeps,
): Promise<Result<{ imageRef: string }>> {
  try {
    const template = templateFor(brief);
    const canvas = drawTemplate(template);
    const bytes = encodeJpeg(canvas, deps.quality ?? 70);
    if (bytes.length >= MAX_IMAGE_BYTES) {
      return failWith('IMAGE_TOO_LARGE', 'The image came out too large to publish, so the post was not queued.');
    }
    const name = `${randomBytes(16).toString('hex')}.jpg`;
    const stored = await deps.store.put({ name, bytes, contentType: 'image/jpeg' });
    if (!stored.ok) return stored;
    return ok({ imageRef: stored.value.imageRef });
  } catch {
    return failWith('IMAGE_RENDER_FAILED', 'The image could not be made, so the post was not queued.');
  }
}
