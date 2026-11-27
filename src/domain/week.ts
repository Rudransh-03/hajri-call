/**
 * Week rules (spec §5). Pure, IST-based: a week runs Monday 00:00 → Sunday 23:59 IST.
 * India has no DST, so IST is a fixed UTC+05:30 offset and we never depend on the host TZ.
 */
import type { ISODate, WeekApi } from '@/contracts';

export const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Format a UTC-midnight timestamp as 'YYYY-MM-DD'. */
function fmt(utcMs: number): ISODate {
  const d = new Date(utcMs);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Parse 'YYYY-MM-DD' to the UTC-midnight timestamp of that calendar date. */
export function parseDate(date: ISODate): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Bad ISO date: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function isISODate(s: unknown): s is ISODate {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  return fmt(parseDate(s)) === s;
}

/** The IST calendar date of an instant. */
export function istDate(d: Date): ISODate {
  return fmt(Math.floor((d.getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS);
}

export function addDays(date: ISODate, n: number): ISODate {
  return fmt(parseDate(date) + n * DAY_MS);
}

/** Days from a to b (b − a), both ISO dates. */
export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((parseDate(b) - parseDate(a)) / DAY_MS);
}

/** Monday (IST) of the week containing instant `d`. */
export function weekStartOf(d: Date): ISODate {
  const dayMs = parseDate(istDate(d));
  const dow = new Date(dayMs).getUTCDay(); // 0 = Sunday
  const sinceMonday = (dow + 6) % 7;
  return fmt(dayMs - sinceMonday * DAY_MS);
}

export function addWeeks(weekStart: ISODate, n: number): ISODate {
  return addDays(weekStart, n * 7);
}

/** [current week, previous week]; the only weeks that may be logged (§5, F3). */
export function allowedWeeks(now: Date): [ISODate, ISODate] {
  const cur = weekStartOf(now);
  return [cur, addWeeks(cur, -1)];
}

export function isMonday(date: ISODate): boolean {
  return isISODate(date) && new Date(parseDate(date)).getUTCDay() === 1;
}

export function isLoggableWeek(weekStart: ISODate, now: Date): boolean {
  if (!isMonday(weekStart)) return false;
  const [cur, prev] = allowedWeeks(now);
  return weekStart === cur || weekStart === prev;
}

export function weekRange(weekStart: ISODate): { from: ISODate; to: ISODate } {
  return { from: weekStart, to: addDays(weekStart, 6) };
}

/** IST date of now − 365 days. An entry counts when week_start ≥ this date (§5 rolling window). */
export function windowStart(now: Date): ISODate {
  return addDays(istDate(now), -365);
}

/** Is this week inside the rolling 365-day window (and not in the future)? */
export function inWindow(weekStart: ISODate, now: Date): boolean {
  return weekStart >= windowStart(now) && weekStart <= istDate(now);
}

/** Short human label, e.g. '23 Nov'. */
export function shortLabel(date: ISODate): string {
  const d = new Date(parseDate(date));
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}

export const week = {
  weekStartOf,
  allowedWeeks,
  isLoggableWeek,
  weekRange,
  windowStart,
  addWeeks,
} satisfies WeekApi;
