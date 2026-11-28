/**
 * Call cadence (spec §4.3, §10 E1/E2/E5/E43). PURE: no DB, no network, no clock.
 * Every function takes `now`/history as input so the rules are unit-testable; src/telephony/store.ts
 * maps DB rows onto these inputs.
 *
 * Rules implemented here:
 *  - weekly call at the worker's preferred IST day/time (default Sunday 19:00);
 *  - no answer → one retry the next day at the same time (2 attempts per cycle);
 *  - 3 empty weekly cycles in a row → monthly mode (one cycle every 4 weeks, same 2 attempts);
 *  - 3 missed monthly cycles in a row → stopped (record kept);
 *  - any missed call from the worker → weekly again (also from stopped);
 *  - missed-call debounce: at most one callback per 10 minutes per number (E43);
 *  - logging window: which week a call logs (§5: current or previous only).
 */
import type { CallMode, CallPurpose, ISODate } from '@/contracts';
import { IST_OFFSET_MS, addWeeks, weekStartOf } from '@/domain/week';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const DEFAULT_DAY = 0; // Sunday
export const DEFAULT_TIME = '19:00';
export const MAX_ATTEMPTS = 2; // per weekly or monthly cycle (§4.3)
export const RETRY_DELAY_MS = DAY_MS; // "next day at the same time"
export const EMPTY_WEEKS_TO_MONTHLY = 3;
export const MISSED_MONTHLY_TO_STOP = 3;
export const MONTHLY_GAP_DAYS = 28; // "one call a month" = every 4 weeks at the preferred slot
export const CALLBACK_DELAY_MS = 30_000; // §4.1 "calls back within about 30 seconds"
export const MISSED_CALL_DEBOUNCE_MS = 10 * MINUTE_MS; // E43
export const MIN_GAP_MS = 2 * HOUR_MS; // never put a fresh slot closer than this to now

// ───────────────────────── IST slot math ─────────────────────────

export interface Slot {
  day: number; // 0 = Sunday … 6 = Saturday (IST)
  time: string; // 'HH:MM' IST
}

/** Parse 'HH:MM' (also 'H:MM', 'HH.MM'); anything invalid → 19:00. */
export function parseTime(time: string | null | undefined): { hh: number; mm: number } {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(time ?? '');
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) return { hh, mm };
  }
  return { hh: 19, mm: 0 };
}

