/**
 * The built-in deterministic local renderer (BR4.2, BR4.3, NFR20.3).
 *
 * - `single_image` / `carousel`: real PNG slides at 1080x1080, encoded with
 *   Node's zlib (signature, IHDR, IDAT, IEND) over a solid background with
 *   simple 5x7 bitmap caption text.
 * - `reel`: a real Reel-compatible MP4 at 1080x1920, 24 fps and at least 24
 *   frames (>= 1 s), encoded with the bundled `h264-mp4-encoder` WASM module
 *   (H.264/AVC `avc1`, `video/mp4`). An animated GIF is never produced.
 *
 * No outbound call and no paid service is involved. The renderer interface is
 * a plain TypeScript contract so tests can inject a stub.
 */

import { deflateSync } from 'node:zlib';

import type { ContentFormat } from '../../shared/contracts/v1';
import type { ReelPlan } from './reelPlan';
import { renderScriptedReel } from './scriptedReel';

export const IMAGE_WIDTH = 1080;
export const IMAGE_HEIGHT = 1080;
export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;
export const REEL_FPS = 24;
export const REEL_FRAMES = 24;

export type RenderMediaKind = 'image' | 'carousel_slide' | 'reel';

export type RenderedMedia = {
  bytes: Uint8Array;
  /** Validated by renderService (`image/png` for image/carousel, `video/mp4` for reel). */
  contentType: string;
  kind: RenderMediaKind | string;
  /** Optional remote provider metadata (local renderer leaves these undefined). */
  provider?: string;
  model?: string;
  costActualMinor?: number;
};

export type RenderMetadata = {
  width: number;
  height: number;
  fps: number;
  frames: number;
  durationMs: number;
};

export type RenderResult = {
  media: RenderedMedia[];
  metadata: RenderMetadata;
  provider?: string;
  model?: string;
  costActualMinor?: number;
};

export type RenderRequest = {
  format: ContentFormat;
  caption: string;
  objective?: string;
  slideCount?: number;
  /** Structured multi-scene plan; present for agent-generated Reels. */
  reelPlan?: ReelPlan | null;
  /** Test seam for the scripted renderer only (production uses 24 fps). */
  scriptedReelOptions?: { fps?: number; maxFrames?: number };
};

export interface ContentRenderer {
  render(request: RenderRequest): Promise<RenderResult>;
}

/* -------------------------------------------------------------------------- *
 * Escape helper (NFR21.6) — caption text is drawn as plain text data.
 * -------------------------------------------------------------------------- */

export function escapeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* -------------------------------------------------------------------------- *
 * 5x7 bitmap font (uppercase A-Z, digits, common punctuation).
 * -------------------------------------------------------------------------- */

