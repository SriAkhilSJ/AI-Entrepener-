'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { formatPaise } from '@/foundation/console/format';
import { safeLink } from '@/foundation/console/safe-link';
import { validateCreateProjectDraft, type DraftErrors } from '@/foundation/console/validation';
import {
  clearTokenState,
  overcapStateLabel,
  tokenStateAfterCreateSubmit,
} from '@/foundation/console/ui-state';

async function postJson(path: string, body: unknown): Promise<{ ok: boolean; status: number; body: Record<string, unknown> }> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok && parsed['ok'] !== false, status: res.status, body: parsed };
  } catch {
    return { ok: false, status: 0, body: { error: { message: 'The app could not be reached. Check the connection and try again.' } } };
  }
}

function errorMessage(body: Record<string, unknown>, fallback = 'That did not work. Try again.'): string {
  const err = body['error'] as { message?: string } | undefined;
  return err?.message || fallback;
}

function Modal({
  open,
  onClose,
  title,
  children,
  testId,
  labelledBy,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  testId?: string;
  labelledBy?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = containerRef.current;
    const focusables = () =>
      Array.from(
        node?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]',
        ) ?? [],
      );
    focusables()[0]?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      previous?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="console-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="console-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy ?? titleId}
        ref={containerRef}
        data-testid={testId}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="console-panel-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="console-button console-button-icon" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function CreateProjectDialog({ triggerTestId = 'create-project-open' }: { triggerTestId?: string } = {}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'A' | 'B'>('A');
  const [name, setName] = useState('');
  const [niche, setNiche] = useState('');
  const [businessModel, setBusinessModel] = useState('');
  const [connectEnabled, setConnectEnabled] = useState(false);
  const [connectLater, setConnectLater] = useState(false);
  const [providerAccountId, setProviderAccountId] = useState('');
  const [username, setUsername] = useState('');
  const [token, setToken] = useState('');
  const [errors, setErrors] = useState<DraftErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const close = () => {
    setOpen(false);
    setToken('');
    setBusy(false);
    triggerRef.current?.focus();
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const draftErrors = validateCreateProjectDraft({
      mode,
      name,
      niche,
      businessModel,
      connectEnabled,
      connectLater,
      providerAccountId,
      username,
      token,
    });
    setErrors(draftErrors);
    if (Object.keys(draftErrors).length > 0) return;
    setBusy(true);
    setSubmitError(null);
    const payload: Record<string, unknown> = {
      name,
      niche,
      businessModel,
      ...(connectEnabled
        ? { connect: { providerAccountId, username, token } }
        : {}),
    };
    const result = await postJson('/api/console/projects', payload);
    const cleared = tokenStateAfterCreateSubmit(result);
    setToken(cleared.token);
    setBusy(false);
    if (!result.ok) {
      const err = result.body['error'] as { field?: string; message?: string } | undefined;
      if (err?.field) setErrors({ [err.field]: err.message ?? 'Not valid.' });
      else setErrors({});
      setSubmitError(errorMessage(result.body));
      return;
    }
    const project = result.body['project'] as { projectId: string };
    const connect = result.body['connect'] as { status?: string } | undefined;
    setOpen(false);
    router.push(
      `/console/projects/${project.projectId}${connect?.status === 'failed' ? '?notice=connect_failed' : ''}`,
    );
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className="console-button console-button-primary"
        data-testid={triggerTestId || undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        New project
      </button>
      <Modal open={open} onClose={close} title="Create a project" testId="create-project-modal">
        <form onSubmit={submit} noValidate className="console-row-list">
          <fieldset>
            <legend>Starting mode</legend>
            <label>
              <input type="radio" name="mode" checked={mode === 'A'} onChange={() => setMode('A')} /> New business
            </label>
            <label>
              <input type="radio" name="mode" checked={mode === 'B'} onChange={() => setMode('B')} /> Existing professional account
            </label>
          </fieldset>
          <div className="console-field">
            <label htmlFor="create-project-name">Project name</label>
            <input
              id="create-project-name"
              data-testid="create-project-name"
              className="console-input"
              value={name}
              maxLength={80}
              aria-invalid={Boolean(errors['name'])}
              aria-describedby={errors['name'] ? 'create-project-name-error' : undefined}
              onChange={(e) => setName(e.target.value)}
            />
            {errors['name'] ? (
              <span id="create-project-name-error" className="console-error">
                {errors['name']}
              </span>
            ) : null}
          </div>
          <div className="console-field">
            <label htmlFor="create-project-niche">Niche</label>
            <input
              id="create-project-niche"
              data-testid="create-project-niche"
              className="console-input"
              value={niche}
              maxLength={200}
              aria-invalid={Boolean(errors['niche'])}
              aria-describedby={errors['niche'] ? 'create-project-niche-error' : undefined}
              onChange={(e) => setNiche(e.target.value)}
            />
            {errors['niche'] ? (
              <span id="create-project-niche-error" className="console-error">
                {errors['niche']}
              </span>
            ) : null}
          </div>
          <fieldset>
            <legend>Business model</legend>
            {[
              ['affiliate', 'Affiliate — earn commission recommending products'],
              ['own_product', 'Digital product — sell your own download'],
              ['content', 'Content creation — grow and monetise reach'],
              ['both', 'Both — mix of offers'],
            ].map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="businessModel"
                  value={value}
                  data-testid={`create-project-model-${value}`}
                  checked={businessModel === value}
                  onChange={() => setBusinessModel(value ?? '')}
                />{' '}
                {label}
              </label>
            ))}
            {errors['businessModel'] ? <div className="console-error">{errors['businessModel']}</div> : null}
          </fieldset>
          <fieldset>
            <legend>Instagram connection (optional)</legend>
            <label>
              <input
                type="checkbox"
                checked={connectEnabled}
                onChange={(e) => setConnectEnabled(e.target.checked)}
              />{' '}
              Connect an Instagram account now
            </label>
            {mode === 'B' && !connectEnabled ? (
              <label>
                <input
                  type="checkbox"
                  checked={connectLater}
                  onChange={(e) => setConnectLater(e.target.checked)}
                />{' '}
                Connect later
              </label>
            ) : null}
            {errors['connectLater'] ? <div className="console-error">{errors['connectLater']}</div> : null}
            {connectEnabled ? (
              <div className="console-row-list">
                <div className="console-field">
                  <label htmlFor="create-connect-account">Instagram account id</label>
                  <input
                    id="create-connect-account"
                    className="console-input"
                    value={providerAccountId}
                    onChange={(e) => setProviderAccountId(e.target.value)}
                  />
                </div>
                <div className="console-field">
                  <label htmlFor="create-connect-username">Username</label>
                  <input
                    id="create-connect-username"
                    className="console-input"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
                <div className="console-field">
                  <label htmlFor="create-connect-token">Token</label>
                  <input
                    id="create-connect-token"
                    type="password"
                    autoComplete="off"
                    className="console-input"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                </div>
              </div>
            ) : null}
          </fieldset>
          {submitError ? <div className="console-banner console-banner-danger" role="alert">{submitError}</div> : null}
          <div className="console-panel-actions">
            <button
              type="submit"
              className="console-button console-button-primary"
              data-testid="create-project-submit"
              disabled={busy}
            >
              {busy ? 'Creating project…' : 'Create project'}
            </button>
            <button type="button" className="console-button" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function LifecycleControl({ projectId, lifecycle }: { projectId: string; lifecycle: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = lifecycle === 'Paused' ? 'Active' : 'Paused';
  async function act() {
    setBusy(true);
    setError(null);
    const res = await postJson(`/api/console/projects/${projectId}/lifecycle`, {
      state: target,
      reason: target === 'Paused' ? 'owner paused from console' : '',
    });
    setBusy(false);
    if (!res.ok) setError(errorMessage(res.body));
    router.refresh();
  }
  return (
    <span className="console-panel-actions">
      <button
        type="button"
        className="console-button"
        onClick={act}
        disabled={busy}
        data-testid="lifecycle-toggle"
      >
        {busy ? 'Saving…' : target === 'Paused' ? 'Pause project' : 'Resume project'}
      </button>
      {error ? (
        <span className="console-error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}

export type PreviewData = {
  operationRef: string;
  provider: string;
  model: string;
  capability: string;
  estimatedCostMinor: number;
  expectedBenefit: string;
  qualityEvaluation: { score: number; basis: string; evaluatedAt: string };
  withinCap: boolean;
  capImpact: { cap: string | null; remainingMinor: number };
  overCapRequired: boolean;
  overCapAuthorization?: { authorizationId: string; amountMinor: number };
};

export function PreOperationConfirmPanel({
  open,
  onClose,
  projectId,
  kind,
  targetId,
  label,
  onConfirmed,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  kind: 'run' | 'research' | 'render';
  targetId?: string;
  label: string;
  onConfirmed: (confirmation: {
    authorizationRef: string;
    operationRef: string;
    estimateMinor: number;
  }) => Promise<void> | void;
}) {
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [operationRef, setOperationRef] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overcapNote, setOvercapNote] = useState('');
  const [overcapAmount, setOvercapAmount] = useState('');
  const [raiseAmount, setRaiseAmount] = useState('');
  const [raiseNote, setRaiseNote] = useState('');

  async function loadPreview(ref?: string) {
    setLoading(true);
    setError(null);
    const res = await postJson('/api/console/operations/preview', {
      projectId,
      kind,
      ...(targetId ? { targetId } : {}),
      ...(ref ? { operationRef: ref } : {}),
    });
    setLoading(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      setPreview(null);
      return;
    }
    const data = res.body as unknown as PreviewData;
    setPreview(data);
    setOperationRef(data.operationRef);
    setOvercapAmount(String(data.estimatedCostMinor));
  }

  useEffect(() => {
    if (open) {
      setPreview(null);
      setError(null);
      setOperationRef('');
      void loadPreview();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, projectId, kind, targetId]);

  const boundOvercap =
    preview?.overCapAuthorization &&
    preview.overCapAuthorization.amountMinor === preview.estimatedCostMinor
      ? preview.overCapAuthorization
      : null;
  const canProceed = preview !== null && (preview.withinCap || boundOvercap !== null);

  async function proceed() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/operations/confirm', {
      projectId,
      operationRef: preview.operationRef,
      kind,
      ...(targetId ? { targetId } : {}),
      estimateMinor: preview.estimatedCostMinor,
      note: 'Owner confirmed operation',
      ...(boundOvercap ? { overCapAuthorizationId: boundOvercap.authorizationId } : {}),
    });
    if (!res.ok) {
      setBusy(false);
      setError(errorMessage(res.body));
      await loadPreview(preview.operationRef);
      return;
    }
    const authorizationRef = String(res.body['authorizationRef'] ?? '');
    const estimateMinor = Number(res.body['estimateMinor'] ?? preview.estimatedCostMinor);
    try {
      await onConfirmed({ authorizationRef, operationRef: preview.operationRef, estimateMinor });
    } finally {
      setBusy(false);
    }
  }

  async function authorizeOvercap() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/caps/overcap', {
      projectId,
      operationRef: preview.operationRef,
      estimateMinor: Math.max(1, Number(overcapAmount) || preview.estimatedCostMinor),
      note: overcapNote || 'one over-cap operation',
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    await loadPreview(preview.operationRef);
  }

  async function raiseCap() {
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/caps/raise', {
      projectId,
      newLimitMinor: Number(raiseAmount),
      note: raiseNote || 'cap raised from pre-operation panel',
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    await loadPreview(preview?.operationRef);
  }

  return (
    <Modal open={open} onClose={onClose} title={label} testId="preop-panel">
      <div className="console-row-list">
        {loading ? <p role="status">Loading preview…</p> : null}
        {error ? (
          <div className="console-banner console-banner-danger" role="alert">
            {error}
          </div>
        ) : null}
        {preview ? (
          <>
            <dl className="console-grid-2">
              <div>
                <dt>Provider</dt>
                <dd data-testid="preop-provider">{preview.provider}</dd>
              </div>
              <div>
                <dt>Estimated cost</dt>
                <dd data-testid="preop-cost">{formatPaise(preview.estimatedCostMinor)}</dd>
              </div>
              <div>
                <dt>Expected benefit</dt>
                <dd data-testid="preop-benefit">{preview.expectedBenefit}</dd>
              </div>
              <div>
                <dt>Quality evaluation</dt>
                <dd data-testid="preop-quality">
                  {preview.qualityEvaluation.score} — {preview.qualityEvaluation.basis}
                </dd>
              </div>
              <div>
                <dt>Cap impact</dt>
                <dd data-testid="preop-cap">
                  {preview.withinCap
                    ? `Within cap (${formatPaise(preview.capImpact.remainingMinor)} remaining)`
                    : `Cap reached: ${preview.capImpact.cap ?? 'spending cap'}`}
                </dd>
              </div>
            </dl>
            {!preview.withinCap ? (
              <section className="console-panel" aria-label="Cap choices">
                <p>
                  A spending cap is reached. Choose to wait for the reset, authorize one over-cap operation, or raise the
                  cap.
                </p>
                <p>
                  <strong>Wait</strong>: no operation runs and nothing is charged.
                </p>
                <div className="console-field">
                  <label htmlFor="preop-overcap-amount">Over-cap amount (paise)</label>
                  <input
                    id="preop-overcap-amount"
                    className="console-input"
                    inputMode="numeric"
                    value={overcapAmount}
                    onChange={(e) => setOvercapAmount(e.target.value)}
                  />
                  <label htmlFor="preop-overcap-note">Over-cap note</label>
                  <input
                    id="preop-overcap-note"
                    className="console-input"
                    value={overcapNote}
                    onChange={(e) => setOvercapNote(e.target.value)}
                  />
                  <button type="button" className="console-button" disabled={busy} onClick={authorizeOvercap}>
                    Authorize one over-cap operation
                  </button>
                </div>
                <div className="console-field">
                  <label htmlFor="preop-raise-amount">Raise cap to (paise)</label>
                  <input
                    id="preop-raise-amount"
                    className="console-input"
                    inputMode="numeric"
                    value={raiseAmount}
                    onChange={(e) => setRaiseAmount(e.target.value)}
                  />
                  <label htmlFor="preop-raise-note">Raise note</label>
                  <input
                    id="preop-raise-note"
                    className="console-input"
                    value={raiseNote}
                    onChange={(e) => setRaiseNote(e.target.value)}
                  />
                  <button type="button" className="console-button" disabled={busy} onClick={raiseCap}>
                    Raise cap
                  </button>
                </div>
                {boundOvercap ? (
                  <p className="console-badge console-badge-positive">
                    <span className="console-dot" aria-hidden="true" />
                    {overcapStateLabel('Active')} over-cap authorization ready
                  </p>
                ) : null}
              </section>
            ) : null}
            <div className="console-panel-actions">
              <button
                type="button"
                className="console-button console-button-primary"
                data-testid="preop-proceed"
                disabled={busy || loading || !canProceed}
                onClick={proceed}
              >
                {busy ? 'Working…' : 'Proceed'}
              </button>
              <button type="button" className="console-button" data-testid="preop-cancel" onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

export function GenerateReelControl({ projectId, disabled = false }: { projectId: string; disabled?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [objective, setObjective] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef('');

  function openDialog() {
    try {
      requestIdRef.current = globalThis.crypto?.randomUUID?.() ?? '';
    } catch {
      requestIdRef.current = '';
    }
    setMessage(null);
    setError(null);
    setOpen(true);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = objective.trim();
    if (trimmed.length < 8 || trimmed.length > 500) {
      setError('Describe the business objective in 8 to 500 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (requestIdRef.current !== '') headers['idempotency-key'] = requestIdRef.current;
    try {
      const res = await fetch('/api/console/studio/reels', {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId, objective: trimmed }),
      });
      const parsed = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || parsed['ok'] === false) {
        setError(errorMessage(parsed, 'The reel could not be generated.'));
        return;
      }
      const reel = parsed['reel'] as
        | { durationSec?: number; scenes?: number; reviewItemId?: string | null }
        | undefined;
      setOpen(false);
      setObjective('');
      setMessage(
        `Reel generated${reel?.durationSec ? ` (${reel.durationSec}s, ${reel.scenes ?? '?'} scenes)` : ''}. It is waiting for owner approval in Approvals.`,
      );
      router.refresh();
    } catch {
      setError('The app could not be reached. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="console-button"
        data-testid="generate-reel"
        disabled={disabled || busy}
        onClick={openDialog}
      >
        {busy ? 'Generating reel…' : 'Generate Reel'}
      </button>
      {message ? (
        <span className="console-muted" role="status" data-testid="generate-reel-status">
          {message}
        </span>
      ) : null}
      {error && !open ? (
        <span className="console-error" role="alert">
          {error}
        </span>
      ) : null}
      <Modal open={open} onClose={() => (busy ? undefined : setOpen(false))} title="Generate a Reel from an objective">
        <form onSubmit={submit} className="console-row-list" data-testid="generate-reel-form">
          <p className="console-muted">
            The configured live model writes a structured scene plan, the app renders a 1080×1920 H.264 Reel, stores it in
            Supabase Storage and puts it in Approvals for you. Nothing is published.
          </p>
          <div className="console-field">
            <label htmlFor="reel-objective">Business objective</label>
            <textarea
              id="reel-objective"
              data-testid="reel-objective"
              className="console-textarea"
              maxLength={500}
              value={objective}
              placeholder="e.g. Educate Indian small-shop owners about slow DM replies and invite them to DM SAMPLE for a free sampler."
              onChange={(e) => setObjective(e.target.value)}
            />
            <span className="console-muted">{objective.trim().length}/500</span>
          </div>
          {busy ? <p role="status">Generating and rendering the Reel… this can take up to a minute.</p> : null}
          {error ? (
            <div className="console-banner console-banner-danger" role="alert">
              {error}
            </div>
          ) : null}
          <div className="console-panel-actions">
            <button
              type="submit"
              className="console-button console-button-primary"
              data-testid="generate-reel-submit"
              disabled={busy || objective.trim().length < 8}
            >
              {busy ? 'Generating…' : 'Generate Reel'}
            </button>
            <button type="button" className="console-button" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}

export function RunNowControl({ projectId, disabled = false }: { projectId: string; disabled?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="console-button console-button-primary"
        data-testid="run-now"
        disabled={disabled}
        onClick={() => {
          setMessage(null);
          setError(null);
          setOpen(true);
        }}
      >
        Run now
      </button>
      {message ? <span className="console-muted" role="status">{message}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
      <PreOperationConfirmPanel
        open={open}
        onClose={() => setOpen(false)}
        projectId={projectId}
        kind="run"
        label="Confirm run"
        onConfirmed={async ({ authorizationRef, operationRef, estimateMinor }) => {
          const res = await postJson('/api/console/run', {
            projectId,
            operationRef,
            estimateMinor,
            authorizationRef,
          });
          if (!res.ok) {
            setError(errorMessage(res.body));
            return;
          }
          setOpen(false);
          setMessage('Run queued.');
          router.refresh();
        }}
      />
    </>
  );
}

export function ApprovalCardActions({
  projectId,
  itemId,
  version,
  contentHash,
  kind,
  preview,
}: {
  projectId: string;
  itemId: string;
  version: number;
  contentHash: string;
  kind: string;
  preview: Record<string, unknown>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'none' | 'edit' | 'reject'>('none');
  const [reason, setReason] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [patchText, setPatchText] = useState(
    typeof preview['caption'] === 'string'
      ? preview['caption']
      : typeof preview['text'] === 'string'
        ? preview['text']
        : '',
  );
  const [patchPrice, setPatchPrice] = useState(
    typeof preview['priceMinor'] === 'number' ? String(preview['priceMinor']) : '',
  );

  async function decide(body: Record<string, unknown>, successMessage?: string) {
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/decide', {
      projectId,
      itemId,
      version,
      contentHash,
      ...body,
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      router.refresh();
      return;
    }
    setMode('none');
    router.refresh();
    void successMessage;
  }

  function editPatch(): Record<string, unknown> {
    if (kind === 'listing') {
      return {
        ...(patchText.trim() ? { whatBuyerReceives: patchText.trim() } : {}),
        ...(patchPrice.trim() !== '' ? { priceMinor: Number(patchPrice) } : {}),
      };
    }
    if (kind === 'dm_reply') return { text: patchText };
    return { caption: patchText };
  }

  return (
    <div className="console-panel-actions" style={{ flexWrap: 'wrap' }}>
      <button
        type="button"
        className="console-button"
        data-testid={`edit-${itemId}`}
        disabled={busy}
        onClick={() => setMode(mode === 'edit' ? 'none' : 'edit')}
      >
        Edit
      </button>
      <button
        type="button"
        className="console-button console-button-danger"
        data-testid={`reject-${itemId}`}
        disabled={busy}
        onClick={() => setMode(mode === 'reject' ? 'none' : 'reject')}
      >
        Reject
      </button>
      <button
        type="button"
        className="console-button console-button-primary"
        data-testid={`approve-${itemId}`}
        disabled={busy}
        onClick={() =>
          decide({
            action: 'approve',
            ...(scheduledAt ? { scheduledAt: new Date(scheduledAt).toISOString() } : {}),
          })
        }
      >
        {busy ? 'Working…' : 'Approve'}
      </button>
      {mode === 'edit' ? (
        <div className="console-field" style={{ width: '100%' }}>
          <label htmlFor={`edit-text-${itemId}`}>{kind === 'listing' ? 'What buyer receives' : kind === 'dm_reply' ? 'Reply text' : 'Caption'}</label>
          <textarea
            id={`edit-text-${itemId}`}
            className="console-textarea"
            value={patchText}
            onChange={(e) => setPatchText(e.target.value)}
          />
          {kind === 'listing' ? (
            <>
              <label htmlFor={`edit-price-${itemId}`}>Price (paise)</label>
              <input
                id={`edit-price-${itemId}`}
                className="console-input"
                inputMode="numeric"
                value={patchPrice}
                onChange={(e) => setPatchPrice(e.target.value)}
              />
            </>
          ) : null}
          <button
            type="button"
            className="console-button console-button-primary"
            disabled={busy || patchText.trim() === ''}
            onClick={() => decide({ action: 'edit', patch: editPatch() })}
          >
            Save edit
          </button>
        </div>
      ) : null}
      {mode === 'reject' ? (
        <div className="console-field" style={{ width: '100%' }}>
          <label htmlFor={`reject-reason-${itemId}`}>Why not? (one line)</label>
          <input
            id={`reject-reason-${itemId}`}
            className="console-input"
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
          <button
            type="button"
            className="console-button console-button-danger"
            disabled={busy || reason.trim() === ''}
            onClick={() => decide({ action: 'reject', reason: reason.trim() })}
          >
            Confirm reject
          </button>
        </div>
      ) : null}
      <label htmlFor={`schedule-${itemId}`} className="console-muted">
        Schedule (optional)
      </label>
      <input
        id={`schedule-${itemId}`}
        type="datetime-local"
        className="console-input"
        style={{ width: 'auto' }}
        value={scheduledAt}
        onChange={(e) => setScheduledAt(e.target.value)}
      />
      {error ? (
        <div className="console-banner console-banner-danger" role="alert" style={{ width: '100%' }}>
          {error}
        </div>
      ) : null}
    </div>
  );
}

export function BrainAskConversation({ projectId }: { projectId: string }) {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [sources, setSources] = useState<Array<{ url?: string; title?: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  async function ask(event: FormEvent) {
    event.preventDefault();
    if (question.trim() === '') return;
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/brain/ask', { projectId, question: question.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body, 'The Brain could not ground an answer in your records.'));
      setAnswer(null);
      setSources([]);
      return;
    }
    setAnswer(String(res.body['answer'] ?? ''));
    setSources((res.body['sources'] as Array<{ url?: string; title?: string }>) ?? []);
  }
  return (
    <form onSubmit={ask} className="console-row-list">
      <div className="console-field">
        <label htmlFor="brain-ask-input">Ask the Brain</label>
        <input
          id="brain-ask-input"
          data-testid="brain-ask-input"
          className="console-input"
          maxLength={1000}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
      </div>
      <button
        type="submit"
        className="console-button console-button-primary"
        data-testid="brain-ask-submit"
        disabled={busy || question.trim() === ''}
      >
        {busy ? 'Asking…' : 'Ask'}
      </button>
      {error ? (
        <div className="console-banner console-banner-danger" role="alert">
          {error}
          <button type="button" className="console-button" onClick={() => setQuestion((q) => `${q} `)}>
            Edit question
          </button>
        </div>
      ) : null}
      {answer ? (
        <div role="status">
          <p>
            <span className="console-badge">Answer</span> {answer}
          </p>
          {sources.length > 0 ? (
            <ul>
              {sources.map((source, i) => {
                const link = safeLink(source.url);
                return (
                  <li key={i}>
                    {link && 'href' in link ? <a href={link.href}>{source.title ?? link.href}</a> : source.title ?? ''}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}

export function PreparePlanChangeButton({
  projectId,
  canPrepare,
  reason,
}: {
  projectId: string;
  canPrepare: boolean;
  reason: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reviewItemId, setReviewItemId] = useState<string | null>(null);
  async function act() {
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/brain/plan-change', { projectId });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    setReviewItemId(String(res.body['reviewItemId'] ?? ''));
  }
  return (
    <div className="console-panel-actions">
      <button
        type="button"
        className="console-button"
        disabled={busy || !canPrepare}
        onClick={act}
        data-testid="prepare-plan-change"
      >
        {busy ? 'Preparing…' : 'Prepare plan change'}
      </button>
      {!canPrepare && reason ? <span className="console-muted">{reason}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
      {reviewItemId ? (
        <Link href={`/console/approvals?item=${reviewItemId}`}>Plan change waiting in Approvals</Link>
      ) : null}
    </div>
  );
}

export function ResearchNicheButton({ projectId, niche }: { projectId: string; niche: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="console-button" disabled={busy} onClick={() => setOpen(true)} data-testid="research-niche">
        Research this niche
      </button>
      {result ? <div role="status">{result}</div> : null}
      {error ? <div className="console-error" role="alert">{error}</div> : null}
      <PreOperationConfirmPanel
        open={open}
        onClose={() => setOpen(false)}
        projectId={projectId}
        kind="research"
        label="Confirm research"
        onConfirmed={async ({ authorizationRef, operationRef, estimateMinor }) => {
          setBusy(true);
          setError(null);
          const res = await postJson('/api/console/brain/research', {
            projectId,
            ...(niche ? { niche } : {}),
            operationRef,
            estimateMinor,
            authorizationRef,
          });
          setBusy(false);
          if (!res.ok) {
            setError(errorMessage(res.body));
            return;
          }
          setOpen(false);
          const dropped = Number(res.body['droppedClaims'] ?? 0);
          const calls = Number(res.body['searchCalls'] ?? 0);
          setResult(`Research finished: ${calls} search calls, ${dropped} dropped claims.`);
          router.refresh();
        }}
      />
    </>
  );
}

export function StudioRetryControl({
  projectId,
  contentItemId,
}: {
  projectId: string;
  contentItemId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="console-button" onClick={() => setOpen(true)} data-testid={`retry-render-${contentItemId}`}>
        Retry render
      </button>
      {ok ? <span className="console-muted" role="status">{ok}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
      <PreOperationConfirmPanel
        open={open}
        onClose={() => setOpen(false)}
        projectId={projectId}
        kind="render"
        targetId={contentItemId}
        label="Confirm render"
        onConfirmed={async ({ authorizationRef, operationRef, estimateMinor }) => {
          setBusy(true);
          setError(null);
          const res = await postJson('/api/console/studio/retry', {
            projectId,
            contentItemId,
            operationRef,
            estimateMinor,
            authorizationRef,
          });
          setBusy(false);
          if (!res.ok) {
            setError(errorMessage(res.body));
            return;
          }
          setOpen(false);
          setOk('Local fallback render queued.');
          router.refresh();
        }}
      />
      <span hidden>{busy ? 'busy' : ''}</span>
    </>
  );
}

export function SubmitForReviewButton({ projectId, contentItemId }: { projectId: string; contentItemId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function act() {
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/studio/open', { projectId, contentItemId });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    const itemId = String(res.body['itemId'] ?? '');
    router.push(`/console/approvals?item=${itemId}`);
  }
  return (
    <>
      <button type="button" className="console-button" disabled={busy} onClick={act}>
        {busy ? 'Opening…' : 'Open'}
      </button>
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </>
  );
}

export function OwnerQuestionForm({ projectId, analysisId }: { projectId: string; analysisId: string }) {
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (answer.trim() === '' || answer.trim().length > 500) return;
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/learning/answer', {
      projectId,
      analysisId,
      answer: answer.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    setAnswer('');
    setStatus('Answer saved.');
  }
  return (
    <form onSubmit={submit} className="console-row-list">
      <div className="console-field">
        <label htmlFor="owner-question-answer">Your answer</label>
        <textarea
          id="owner-question-answer"
          data-testid="owner-question-answer"
          className="console-textarea"
          maxLength={500}
          value={answer}
          onChange={(e) => setAnswer(e.target.value)}
        />
        <span className="console-muted">{answer.trim().length}/500</span>
      </div>
      <button
        type="submit"
        className="console-button console-button-primary"
        data-testid="owner-question-submit"
        disabled={busy || answer.trim() === '' || answer.trim().length > 500}
      >
        {busy ? 'Saving…' : 'Submit answer'}
      </button>
      {status ? <span role="status">{status}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </form>
  );
}

export function RunWeeklyAnalysisButton({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function act() {
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/learning/run', { projectId });
    setBusy(false);
    if (!res.ok) setError(errorMessage(res.body));
    router.refresh();
  }
  return (
    <>
      <button type="button" className="console-button" disabled={busy} onClick={act}>
        {busy ? 'Running…' : 'Run weekly analysis'}
      </button>
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </>
  );
}

export function AutonomyControl({ projectId, initialMode }: { projectId: string; initialMode: string }) {
  const [savedMode, setSavedMode] = useState(initialMode);
  const [mode, setMode] = useState(initialMode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const explanations: Record<string, string> = {
    Advisory: 'The AI recommends only; you do every action yourself.',
    Assisted: 'The AI prepares drafts and waits for your approval.',
    Autonomous: 'The AI runs routine work on its own, but public actions still require your approval.',
  };
  async function save() {
    setBusy(true);
    setError(null);
    setStatus(null);
    const res = await postJson('/api/console/settings', { projectId, autonomyMode: mode });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      setMode(savedMode);
      return;
    }
    setSavedMode(mode);
    setStatus('Autonomy saved.');
  }
  return (
    <div className="console-row-list">
      <fieldset>
        <legend>Autonomy mode</legend>
        {['Advisory', 'Assisted', 'Autonomous'].map((value) => (
          <label key={value} style={{ display: 'block' }}>
            <input
              type="radio"
              name={`autonomy-${projectId}`}
              value={value}
              checked={mode === value}
              onChange={() => setMode(value)}
            />{' '}
            {value} — {explanations[value]}
          </label>
        ))}
      </fieldset>
      <button type="button" className="console-button console-button-primary" disabled={busy} onClick={save}>
        {busy ? 'Saving…' : 'Save autonomy'}
      </button>
      {status ? <span role="status">{status}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </div>
  );
}

export function CapRaiseForm({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [newLimitMinor, setNewLimitMinor] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/caps/raise', {
      projectId,
      newLimitMinor: Number(newLimitMinor),
      note: note.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    setStatus('Portfolio cap raised.');
    setNote('');
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="console-row-list" data-testid="cap-raise-form">
      <div className="console-field">
        <label htmlFor="cap-raise-amount">New portfolio cap (paise)</label>
        <input
          id="cap-raise-amount"
          className="console-input"
          inputMode="numeric"
          value={newLimitMinor}
          onChange={(e) => setNewLimitMinor(e.target.value)}
        />
      </div>
      <div className="console-field">
        <label htmlFor="cap-raise-note">Note</label>
        <input
          id="cap-raise-note"
          className="console-input"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <button type="submit" className="console-button" disabled={busy}>
        {busy ? 'Raising…' : 'Raise cap'}
      </button>
      {status ? <span role="status">{status}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </form>
  );
}

export function OverCapForm({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [operationRef, setOperationRef] = useState('');
  const [estimateMinor, setEstimateMinor] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/caps/overcap', {
      projectId,
      operationRef: operationRef.trim(),
      estimateMinor: Number(estimateMinor),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    setStatus('One-operation authorization created.');
    setOperationRef('');
    setEstimateMinor('');
    setNote('');
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="console-row-list" data-testid="cap-overcap-form">
      <div className="console-field">
        <label htmlFor="overcap-opref">Operation reference</label>
        <input
          id="overcap-opref"
          className="console-input"
          maxLength={200}
          value={operationRef}
          onChange={(e) => setOperationRef(e.target.value)}
        />
      </div>
      <div className="console-field">
        <label htmlFor="overcap-estimate">Estimate (paise)</label>
        <input
          id="overcap-estimate"
          className="console-input"
          inputMode="numeric"
          value={estimateMinor}
          onChange={(e) => setEstimateMinor(e.target.value)}
        />
      </div>
      <div className="console-field">
        <label htmlFor="overcap-note">Note</label>
        <input
          id="overcap-note"
          className="console-input"
          maxLength={200}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <button type="submit" className="console-button" disabled={busy}>
        {busy ? 'Authorizing…' : 'Authorize one operation'}
      </button>
      {status ? <span role="status">{status}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </form>
  );
}

export function PendingOverCapList({
  pending,
}: {
  pending: Array<{ authorizationId: string; amountMinor: number; reason: string; issuedAt: string; state: string }>;
}) {
  if (pending.length === 0) {
    return (
      <div>
        <p className="console-muted">One-operation approvals (read-only)</p>
        <p className="console-muted">No one-operation approvals yet.</p>
      </div>
    );
  }
  return (
    <table className="console-table">
      <caption>One-operation approvals (read-only)</caption>
      <thead>
        <tr>
          <th scope="col">Owner</th>
          <th scope="col">Amount</th>
          <th scope="col">Reason</th>
          <th scope="col">Issued</th>
          <th scope="col">Status</th>
        </tr>
      </thead>
      <tbody>
        {pending.map((row) => (
          <tr key={row.authorizationId}>
            <td>Owner</td>
            <td>{formatPaise(row.amountMinor)}</td>
            <td>{row.reason}</td>
            <td>{row.issuedAt}</td>
            <td>{overcapStateLabel(row.state)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ProviderSwitchForm({
  projectId,
  groups,
}: {
  projectId: string;
  groups: Array<{
    capability: string;
    current: { provider: string; model: string; estimateMinor: number } | null;
    entries: Array<{ provider: string; model: string; estimateMinor: number }>;
    evaluations: Array<{ provider: string; score: number; basis: string; fresh: boolean }>;
  }>;
}) {
  const router = useRouter();
  const [capability, setCapability] = useState(groups[0]?.capability ?? 'reasoning');
  const group = groups.find((g) => g.capability === capability) ?? groups[0];
  const [provider, setProvider] = useState(group?.current?.provider ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [showEvaluation, setShowEvaluation] = useState(false);
  const selectedEval = group?.evaluations.find((e) => e.provider === provider);

  async function apply() {
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/providers/switch', { projectId, capability, provider });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      setProvider(group?.current?.provider ?? '');
      setShowEvaluation(false);
      return;
    }
    setStatus('Provider switched.');
    setShowEvaluation(false);
    router.refresh();
  }

  return (
    <div className="console-row-list" data-testid="provider-switch-form">
      <div className="console-field">
        <label htmlFor="provider-capability">Capability</label>
        <select
          id="provider-capability"
          className="console-select"
          value={capability}
          onChange={(e) => {
            const next = groups.find((g) => g.capability === e.target.value);
            setCapability(e.target.value);
            setProvider(next?.current?.provider ?? '');
            setShowEvaluation(false);
          }}
        >
          {groups.map((g) => (
            <option key={g.capability} value={g.capability}>
              {g.capability}
            </option>
          ))}
        </select>
      </div>
      <div className="console-field">
        <label htmlFor="provider-select">Provider</label>
        <select
          id="provider-select"
          className="console-select"
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            setShowEvaluation(false);
          }}
        >
          {(group?.entries ?? []).map((entry) => (
            <option key={entry.provider} value={entry.provider}>
              {entry.provider} ({entry.model})
            </option>
          ))}
        </select>
      </div>
      <p className="console-muted">
        Current: {group?.current?.provider ?? 'none'}
      </p>
      <button type="button" className="console-button" onClick={() => setShowEvaluation(true)}>
        Review evaluation
      </button>
      {showEvaluation ? (
        <div className="console-banner" role="status">
          {selectedEval
            ? `${provider}: score ${selectedEval.score} (${selectedEval.basis})${selectedEval.fresh ? '' : ' — stale'}`
            : `${provider} has no fresh quality evaluation.`}{' '}
          <button type="button" className="console-button console-button-primary" disabled={busy} onClick={apply}>
            Switch provider
          </button>
        </div>
      ) : null}
      {status ? <span role="status">{status}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </div>
  );
}

export function InstagramConnectForm({
  projectId,
  reconnect = false,
  defaultAccountId = '',
  defaultUsername = '',
}: {
  projectId: string;
  reconnect?: boolean;
  defaultAccountId?: string;
  defaultUsername?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [providerAccountId, setProviderAccountId] = useState(defaultAccountId);
  const [username, setUsername] = useState(defaultUsername);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/instagram/connect', {
      projectId,
      providerAccountId: providerAccountId.trim(),
      username: username.trim(),
      token,
    });
    setBusy(false);
    const cleared = clearTokenState();
    setToken(cleared.token);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    setOpen(false);
    setStatus('Instagram connected.');
    router.refresh();
  }
  return (
    <>
      <button
        type="button"
        className="console-button"
        data-testid={reconnect ? `instagram-reconnect-${projectId}` : `instagram-connect-${projectId}`}
        onClick={() => setOpen((v) => !v)}
      >
        {reconnect ? 'Reconnect' : 'Connect Instagram'}
      </button>
      {status ? <span role="status">{status}</span> : null}
      {open ? (
        <form onSubmit={submit} className="console-row-list">
          <div className="console-field">
            <label htmlFor={`ig-account-${projectId}`}>Instagram account id</label>
            <input
              id={`ig-account-${projectId}`}
              className="console-input"
              value={providerAccountId}
              onChange={(e) => setProviderAccountId(e.target.value)}
            />
          </div>
          <div className="console-field">
            <label htmlFor={`ig-user-${projectId}`}>Username</label>
            <input
              id={`ig-user-${projectId}`}
              className="console-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>
          <div className="console-field">
            <label htmlFor={`ig-token-${projectId}`}>Token</label>
            <input
              id={`ig-token-${projectId}`}
              type="password"
              autoComplete="off"
              className="console-input"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>
          <button type="submit" className="console-button console-button-primary" disabled={busy}>
            {busy ? 'Connecting…' : 'Save connection'}
          </button>
        </form>
      ) : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </>
  );
}

export function InstagramDisconnectButton({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function disconnect() {
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/instagram/disconnect', { projectId });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    setConfirming(false);
    router.refresh();
  }
  return (
    <>
      <button
        type="button"
        className="console-button console-button-danger"
        data-testid={`instagram-disconnect-${projectId}`}
        onClick={() => setConfirming(true)}
      >
        Disconnect
      </button>
      {confirming ? (
        <div className="console-banner" role="alertdialog" aria-label="Confirm disconnect">
          Disconnect Instagram? The stored token is destroyed; queue and history stay.
          <button type="button" className="console-button console-button-danger" disabled={busy} onClick={disconnect}>
            Confirm disconnect
          </button>
          <button type="button" className="console-button" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      ) : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </>
  );
}

export function DataControls({ projectId }: { projectId: string }) {
  const [format, setFormat] = useState<'json' | 'csv'>('json');
  const [subjectRef, setSubjectRef] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    setStatus(null);
    const res = await postJson('/api/console/data/requests', { projectId, subjectRef: subjectRef.trim() || undefined, ...body });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    const req = res.body['request'] as { requestId?: string; state?: string };
    setStatus(`Request ${req?.state ?? 'completed'} (${req?.requestId ?? ''}).`);
  }
  return (
    <div className="console-row-list">
      <div className="console-field">
        <label htmlFor="data-subject">Customer reference (subject)</label>
        <input
          id="data-subject"
          className="console-input"
          value={subjectRef}
          onChange={(e) => setSubjectRef(e.target.value)}
        />
      </div>
      <fieldset>
        <legend>Export format</legend>
        <label>
          <input type="radio" name="export-format" checked={format === 'json'} onChange={() => setFormat('json')} /> JSON
        </label>
        <label>
          <input type="radio" name="export-format" checked={format === 'csv'} onChange={() => setFormat('csv')} /> CSV
        </label>
      </fieldset>
      <button
        type="button"
        className="console-button"
        data-testid="data-export-submit"
        disabled={busy || subjectRef.trim() === ''}
        onClick={() => run({ kind: 'export', format })}
      >
        Export customer data
      </button>
      <div className="console-field">
        <label htmlFor="data-delete-confirm">Type DELETE to request deletion</label>
        <input
          id="data-delete-confirm"
          className="console-input"
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
        />
      </div>
      <button
        type="button"
        className="console-button console-button-danger"
        data-testid="data-delete-request"
        disabled={busy || confirmText !== 'DELETE' || subjectRef.trim() === ''}
        onClick={() => run({ kind: 'deletion', confirm: 'DELETE' })}
      >
        Request deletion
      </button>
      <p className="console-muted">
        Retention: contact data is minimized or deleted; financial records are retained in minimized form.
      </p>
      {status ? <span role="status">{status}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </div>
  );
}

export function RefundAction({
  projectId,
  sales,
}: {
  projectId: string;
  sales: Array<{ saleId: string; amountMinor: number; state: string }>;
}) {
  const router = useRouter();
  const [saleId, setSaleId] = useState(sales[0]?.saleId ?? '');
  const [amountMinor, setAmountMinor] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const res = await postJson('/api/console/refunds', {
      projectId,
      saleId,
      amountMinor: Number(amountMinor),
      reason: reason.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setError(errorMessage(res.body));
      return;
    }
    const refund = res.body['refund'] as { state?: string };
    setStatus(`Refund ${refund?.state ?? 'submitted'}.`);
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="console-row-list" data-testid="refund-form">
      <div className="console-field">
        <label htmlFor="refund-sale">Sale</label>
        <select id="refund-sale" className="console-select" value={saleId} onChange={(e) => setSaleId(e.target.value)}>
          {sales.map((sale) => (
            <option key={sale.saleId} value={sale.saleId}>
              {sale.saleId} — {formatPaise(sale.amountMinor)} ({sale.state})
            </option>
          ))}
        </select>
      </div>
      <div className="console-field">
        <label htmlFor="refund-amount">Amount (paise)</label>
        <input
          id="refund-amount"
          className="console-input"
          inputMode="numeric"
          value={amountMinor}
          onChange={(e) => setAmountMinor(e.target.value)}
        />
      </div>
      <div className="console-field">
        <label htmlFor="refund-reason">Reason</label>
        <input
          id="refund-reason"
          className="console-input"
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <button
        type="submit"
        className="console-button console-button-danger"
        disabled={busy || !saleId || reason.trim() === '' || Number(amountMinor) <= 0}
      >
        {busy ? 'Requesting…' : 'Request refund'}
      </button>
      {status ? <span role="status">{status}</span> : null}
      {error ? <span className="console-error" role="alert">{error}</span> : null}
    </form>
  );
}
