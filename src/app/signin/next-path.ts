/** Additive /signin next allowlist: only validated same-origin /console paths return. */

export const LEGACY_SIGNIN_RETURN = '/queue';

export function safeSigninNext(raw: unknown): string {
  if (typeof raw !== 'string') return LEGACY_SIGNIN_RETURN;
  if (raw === '') return LEGACY_SIGNIN_RETURN;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return LEGACY_SIGNIN_RETURN;
  if (raw.includes('\\') || raw.includes('%')) return LEGACY_SIGNIN_RETURN;
  if (raw.includes('..') || raw.includes('@') || raw.includes(':')) return LEGACY_SIGNIN_RETURN;
  if (raw.includes('//') || /\s/.test(raw)) return LEGACY_SIGNIN_RETURN;
  if (raw === '/console') return '/console';
  if (!raw.startsWith('/console/')) return LEGACY_SIGNIN_RETURN;
  // Path segment only, optional query string.
  if (/^\/console\/(?:[A-Za-z0-9._~!$&'()*+,;=-]+\/?)*(?:\?[A-Za-z0-9._~!$&'()*+,;=/?-]*)?$/.test(raw)) {
    return raw;
  }
  return LEGACY_SIGNIN_RETURN;
}