const GLYPHS: Record<string, string> = {
  A: '01110/10001/10001/11111/10001/10001/10001',
  B: '11110/10001/10001/11110/10001/10001/11110',
  C: '01110/10001/10000/10000/10000/10001/01110',
  D: '11110/10001/10001/10001/10001/10001/11110',
  E: '11111/10000/10000/11110/10000/10000/11111',
  F: '11111/10000/10000/11110/10000/10000/10000',
  G: '01110/10001/10000/10111/10001/10001/01110',
  H: '10001/10001/10001/11111/10001/10001/10001',
  I: '01110/00100/00100/00100/00100/00100/01110',
  J: '00111/00010/00010/00010/00010/10010/01100',
  K: '10001/10010/10100/11000/10100/10010/10001',
  L: '10000/10000/10000/10000/10000/10000/11111',
  M: '10001/11011/10101/10101/10001/10001/10001',
  N: '10001/11001/10101/10011/10001/10001/10001',
  O: '01110/10001/10001/10001/10001/10001/01110',
  P: '11110/10001/10001/11110/10000/10000/10000',
  Q: '01110/10001/10001/10001/10101/10010/01101',
  R: '11110/10001/10001/11110/10100/10010/10001',
  S: '01111/10000/10000/01110/00001/00001/11110',
  T: '11111/00100/00100/00100/00100/00100/00100',
  U: '10001/10001/10001/10001/10001/10001/01110',
  V: '10001/10001/10001/10001/10001/01010/00100',
  W: '10001/10001/10001/10101/10101/11011/10001',
  X: '10001/10001/01010/00100/01010/10001/10001',
  Y: '10001/10001/01010/00100/00100/00100/00100',
  Z: '11111/00001/00010/00100/01000/10000/11111',
  '0': '01110/10001/10011/10101/11001/10001/01110',
  '1': '00100/01100/00100/00100/00100/00100/01110',
  '2': '01110/10001/00001/00010/00100/01000/11111',
  '3': '11110/00001/00001/01110/00001/00001/11110',
  '4': '00010/00110/01010/10010/11111/00010/00010',
  '5': '11111/10000/11110/00001/00001/10001/01110',
  '6': '01110/10000/10000/11110/10001/10001/01110',
  '7': '11111/00001/00010/00100/01000/01000/01000',
  '8': '01110/10001/10001/01110/10001/10001/01110',
  '9': '01110/10001/10001/01111/00001/00001/01110',
  ' ': '00000/00000/00000/00000/00000/00000/00000',
  '.': '00000/00000/00000/00000/00000/01100/01100',
  ',': '00000/00000/00000/00000/01100/00100/01000',
  '!': '00100/00100/00100/00100/00100/00000/00100',
  '?': '01110/10001/00001/00010/00100/00000/00100',
  '#': '01010/01010/11111/01010/11111/01010/01010',
  ':': '00000/01100/01100/00000/01100/01100/00000',
  ';': '00000/01100/01100/00000/01100/00100/01000',
  '/': '00001/00010/00010/00100/01000/01000/10000',
  '-': '00000/00000/00000/11111/00000/00000/00000',
  '&': '01100/10010/10100/01000/10101/10010/01101',
  '(': '00010/00100/01000/01000/01000/00100/00010',
  ')': '01000/00100/00010/00010/00010/00100/01000',
  '@': '01110/10001/10111/10101/10111/10000/01110',
  "'": '00100/00100/00000/00000/00000/00000/00000',
  '"': '01010/01010/00000/00000/00000/00000/00000',
};

type Rgb = { r: number; g: number; b: number };

const PALETTE: readonly Rgb[] = [
  { r: 15, g: 23, b: 42 },
  { r: 30, g: 41, b: 59 },
  { r: 49, g: 46, b: 129 },
  { r: 88, g: 28, b: 135 },
];

function wrapCaption(text: string, maxChars: number): string[] {
  const escaped = escapeText(text);
  const paragraphs = escaped.replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter((word) => word.length > 0);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      if (word.length > maxChars) {
        if (current.length > 0) {
          lines.push(current);
          current = '';
        }
        for (let index = 0; index < word.length; index += maxChars) {
          lines.push(word.slice(index, index + maxChars));
        }
        continue;
      }
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current.length > 0) lines.push(current);
        current = word;
      }
    }
    if (current.length > 0) lines.push(current);
  }
  return lines.length === 0 ? [''] : lines;
}

function glyphFor(char: string): string {
  const upper = char.toUpperCase();
  return GLYPHS[upper] ?? GLYPHS['?'] ?? GLYPHS[' ']!;
}

function drawText(
  bytes: Uint8Array,
  width: number,
  height: number,
  channels: 3 | 4,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  color: Rgb,
): void {
  let cursorX = startX;
  for (const char of text) {
    const glyph = glyphFor(char).split('/');
    for (let row = 0; row < glyph.length; row += 1) {
      const rowBits = glyph[row] ?? '00000';
      for (let col = 0; col < 5; col += 1) {
        if (rowBits[col] !== '1') continue;
        const baseX = cursorX + col * scale;
        const baseY = startY + row * scale;
        for (let dy = 0; dy < scale; dy += 1) {
          const y = baseY + dy;
          if (y < 0 || y >= height) continue;
          for (let dx = 0; dx < scale; dx += 1) {
            const x = baseX + dx;
            if (x < 0 || x >= width) continue;
            const offset = (y * width + x) * channels;
            bytes[offset] = color.r;
            bytes[offset + 1] = color.g;
            bytes[offset + 2] = color.b;
            if (channels === 4) bytes[offset + 3] = 255;
          }
        }
      }
    }
    cursorX += 6 * scale;
  }
}

