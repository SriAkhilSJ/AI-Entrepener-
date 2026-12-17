/**
 * Scripted multi-scene vertical Reel renderer (local, zero external calls).
 *
 * Turns a validated ReelPlan into a 1080x1920 H.264/avc1 MP4 using only Node +
 * the existing bundled `h264-mp4-encoder` WASM (the same encoder the built-in
 * local renderer uses). The renderer paints:
 *   - timed scenes with entrance transitions (cut / fade / slide_up / slide_left)
 *   - high-contrast 5x7 bitmap typography with automatic wrapping and fitting
 *   - mock DM chat cards for scene.mockDm (clearly labelled fictional when the
 *     plan carries fictionalDisclosure)
 *   - burned-in narration captions (the video is understandable with sound off)
 *   - Instagram-safe content margins, a progress bar and disclosure badge
 *
 * The output is video-only (no audio track): the production app has no TTS or
 * audio-generation provider, so narration is carried as on-screen text/captions.
 */

import type { ReelPlan, ReelScene } from './reelPlan';

export const SCRIPTED_REEL_WIDTH = 1080;
export const SCRIPTED_REEL_HEIGHT = 1920;
export const SCRIPTED_REEL_FPS = 24;

type Rgb = readonly [number, number, number];
type Frame = Uint8Array;

const CREAM: Rgb = [251, 246, 236];
const INK: Rgb = [22, 34, 53];
const NAVY: Rgb = [15, 27, 45];
const NAVY_2: Rgb = [18, 38, 58];
const ORANGE: Rgb = [240, 138, 75];
const ORANGE_DEEP: Rgb = [217, 100, 43];
const GREEN: Rgb = [31, 111, 80];
const WHITE: Rgb = [255, 255, 255];
const CHIP_BG: Rgb = [244, 227, 203];
const CHIP_TEXT: Rgb = [154, 76, 23];
const CAPTION_BG: Rgb = [8, 15, 27];

// 5x7 bitmap glyphs (uppercase, digits and common punctuation).
// prettier-ignore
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
  '+': '00000/00100/00100/11111/00100/00100/00000',
  '=': '00000/00000/11111/00000/11111/00000/00000',
  '%': '11001/11010/00010/00100/01000/01011/10011',
  '*': '00000/10101/01110/11111/01110/10101/00000',
  '<': '00010/00100/01000/10000/01000/00100/00010',
  '>': '01000/00100/00010/00001/00010/00100/01000',
  '[': '01110/01000/01000/01000/01000/01000/01110',
  ']': '01110/00010/00010/00010/00010/00010/01110',
  '_': '00000/00000/00000/00000/00000/00000/11111',
  '|': '00100/00100/00100/00100/00100/00100/00100',
  '~': '00000/00000/01000/10101/00010/00000/00000',
};

function normalizeText(text: string): string {
  return text
    .replace(/₹/g, 'RS ')
    .replace(/…/g, '...')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[•·]/g, '-')
    .replace(/[→➡]/g, '>')
    .replace(/[✓✔]/g, '+')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function glyphFor(char: string): string[] {
  return (GLYPHS[char] ?? GLYPHS['?'] ?? GLYPHS[' ']!).split('/');
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function seg(t: number, start: number, end: number): number {
  if (end <= start) return t >= end ? 1 : 0;
  return clamp01((t - start) / (end - start));
}

function easeOut(value: number): number {
  return 1 - Math.pow(1 - clamp01(value), 3);
}

function mixColor(a: Rgb, b: Rgb, t: number): Rgb {
  const p = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * p),
    Math.round(a[1] + (b[1] - a[1]) * p),
    Math.round(a[2] + (b[2] - a[2]) * p),
  ];
}

/* -------------------------------------------------------------------------- *
 * Pixel primitives (RGBA, alpha is left opaque; alpha parameter blends colour).
 * -------------------------------------------------------------------------- */

