/** Safe link allowlist for U8 Console. Returns an unsafe raw value as plain text. */

export type SafeLinkResult = { href: string } | { text: string } | null;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function safeLink(raw: unknown): SafeLinkResult {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (value === '') return null;
  if (CONTROL_CHARS.test(value)) return { text: raw };
  if (value.includes('\\')) return { text: raw };
  if (value.startsWith('//')) return { text: raw };
  if (value.startsWith('/')) {
    if (
      (value.startsWith('/go/') || value.startsWith('/buy/')) &&
      !/\s/.test(value) &&
      !value.includes('..')
    ) {
      return { href: value };
    }
    return { text: raw };
  }
  if (/^(https?:)\/\//i.test(value)) {
    if (/\s/.test(value)) return { text: raw };
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return { text: raw };
      if (!url.hostname) return { text: raw };
      return { href: url.toString() };
    } catch {
      return { text: raw };
    }
  }
  return { text: raw };
}
