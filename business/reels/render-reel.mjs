/**
 * Deterministic HTML-frame -> H.264 MP4 reel renderer for business assets.
 *
 * Usage:
 *   node business/reels/render-reel.mjs <reel.html> <out.mp4> [fps]
 *
 * The HTML must expose `window.REEL_DURATION` (seconds) and
 * `window.renderFrame(t)`; the script captures 1080x1920 frames from the
 * local Playwright Chromium build and encodes them with the local ffmpeg.
 * No external service, no paid tool, no network call.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const [, , htmlArg, outArg, fpsArg] = process.argv;
if (!htmlArg || !outArg) {
  console.error('Usage: node business/reels/render-reel.mjs <reel.html> <out.mp4> [fps]');
  process.exit(1);
}

const htmlPath = path.resolve(htmlArg);
const outPath = path.resolve(outArg);
const fps = Number(fpsArg) || 24;
const WIDTH = 1080;
const HEIGHT = 1920;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-frames-'));

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  const url = `${pathToFileURL(htmlPath).href}?capture=1`;
  await page.goto(url, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready.then(() => true));

  const duration = await page.evaluate(() => Number(window.REEL_DURATION));
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('HTML reel must define a positive window.REEL_DURATION.');
  }
  const hasRenderer = await page.evaluate(() => typeof window.renderFrame === 'function');
  if (!hasRenderer) {
    throw new Error('HTML reel must define window.renderFrame(t).');
  }

  const frameCount = Math.round(duration * fps);
  const startedAt = Date.now();
  for (let i = 0; i < frameCount; i += 1) {
    const t = i / fps;
    await page.evaluate((time) => window.renderFrame(time), t);
    await page.screenshot({
      path: path.join(tmpDir, `frame-${String(i).padStart(5, '0')}.png`),
      type: 'png',
      clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT },
    });
    if ((i + 1) % 48 === 0 || i === frameCount - 1) {
      console.log(`captured ${i + 1}/${frameCount} frames (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
    }
  }
} finally {
  await browser.close();
}

try {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-framerate', String(fps),
      '-i', path.join(tmpDir, 'frame-%05d.png'),
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', '19',
      '-pix_fmt', 'yuv420p',
      '-profile:v', 'high',
      '-level', '4.2',
      '-movflags', '+faststart',
      '-r', String(fps),
      outPath,
    ],
    { stdio: 'inherit' },
  );
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(JSON.stringify({
  outPath,
  bytes: fs.statSync(outPath).size,
  fps,
  width: WIDTH,
  height: HEIGHT,
}));