function fillRect(
  frame: Frame,
  x: number,
  y: number,
  width: number,
  height: number,
  color: Rgb,
  alpha = 1,
): void {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(SCRIPTED_REEL_WIDTH, Math.round(x + width));
  const y1 = Math.min(SCRIPTED_REEL_HEIGHT, Math.round(y + height));
  if (x1 <= x0 || y1 <= y0) return;
  const a = clamp01(alpha);
  if (a <= 0) return;
  if (a >= 0.999) {
    for (let yy = y0; yy < y1; yy += 1) {
      let index = (yy * SCRIPTED_REEL_WIDTH + x0) * 4;
      for (let xx = x0; xx < x1; xx += 1) {
        frame[index] = color[0];
        frame[index + 1] = color[1];
        frame[index + 2] = color[2];
        frame[index + 3] = 255;
        index += 4;
      }
    }
    return;
  }
  const inv = 1 - a;
  for (let yy = y0; yy < y1; yy += 1) {
    let index = (yy * SCRIPTED_REEL_WIDTH + x0) * 4;
    for (let xx = x0; xx < x1; xx += 1) {
      frame[index] = Math.round(frame[index]! * inv + color[0] * a);
      frame[index + 1] = Math.round(frame[index + 1]! * inv + color[1] * a);
      frame[index + 2] = Math.round(frame[index + 2]! * inv + color[2] * a);
      frame[index + 3] = 255;
      index += 4;
    }
  }
}

function fillCircle(
  frame: Frame,
  cx: number,
  cy: number,
  radius: number,
  color: Rgb,
  alpha = 1,
): void {
  const r = Math.max(0, radius);
  for (let dy = -Math.floor(r); dy <= Math.floor(r); dy += 1) {
    const half = Math.sqrt(Math.max(0, r * r - dy * dy));
    fillRect(frame, cx - half, cy + dy, half * 2, 1, color, alpha);
  }
}

function fillRoundedRect(
  frame: Frame,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  color: Rgb,
  alpha = 1,
  corners: { topLeft?: boolean; topRight?: boolean; bottomLeft?: boolean; bottomRight?: boolean } = {},
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const tl = corners.topLeft !== false;
  const tr = corners.topRight !== false;
  const bl = corners.bottomLeft !== false;
  const br = corners.bottomRight !== false;
  if (r <= 0.5) {
    fillRect(frame, x, y, width, height, color, alpha);
    return;
  }
  const top = Math.round(y);
  const bottom = Math.round(y + height);
  const left = Math.round(x);
  const right = Math.round(x + width);
  for (let yy = top; yy < bottom; yy += 1) {
    let insetLeft = 0;
    let insetRight = 0;
    const fromTop = yy - top;
    const fromBottom = bottom - 1 - yy;
    if (tl && fromTop < r) insetLeft = Math.max(insetLeft, Math.round(r - Math.sqrt(Math.max(0, r * r - (r - fromTop) ** 2))));
    if (bl && fromBottom < r) insetLeft = Math.max(insetLeft, Math.round(r - Math.sqrt(Math.max(0, r * r - (r - fromBottom) ** 2))));
    if (tr && fromTop < r) insetRight = Math.max(insetRight, Math.round(r - Math.sqrt(Math.max(0, r * r - (r - fromTop) ** 2))));
    if (br && fromBottom < r) insetRight = Math.max(insetRight, Math.round(r - Math.sqrt(Math.max(0, r * r - (r - fromBottom) ** 2))));
    fillRect(frame, left + insetLeft, yy, right - left - insetLeft - insetRight, 1, color, alpha);
  }
}

function drawText(
  frame: Frame,
  text: string,
  x: number,
  y: number,
  scale: number,
  color: Rgb,
  alpha = 1,
): void {
  const clean = text;
  let cursorX = x;
  for (const char of clean) {
    if (char === ' ') {
      cursorX += 6 * scale;
      continue;
    }
    const rows = glyphFor(char);
    for (let row = 0; row < rows.length; row += 1) {
      const bits = rows[row] ?? '00000';
      for (let col = 0; col < 5; col += 1) {
        if (bits[col] !== '1') continue;
        fillRect(frame, cursorX + col * scale, y + row * scale, scale, scale, color, alpha);
      }
    }
    cursorX += 6 * scale;
  }
}