export function normalizeSlot(day: number | null | undefined, time: string | null | undefined): Slot {
  const d = Number.isInteger(day) && (day as number) >= 0 && (day as number) <= 6 ? (day as number) : DEFAULT_DAY;
  const { hh, mm } = parseTime(time);
  return { day: d, time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` };
}

/** IST wall-clock parts of an instant (IST is a fixed +05:30, no DST). */
export function istParts(d: Date): { y: number; mo: number; d: number; dow: number; hh: number; mm: number } {
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    y: t.getUTCFullYear(),
    mo: t.getUTCMonth() + 1,
    d: t.getUTCDate(),
    dow: t.getUTCDay(),
    hh: t.getUTCHours(),
    mm: t.getUTCMinutes(),
  };
}

/** The instant of an IST wall-clock time (day overflow is fine: Date.UTC normalises it). */
export function fromIst(y: number, mo: number, d: number, hh: number, mm: number): Date {
  return new Date(Date.UTC(y, mo - 1, d, hh, mm) - IST_OFFSET_MS);
}

/** First instant strictly after `after` that falls on the slot's IST weekday and time. */
export function nextWeeklySlot(after: Date, slot: Slot): Date {
  const s = normalizeSlot(slot.day, slot.time);
  const { hh, mm } = parseTime(s.time);
  const p = istParts(after);
  const ahead = (s.day - p.dow + 7) % 7;
  let at = fromIst(p.y, p.mo, p.d + ahead, hh, mm);
  if (at.getTime() <= after.getTime()) at = new Date(at.getTime() + 7 * DAY_MS);
  return at;
}

/**
 * Due time of the next cycle in a mode. Weekly: the next slot at least MIN_GAP after now.
 * Monthly: the first slot at least 4 weeks after the previous cycle's first attempt
 * (or after now when there is no previous cycle). Stopped: null.
 */
export function nextCycleDue(mode: CallMode, now: Date, slot: Slot, lastCycleDue?: Date | null): Date | null {
  if (mode === 'stopped') return null;
  const floor = new Date(now.getTime() + MIN_GAP_MS);
  if (mode === 'weekly') return nextWeeklySlot(floor, slot);
  const base = lastCycleDue ? new Date(lastCycleDue.getTime() + (MONTHLY_GAP_DAYS - 1) * DAY_MS) : now;
  return nextWeeklySlot(base.getTime() > floor.getTime() ? base : floor, slot);
}

// ───────────────────────── Retry (E1, E2, E3) ─────────────────────────

/**
 * After attempt `attempt` of a cycle got no answer (or dropped before anything was saved):
 * the retry is the next day at the same time. Returns null once MAX_ATTEMPTS is used up.
 * If the status arrives very late, the retry is never placed in the past.
 */
export function retryDue(attemptDue: Date, attempt: number, now: Date): Date | null {
  if (attempt >= MAX_ATTEMPTS) return null;
  const at = attemptDue.getTime() + RETRY_DELAY_MS;
  return new Date(Math.max(at, now.getTime()));
}

/** The purpose stored on the retry row: monthly cycles keep 'monthly' so the mode stays visible. */
export function retryPurpose(purpose: CallPurpose): CallPurpose {
  return purpose === 'monthly' ? 'monthly' : 'retry';
}

/** Twilio final statuses that mean "nobody picked up" (E1, E2). */
export function isUnanswered(twilioStatus: string): boolean {
  return ['no-answer', 'busy', 'failed', 'canceled'].includes(twilioStatus);
}

// ───────────────────────── Mode transitions (E5) ─────────────────────────

export type CycleClass = 'weekly' | 'monthly';

/** One closed call cycle (both attempts done, or answered) or one missed call from the worker. */
export type HistoryItem =
  | { kind: 'cycle'; cls: CycleClass; result: 'logged' | 'empty' }
  | { kind: 'missed_call' };

export function cycleClassOf(purpose: string | null | undefined): CycleClass {
  return purpose === 'monthly' ? 'monthly' : 'weekly';
}

/** Consecutive empty cycles of one class at the head of a newest-first history. */
export function trailingEmpty(historyNewestFirst: HistoryItem[], cls: CycleClass): number {
  let n = 0;
  for (const h of historyNewestFirst) {
    if (h.kind !== 'cycle' || h.result !== 'empty' || h.cls !== cls) break;
    n++;
  }
  return n;
}

/**
 * Mode after the most recent history item (history[0]).
 *  - a missed call, or a cycle that logged the week → weekly;
 *  - an empty weekly cycle → monthly once 3 weekly cycles in a row were empty;
 *  - an empty monthly cycle → stopped once 3 monthly cycles in a row were missed.
 */
export function modeAfter(historyNewestFirst: HistoryItem[], currentMode: CallMode): CallMode {
  const head = historyNewestFirst[0];
  if (!head) return currentMode;
  if (head.kind === 'missed_call' || head.result === 'logged') return 'weekly';
  if (head.cls === 'weekly') {
    return trailingEmpty(historyNewestFirst, 'weekly') >= EMPTY_WEEKS_TO_MONTHLY ? 'monthly' : 'weekly';
  }
  return trailingEmpty(historyNewestFirst, 'monthly') >= MISSED_MONTHLY_TO_STOP ? 'stopped' : 'monthly';
}

/** Purpose for the first attempt of the next cycle in a mode. */
export function cyclePurpose(mode: CallMode): CallPurpose {
  return mode === 'monthly' ? 'monthly' : 'weekly';
}

// ───────────────────────── Missed calls (E43) ─────────────────────────

/** One callback per number per 10 minutes. `lastCallbackAt` = when we last accepted a missed call. */
export function shouldCallBack(lastCallbackAt: Date | null, now: Date): boolean {
  if (!lastCallbackAt) return true;
  return now.getTime() - lastCallbackAt.getTime() >= MISSED_CALL_DEBOUNCE_MS;
}

export function callbackDue(now: Date): Date {
  return new Date(now.getTime() + CALLBACK_DELAY_MS);
}

// ───────────────────────── Which week a call logs (§5, §4.3) ─────────────────────────

/**
 * 'contractor' = §4.7 batch call (no retry, no cadence: "no answer → nothing changes").
 * 'review' = the one-off call after a helper resolved a disputed record (attempt 0, no cadence).
 */
export type CallKind = 'scheduled' | 'retry' | 'callback' | 'contractor' | 'review';

/**
 * The week a phone call should log. Only the current and previous week are loggable.
 *  - scheduled (first attempt of a weekly/monthly cycle): the current week;
 *  - retry (next day): the original attempt's week, if that is now the previous week and still
 *    empty (a Sunday call retried on Monday must still log the Sunday's week), else the current week;
 *  - callback after a missed call: the previous week if it is still empty, else the current week.
 */
export function pickWeekStart(opts: {
  now: Date;
  kind: CallKind;
  isEmpty: (weekStart: ISODate) => boolean;
  attemptDue?: Date | null; // the retry row's due time (defaults to now)
}): ISODate {
  const current = weekStartOf(opts.now);
  const previous = addWeeks(current, -1);
  if (opts.kind === 'scheduled' || opts.kind === 'contractor' || opts.kind === 'review') return current;
  if (opts.kind === 'retry') {
    const original = weekStartOf(new Date((opts.attemptDue ?? opts.now).getTime() - RETRY_DELAY_MS));
    return original === previous && opts.isEmpty(previous) ? previous : current;
  }
  return opts.isEmpty(previous) ? previous : current;
}

/** Kind of a schedule row. Callbacks are stored with attempt 0 (not one of the 2 cycle attempts). */
export function callKindOf(row: { purpose: string | null; attempt: number | null }): CallKind {
  if (row.purpose === 'contractor') return 'contractor';
  if (row.purpose === 'review') return 'review';
  if ((row.attempt ?? 1) <= 0) return 'callback';
  if ((row.attempt ?? 1) >= 2 || row.purpose === 'retry') return 'retry';
  return 'scheduled';
}
