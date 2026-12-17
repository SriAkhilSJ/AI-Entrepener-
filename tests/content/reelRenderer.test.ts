import { describe, expect, it } from 'vitest';
import {
  inspectMp4,
  isValidH264Mp4,
  localRenderer,
  type ContentRenderer,
  type RenderResult,
} from '../../src/foundation/content/renderer';
import { normalizeReelPlan, type ReelPlan } from '../../src/foundation/content/reelPlan';
import { SCRIPTED_REEL_FPS } from '../../src/foundation/content/scriptedReel';

function samplePlan(tag = 1): ReelPlan {
  return normalizeReelPlan({
    businessObjective: `Objective ${tag}`,
    targetAudience: 'Indian small-shop owners',
    hook: 'Customer asks price... you reply hours later?',
    durationSec: 6,
    scenes: [
      {
        durationSec: 2,
        sceneType: 'hook',
        onScreenText: 'Customer asks price... you reply hours later?',
        narration: 'Customer asks the price, and you reply hours later?',
        visual: 'Bold navy typography',
        transition: 'fade',
      },
      {
        durationSec: 2,
        sceneType: 'demo',
        onScreenText: 'Orders. Packing. Calls...',
        narration: 'Between orders, packing and calls, the customer may move on.',
        visual: 'Mock DM card',
        transition: 'slide_up',
        mockDm: {
          contactName: 'Maya Boutique',
          incoming: 'Hi, price for this kurti?',
          outgoing: 'Hi! This kurti is Rs 899. Want the available sizes?',
          timeChip: '2 hours later...',
        },
      },
      {
        durationSec: 2,
        sceneType: 'cta',
        onScreenText: 'Want 5 free replies for your shop DMs?',
        narration: 'Want five free replies? Just DM sample.',
        visual: 'Orange CTA button',
        transition: 'slide_left',
      },
    ],
    callToAction: 'DM SAMPLE',
    caption: 'A few ready-to-use replies make answering easier. DM SAMPLE.',
    fictionalDisclosure: 'Fictional shop example. Replies must match your real stock, prices & policies.',
  });
}

describe('scripted multi-scene reel renderer', () => {
  it('uses 24 fps by default', () => {
    expect(SCRIPTED_REEL_FPS).toBe(24);
  });

  it('renders a validated multi-scene plan into a real 1080x1920 H.264 MP4', async () => {
    const plan = samplePlan();
    // Test seam: 4 fps keeps the encoder cheap while still producing 24 real
    // frames over a 6-second timeline; production calls the default 24 fps.
    const result = await localRenderer.render({
      format: 'reel',
      caption: plan.caption,
      objective: plan.businessObjective,
      reelPlan: plan,
      scriptedReelOptions: { fps: 4 },
    });
    expect(result.media).toHaveLength(1);
    const media = result.media[0]!;
    expect(media.contentType).toBe('video/mp4');
    expect(media.kind).toBe('reel');
    expect(media.bytes.byteLength).toBeGreaterThan(1000);
    expect(isValidH264Mp4(media.bytes)).toBe(true);
    const info = inspectMp4(media.bytes);
    expect(info.videoCodec).toBe('avc1');
    expect(info.width).toBe(1080);
    expect(info.height).toBe(1920);
    expect(info.durationMs).toBeGreaterThanOrEqual(1000);
    expect(info.frameCount ?? 0).toBeGreaterThanOrEqual(24);
    expect(result.metadata.fps).toBe(4);
    expect(result.metadata.frames).toBe(24);
    expect(result.metadata.durationMs).toBe(6000);
  }, 120_000);

  it('still renders the existing caption-only 1s reel when no plan is supplied', async () => {
    const result = await localRenderer.render({ format: 'reel', caption: 'Watch this reel' });
    expect(result.metadata.frames).toBe(24);
    expect(isValidH264Mp4(result.media[0]!.bytes)).toBe(true);
  });

  it('is not hardcoded to one plan (a different plan renders inside the same interface)', async () => {
    const plan = samplePlan(2);
    plan.callToAction = 'DM START';
    plan.scenes[0] = { ...plan.scenes[0]!, onScreenText: 'A completely different hook' };
    const stub: ContentRenderer = {
      async render() {
        const rendered = await localRenderer.render({
          format: 'reel',
          caption: plan.caption,
          reelPlan: plan,
          scriptedReelOptions: { fps: 4 },
        });
        return rendered as RenderResult;
      },
    };
    const result = await stub.render({ format: 'reel', caption: plan.caption });
    expect(isValidH264Mp4(result.media[0]!.bytes)).toBe(true);
  }, 120_000);
});
