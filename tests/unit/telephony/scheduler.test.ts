import { describe, expect, it } from 'vitest';
import type { CallMode } from '@/contracts';
import {
  callKindOf,
  isUnanswered,
  modeAfter,
  nextCycleDue,
  nextWeeklySlot,
  normalizeSlot,
  pickWeekStart,
  retryDue,
  retryPurpose,
  shouldCallBack,
  trailingEmpty,
  type HistoryItem,
} from '@/telephony/scheduler';

const FRI_NOON_IST = new Date('2026-11-27T06:30:00Z'); // Fri 27 Nov 2026, 12:00 IST
const SUN_7PM_IST = new Date('2026-11-29T13:30:00Z'); // Sun 29 Nov, 19:00 IST
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

describe('weekly slot (IST)', () => {
  it('finds the next preferred day/time in IST, strictly after now', () => {
    expect(nextWeeklySlot(FRI_NOON_IST, { day: 0, time: '19:00' }).toISOString()).toBe('2026-11-29T13:30:00.000Z');
    expect(nextWeeklySlot(SUN_7PM_IST, { day: 0, time: '19:00' }).toISOString()).toBe('2026-12-06T13:30:00.000Z');
    expect(nextWeeklySlot(new Date(SUN_7PM_IST.getTime() - MIN), { day: 0, time: '19:00' }).toISOString()).toBe('2026-11-29T13:30:00.000Z');
  });

  it('uses the IST calendar day, not the UTC one', () => {
    // 29 Nov 20:00 UTC is already Monday 30 Nov 01:30 IST; Monday 00:30 IST has passed.
    const at = new Date('2026-11-29T20:00:00Z');
    expect(nextWeeklySlot(at, { day: 1, time: '00:30' }).toISOString()).toBe('2026-12-06T19:00:00.000Z');
    expect(nextWeeklySlot(at, { day: 1, time: '09:15' }).toISOString()).toBe('2026-11-30T03:45:00.000Z');
  });

  it('normalises bad slots to Sunday 19:00', () => {
    expect(normalizeSlot(9, 'later')).toEqual({ day: 0, time: '19:00' });
    expect(normalizeSlot(3, '7.05')).toEqual({ day: 3, time: '07:05' });
    expect(normalizeSlot(null, null)).toEqual({ day: 0, time: '19:00' });
  });

  it('weekly cycles keep a 2 h gap; monthly cycles come 4 weeks after the last one; stopped never', () => {
    const slot = { day: 0, time: '19:00' };
    // 18:00 on Sunday: today's 19:00 slot is inside the gap → next Sunday.
    expect(nextCycleDue('weekly', new Date(SUN_7PM_IST.getTime() - 60 * MIN), slot)?.toISOString()).toBe('2026-12-06T13:30:00.000Z');
    expect(nextCycleDue('monthly', FRI_NOON_IST, slot, SUN_7PM_IST)?.toISOString()).toBe('2026-12-27T13:30:00.000Z');
    expect(nextCycleDue('stopped', FRI_NOON_IST, slot)).toBeNull();
  });
});

describe('retry (E1, E2)', () => {
  it('retries once, the next day at the same time', () => {
    expect(retryDue(SUN_7PM_IST, 1, new Date(SUN_7PM_IST.getTime() + MIN))?.toISOString()).toBe('2026-11-30T13:30:00.000Z');
    expect(retryDue(SUN_7PM_IST, 2, SUN_7PM_IST)).toBeNull();
  });

  it('never schedules a retry in the past', () => {
    const late = new Date(SUN_7PM_IST.getTime() + 3 * DAY);
    expect(retryDue(SUN_7PM_IST, 1, late)?.getTime()).toBe(late.getTime());
  });

  it('maps Twilio statuses and keeps monthly retries monthly', () => {
    for (const s of ['no-answer', 'busy', 'failed', 'canceled']) expect(isUnanswered(s)).toBe(true);
    expect(isUnanswered('completed')).toBe(false);
    expect(retryPurpose('weekly')).toBe('retry');
    expect(retryPurpose('monthly')).toBe('monthly');
  });
});

/** Replays events oldest → newest through modeAfter, as the store does after each closed cycle. */
function simulate(events: ('W' | 'M' | 'logged' | 'missed')[]): CallMode[] {
  const history: HistoryItem[] = [];
  let mode: CallMode = 'weekly';
  const modes: CallMode[] = [];
  for (const e of events) {
    if (e === 'missed') history.unshift({ kind: 'missed_call' });
    else if (e === 'logged') history.unshift({ kind: 'cycle', cls: mode === 'monthly' ? 'monthly' : 'weekly', result: 'logged' });
    else history.unshift({ kind: 'cycle', cls: e === 'M' ? 'monthly' : 'weekly', result: 'empty' });
    mode = modeAfter(history, mode);
    modes.push(mode);
  }
  return modes;
}

