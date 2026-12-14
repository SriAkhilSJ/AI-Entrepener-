'use client';

/**
 * Run now (u5-face, functional-spec §5).
 *
 * One press posts to u3's own route and puts **one sentence** back — the run's
 * own words when it has them. Nothing is retried, nothing is queued locally, and
 * a second press while paused is impossible because the button is disabled with
 * the sentence that says why.
 *
 * The answer lives in a live region so a screen reader hears it without the focus
 * moving (AC15.3.1).
 */

import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';

type RunAnswer =
  | { ok: true; started: boolean; note: string | null; queued: number }
  | { ok: false; error: { message: string } };

export type RunNowButtonProps = {
  paused: boolean;
  /** The run's own words when it has none, or why the button is disabled. */
  pausedSentence: string;
};

function sentenceOf(answer: RunAnswer): string {
  if (!answer.ok) return answer.error.message;
  if (answer.note !== null && answer.note !== '') return answer.note;
  if (answer.queued > 0) return `${answer.queued} ${answer.queued === 1 ? 'draft' : 'drafts'} waiting in the queue.`;
  if (!answer.started) return 'The run did not start, and the queue is unchanged.';
  return 'The run finished and your queue is unchanged.';
}

export function RunNowButton({ paused, pausedSentence }: RunNowButtonProps): ReactNode {
  const router = useRouter();
  const [working, setWorking] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);

  async function start(): Promise<void> {
    setWorking(true);
    setAnswer(null);
    try {
      const response = await fetch('/api/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
      });
      const body = (await response.json()) as RunAnswer;
      setAnswer(sentenceOf(body));
      // The waiting count is u1's, so the page asks it again rather than guessing.
      router.refresh();
    } catch {
      setAnswer('The run could not be started just now. Try again in a moment.');
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn--primary"
        onClick={() => {
          void start();
        }}
        disabled={paused || working}
        aria-describedby={paused ? 'run-paused' : undefined}
      >
        {working ? 'working…' : 'Run now'}
      </button>
      {paused ? (
        <p className="muted" id="run-paused" data-testid="run-paused">
          Paused — {pausedSentence}
        </p>
      ) : null}
      <p role="status" aria-live="polite" data-testid="run-answer">
        {answer ?? ''}
      </p>
    </>
  );
}