function fillFrame(
  bytes: Uint8Array,
  channels: 3 | 4,
  background: Rgb,
): void {
  const total = bytes.length;
  if (channels === 3) {
    for (let offset = 0; offset < total; offset += 3) {
      bytes[offset] = background.r;
      bytes[offset + 1] = background.g;
      bytes[offset + 2] = background.b;
    }
    return;
  }
  for (let offset = 0; offset < total; offset += 4) {
    bytes[offset] = background.r;
    bytes[offset + 1] = background.g;
    bytes[offset + 2] = background.b;
    bytes[offset + 3] = 255;
  }
}

/* -------------------------------------------------------------------------- *
 * PNG encoder (signature, IHDR, IDAT via zlib, IEND).
 * -------------------------------------------------------------------------- */

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = (CRC_TABLE[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeU32(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  writeU32(out, 0, data.length);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = concatBytes([typeBytes, data]);
  writeU32(out, 8 + data.length, crc32(crcInput));
  return out;
}

function encodePngRgb(rgb: Uint8Array, width: number, height: number): Uint8Array {
  const stride = 1 + width * 3;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter: None
    raw.set(
      rgb.subarray(y * width * 3, (y + 1) * width * 3),
      y * stride + 1,
    );
  }
  const compressed = deflateSync(raw);
  const ihdr = new Uint8Array(13);
  writeU32(ihdr, 0, width);
  writeU32(ihdr, 4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  return concatBytes([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', new Uint8Array(compressed)),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  return PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}

function renderPngSlide(
  caption: string,
  paletteIndex: number,
): { bytes: Uint8Array; width: number; height: number } {
  const width = IMAGE_WIDTH;
  const height = IMAGE_HEIGHT;
  const background = PALETTE[paletteIndex % PALETTE.length]!;
  const pixels = new Uint8Array(width * height * 3);
  fillFrame(pixels, 3, background);
  const lines = wrapCaption(caption, 16).slice(0, 8);
  const scale = 8;
  const lineHeight = 7 * scale + scale * 3;
  const totalHeight = lines.length * lineHeight;
  let y = Math.max(80, Math.floor((height - totalHeight) / 2));
  for (const line of lines) {
    drawText(pixels, width, height, 3, line, 90, y, scale, { r: 248, g: 250, b: 252 });
    y += lineHeight;
  }
  return { bytes: encodePngRgb(pixels, width, height), width, height };
}

/* -------------------------------------------------------------------------- *
 * MP4 / H.264 reel encoder.
 * -------------------------------------------------------------------------- */

type H264EncoderLike = {
  outputFilename: string;
  width: number;
  height: number;
  frameRate: number;
  kbps: number;
  speed: number;
  quantizationParameter: number;
  groupOfPictures: number;
  temporalDenoise: boolean;
  desiredNaluBytes: number;
  debug: boolean;
  initialize(): void;
  addFrameRgba(buffer: Uint8Array): void;
  finalize(): void;
  delete(): void;
  FS: { readFile(path: string): Uint8Array };
};

type H264ModuleLike = {
  createH264MP4Encoder?: () => Promise<H264EncoderLike>;
  default?: {
    createH264MP4Encoder?: () => Promise<H264EncoderLike>;
  };
};

let reelSequence = 0;

async function createH264Encoder(): Promise<H264EncoderLike> {
  const imported = (await import('h264-mp4-encoder')) as unknown as H264ModuleLike;
  const create =
    imported.createH264MP4Encoder ??
    imported.default?.createH264MP4Encoder ??
    (imported.default as unknown as H264ModuleLike | undefined)?.default?.createH264MP4Encoder;
  if (typeof create !== 'function') {
    throw new Error('h264-mp4-encoder did not export createH264MP4Encoder.');
  }
  return create();
}

async function renderReel(caption: string): Promise<RenderResult> {
  const width = REEL_WIDTH;
  const height = REEL_HEIGHT;
  const fps = REEL_FPS;
  const frames = REEL_FRAMES;
  const background = PALETTE[0]!;
  const base = new Uint8Array(width * height * 4);
  fillFrame(base, 4, background);
  const lines = wrapCaption(caption, 15);
  const scale = 10;
  const lineHeight = 7 * scale + scale * 2;

  const encoder = await createH264Encoder();
  try {
    encoder.width = width;
    encoder.height = height;
    encoder.frameRate = fps;
    encoder.kbps = 0;
    encoder.speed = 10;
    encoder.quantizationParameter = 40;
    encoder.groupOfPictures = fps;
    encoder.temporalDenoise = false;
    encoder.desiredNaluBytes = 0;
    encoder.debug = false;
    reelSequence += 1;
    encoder.outputFilename = `u4-reel-${process.pid}-${reelSequence}.mp4`;
    encoder.initialize();

    for (let frame = 0; frame < frames; frame += 1) {
      const frameBytes = new Uint8Array(base);
      // Timed text lines: reveal the caption progressively across the clip.
      const visibleCount = Math.max(1, Math.ceil(((frame + 1) / frames) * lines.length));
      let y = 180;
      for (const line of lines.slice(0, visibleCount)) {
        drawText(frameBytes, width, height, 4, line, 120, y, scale, {
          r: 248,
          g: 250,
          b: 252,
        });
        y += lineHeight;
      }
      encoder.addFrameRgba(frameBytes);
    }
    encoder.finalize();
    const bytes = new Uint8Array(encoder.FS.readFile(encoder.outputFilename));
    return {
      media: [{ bytes, contentType: 'video/mp4', kind: 'reel' }],
      metadata: { width, height, fps, frames, durationMs: Math.round((frames / fps) * 1000) },
    };
  } finally {
    try {
      encoder.delete();
    } catch {
      // Disposing the WASM encoder is best-effort; the result is already read.
    }
  }
}

/* -------------------------------------------------------------------------- *
 * MP4 inspection (used by renderService for reel validation and by tests).
 * -------------------------------------------------------------------------- */

export type Mp4Info = {
  isMp4: boolean;
  hasFtyp: boolean;
  hasMoov: boolean;
  hasAvc1: boolean;
  videoCodec: string | null;
  width: number | null;
  height: number | null;
  timescale: number | null;
  durationTicks: number | null;
  durationMs: number | null;
  frameCount: number | null;
  brands: string[];
};

type Mp4Box = { type: string; start: number; dataStart: number; end: number };

function readU16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) |
      ((bytes[offset + 1] ?? 0) << 16) |
      ((bytes[offset + 2] ?? 0) << 8) |
      (bytes[offset + 3] ?? 0)) >>>
    0
  );
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let index = 0; index < length; index += 1) {
    const code = bytes[start + index];
    if (code === undefined || code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function readBoxes(bytes: Uint8Array, start: number, end: number): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    let size = readU32(bytes, offset);
    const type = readAscii(bytes, offset + 4, 4);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      const high = readU32(bytes, offset + 8);
      const low = readU32(bytes, offset + 12);
      size = high * 0x100000000 + low;
      header = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < header || offset + size > end) break;
    boxes.push({ type, start: offset, dataStart: offset + header, end: offset + size });
    offset += size;
  }
  return boxes;
}