function measureText(text: string, scale: number): number {
  if (text.length === 0) return 0;
  return text.length * 6 * scale - scale;
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = normalizeText(text);
  if (clean === '') return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (word.length > maxChars) {
      if (current !== '') {
        lines.push(current);
        current = '';
      }
      for (let offset = 0; offset < word.length; offset += maxChars) {
        lines.push(word.slice(offset, offset + maxChars));
      }
      continue;
    }
    const candidate = current === '' ? word : `${current} ${word}`;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current !== '') lines.push(current);
      current = word;
    }
  }
  if (current !== '') lines.push(current);
  return lines;
}

type FittedText = { scale: number; lines: string[]; lineHeight: number; height: number };

function fitText(
  text: string,
  maxWidth: number,
  maxHeight: number,
  maxScale: number,
  minScale = 2,
  maxLines = 8,
): FittedText {
  const clean = normalizeText(text);
  for (let scale = maxScale; scale >= minScale; scale -= 1) {
    const maxChars = Math.max(2, Math.floor((maxWidth + scale) / (6 * scale)));
    const lines = wrapText(clean, maxChars);
    if (lines.length > maxLines) continue;
    const lineHeight = 9 * scale;
    const height = lines.length * lineHeight - 2 * scale;
    if (height <= maxHeight) {
      return { scale, lines, lineHeight, height };
    }
  }
  // Last resort: truncate at minScale.
  const maxChars = Math.max(2, Math.floor((maxWidth + minScale) / (6 * minScale)));
  let lines = wrapText(clean, maxChars);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    const last = lines[maxLines - 1] ?? '';
    lines[maxLines - 1] = `${last.slice(0, Math.max(0, maxChars - 3))}...`;
  }
  const lineHeight = 9 * minScale;
  const height = lines.length * lineHeight - 2 * minScale;
  return { scale: minScale, lines, lineHeight, height };
}

function drawFitted(
  frame: Frame,
  fitted: FittedText,
  options: {
    y: number;
    centerX?: number;
    x?: number;
    color: Rgb;
    lastLineColor?: Rgb;
    alpha?: number;
    offsetX?: number;
    offsetY?: number;
  },
): void {
  const alpha = options.alpha ?? 1;
  if (alpha <= 0) return;
  let y = options.y + (options.offsetY ?? 0);
  fitted.lines.forEach((line, index) => {
    const width = measureText(line, fitted.scale);
    const x =
      options.centerX !== undefined
        ? Math.round(options.centerX - width / 2)
        : (options.x ?? 84);
    const color =
      options.lastLineColor !== undefined && index === fitted.lines.length - 1 && fitted.lines.length > 1
        ? options.lastLineColor
        : options.color;
    drawText(frame, line, x + (options.offsetX ?? 0), y, fitted.scale, color, alpha);
    y += fitted.lineHeight;
  });
}

/* -------------------------------------------------------------------------- *
 * Backgrounds (pre-computed once per render).
 * -------------------------------------------------------------------------- */

function createGradientBackground(top: Rgb, bottom: Rgb, warmGlow: Rgb): Frame {
  const buffer = new Uint8Array(SCRIPTED_REEL_WIDTH * SCRIPTED_REEL_HEIGHT * 4);
  for (let y = 0; y < SCRIPTED_REEL_HEIGHT; y += 1) {
    const base = mixColor(top, bottom, y / (SCRIPTED_REEL_HEIGHT - 1));
    let index = y * SCRIPTED_REEL_WIDTH * 4;
    for (let x = 0; x < SCRIPTED_REEL_WIDTH; x += 1) {
      // Soft corner glows without a per-frame blur.
      const gx = (x - 940) / 620;
      const gy = (y - 120) / 700;
      const glow = Math.max(0, 1 - (gx * gx + gy * gy)) * 0.20;
      const wx = (x - 60) / 620;
      const wy = (y - 1560) / 620;
      const warm = Math.max(0, 1 - (wx * wx + wy * wy)) * 0.22;
      buffer[index] = Math.min(255, Math.round(base[0] * (1 - glow - warm) + 31 * glow + warmGlow[0] * warm));
      buffer[index + 1] = Math.min(255, Math.round(base[1] * (1 - glow - warm) + 111 * glow + warmGlow[1] * warm));
      buffer[index + 2] = Math.min(255, Math.round(base[2] * (1 - glow - warm) + 80 * glow + warmGlow[2] * warm));
      buffer[index + 3] = 255;
      index += 4;
    }
  }
  return buffer;
}

