/** Formatting only for U8 Console — no domain totals, sums or hashes. */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function formatPaise(amountMinor: number): string {
  const value = Number.isFinite(amountMinor) ? Math.round(amountMinor) : 0;
  const negative = value < 0;
  const abs = Math.abs(value);
  const rupees = Math.floor(abs / 100);
  const paise = abs % 100;
  const formatted =
    paise === 0
      ? rupees.toLocaleString('en-IN')
      : `${rupees.toLocaleString('en-IN')}.${String(paise).padStart(2, '0')}`;
  return `${negative ? '-' : ''}₹${formatted}`;
}

export function formatPercent(value: number, fractionDigits = 0): string {
  if (!Number.isFinite(value)) return '0%';
  return `${value.toFixed(fractionDigits)}%`;
}

export function formatDelta(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0%';
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(1)}%`;
}

export function growthWord(value: number | null): 'Growing' | 'Falling' | 'Flat' | 'No data' {
  if (value === null || !Number.isFinite(value)) return 'No data';
  if (value > 0.5) return 'Growing';
  if (value < -0.5) return 'Falling';
  return 'Flat';
}

export type IstParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: string;
  dateLabel: string;
  isoDate: string;
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function istParts(at: Date): IstParts {
  const shifted = new Date(at.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const weekday = WEEKDAYS[shifted.getUTCDay()] ?? 'Monday';
  const dateLabel = `${weekday}, ${day} ${MONTHS[month - 1] ?? 'January'} ${year}`;
  return {
    year,
    month,
    day,
    hour,
    minute,
    weekday,
    dateLabel,
    isoDate: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

export function istDateLabel(at: Date): string {
  return istParts(at).dateLabel;
}

export function istDateTimeLabel(at: Date): string {
  const parts = istParts(at);
  return `${parts.isoDate} ${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')} IST`;
}

export const IST_RESET_LABEL = '00:00 IST';

export function greetingForIst(at: Date): string {
  const hour = istParts(at).hour;
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function pluralize(count: number, singular: string, plural?: string): string {
  const safe = Number.isFinite(count) ? count : 0;
  const word = safe === 1 ? singular : plural ?? `${singular}s`;
  return `${safe} ${word}`;
}

export function truncatePreview(text: string, maxLength = 140): string {
  const clean = typeof text === 'string' ? text.trim() : '';
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function ageLabel(ageMs: number): string {
  const minutes = Math.max(0, Math.floor(ageMs / 60_000));
  if (minutes < 60) return pluralize(minutes, 'minute') + ' ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return pluralize(hours, 'hour') + ' ago';
  return pluralize(Math.floor(hours / 24), 'day') + ' ago';
}
