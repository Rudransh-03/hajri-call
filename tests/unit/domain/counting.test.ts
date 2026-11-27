import { describe, expect, it } from 'vitest';
import { computeProgress, isAgeEligible, type CountRow } from '@/domain/counting';
import { highDaysPattern } from '@/domain/fraud';
import { addWeeks } from '@/domain/week';

const NOW = new Date('2026-11-27T06:00:00Z'); // current week 2026-11-23
const row = (weekStart: string, days: number, extra: Partial<CountRow> = {}): CountRow => ({
  weekStart,
  days,
  isConstruction: true,
  status: 'saved',
  level: 'self_declared',
  siteState: 'BR',
  ...extra,
});

describe('counting (§5)', () => {
  it('counts saved construction days inside the window only', () => {
    const p = computeProgress(
      [
        row('2026-11-16', 6),
        row('2026-11-09', 5, { isConstruction: false }), // F9: not counted
        row('2026-11-02', 4, { status: 'void' }),
        row('2025-11-17', 6), // older than 365 days
        row('2026-01-05', 3, { level: 'coworker_confirmed' }),
        row('2026-02-02', 2, { level: 'contractor_confirmed', siteState: 'OD' }),
      ],
      30,
      NOW,
    );
    expect(p.countedDays).toBe(11);
    expect(p.remaining).toBe(79);
    expect(p.byLevel).toEqual({ self_declared: 6, coworker_confirmed: 3, contractor_confirmed: 2 });
    expect(p.byState).toEqual({ BR: 9, OD: 2 });
    expect(p.windowStart).toBe('2025-11-27');
  });

  it('excludeWeek supports "total after this save"', () => {
    const rows = [row('2026-11-23', 5), row('2026-11-16', 6)];
    expect(computeProgress(rows, 30, NOW, { excludeWeek: '2026-11-23' }).countedDays).toBe(6);
  });

  it('per-state counting honours counts_other_states (E27)', () => {
    const rows = [row('2026-11-16', 6, { siteState: 'BR' }), row('2026-11-09', 5, { siteState: 'OD' })];
    expect(computeProgress(rows, 30, NOW, { state: 'BR' }).countedDays).toBe(6);
    expect(computeProgress(rows, 30, NOW, { state: 'OD', countsOtherStates: true }).countedDays).toBe(11);
  });

  it('eligibility = 18–60 and ≥ 90 days', () => {
    const rows = Array.from({ length: 15 }, (_, i) => row(addWeeks('2026-11-16', -i), 6)); // 90
    expect(computeProgress(rows, 30, NOW).eligible).toBe(true);
    expect(computeProgress(rows, 61, NOW).eligible).toBe(false);
    expect(computeProgress(rows, 17, NOW).ageEligible).toBe(false);
    expect(computeProgress(rows.slice(1), 30, NOW).eligible).toBe(false);
    expect(isAgeEligible(18)).toBe(true);
    expect(isAgeEligible(60)).toBe(true);
    expect(isAgeEligible(null)).toBe(false);
  });
});

describe('F6 high-days pattern', () => {
  const weeks = (days: number[]) => days.map((d, i) => ({ weekStart: addWeeks('2026-10-05', i), days: d }));
  it('flags 7 days a week for 3 weeks in a row', () => {
    expect(highDaysPattern(weeks([7, 7, 7]))).toMatch(/3 weeks in a row/);
  });
  it('flags more than 26 days in a 4-week window', () => {
    expect(highDaysPattern(weeks([6, 7, 7, 7]))).toMatch(/27 days/);
  });
  it('does not flag a normal pattern', () => {
    expect(highDaysPattern(weeks([6, 6, 7, 6, 6, 7, 6]))).toBeNull();
    expect(highDaysPattern(weeks([7, 7, 0, 7]))).toBeNull();
  });
});
