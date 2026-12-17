/**
 * U5 comment service: verified intake is in webhook.ts; owner review state
 * transitions and project-scoped listing live here. U5 never auto-replies to a
 * comment; a public reply needs an approved U4 ReviewItem and Authorization.
 */

import { and, eq } from 'drizzle-orm';
import { appendAudit } from '../audit/writer';
import type { Db, Tx } from '../db/client';
import { comments, type CommentRow, type CommentState } from '../db/u5-schema';
import { scope } from '../db/tenancy';
import { InstagramError } from './errors';
import { listComments } from './repo';

type Handle = Db | Tx;

export { listComments };

export async function setCommentState(
  db: Handle,
  input: {
    projectId: string;
    commentId: string;
    state: Exclude<CommentState, 'New'>;
    actor?: 'owner' | 'system';
  },
  options: { now?: () => Date } = {},
): Promise<CommentRow> {
  const projectId = scope(input.projectId).projectId;
  const at = (options.now ?? (() => new Date()))();
  if (!['Reviewed', 'Replied', 'Ignored'].includes(input.state)) {
    throw new InstagramError('INVALID_INPUT', 'Comment state must be Reviewed, Replied or Ignored.', {
      field: 'state',
    });
  }
  const [row] = await db
    .update(comments)
    .set({ state: input.state })
    .where(
      and(
        eq(comments.projectId, projectId),
        eq(comments.commentId, input.commentId),
      ),
    )
    .returning();
  if (!row) {
    throw new InstagramError('NOT_FOUND', 'That comment was not found.', { field: 'commentId' });
  }
  await appendAudit(db as unknown as Db, {
    projectId,
    actor: input.actor ?? 'owner',
    action: 'instagram.comment_state_changed',
    subjectKind: 'instagram_comment',
    subjectId: row.commentId,
    details: { state: row.state },
    occurredAt: at,
  });
  return row;
}
