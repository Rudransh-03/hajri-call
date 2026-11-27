/**
 * Counting and eligibility (spec §5). Pure: callers pass rows and `now`.
 *
 * Counted days = entries with is_construction, status 'saved', week_start inside the rolling
 * 365-day window (week_start ≥ today − 365, not in the future). Eligible = 18 ≤ age ≤ 60 and ≥ 90.
 */
import type { EntryStatus, ISODate, Level, Progress, StateCode } from '@/contracts';
import { inWindow, windowStart } from './week';

export const TARGET_DAYS = 90;
export const MIN_AGE = 18;
export const MAX_AGE = 60;

export interface CountRow {
  weekStart: ISODate;
  days: number;
  isConstruction: boolean;
  status: EntryStatus;
  level: Level;
  siteState: StateCode | null;
}

export function isAgeEligible(age: number | null | undefined): boolean {
  return typeof age === 'number' && Number.isFinite(age) && age >= MIN_AGE && age <= MAX_AGE;
}

export function isCounted(row: Pick<CountRow, 'weekStart' | 'isConstruction' | 'status'>, now: Date): boolean {
  return row.status === 'saved' && row.isConstruction && inWindow(row.weekStart, now);
}

export interface ProgressOpts {
  excludeWeek?: ISODate;
  /** Count only days in this state's sites… */
  state?: StateCode;
  /** …unless the state's rule counts days worked in other states (state_rules.counts_other_states). */
  countsOtherStates?: boolean;
  /** State used for byState when an entry's site has no state. */
  fallbackState?: StateCode | null;
}

export function computeProgress(rows: CountRow[], age: number | null, now: Date, opts: ProgressOpts = {}): Progress {
  const byLevel: Record<Level, number> = { self_declared: 0, coworker_confirmed: 0, contractor_confirmed: 0 };
  const byState: Record<StateCode, number> = {};
  let counted = 0;
  for (const r of rows) {
    if (!isCounted(r, now)) continue;
    if (opts.excludeWeek && r.weekStart === opts.excludeWeek) continue;
    const st = r.siteState ?? opts.fallbackState ?? 'NA';
    if (opts.state && !opts.countsOtherStates && st !== opts.state) continue;
    const d = Math.max(0, Math.min(7, Math.trunc(r.days)));
    if (d === 0) continue;
    counted += d;
    byLevel[r.level] = (byLevel[r.level] ?? 0) + d;
    byState[st] = (byState[st] ?? 0) + d;
  }
  const ageEligible = isAgeEligible(age);
  return {
    countedDays: counted,
    remaining: Math.max(0, TARGET_DAYS - counted),
    eligible: ageEligible && counted >= TARGET_DAYS,
    ageEligible,
    byLevel,
    byState,
    windowStart: windowStart(now),
  };
}

/** Sum of days per week (all saved construction lines of a worker-week), ascending by week. */
export function weeklyTotals(rows: Pick<CountRow, 'weekStart' | 'days' | 'isConstruction' | 'status'>[]): { weekStart: ISODate; days: number }[] {
  const m = new Map<ISODate, number>();
  for (const r of rows) {
    if (r.status !== 'saved' || !r.isConstruction) continue;
    m.set(r.weekStart, (m.get(r.weekStart) ?? 0) + r.days);
  }
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([weekStart, days]) => ({ weekStart, days }));
}
