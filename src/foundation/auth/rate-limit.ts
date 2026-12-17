/**
 * Sign-in rate limit (S3): five attempts a minute per address, counted in
 * Postgres — not in memory — so a restart does not hand out five more.
 *
 * The sixth attempt returns the fixed wait message from `errors.ts`; it does
 * not say whether the email or the password was wrong.
 */

import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { rateLimits } from '../../db/schema';
import { PLAIN_MESSAGES } from '../../shared/errors';
import { failWith, ok, type Result } from '../../shared/result';

export const RATE_LIMIT_MAX = 5;
export const RATE_LIMIT_WINDOW_MS = 60_000;

export type RateLimitVerdict = {
  allowed: boolean;
  remaining: number;
  /** When the current window ends; the wait message is derived from this. */
  resetAt: Date;
};

export async function checkRateLimit(
  db: Db,
  options: { bucket: string; now?: Date; max?: number; windowMs?: number },
): Promise<Result<RateLimitVerdict>> {
  const now = options.now ?? new Date();
  const max = options.max ?? RATE_LIMIT_MAX;
  const windowMs = options.windowMs ?? RATE_LIMIT_WINDOW_MS;

  try {
    const [existing] = await db
      .select()
      .from(rateLimits)
      .where(eq(rateLimits.bucket, options.bucket))
      .limit(1);

    if (!existing) {
      await db.insert(rateLimits).values({ bucket: options.bucket, windowStartedAt: now, count: 1 });
      return ok({ allowed: true, remaining: max - 1, resetAt: new Date(now.getTime() + windowMs) });
    }

    const windowEnds = new Date(existing.windowStartedAt.getTime() + windowMs);
    if (now.getTime() >= windowEnds.getTime()) {
      await db
        .update(rateLimits)
        .set({ windowStartedAt: now, count: 1 })
        .where(eq(rateLimits.bucket, options.bucket));
      return ok({ allowed: true, remaining: max - 1, resetAt: new Date(now.getTime() + windowMs) });
    }

    const next = existing.count + 1;
    if (next > max) {
      await db.update(rateLimits).set({ count: next }).where(eq(rateLimits.bucket, options.bucket));
      return failWith('RATE_LIMITED', PLAIN_MESSAGES.RATE_LIMITED, false);
    }

    await db.update(rateLimits).set({ count: next }).where(eq(rateLimits.bucket, options.bucket));
    return ok({ allowed: true, remaining: max - next, resetAt: windowEnds });
  } catch {
    return failWith('DB_UNAVAILABLE', 'The database is not responding. Try again in a moment.', true);
  }
}

/** Called after a successful sign-in, so a real owner is not punished by a shared address. */
export async function resetRateLimit(db: Db, bucket: string): Promise<void> {
  await db.delete(rateLimits).where(eq(rateLimits.bucket, bucket));
}
