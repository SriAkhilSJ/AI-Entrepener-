import type { ReactNode } from 'react';
import { openDb } from '../../db/client';
import { listQueue, type QueueCard } from '../../foundation/queue/take';
import { suggestedSlot } from '../../foundation/queue/suggestion';
import { isPlanChange } from '../../foundation/queue/states';
import { EmptyState } from '../../ui/empty';
import { QueueBoard } from './queue-board';

export const dynamic = 'force-dynamic';

async function loadCards(): Promise<QueueCard[] | null> {
  try {
    const db = await openDb();
    const result = await listQueue(db);
    return result.ok ? result.value : null;
  } catch {
    return null;
  }
}

/** The suggested time and where it came from (§4). A failed read suggests none. */
async function loadSuggestion(): Promise<{ at: string | null; basis: string; posts: number }> {
  try {
    const db = await openDb();
    const result = await suggestedSlot(db, new Date());
    if (!result.ok) return { at: null, basis: 'unavailable', posts: 0 };
    return { at: result.value.at.toISOString(), basis: result.value.basis, posts: result.value.posts };
  } catch {
    return { at: null, basis: 'unavailable', posts: 0 };
  }
}

export default async function QueuePage(): Promise<ReactNode> {
  const [cards, suggestion] = await Promise.all([loadCards(), loadSuggestion()]);
  const waiting = cards?.filter((card) => card.state === 'waiting').length ?? 0;

  return (
    <>
      <h1 className="page-title">Waiting for approval</h1>
      <p className="muted" aria-live="polite">
        {waiting === 0 ? 'Nothing waiting right now.' : `${waiting} waiting on you.`}
      </p>

      {cards === null ? (
        <EmptyState>The queue could not be read just now. Reload to try again.</EmptyState>
      ) : cards.length === 0 ? (
        <EmptyState>Nothing waiting. The AI drafts the next batch on its next run.</EmptyState>
      ) : (
        <QueueBoard
          suggestion={suggestion}
          cards={cards.map((card) => ({
            queueItemId: card.queueItemId,
            kind: card.kind,
            state: card.state,
            body: card.body,
            hashtags: card.hashtags,
            imageRef: card.imageRef,
            commentRef: card.commentRef,
            listing: card.listing
              ? { title: card.listing.title, price: card.listing.price, format: card.listing.format }
              : null,
            link: card.link ? { url: card.link.url, platform: card.link.platform } : null,
            planChange: card.planChange
              ? {
                  moreOf: card.planChange.moreOf,
                  stopDoing: card.planChange.stopDoing,
                  tryInstead: card.planChange.tryInstead,
                  evidence: card.planChange.evidence,
                }
              : null,
            scheduledFor: card.scheduledFor ? card.scheduledFor.toISOString() : null,
            errorMessage: card.errorMessage,
            lastRejectionReason: card.lastRejectionReason,
            createdAt: card.createdAt.toISOString(),
            reason: card.reason,
            isPlanChange: isPlanChange(card.kind),
          }))}
        />
      )}
    </>
  );
}