const MP4_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'udta']);

export function inspectMp4(bytes: Uint8Array): Mp4Info {
  const info: Mp4Info = {
    isMp4: false,
    hasFtyp: false,
    hasMoov: false,
    hasAvc1: false,
    videoCodec: null,
    width: null,
    height: null,
    timescale: null,
    durationTicks: null,
    durationMs: null,
    frameCount: null,
    brands: [],
  };

  const walk = (start: number, end: number): void => {
    for (const box of readBoxes(bytes, start, end)) {
      if (box.type === 'ftyp') {
        info.hasFtyp = true;
        info.isMp4 = true;
        const major = readAscii(bytes, box.dataStart, 4);
        if (major) info.brands.push(major);
        for (let offset = box.dataStart + 8; offset + 4 <= box.end; offset += 4) {
          const brand = readAscii(bytes, offset, 4);
          if (brand) info.brands.push(brand);
        }
      } else if (box.type === 'moov') {
        info.hasMoov = true;
        walk(box.dataStart, box.end);
      } else if (MP4_CONTAINERS.has(box.type)) {
        walk(box.dataStart, box.end);
      } else if (box.type === 'mvhd') {
        const version = bytes[box.dataStart] ?? 0;
        if (version === 1) {
          info.timescale = readU32(bytes, box.dataStart + 20);
          const high = readU32(bytes, box.dataStart + 24);
          const low = readU32(bytes, box.dataStart + 28);
          info.durationTicks = high * 0x100000000 + low;
        } else {
          info.timescale = readU32(bytes, box.dataStart + 12);
          info.durationTicks = readU32(bytes, box.dataStart + 16);
        }
        if (info.timescale && info.timescale > 0 && info.durationTicks !== null) {
          info.durationMs = Math.round((info.durationTicks / info.timescale) * 1000);
        }
      } else if (box.type === 'stts') {
        const entryCount = readU32(bytes, box.dataStart + 4);
        let total = 0;
        let offset = box.dataStart + 8;
        for (let index = 0; index < entryCount; index += 1) {
          if (offset + 8 > box.end) break;
          total += readU32(bytes, offset);
          offset += 8;
        }
        info.frameCount = (info.frameCount ?? 0) + total;
      } else if (box.type === 'stsd') {
        const entryCount = readU32(bytes, box.dataStart + 4);
        const entries = readBoxes(bytes, box.dataStart + 8, box.end).slice(0, entryCount);
        for (const entry of entries) {
          if (entry.type === 'avc1' || entry.type === 'avc3') {
            if (entry.type === 'avc1') info.hasAvc1 = true;
            info.videoCodec = entry.type;
            if (entry.dataStart + 28 <= entry.end) {
              info.width = readU16(bytes, entry.dataStart + 24);
              info.height = readU16(bytes, entry.dataStart + 26);
            }
          }
        }
      }
    }
  };

  try {
    walk(0, bytes.length);
  } catch {
    info.isMp4 = false;
  }
  return info;
}