/* -------------------------------------------------------------------------- *
 * Plan timeline.
 * -------------------------------------------------------------------------- */

type TimelineScene = {
  scene: ReelScene;
  index: number;
  startSec: number;
  endSec: number;
  durationSec: number;
};

export type ReelTimeline = {
  fps: number;
  frameCount: number;
  durationMs: number;
  scenes: TimelineScene[];
};

export function buildReelTimeline(plan: ReelPlan, fps = SCRIPTED_REEL_FPS): ReelTimeline {
  let startFrame = 0;
  const scenes: TimelineScene[] = plan.scenes.map((scene, index) => {
    const frames = Math.max(1, Math.round(scene.durationSec * fps));
    const startSec = startFrame / fps;
    const endSec = (startFrame + frames) / fps;
    startFrame += frames;
    return {
      scene,
      index,
      startSec,
      endSec,
      durationSec: endSec - startSec,
    };
  });
  return {
    fps,
    frameCount: startFrame,
    durationMs: Math.round((startFrame / fps) * 1000),
    scenes,
  };
}

/* -------------------------------------------------------------------------- *
 * Scene composition.
 * -------------------------------------------------------------------------- */

const SAFE_X = 84;
const SAFE_WIDTH = SCRIPTED_REEL_WIDTH - SAFE_X * 2;
const BOTTOM_CONTENT_Y = 1320;
const DISCLOSURE_Y = 1366;
const PROGRESS_BAR_Y = 1480;

function applyTransition(
  scene: ReelScene,
  localT: number,
): { alpha: number; dx: number; dy: number } {
  const p = easeOut(seg(localT, 0, 0.42));
  switch (scene.transition) {
    case 'cut':
      return { alpha: 1, dx: 0, dy: 0 };
    case 'slide_up':
      return { alpha: Math.max(0.25, p), dx: 0, dy: (1 - p) * 64 };
    case 'slide_left':
      return { alpha: Math.max(0.25, p), dx: (1 - p) * 64, dy: 0 };
    case 'fade':
    default:
      return { alpha: p, dx: 0, dy: 0 };
  }
}

function drawChrome(
  frame: Frame,
  plan: ReelPlan,
  timeline: ReelTimeline,
  frameIndex: number,
): void {
  const hasDisclosure = typeof plan.fictionalDisclosure === 'string' && plan.fictionalDisclosure.trim() !== '';
  if (hasDisclosure) {
    const label = 'FICTIONAL EXAMPLE';
    const scale = 3;
    const textWidth = measureText(label, scale);
    fillRoundedRect(frame, 64, 176, textWidth + 46, 48, 24, NAVY, 0.55);
    fillRoundedRect(frame, 64, 176, textWidth + 46, 48, 24, CREAM, 0.11);
    drawText(frame, label, 64 + 23, 176 + 14, scale, CREAM, 0.82);
  }

  // Progress bar.
  const barW = SAFE_WIDTH;
  fillRoundedRect(frame, SAFE_X, PROGRESS_BAR_Y, barW, 8, 4, CREAM, 0.20);
  const progress = timeline.frameCount <= 1 ? 0 : clamp01((frameIndex + 1) / timeline.frameCount);
  if (progress > 0) {
    fillRoundedRect(frame, SAFE_X, PROGRESS_BAR_Y, Math.max(8, barW * progress), 8, 4, ORANGE, 0.95);
  }

  if (hasDisclosure && plan.fictionalDisclosure) {
    const fitted = fitText(plan.fictionalDisclosure, SAFE_WIDTH, 70, 3, 2, 2);
    drawFitted(frame, fitted, {
      y: DISCLOSURE_Y,
      centerX: SCRIPTED_REEL_WIDTH / 2,
      color: CREAM,
      alpha: 0.62,
    });
  }
}

