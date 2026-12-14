'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { Button } from '../../ui/button';
import { Field } from '../../ui/field';

export type QueueCardData = {
  queueItemId: string;
  kind: string;
  state: string;
  body: string;
  hashtags: string[];
  imageRef: string | null;
  commentRef: string | null;
  listing: { title: string; price: number; format: string } | null;
  link: { url: string; platform: string } | null;
  planChange: { moreOf: string; stopDoing: string; tryInstead: string; evidence: string } | null;
  scheduledFor: string | null;
  errorMessage: string | null;
  lastRejectionReason: string | null;
  createdAt: string;
  reason: string | null;
  isPlanChange: boolean;
};

const RETIME_STATES = new Set(['held', 'missed', 'reschedule_required']);

function toLocalInput(date: Date): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

/**
 * "Post it now" means the next tick, not the next second: the clock runs every
 * five minutes, so five minutes ahead, rounded to the minute, is the earliest
 * honest time. The approval itself still stands (BR4.2).
 */
function nextTick(): string {
  const next = new Date(Date.now() + 5 * 60 * 1000);
  next.setSeconds(0, 0);
  return next.toISOString();
}

function money(paise: number): string {
  return `Rs ${(paise / 100).toLocaleString('en-IN')}`;
}

async function post(body: unknown): Promise<{ ok: boolean; error?: { message: string } }> {
  const response = await fetch('/api/queue', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return (await response.json()) as { ok: boolean; error?: { message: string } };
}

export function QueueBoard({
  cards,
  suggestion,
}: {
  cards: QueueCardData[];
  /** Where the suggested time came from — the screen can say why (§4). */
  suggestion: { at: string | null; basis: string; posts: number };
}): ReactNode {
  return (
    <>
      <p className="muted" role="note">
        {suggestion.at === null
          ? 'Pick a time for each draft.'
          : suggestion.basis === 'history'
            ? `Suggested time: ${suggestion.posts} posts of history say this hour works best.`
            : suggestion.basis === 'owner'
              ? 'Suggested time: the hour you usually choose.'
              : 'Suggested time: 18:00, until there are five posts to learn from.'}
      </p>
      <div className="cards">
        {cards.map((card) => (
          <QueueCard key={card.queueItemId} card={card} suggestedAt={suggestion.at} />
        ))}
      </div>
    </>
  );
}

function QueueCard({ card, suggestedAt }: { card: QueueCardData; suggestedAt: string | null }): ReactNode {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(card.body);

  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');

  const initialSlot = suggestedAt === null ? '' : toLocalInput(new Date(suggestedAt));
  const [approving, setApproving] = useState(false);
  const [slot, setSlot] = useState<string>(initialSlot);

  const [retiming, setRetiming] = useState(false);
  const [retimeSlot, setRetimeSlot] = useState<string>(initialSlot);

  const canEdit = card.state !== 'published' && card.state !== 'applied';
  const canApprove = card.state === 'waiting';
  const canReject = card.state === 'waiting' || card.state === 'approved';
  const canRetime = RETIME_STATES.has(card.state);
  const asksDidItPost = card.state === 'unknown';
  /** A held item opts back in by one action: it is re-timed to the next tick (BR4.2). */
  const canPostNow = card.state === 'held';

  const timeIsSet = useMemo(() => slot.trim() !== '', [slot]);

  async function run(action: () => Promise<{ ok: boolean; error?: { message: string } }>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error?.message ?? 'That did not work. Try again.');
        return;
      }
      setEditing(false);
      setRejecting(false);
      setApproving(false);
      setRetiming(false);
      router.refresh();
    } catch {
      setError('The app could not be reached. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="card" aria-label={`${card.kind} ${card.state}`}>
      <span className="chip">{card.kind.replace('_', ' ')}</span>
      {card.scheduledFor ? (
        <span className="muted" style={{ marginLeft: 8 }}>
          {new Date(card.scheduledFor).toLocaleString('en-IN')}
        </span>
      ) : null}

      {card.isPlanChange && card.planChange ? (
        <div className="stack" style={{ marginTop: 8 }}>
          <p className="headline">{card.planChange.moreOf}</p>
          <p className="muted">Stop: {card.planChange.stopDoing}</p>
          <p className="muted">Try: {card.planChange.tryInstead}</p>
          <p className="muted">Evidence: {card.planChange.evidence}</p>
        </div>
      ) : (
        <p className="headline">{card.body}</p>
      )}

      {card.listing ? (
        <p className="muted">
          {card.listing.title} · {money(card.listing.price)} · {card.listing.format}
        </p>
      ) : null}
      {card.link ? (
        <p className="muted">
          {card.link.platform}: {card.link.url}
        </p>
      ) : null}
      {card.hashtags.length > 0 ? <p className="muted">{card.hashtags.join(' ')}</p> : null}

      {card.reason ? <p className="reason">Why: {card.reason}</p> : null}
      {card.errorMessage ? <p className="error-line">{card.errorMessage}</p> : null}
      {card.lastRejectionReason ? <p className="muted">Rejected before: {card.lastRejectionReason}</p> : null}

      <p className="muted label" style={{ marginTop: 12 }}>
        {card.state.replace('_', ' ')}
      </p>

      {asksDidItPost ? (
        <div className="stack" style={{ marginTop: 8 }}>
          <p>Did it post?</p>
          <div className="actions">
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => run(() => post({ action: 'resolveUnknown', queueItemId: card.queueItemId, posted: true }))}
            >
              It posted
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => setRetiming(true)}>
              It didn&apos;t
            </Button>
          </div>
        </div>
      ) : null}

      {editing ? (
        <div className="stack" style={{ marginTop: 8 }}>
          <Field id={`edit-${card.queueItemId}`} label="The draft" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <div className="actions">
            <Button
              variant="primary"
              disabled={busy || draft.trim() === ''}
              onClick={() => run(() => post({ action: 'edit', queueItemId: card.queueItemId, body: draft }))}
            >
              Save edit
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
          {card.state === 'approved' || card.state === 'publishing' ? (
            <p className="muted">Saving an edit needs approval again.</p>
          ) : null}
        </div>
      ) : null}

      {rejecting ? (
        <div className="stack" style={{ marginTop: 8 }}>
          <Field
            id={`reject-${card.queueItemId}`}
            label="Why not? (one line)"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="actions">
            <Button
              variant="danger"
              disabled={busy || reason.trim() === ''}
              onClick={() => run(() => post({ action: 'reject', queueItemId: card.queueItemId, reason }))}
            >
              Reject
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setRejecting(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {approving ? (
        <div className="stack" style={{ marginTop: 8 }}>
          <Field id={`when-${card.queueItemId}`} label="When should it go out?" type="datetime-local" value={slot} onChange={(event) => setSlot(event.target.value)} />
          <div className="actions">
            <Button
              variant="primary"
              disabled={busy || !timeIsSet}
              onClick={() =>
                run(() =>
                  post({
                    action: 'approve',
                    queueItemId: card.queueItemId,
                    scheduledFor: new Date(slot).toISOString(),
                  }),
                )
              }
            >
              Approve at this time
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setApproving(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {retiming ? (
        <div className="stack" style={{ marginTop: 8 }}>
          <Field id={`retime-${card.queueItemId}`} label="New time" type="datetime-local" value={retimeSlot} onChange={(event) => setRetimeSlot(event.target.value)} />
          <div className="actions">
            <Button
              variant="primary"
              disabled={busy}
              onClick={() =>
                run(() =>
                  card.state === 'unknown'
                    ? post({
                        action: 'resolveUnknown',
                        queueItemId: card.queueItemId,
                        posted: false,
                        scheduledFor: new Date(retimeSlot).toISOString(),
                      })
                    : post({
                        action: 'reapprove',
                        queueItemId: card.queueItemId,
                        scheduledFor: new Date(retimeSlot).toISOString(),
                      }),
                )
              }
            >
              {card.state === 'unknown' ? 'It didn’t post — set a new time' : 'Re-time'}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setRetiming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      <div className="actions">
        {canPostNow ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              run(() =>
                post({ action: 'reapprove', queueItemId: card.queueItemId, scheduledFor: nextTick() }),
              )
            }
          >
            Post it now
          </Button>
        ) : null}
        {canEdit && !editing ? (
          <Button variant="outline" disabled={busy} onClick={() => setEditing(true)}>
            Edit
          </Button>
        ) : null}
        {canReject && !rejecting ? (
          <Button variant="danger" disabled={busy} onClick={() => setRejecting(true)}>
            Reject
          </Button>
        ) : null}
        {canRetime && !retiming ? (
          <Button variant="outline" disabled={busy} onClick={() => setRetiming(true)}>
            Re-time
          </Button>
        ) : null}
        {canApprove && !approving ? (
          <Button variant="primary" disabled={busy} onClick={() => setApproving(true)}>
            Approve
          </Button>
        ) : null}
      </div>

      {error ? (
        <p className="error-line" role="alert">
          {error}
        </p>
      ) : null}
    </article>
  );
}
