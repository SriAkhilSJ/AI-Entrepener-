import type { InputHTMLAttributes, ReactNode } from 'react';

export type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  id: string;
  label: string;
  /** A hint under the field; never used instead of the error line. */
  hint?: string;
};

/** A labelled input. The label is always visible, never a placeholder. */
export function Field({ id, label, hint, ...rest }: FieldProps): ReactNode {
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input id={id} aria-describedby={hintId} {...rest} />
      {hint ? (
        <p className="muted" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