describe('mode transitions (§4.3, E5)', () => {
  it('3 empty weeks in a row → monthly', () => {
    expect(simulate(['W', 'W', 'W'])).toEqual(['weekly', 'weekly', 'monthly']);
  });

  it('a logged week resets the streak', () => {
    expect(simulate(['W', 'W', 'logged', 'W', 'W'])).toEqual(['weekly', 'weekly', 'weekly', 'weekly', 'weekly']);
  });

  it('3 missed monthly calls → stopped; a missed call reactivates weekly', () => {
    expect(simulate(['W', 'W', 'W', 'M', 'M', 'M', 'missed'])).toEqual([
      'weekly', 'weekly', 'monthly', 'monthly', 'monthly', 'stopped', 'weekly',
    ]);
  });

  it('any missed call in monthly mode → weekly again; the empty-week count starts over', () => {
    expect(simulate(['W', 'W', 'W', 'M', 'missed', 'W', 'W'])).toEqual([
      'weekly', 'weekly', 'monthly', 'monthly', 'weekly', 'weekly', 'weekly',
    ]);
  });

  it('an answered monthly call that logs the week → weekly', () => {
    expect(simulate(['W', 'W', 'W', 'M', 'logged'])).toEqual(['weekly', 'weekly', 'monthly', 'monthly', 'weekly']);
  });

  it('counts only trailing cycles of one class', () => {
    const h: HistoryItem[] = [
      { kind: 'cycle', cls: 'monthly', result: 'empty' },
      { kind: 'cycle', cls: 'weekly', result: 'empty' },
      { kind: 'cycle', cls: 'weekly', result: 'empty' },
    ];
    expect(trailingEmpty(h, 'monthly')).toBe(1);
    expect(trailingEmpty(h, 'weekly')).toBe(0);
    expect(modeAfter([], 'monthly')).toBe('monthly');
  });
});

describe('missed-call debounce (E43)', () => {
  it('allows one callback per 10 minutes', () => {
    const t = SUN_7PM_IST;
    expect(shouldCallBack(null, t)).toBe(true);
    expect(shouldCallBack(new Date(t.getTime() - MIN), t)).toBe(false);
    expect(shouldCallBack(new Date(t.getTime() - 10 * MIN + 1), t)).toBe(false);
    expect(shouldCallBack(new Date(t.getTime() - 10 * MIN), t)).toBe(true);
  });
});

describe('which week a call logs (§5 window)', () => {
  const MON_7PM_IST = new Date(SUN_7PM_IST.getTime() + DAY); // Mon 30 Nov 19:00 IST: a new week
  const WED_NOON_IST = new Date('2026-12-02T06:30:00Z');

  it('a scheduled call logs the current week', () => {
    expect(pickWeekStart({ now: SUN_7PM_IST, kind: 'scheduled', isEmpty: () => true })).toBe('2026-11-23');
  });

  it("a Monday retry of Sunday's call still logs Sunday's week while it is empty", () => {
    expect(pickWeekStart({ now: MON_7PM_IST, kind: 'retry', isEmpty: () => true, attemptDue: MON_7PM_IST })).toBe('2026-11-23');
    expect(pickWeekStart({ now: MON_7PM_IST, kind: 'retry', isEmpty: () => false, attemptDue: MON_7PM_IST })).toBe('2026-11-30');
  });

  it('a missed call in the following week logs last week if it is empty, else this week', () => {
    expect(pickWeekStart({ now: WED_NOON_IST, kind: 'callback', isEmpty: (w) => w === '2026-11-23' })).toBe('2026-11-23');
    expect(pickWeekStart({ now: WED_NOON_IST, kind: 'callback', isEmpty: () => false })).toBe('2026-11-30');
  });

  it('classifies schedule rows', () => {
    expect(callKindOf({ purpose: 'weekly', attempt: 1 })).toBe('scheduled');
    expect(callKindOf({ purpose: 'retry', attempt: 2 })).toBe('retry');
    expect(callKindOf({ purpose: 'monthly', attempt: 2 })).toBe('retry');
    expect(callKindOf({ purpose: 'weekly', attempt: 0 })).toBe('callback');
    expect(callKindOf({ purpose: 'contractor', attempt: 1 })).toBe('contractor');
  });
});
