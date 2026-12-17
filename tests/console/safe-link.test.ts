import { describe, expect, it } from 'vitest';
import { safeLink } from '../../src/foundation/console/safe-link';

describe('console safeLink', () => {
  it('allows same-origin /go and /buy paths and http(s) URLs', () => {
    expect(safeLink('/go/abc')).toEqual({ href: '/go/abc' });
    expect(safeLink('/buy/listing-1')).toEqual({ href: '/buy/listing-1' });
    expect(safeLink('https://example.com/a?b=1')).toEqual({ href: 'https://example.com/a?b=1' });
    expect(safeLink('http://example.com')).toEqual({ href: 'http://example.com/' });
  });

  it('rejects dangerous schemes, protocol-relative, backslash, control chars and malformed links as plain text', () => {
    for (const raw of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      '//evil.example/x',
      '\\evil',
      '/console\\evil',
      'https://example.com/\u0000bad',
      'https://exa mple.com',
      'https://',
      '/queue',
      '/go/../secret',
      '/go/bad path',
    ]) {
      const result = safeLink(raw);
      expect(result).toEqual({ text: raw });
      expect(JSON.stringify(result)).not.toContain('"href"');
    }
  });

  it('returns null for absent/blank/non-string input', () => {
    expect(safeLink('')).toBeNull();
    expect(safeLink('   ')).toBeNull();
    expect(safeLink(null)).toBeNull();
    expect(safeLink(42)).toBeNull();
  });
});
