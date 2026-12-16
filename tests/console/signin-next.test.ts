import { describe, expect, it } from 'vitest';
import { safeSigninNext } from '../../src/app/signin/next-path';

describe('safeSigninNext allowlist', () => {
  it('allows validated /console paths and minimal query strings', () => {
    expect(safeSigninNext('/console')).toBe('/console');
    expect(safeSigninNext('/console/settings')).toBe('/console/settings');
    expect(safeSigninNext('/console/projects/abc-123/studio')).toBe('/console/projects/abc-123/studio');
    expect(safeSigninNext('/console/projects/id?notice=connect_failed')).toBe(
      '/console/projects/id?notice=connect_failed',
    );
  });

  it('rejects wrong prefixes, schemes, protocol-relative, backslash, traversal, double-encoded and control chars', () => {
    for (const raw of [
      '/consolex',
      '//console',
     '/console\\evil',
      'https://evil.example/console',
      'javascript:alert(1)',
      '%2Fconsole',
      '%252Fconsole',
      '/console/../queue',
      '/console/@evil',
      '/console/\u0000x',
      '/console/a\nb',
      '/queue',
      '/consolex/ok',
    ]) {
      expect(safeSigninNext(raw)).toBe('/queue');
    }
  });

  it('defaults to /queue for absent, array, null or non-string values', () => {
    expect(safeSigninNext(undefined)).toBe('/queue');
    expect(safeSigninNext(null)).toBe('/queue');
    expect(safeSigninNext(['/console'])).toBe('/queue');
    expect(safeSigninNext({})).toBe('/queue');
    expect(safeSigninNext('')).toBe('/queue');
  });
});