export function isValidH264Mp4(bytes: Uint8Array): boolean {
  const info = inspectMp4(bytes);
  return (
    info.isMp4 &&
    info.hasFtyp &&
    info.hasMoov &&
    info.hasAvc1 &&
    info.videoCodec === 'avc1' &&
    typeof info.width === 'number' &&
    info.width > 0 &&
    typeof info.height === 'number' &&
    info.height > 0
  );
}

/* -------------------------------------------------------------------------- *
 * Public renderer.
 * -------------------------------------------------------------------------- */

export const localRenderer: ContentRenderer = {
  async render(request: RenderRequest): Promise<RenderResult> {
    if (request.format === 'single_image') {
      const slide = renderPngSlide(request.caption, 0);
      return {
        media: [
          {
            bytes: slide.bytes,
            contentType: 'image/png',
            kind: 'image',
          },
        ],
        metadata: {
          width: slide.width,
          height: slide.height,
          fps: 0,
          frames: 1,
          durationMs: 0,
        },
      };
    }

    if (request.format === 'carousel') {
      const requested = request.slideCount ?? 2;
      const count = Math.min(10, Math.max(2, Math.trunc(requested)));
      const slides = Array.from({ length: count }, (_, index) =>
        renderPngSlide(request.caption, index),
      );
      return {
        media: slides.map((slide) => ({
          bytes: slide.bytes,
          contentType: 'image/png' as const,
          kind: 'carousel_slide' as const,
        })),
        metadata: {
          width: IMAGE_WIDTH,
          height: IMAGE_HEIGHT,
          fps: 0,
          frames: slides.length,
          durationMs: 0,
        },
      };
    }

    if (request.format === 'reel') {
      if (request.reelPlan !== undefined && request.reelPlan !== null) {
        const scripted = await renderScriptedReel(request.reelPlan, request.scriptedReelOptions);
        return {
          media: [{ bytes: scripted.bytes, contentType: 'video/mp4', kind: 'reel' }],
          metadata: {
            width: scripted.width,
            height: scripted.height,
            fps: scripted.fps,
            frames: scripted.frames,
            durationMs: scripted.durationMs,
          },
        };
      }
      return renderReel(request.caption);
    }

    throw new Error(`Unknown content format: ${String((request as { format?: unknown }).format)}`);
  },
};

export function createLocalRenderer(): ContentRenderer {
  return {
    render: (request) => localRenderer.render(request),
  };
}
