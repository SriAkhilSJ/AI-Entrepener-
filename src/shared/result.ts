/**
 * The one failure shape (contract-summary.md):
 *
 *   type Failure = { code: string; message: string; retryable: boolean }
 *
 * Every boundary returns a `Failure`; none throws. `message` is one sentence
 * the owner can read. Unless a contract says otherwise, `retryable` is false.
 */

export type Failure = {
  code: string;
  message: string;
  retryable: boolean;
};

export type Result<T, F = Failure> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: F };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function fail<T = never>(error: Failure): Result<T, Failure> {
  return { ok: false, error };
}

export function failWith<T = never>(code: string, message: string, retryable = false): Result<T, Failure> {
  return { ok: false, error: { code, message, retryable } };
}

export function isOk<T, F>(result: Result<T, F>): result is { ok: true; value: T } {
  return result.ok;
}

export function isFail<T, F>(result: Result<T, F>): result is { ok: false; error: F } {
  return !result.ok;
}

/** Returns the value, or the fallback when the result carries a failure. */
export function unwrapOr<T, F>(result: Result<T, F>, fallback: T): T {
  return result.ok ? result.value : fallback;
}
