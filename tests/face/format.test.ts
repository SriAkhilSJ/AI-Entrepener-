/**
 * ₹, dates and plurals (u5-face, plan Step 8).
 *
 * Every figure the dashboard prints passes through this module, so the cases are
 * the ones that would look wrong on a phone: paise that are not whole rupees, a
 * grouping an Indian reader expects, an instant that falls on the next IST day,
 * and the one word that changes with a count.
 */

import { describe, expect, it } from 'vitest';
import {
  RUPEE,
  formatIstDate,
  formatIstDateTime,
  formatIstTime,
  formatPaise,
  istDayStart,
  istParts,
  plural,
} from '../../src/foundation/face/format';

describe('₹ from integer paise', () => {
  it('prints whole rupees without decimals', () => {
    expect(formatPaise(0)).toBe(`${RUPEE}0`);
    expect(formatPaise(100)).toBe(`${RUPEE}1`);
    expect(formatPaise(9900)).toBe(`${RUPEE}99`);
    expect(formatPaise(29900)).toBe(`${RUPEE}299`);
  });

  it('groups the way an Indian reader expects: last three, then pairs', () => {
    expect(formatPaise(109900)).toBe(`${RUPEE}1,099`);
    expect(formatPaise(1490500)).toBe(`${RUPEE}14,905`);
    expect(formatPaise(123456789)).toBe(`${RUPEE}12,34,567.89`);
  });

  it('keeps a paise remainder rather than rounding it away', () => {
    expect(formatPaise(9950)).toBe(`${RUPEE}99.50`);
    expect(formatPaise(1005)).toBe(`${RUPEE}10.05`);
  });

  it('keeps a refund negative, because it subtracts', () => {
    expect(formatPaise(-14900)).toBe(`-${RUPEE}149`);
  });

  it('prints a usable zero for a value that is not a number', () => {
    expect(formatPaise(Number.NaN)).toBe(`${RUPEE}0`);
  });
});

describe('dates and times in IST', () => {
  it('reads an instant as the IST day it belongs to, not the UTC one', () => {
    // 19:00 UTC on the 10th is 00:30 on the 11th in India.
    expect(formatIstDate(new Date('2026-12-10T19:00:00.000Z'))).toBe('11 Dec 2026');
    // One second earlier is still the 10th.
    expect(formatIstDate(new Date('2026-12-10T18:29:59.000Z'))).toBe('10 Dec 2026');
  });

  it('keeps a stored reading’s date and minute', () => {
    expect(formatIstDateTime(new Date('2026-12-11T07:11:00.000Z'))).toBe('11 Dec 2026, 12:41');
    expect(formatIstTime(new Date('2026-12-11T04:11:00.000Z'))).toBe('09:41');
  });

  it('starts an IST day at 18:30 UTC on the day before', () => {
    const start = istDayStart(new Date('2026-12-11T04:11:00.000Z'));
    expect(start.toISOString()).toBe('2026-12-10T18:30:00.000Z');
  });

  it('names the month and pads the day for a fixed-width line', () => {
    expect(istParts(new Date('2026-01-02T00:00:00.000Z'))).toEqual({
      year: 2026,
      month: 1,
      day: 2,
      hour: 5,
      minute: 30,
    });
    expect(formatIstDate(new Date('2026-01-02T00:00:00.000Z'))).toBe('02 Jan 2026');
  });
});

describe('plurals', () => {
  it('changes the word with the count', () => {
    expect(plural(0, 'refund')).toBe('0 refunds');
    expect(plural(1, 'sale')).toBe('1 sale');
    expect(plural(3, 'sale')).toBe('3 sales');
    expect(plural(2, 'item')).toBe('2 items');
  });

  it('takes a plural that is not the singular plus s', () => {
    expect(plural(2, 'paid order')).toBe('2 paid orders');
  });

  it('groups a large count the same way money is grouped', () => {
    expect(plural(1234, 'sale')).toBe('1,234 sales');
  });
});