function drawNarration(
  frame: Frame,
  narration: string,
  alpha: number,
  dy: number,
): void {
  if (narration.trim() === '') return;
  const fitted = fitText(narration, SAFE_WIDTH - 76, 170, 4, 2, 3);
  const paddingY = 26;
  const boxHeight = fitted.height + paddingY * 2;
  const boxY = BOTTOM_CONTENT_Y - boxHeight + dy;
  fillRoundedRect(frame, SAFE_X, boxY, SAFE_WIDTH, boxHeight, 28, CAPTION_BG, 0.72 * alpha);
  fillRoundedRect(frame, SAFE_X, boxY, 10, boxHeight, 5, ORANGE, 0.9 * alpha);
  drawFitted(frame, fitted, {
    y: boxY + paddingY,
    centerX: SCRIPTED_REEL_WIDTH / 2,
    color: CREAM,
    alpha: 0.96 * alpha,
    offsetY: 0,
  });
}

function initialsFromName(name: string): string {
  const words = normalizeText(name).split(' ').filter(Boolean);
  const initials = words.slice(0, 2).map((word) => word[0] ?? '').join('');
  return initials === '' ? 'DM' : initials.slice(0, 3);
}

function drawMockDmScene(
  frame: Frame,
  scene: ReelScene,
  localT: number,
  durationSec: number,
  transition: { alpha: number; dx: number; dy: number },
): void {
  const dm = scene.mockDm;
  if (!dm) return;
  const dx = transition.dx;
  const dy = transition.dy;

  // Top headline.
  const headline = fitText(scene.onScreenText, SAFE_WIDTH, 120, 6, 3, 2);
  drawFitted(frame, headline, {
    y: 276 + dy,
    centerX: SCRIPTED_REEL_WIDTH / 2 + dx,
    color: CREAM,
    lastLineColor: ORANGE,
    alpha: transition.alpha,
  });

  // Phone card.
  const panelX = 110;
  const panelY = 426;
  const panelW = 860;
  const panelH = 716;
  const panelAlpha = Math.min(1, transition.alpha + 0.25);
  fillRoundedRect(frame, panelX + dx, panelY + dy, panelW, panelH, 56, CREAM, panelAlpha);
  // Header: round top corners, square bottom edge.
  fillRoundedRect(frame, panelX + dx, panelY + dy, panelW, 120, 56, NAVY_2, panelAlpha, {
    topLeft: true,
    topRight: true,
    bottomLeft: false,
    bottomRight: false,
  });
  fillRect(frame, panelX + 1 + dx, panelY + 60 + dy, panelW - 2, 60, NAVY_2, panelAlpha);

  // Avatar + header labels.
  const avatarCx = panelX + 78 + dx;
  const avatarCy = panelY + 60 + dy;
  fillCircle(frame, avatarCx, avatarCy, 40, ORANGE, panelAlpha);
  fillCircle(frame, avatarCx, avatarCy, 32, CREAM, panelAlpha);
  const initials = dm.contactInitials ? normalizeText(dm.contactInitials).slice(0, 3) : initialsFromName(dm.contactName);
  const initialsScale = initials.length >= 3 ? 3 : 4;
  drawText(
    frame,
    initials,
    avatarCx - measureText(initials, initialsScale) / 2,
    avatarCy - (7 * initialsScale) / 2,
    initialsScale,
    CHIP_TEXT,
    panelAlpha,
  );
  drawText(frame, normalizeText(dm.contactName), panelX + 142 + dx, panelY + 30 + dy, 4, CREAM, panelAlpha);
  drawText(frame, 'FICTIONAL DEMO CHAT', panelX + 144 + dx, panelY + 78 + dy, 2, CREAM, 0.66 * panelAlpha);
  for (let dot = 0; dot < 3; dot += 1) {
    fillCircle(frame, panelX + panelW - 42 + dx, panelY + 46 + dot * 20 + dy, 4, CREAM, 0.72 * panelAlpha);
  }

  // Incoming bubble.
  const incomingP = easeOut(seg(localT, durationSec * 0.10, durationSec * 0.10 + 0.32));
  if (incomingP > 0) {
    const bubbleText = fitText(dm.incoming, 520, 190, 4, 3, 4);
    const padX = 28;
    const padY = 22;
    const bubbleW = Math.max(measureText(bubbleText.lines[0] ?? '', bubbleText.scale), ...bubbleText.lines.map((line) => measureText(line, bubbleText.scale))) + padX * 2;
    const bubbleH = bubbleText.height + padY * 2;
    const bubbleX = panelX + 34 + dx;
    const bubbleY = panelY + 152 + (1 - incomingP) * 22 + dy;
    fillRoundedRect(frame, bubbleX, bubbleY, Math.min(bubbleW, 600), bubbleH, 26, WHITE, incomingP * panelAlpha, {
      topLeft: false,
      topRight: true,
      bottomLeft: true,
      bottomRight: true,
    });
    let lineY = bubbleY + padY;
    for (const line of bubbleText.lines) {
      drawText(frame, line, bubbleX + padX, lineY, bubbleText.scale, INK, incomingP * panelAlpha);
      lineY += bubbleText.lineHeight;
    }
  }

  // Time chip.
  const chipTop = panelY + 356;
  if (dm.timeChip && dm.timeChip.trim() !== '') {
    const chipP = easeOut(seg(localT, durationSec * 0.34, durationSec * 0.34 + 0.30));
    if (chipP > 0) {
      const chip = fitText(dm.timeChip, 420, 60, 3, 2, 1);
      const chipW = measureText(chip.lines[0] ?? '', chip.scale) + 52;
      const chipH = 52;
      const cx = SCRIPTED_REEL_WIDTH / 2 - chipW / 2 + dx;
      const cy = chipTop + (1 - chipP) * 14 + dy;
      fillRoundedRect(frame, cx, cy, chipW, chipH, 26, CHIP_BG, chipP * panelAlpha);
      drawText(
        frame,
        chip.lines[0] ?? '',
        SCRIPTED_REEL_WIDTH / 2 - measureText(chip.lines[0] ?? '', chip.scale) / 2 + dx,
        cy + 15,
        chip.scale,
        CHIP_TEXT,
        chipP * panelAlpha,
      );
    }
  }

  // Outgoing ready reply.
  if (dm.outgoing && dm.outgoing.trim() !== '') {
    const outP = easeOut(seg(localT, durationSec * 0.56, durationSec * 0.56 + 0.34));
    if (outP > 0) {
      const label = dm.outgoingLabel ?? 'READY REPLY';
      const labelFitted = fitText(label, 300, 40, 2, 2, 1);
      const labelText = labelFitted.lines[0] ?? label;
      const labelW = measureText(labelText, 2) + 34;
      const labelX = panelX + panelW - 34 - labelW + dx;
      const labelY = panelY + 410 + dy;
      fillRoundedRect(frame, labelX, labelY, labelW, 38, 19, ORANGE, outP * panelAlpha);
      drawText(frame, labelText, labelX + 17, labelY + 11, 2, INK, outP * panelAlpha);

      const reply = fitText(dm.outgoing, 640, 206, 4, 3, 4);
      const padX = 28;
      const padY = 22;
      const bubbleW =
        Math.max(...reply.lines.map((line) => measureText(line, reply.scale))) + padX * 2;
      const bubbleH = reply.height + padY * 2;
      const bubbleX = panelX + panelW - 34 - bubbleW + dx;
      const bubbleY = panelY + 464 + (1 - outP) * 24 + dy;
      fillRoundedRect(frame, bubbleX, bubbleY, bubbleW, bubbleH, 26, GREEN, outP * panelAlpha, {
        topLeft: true,
        topRight: true,
        bottomLeft: true,
        bottomRight: false,
      });
      let lineY = bubbleY + padY;
      for (const line of reply.lines) {
        drawText(frame, line, bubbleX + padX, lineY, reply.scale, CREAM, outP * panelAlpha);
        lineY += reply.lineHeight;
      }
    }
  }
}

