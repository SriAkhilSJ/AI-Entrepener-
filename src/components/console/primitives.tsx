import type { ReactNode } from 'react';
import { safeLink } from '@/foundation/console/safe-link';
import { formatPaise } from '@/foundation/console/format';

export function Panel({
  title,
  headingLevel = 2,
  id,
  actions,
  children,
  state,
  testId,
}: {
  title: string;
  headingLevel?: 2 | 3;
  id?: string;
  actions?: ReactNode;
  children: ReactNode;
  state?: string;
  testId?: string;
}) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section className="console-panel" aria-labelledby={headingId} data-testid={testId}>
      <div className="console-panel-head">
        <Heading id={headingId}>{title}</Heading>
        {state ? <span className="console-muted">{state}</span> : null}
        {actions ? <div className="console-panel-actions">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function KpiCard({
  label,
  value,
  delta,
  sourceNote,
  testId,
}: {
  label: string;
  value: string;
  delta?: string;
  sourceNote?: string;
  testId?: string;
}) {
  return (
    <div className="console-kpi" data-testid={testId}>
      <div className="console-kpi-label">{label}</div>
      <div className="console-kpi-value">{value}</div>
      {delta ? <div className="console-kpi-delta">{delta}</div> : null}
      {sourceNote ? <div className="console-kpi-source">{sourceNote}</div> : null}
    </div>
  );
}

export function StatusBadge({
  tone = 'neutral',
  label,
}: {
  tone?: 'positive' | 'warning' | 'neutral' | 'danger';
  label: string;
}) {
  return (
    <span className={`console-badge console-badge-${tone}`}>
      <span className="console-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function Banner({
  tone = 'neutral',
  title,
  children,
  role,
  testId,
}: {
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
  title?: string;
  children?: ReactNode;
  role?: 'status' | 'alert';
  testId?: string;
}) {
  return (
    <div
      className={`console-banner console-banner-${tone}`}
      role={role ?? (tone === 'danger' ? 'alert' : 'status')}
      data-testid={testId}
    >
      {title ? <strong>{title}</strong> : null}
      {title ? ' ' : null}
      {children}
    </div>
  );
}

export function Skeleton({ variant = 'text', rows = 3 }: { variant?: 'text' | 'card' | 'kpi' | 'row'; rows?: number }) {
  const items = Array.from({ length: Math.max(1, rows) });
  return (
    <div className={`console-skeleton console-skeleton-${variant}`} aria-busy="true" aria-label="Loading content">
      {variant === 'text'
        ? items.map((_, i) => <div key={i} className="console-skeleton-line" aria-hidden="true" />)
        : items.map((_, i) => <div key={i} className="console-skeleton-block" aria-hidden="true" />)}
    </div>
  );
}

export function EmptyState({
  title,
  sentence,
  action,
  testId,
}: {
  title: string;
  sentence: string;
  action?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="console-empty" data-testid={testId}>
      <h3>{title}</h3>
      <p className="console-muted">{sentence}</p>
      {action ? <div className="console-empty-action">{action}</div> : null}
    </div>
  );
}

export function InlineChart({
  kind,
  values = [],
  labels = [],
  ariaLabel,
  testId,
  height = 96,
}: {
  kind: 'area' | 'donut' | 'sparkline' | 'progress';
  values?: number[];
  labels?: string[];
  ariaLabel: string;
  testId?: string;
  height?: number;
}) {
  const max = Math.max(1, ...values.map((v) => Math.abs(v)));
  const points = values
    .map((v, i) => {
      const x = values.length <= 1 ? 0 : (i / (values.length - 1)) * 100;
      const y = 100 - (Math.max(0, v) / max) * 100;
      return `${x},${y}`;
    })
    .join(' ');
  const summary = values.length > 0 ? labels.join(', ') || `${values.length} points` : 'No data';
  const progressValue = values[0] ?? 0;
  return (
    <figure className="console-chart" data-testid={testId}>
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox="0 0 100 100"
        height={height}
        width="100%"
        preserveAspectRatio="none"
      >
        <title>{ariaLabel}</title>
        {kind === 'area' || kind === 'sparkline' ? (
          <polyline points={points || '0,100 100,100'} fill="none" stroke="var(--crimson)" strokeWidth="2" />
        ) : null}
        {kind === 'donut' ? (
          <circle cx="50" cy="50" r="38" fill="none" stroke="var(--crimson)" strokeWidth="16" strokeDasharray="180 60" />
        ) : null}
        {kind === 'progress' ? (
          <rect x="0" y="40" width={Math.min(100, Math.max(0, progressValue))} height="20" fill="var(--crimson)" />
        ) : null}
      </svg>
      <figcaption className="console-muted">{summary}</figcaption>
    </figure>
  );
}

export function SafeAnchor({ raw, children }: { raw: unknown; children?: ReactNode }) {
  const result = safeLink(raw);
  if (!result) return null;
  if ('href' in result) {
    return (
      <a href={result.href} rel="noopener noreferrer nofollow" target="_blank">
        {children ?? result.href}
      </a>
    );
  }
  return <span>{result.text}</span>;
}

export function Money({ amountMinor }: { amountMinor: number | null | undefined }) {
  if (amountMinor === null || amountMinor === undefined) return <span>not enough data</span>;
  return <span>{formatPaise(amountMinor)}</span>;
}

export function Table({
  caption,
  headers,
  rows,
  testId,
}: {
  caption: string;
  headers: string[];
  rows: ReactNode[][];
  testId?: string;
}) {
  return (
    <table className="console-table" data-testid={testId}>
      <caption>{caption}</caption>
      <thead>
        <tr>
          {headers.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            {row.map((cell, j) => (
              <td key={j}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
