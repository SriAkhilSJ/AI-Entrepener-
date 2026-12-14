/**
 * Readiness before publish (functional-spec §5b). A kind that is missing the one
 * thing it cannot publish without is held with a sentence the owner can act on —
 * never published half-made and never silently skipped.
 *
 * The lookups are ports: the product record belongs to u4 and the platform
 * comment id to u2, so this file asks for them rather than reaching into their
 * tables. `databaseReadinessPorts` is u1's own implementation of what exists today.
 */

import { desc, eq, or, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { comments, products } from '../../db/schema';
import { fail, ok, type Result } from '../../shared/result';
import type { Link } from '../../shared/schemas';

export type ReadinessPorts = {
  productRecordFor: (queueItemId: string) => Promise<{ buyUrl: string } | null>;
  platformCommentFor: (commentRef: string) => Promise<string | null>;
};

export type ReadinessSubject = {
  queueItemId: string;
  kind: string;
  imageRef?: string | null;
  commentRef?: string | null;
  link?: Link | null;
};

function held(message: string): Result<{ ready: true }> {
  return fail({ code: 'REFUSED', message, retryable: false });
}

export async function checkReadiness(
  subject: ReadinessSubject,
  ports: ReadinessPorts,
): Promise<Result<{ ready: true }>> {
  switch (subject.kind) {
    case 'post': {
      if (!subject.imageRef) return held('This post needs an image.');
      return ok({ ready: true });
    }
    case 'listing': {
      const product = await ports.productRecordFor(subject.queueItemId);
      if (!product || !product.buyUrl) return held("The buy link isn't ready.");
      return ok({ ready: true });
    }
    case 'reply': {
      if (!subject.commentRef) return held("That comment can't be found.");
      const platformId = await ports.platformCommentFor(subject.commentRef);
      if (!platformId) return held("That comment can't be found.");
      return ok({ ready: true });
    }
    case 'link': {
      if (!subject.link || !subject.link.url || !subject.link.platform) {
        return held('The affiliate link is incomplete.');
      }
      return ok({ ready: true });
    }
    default:
      return held('That kind cannot be published.');
  }
}

/** u1's own ports: the product record and a comment by its id or its event id. */
export function databaseReadinessPorts(db: Db): ReadinessPorts {
  return {
    async productRecordFor(queueItemId: string) {
      const [row] = await db
        .select({ buyUrl: products.buyUrl })
        .from(products)
        .where(eq(products.queueItemId, queueItemId))
        .orderBy(desc(products.createdAt))
        .limit(1);
      return row ?? null;
    },
    async platformCommentFor(commentRef: string) {
      // `comment_id` is a uuid column: a reference that is not a uuid must be a
      // miss, not a Postgres error, so the comparison is made as text.
      const [row] = await db
        .select({ platformCommentId: comments.platformCommentId })
        .from(comments)
        .where(or(sql`${comments.commentId}::text = ${commentRef}`, eq(comments.eventId, commentRef)))
        .limit(1);
      return row?.platformCommentId ?? null;
    },
  };
}