function drawHeadlineScene(
  frame: Frame,
  scene: ReelScene,
  transition: { alpha: number; dx: number; dy: number },
  plan: ReelPlan,
  isCta: boolean,
): void {
  const dx = transition.dx;
  const dy = transition.dy;
  if (isCta) {
    const eyebrow = 'AI FOUNDER';
    const eyebrowScale = 3;
    const eyebrowW = measureText(eyebrow, eyebrowScale);
    drawText(
      frame,
      eyebrow,
      SCRIPTED_REEL_WIDTH / 2 - eyebrowW / 2 + dx,
      322 + dy,
      eyebrowScale,
      ORANGE,
      transition.alpha,
    );

    const headline = fitText(scene.onScreenText, SAFE_WIDTH, 360, 8, 4, 4);
    const headlineY = 410 + Math.max(0, (360 - headline.height) / 2) + dy;
    drawFitted(frame, headline, {
      y: headlineY,
      centerX: SCRIPTED_REEL_WIDTH / 2 + dx,
      color: CREAM,
      lastLineColor: ORANGE,
      alpha: transition.alpha,
    });

    // CTA button.
    const cta = fitText(plan.callToAction, 760, 90, 5, 4, 1);
    const ctaText = cta.lines[0] ?? normalizeText(plan.callToAction);
    const ctaTextW = measureText(ctaText, cta.scale);
    const btnW = Math.min(880, ctaTextW + 132);
    const btnH = 132;
    const btnX = SCRIPTED_REEL_WIDTH / 2 - btnW / 2 + dx;
    const btnY = 846 + dy;
    fillRoundedRect(frame, btnX, btnY, btnW, btnH, 66, ORANGE, transition.alpha);
    drawText(
      frame,
      ctaText,
      SCRIPTED_REEL_WIDTH / 2 - ctaTextW / 2 + dx,
      btnY + (btnH - 7 * cta.scale) / 2,
      cta.scale,
      INK,
      transition.alpha,
    );
    return;
  }

  // Hook / context / benefit / reveal / offer headline card.
  const headline = fitText(scene.onScreenText, SAFE_WIDTH, 420, 8, 4, 4);
  const blockTop = 360 + Math.max(0, (420 - headline.height) / 2) + dy;
  drawFitted(frame, headline, {
    y: blockTop,
    centerX: SCRIPTED_REEL_WIDTH / 2 + dx,
    color: CREAM,
    lastLineColor: ORANGE,
    alpha: transition.alpha,
  });

  const accentY = Math.min(900, blockTop + headline.height + 48);
  const accentW = 190;
  fillRoundedRect(
    frame,
    SCRIPTED_REEL_WIDTH / 2 - accentW / 2 + dx,
    accentY,
    accentW,
    10,
    5,
    ORANGE,
    0.9 * transition.alpha,
  );

  if (scene.sceneType === 'demo' && !scene.mockDm) {
    // A small generic demo card for demo scenes the model wrote without mockDm.
    const cardW = 700;
    const cardH = 160;
    const cardX = SCRIPTED_REEL_WIDTH / 2 - cardW / 2 + dx;
    const cardY = 830 + dy;
    fillRoundedRect(frame, cardX, cardY, cardW, cardH, 32, CREAM, 0.95 * transition.alpha);
    fillCircle(frame, cardX + 70, cardY + 80, 34, ORANGE, transition.alpha);
    drawText(frame, 'DM', cardX + 48, cardY + 68, 3, INK, transition.alpha);
    const demoLabel = fitText('DEMO: ONE CLEAR NEXT STEP', cardW - 190, 90, 3, 2, 2);
    drawFitted(frame, demoLabel, {
      y: cardY + 46,
      x: cardX + 136,
      color: INK,
      alpha: transition.alpha,
    });
  }
}

