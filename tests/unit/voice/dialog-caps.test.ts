import { describe, expect, it } from 'vitest';
import type { DialogContext, StepResult, TurnInput } from '@/contracts';
import { dialog } from '@/voice/dialog';

function ctx(over: Partial<DialogContext> = {}): DialogContext {
  return {
    now: '2026-11-27T10:00:00.000Z',
    worker: { id: 'w-ramesh', nameSpoken: 'रमेश कुमार', nameLatin: 'Ramesh Kumar', district: 'Patna', workState: 'BR', age: 34 },
    knownSites: [
      { siteId: 's-bailey', siteName: 'बेली रोड वाली साइट', siteNameLatin: 'Bailey Road wali site', contractorId: 'c-sharma', contractorName: 'Sharma', contractorNameLatin: 'Sharma', lastWeek: '2026-11-09', lastWorkType: 'chunai', district: 'Patna', state: 'BR' },
    ],
    districtSites: [],
    countedDaysExcludingWeek: 84,
    allowedWeeks: ['2026-11-23', '2026-11-16'],
    phoneActiveWorkers: 1,
    ...over,
  };
}

function run(answers: (string | TurnInput)[], c = ctx(), flow: 'weekly' | 'onboarding' = 'weekly') {
  const out: StepResult[] = [dialog.start(flow, { callId: 'call-1', channel: 'browser', workerId: flow === 'weekly' ? 'w-ramesh' : undefined, phone: '+919000000001', weekStart: '2026-11-23' }, c)];
  for (const a of answers) out.push(dialog.step(out[out.length - 1].sessionState, typeof a === 'string' ? { text: a } : a, c));
  return out;
}
const keys = (r: StepResult) => r.prompts.map((p) => p.key);
const HAPPY = ['chhe din', 'Bailey Road wali site', 'haan', 'nahi', 'haan', 'chunai', 'haan'];

describe('A5: unclear answers never loop forever', () => {
  it('days: 2 re-asks, 2 button prompts, then a polite end + retry tomorrow', () => {
    const rs = run(['hmm', 'arre', 'uh', 'kya', 'pata']);
    expect(rs.slice(1, 5).every((r) => !r.sessionState.done)).toBe(true);
    expect(keys(rs[3])).toContain('button_fallback');
    expect(keys(rs[4])).toContain('button_fallback');
    const endR = rs[5];
    expect(endR.sessionState.done).toBe(true);
    expect(endR.sessionState.outcome).toBe('dropped');
    expect(keys(endR)).toEqual(['unclear_end']);
    expect(endR.effects).toEqual([expect.objectContaining({ type: 'scheduleCall', purpose: 'retry', workerId: 'w-ramesh' })]);
    expect(endR.effects.some((e) => e.type === 'saveEntry')).toBe(false);
  });
  it('a button press after the fallback still works (no early end)', () => {
    const rs = run(['hmm', 'arre', 'uh', '6']);
    expect(keys(rs[4]).at(-1)).toBe('week_site');
  });
  it('yes/no at the read-back: ends after 4 unclear answers, nothing saved', () => {
    const rs = run([...HAPPY.slice(0, 6), 'kuch', 'kuch', 'kuch', 'kuch']);
    expect(rs.at(-2)!.sessionState.done).toBe(false);
    expect(rs.at(-1)!.sessionState.done).toBe(true);
    expect(rs.flatMap((r) => r.effects).some((e) => e.type === 'saveEntry')).toBe(false);
  });
  it('onboarding text question: ends after 4 unclear names, keeps nothing', () => {
    const rs = run(['haan', 'nahi', '', '', '', ''].map((t) => (t ? t : { text: '123 !!' })), ctx({ worker: null, knownSites: [], countedDaysExcludingWeek: 0 }), 'onboarding');
    const endR = rs.find((r) => r.sessionState.done)!;
    expect(endR).toBeTruthy();
    expect(keys(endR)).toEqual(['unclear_end']);
    expect(endR.sessionState.draft).toEqual({});
    expect(rs.flatMap((r) => r.effects).some((e) => e.type === 'createWorker')).toBe(false);
  });
});

describe('A3: a call after 90 with a code does not re-congratulate or make a new code', () => {
  it('valid code → short line + the same code read again, no summary, no generateDeclaration', () => {
    const rs = run(HAPPY, ctx({ countedDaysExcludingWeek: 96, latestDeclaration: { code: 'E77ZZL', expired: false } }));
    const r = rs.at(-1)!;
    expect(keys(r)).toEqual(['saved', 'progress', 'already_eligible', 'code_read', 'goodbye']);
    expect(r.prompts[3].text).toContain('E, 7, 7, Z, Z, L');
    expect(keys(r)).not.toContain('eligible');
    expect(r.effects.map((e) => e.type)).toEqual(['saveEntry']);
    expect(r.sessionState.done).toBe(true);
  });
  it('expired code → re-issued (engine fills code_pending)', () => {
    const r = run(HAPPY, ctx({ countedDaysExcludingWeek: 96, latestDeclaration: { code: 'E77ZZL', expired: true } })).at(-1)!;
    expect(keys(r)).toContain('code_pending');
    expect(r.effects.map((e) => e.type)).toEqual(['saveEntry', 'generateDeclaration']);
  });
  it('first crossing (no code yet) still gets "Badhai ho" + summary', () => {
    const r = run(HAPPY).at(-1)!;
    expect(keys(r)).toContain('eligible');
    expect(keys(r).at(-1)).toBe('eligible_confirm');
  });
});
