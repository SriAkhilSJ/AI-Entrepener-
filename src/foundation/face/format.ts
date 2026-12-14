/**
 * The one place a figure becomes words (u5-face, logical-components.md).
 *
 * Three jobs and no fourth: ₹ from integer paise, a date and a time in IST, and a
 * plural. Nothing here decides what a number *is* — the fold does that — so this
 * module is deliberately free of business logic and has no database handle.
 *
 * The formatting is hand-written from the shifted instant rather than handed to
 * `Intl`, so the same paise and the same instant produce the same string on the
 * server, in the browser and in CI, whatever ICU data a machine happens to carry.
 */

/** India Standard Time, which is UTC+05:30 all year — no daylight saving. */
export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** The rupee sign, spelled once so a test can name it without pasting it. */
export const RUPEE = '₹';

export type IstParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

/** The wall clock in IST for one instant. */
export function istParts(at: Date): IstParts {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/**
 * The instant an IST day starts, for "today" (C12's per-day read). The inverse of
 * `dateKeyInIst` in `facts/fold.ts`: 2026-12-11 in IST starts at 18:30 UTC on the
 * 10th.
 */
export function istDayStart(at: Date): Date {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  const midnight = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(midnight - IST_OFFSET_MS);
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

/**
 * Integer paise as the owner reads money: `₹99`, `₹1,09,900`, `₹99.50`.
 *
 * Whole rupees drop the decimals because that is how every price in this app is
 * set; a paise remainder is kept rather than rounded away, because a rounded
 * figure is a figure that disagrees with the ledger.
 */
export function formatPaise(paise: number): string {
  if (!Number.isFinite(paise)) return `${RUPEE}0`;

  const rounded = Math.round(paise);
  const negative = rounded < 0;
  const absolute = Math.abs(rounded);
  const rupees = Math.floor(absolute / 100);
  const rest = absolute % 100;

  const grouped = groupIndian(rupees);
  const decimals = rest === 0 ? '' : `.${pad(rest)}`;
  return `${negative ? '-' : ''}${RUPEE}${grouped}${decimals}`;
}

/** `1,09,900`: the last three digits, then pairs (the grouping an Indian reader expects). */
function groupIndian(value: number): string {
  const digits = `${value}`;
  if (digits.length <= 3) return digits;
  const head = digits.slice(0, digits.length - 3);
  const tail = digits.slice(digits.length - 3);
  const pairs: string[] = [];
  let rest = head;
  while (rest.length > 2) {
    pairs.unshift(rest.slice(rest.length - 2));
    rest = rest.slice(0, rest.length - 2);
  }
  if (rest.length > 0) pairs.unshift(rest);
  return `${pairs.join(',')},${tail}`;
}

/** `11 Dec 2026`, in IST. */
export function formatIstDate(at: Date): string {
  const parts = istParts(at);
  return `${pad(parts.day)} ${MONTHS[parts.month - 1] ?? 'Jan'} ${parts.year}`;
}

/** `11 Dec 2026, 12:41`, in IST — the stamp a stored reading keeps. */
export function formatIstDateTime(at: Date): string {
  const parts = istParts(at);
  return `${formatIstDate(at)}, ${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** `09:41`, in IST — one line in Today's list. */
export function formatIstTime(at: Date): string {
  const parts = istParts(at);
  return `${pad(parts.hour)}:${pad(parts.minute)}`;
}

/**
 * `1 sale` / `3 sales`. The plural is optional; when it is absent the singular
 * takes an `s`, which is the rule for every word this unit prints.
 */
export function plural(count: number, singular: string, pluralForm?: string): string {
  const word = count === 1 ? singular : (pluralForm ?? `${singular}s`);
  return `${count.toLocaleString('en-IN')} ${word}`;
}
