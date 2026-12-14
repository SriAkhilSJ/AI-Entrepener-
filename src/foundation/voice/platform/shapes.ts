/**
 * The platform's request and response shapes, zod-checked (u2-voice).
 *
 * Nothing outside this file knows what Instagram returns. Every response is
 * parsed here before it reaches a handler, so a shape that changed upstream is
 * one plain failure ("Instagram's answer did not look right") rather than a
 * property access on `undefined`.
 *
 * The paths are the unit's contract with the platform:
 *
 *   GET  /me?fields=id,username,expires_at     the token's own identity
 *   POST /{accountRef}/media                   a media container
 *   POST /{accountRef}/media_publish           publish that container
 *   POST /{commentId}/replies                  a reply under a comment
 *   GET  /{accountRef}/comments?since=<iso>    comments newer than the cursor
 *   GET  /{postId}/insights?metric=...         one post's figures
 *
 * The suite never reaches the real host: `tests/voice/platform/stub.ts` is the
 * only thing that answers, and the client refuses to build a live base URL.
 */

import { z } from 'zod';

/** The token's identity, as the platform reports it. */
export const tokenIdentitySchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1).optional(),
  /** Epoch seconds, ISO text, or absent — the platform is inconsistent here. */
  expires_at: z.union([z.string(), z.number()]).optional(),
});
export type TokenIdentity = z.infer<typeof tokenIdentitySchema>;

/**
 * The Facebook Graph path: a user token reaches an Instagram business account
 * only through the Page it is linked to. One row per Page; the first with an
 * `instagram_business_account` is the account this app publishes as.
 */
export const pagesSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1).optional(),
      instagram_business_account: z.object({ id: z.string().min(1) }).optional(),
    }),
  ),
});
export type Pages = z.infer<typeof pagesSchema>;

export const containerSchema = z.object({ id: z.string().min(1) });
export type Container = z.infer<typeof containerSchema>;

export const publishedSchema = z.object({ id: z.string().min(1) });
export type Published = z.infer<typeof publishedSchema>;

/** One comment as the platform reports it. `media` and `mediaId` are both seen. */
export const platformCommentSchema = z.object({
  id: z.string().min(1),
  text: z.string().default(''),
  username: z.string().min(1).default('someone'),
  timestamp: z.string().min(1),
  media: z.object({ id: z.string().min(1) }).optional(),
  mediaId: z.string().min(1).optional(),
});
export type PlatformComment = z.infer<typeof platformCommentSchema>;

export const commentsResponseSchema = z.object({
  data: z.array(platformCommentSchema).default([]),
});
export type CommentsResponse = z.infer<typeof commentsResponseSchema>;

/** One named metric and its readings; the latest reading is what we store. */
export const insightMetricSchema = z.object({
  name: z.string().min(1),
  values: z.array(z.object({ value: z.union([z.number(), z.string()]) })).default([]),
});

export const insightsResponseSchema = z.object({
  data: z.array(insightMetricSchema).default([]),
});
export type InsightsResponse = z.infer<typeof insightsResponseSchema>;

/** The platform's own error sentence; the only thing we ever quote back. */
export const platformErrorSchema = z.object({
  error: z
    .object({
      message: z.string().default(''),
      type: z.string().optional(),
      code: z.union([z.string(), z.number()]).optional(),
    })
    .optional(),
  message: z.string().optional(),
});

/** The metrics this unit reads, mapped to the columns the fact store keeps. */
export const INSIGHT_METRICS = {
  impressions: 'views',
  views: 'views',
  plays: 'views',
  like_count: 'likes',
  likes: 'likes',
  comments_count: 'comments',
  follows: 'follows',
  profile_visits: 'follows',
  saves: 'saves',
  saved: 'saves',
  clicks: 'clicks',
  website_clicks: 'clicks',
} as const;

export type InsightCounts = {
  views: number;
  likes: number;
  comments: number;
  follows: number;
  clicks: number;
  saves: number;
};

/** Reads the named metrics into the six counts the fact store stores. */
export function countsFromInsights(insights: InsightsResponse): InsightCounts {
  const counts: InsightCounts = { views: 0, likes: 0, comments: 0, follows: 0, clicks: 0, saves: 0 };
  for (const metric of insights.data) {
    const key = INSIGHT_METRICS[metric.name as keyof typeof INSIGHT_METRICS];
    if (!key) continue;
    const latest = metric.values[metric.values.length - 1]?.value;
    const value = typeof latest === 'string' ? Number.parseInt(latest, 10) : latest;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      counts[key] = Math.trunc(value);
    }
  }
  return counts;
}

/** Trims a platform sentence to something a card can hold, never a token or a URL. */
export function plainPlatformSentence(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (trimmed === '') return fallback;
  const withoutUrls = trimmed.replace(/https?:\/\/\S+/gi, '').trim();
  const sentence = withoutUrls === '' ? fallback : withoutUrls;
  return sentence.length > 160 ? `${sentence.slice(0, 157)}…` : sentence;
}