function drawScene(
  frame: Frame,
  plan: ReelPlan,
  timeline: ReelTimeline,
  timelineScene: TimelineScene,
  localT: number,
): void {
  const { scene } = timelineScene;
  const transition = applyTransition(scene, localT);
  const isCta = scene.sceneType === 'cta';

  if (scene.mockDm) {
    drawMockDmScene(frame, scene, localT, timelineScene.durationSec, transition);
  } else {
    drawHeadlineScene(frame, scene, transition, plan, isCta);
  }
  drawNarration(frame, scene.narration, transition.alpha, transition.dy);
}

/* -------------------------------------------------------------------------- *
 * Encoder entry point.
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
  default?: { createH264MP4Encoder?: () => Promise<H264EncoderLike> };
};

let scriptedSequence = 0;

async function createEncoder(): Promise<H264EncoderLike> {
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

export type ScriptedReelResult = {
  bytes: Uint8Array;
  width: number;
  height: number;
  fps: number;
  frames: number;
  durationMs: number;
  scenes: number;
};

export type ScriptedReelRenderOptions = {
  /** Test seam: render fewer frames by lowering FPS; production uses 24. */
  fps?: number;
  /** Test seam: render only the first N frames (still validates real frames). */
  maxFrames?: number;
};

export async function renderScriptedReel(
  plan: ReelPlan,
  options: ScriptedReelRenderOptions = {},
): Promise<ScriptedReelResult> {
  const fps = Math.max(1, Math.trunc(options.fps ?? SCRIPTED_REEL_FPS));
  const timeline = buildReelTimeline(plan, fps);
  const frameCount = Math.min(timeline.frameCount, options.maxFrames ?? timeline.frameCount);
  if (frameCount < 24) {
    throw new Error('A scripted reel must render at least 24 frames.');
  }

  const background = createGradientBackground(NAVY, NAVY_2, ORANGE_DEEP);
  const frame = new Uint8Array(SCRIPTED_REEL_WIDTH * SCRIPTED_REEL_HEIGHT * 4);
  const encoder = await createEncoder();
  scriptedSequence += 1;
  try {
    encoder.width = SCRIPTED_REEL_WIDTH;
    encoder.height = SCRIPTED_REEL_HEIGHT;
    encoder.frameRate = fps;
    encoder.kbps = 0;
    encoder.speed = 10;
    encoder.quantizationParameter = 38;
    encoder.groupOfPictures = Math.max(1, fps * 2);
    encoder.temporalDenoise = false;
    encoder.desiredNaluBytes = 0;
    encoder.debug = false;
    encoder.outputFilename = `u4-scripted-reel-${process.pid}-${scriptedSequence}.mp4`;
    encoder.initialize();

    for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
      frame.set(background);
      const t = frameIndex / fps;
      let active = timeline.scenes[timeline.scenes.length - 1]!;
      for (const candidate of timeline.scenes) {
        if (t >= candidate.startSec && t < candidate.endSec) {
          active = candidate;
          break;
        }
      }
      const localT = Math.max(0, t - active.startSec);
      drawScene(frame, plan, timeline, active, localT);
      drawChrome(frame, plan, timeline, frameIndex);
      encoder.addFrameRgba(frame);
    }

    encoder.finalize();
    const bytes = new Uint8Array(encoder.FS.readFile(encoder.outputFilename));
    return {
      bytes,
      width: SCRIPTED_REEL_WIDTH,
      height: SCRIPTED_REEL_HEIGHT,
      fps,
      frames: frameCount,
      durationMs: Math.round((frameCount / fps) * 1000),
      scenes: plan.scenes.length,
    };
  } finally {
    try {
      encoder.delete();
    } catch {
      // Disposal is best-effort; bytes have already been read.
    }
  }
}
