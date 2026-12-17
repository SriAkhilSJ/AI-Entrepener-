/**
 * IST calendar rules (UTC+05:30, no DST) — pure, no filesystem or network.
 *
 * The backup schedule and missed-backup watch agree across the 20:30 UTC
 * date boundary because both derive the IST calendar date/weekday from the
 * injected clock, never from the UTC date.
 */

export const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;

export type IstParts = {
  date: string;
  weekday: number;
  dayOfMonth: number;
  hour: number;
  minute: number;
};

export function istParts(now: Date): IstParts {
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    date,
    weekday: shifted.getUTCDay(), // Sunday = 0
    dayOfMonth: day,
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

export function istDate(now: Date): string {
  return istParts(now).date;
}

export function todayIstDateString(now: Date): string {
  return istDate(now);
}

export function isIstSunday(now: Date): boolean {
  return istParts(now).weekday === 0;
}

/** True only on a Monday whose IST day-of-month is 1–7 (the first Monday). */
export function isFirstMondayIst(now: Date): boolean {
  const parts = istParts(now);
  return parts.weekday === 1 && parts.dayOfMonth >= 1 && parts.dayOfMonth <= 7;
}

export function istDailyArtifactName(now: Date): string {
  return `backup-daily-${istDate(now)}`;
}

export function istWeeklyArtifactName(now: Date): string {
  return `backup-weekly-${istDate(now)}`;
}
