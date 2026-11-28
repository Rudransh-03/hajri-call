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

const NEW_SITE = ['chhe din', 'Gandhi Maidan ke paas nayi site'];
const last = (r: StepResult) => keys(r).at(-1);

describe('contractor / munshi name: "nahi" and trade words are never names', () => {
  it.each(['nahi', 'koi nahi', 'nahi hai', 'pata nahi', 'मुझे नहीं पता', 'koi thekedar nahi tha'])('"%s" at thekedar → munshi → unknown, moves on', (a) => {
    const rs = run([...NEW_SITE, a, a]);
    expect(last(rs[3])).toBe('ask_munshi');
    expect(last(rs[4])).toBe('week_more_sites');
  });
  it.each(['chunai', 'haan', 'sab kuch', '5', 'hello'])('"%s" is not saved as a contractor name', (a) => {
    const rs = run([...NEW_SITE, a]);
    expect(rs[3].sessionState.draft).not.toMatchObject({ lines: [expect.objectContaining({ contractorName: expect.anything() })] });
    expect(last(rs[3])).toBe('week_contractor');
  });
  it('"chunai" / "sab kuch" are not a site', () => {
    expect(last(run(['chhe din', 'chunai'])[2])).toBe('week_site');
    expect(last(run(['chhe din', 'sab kuch'])[2])).toBe('week_site');
  });
});

describe('questions back are answered, never read as an answer', () => {
  const RB = HAPPY.slice(0, 6);
  it.each(['kyu nahi judega', 'गिनती में नहीं आएगा', 'kyun?', 'matlab?'])('non-construction read-back: "%s" → explain counting, read-back again, nothing saved', (a) => {
    const rs = run([...HAPPY.slice(0, 4), 'nahi', a]);
    expect(keys(rs[6])).toEqual(['explain_counting', 'readback']);
    expect(rs[6].effects).toEqual([]);
  });
  it.each([['kitna paisa lagega?', 'faq_cost'], ['phir se boliye', 'repeat_ok'], ['hello', 'repeat_ok'], ['haan ji bolo', 'repeat_ok'], ['kyu?', 'explain_why']])('read-back: "%s" → %s then the read-back', (a, k) => {
    const rs = run([...RB, a]);
    expect(keys(rs[7])).toEqual([k, 'readback']);
    expect(rs[7].effects).toEqual([]);
  });
  it.each(['kyu?', 'kitna paisa lagega?', 'phir se boliye'])('work type: "%s" is not saved as "other"', (a) => {
    const rs = run([...HAPPY.slice(0, 5), a]);
    expect(last(rs[6])).toBe('week_work_type');
  });
  it('"matlab chaar din" is still 4 days (matlab as a filler)', () => {
    expect(last(run(['matlab chaar din'])[1])).toBe('week_site');
  });
  it('4 questions back at one question end the call politely', () => {
    const rs = run(['kyu?', 'kyu?', 'kyu?', 'kyu?']);
    expect(rs[4].sessionState.done).toBe(true);
    expect(keys(rs[4])).toEqual(['unclear_end']);
  });
  it('90-day summary: "phir se boliye" reads the summary again', () => {
    const rs = run([...HAPPY, 'phir se boliye']);
    expect(last(rs[7])).toBe('eligible_confirm');
    expect(keys(rs[8])).toEqual(['repeat_ok', 'eligible_summary', 'eligible_confirm']);
  });
});

describe('"Kya galat hai?"', () => {
  const WW = [...HAPPY.slice(0, 6), 'na'];
  it.each(['sab kuch', 'सब कुछ', 'sab galat'])('"%s" → asks the whole week again from the days', (a) => {
    const rs = run([...WW, a]);
    expect(keys(rs[8])).toEqual(['restart_week', 'week_days']);
    expect(rs[8].sessionState.draft).toEqual({ lines: [{}], idx: 0 });
  });
  it.each(['kuch nahi, sahi hai', 'sab sahi hai'])('"%s" → reads the week back again', (a) => {
    expect(last(run([...WW, a])[8])).toBe('readback');
  });
  it('"kaam ka type" → the work questions', () => {
    expect(last(run([...WW, 'kaam ka type'])[8])).toBe('week_is_construction');
  });
});

describe('construction work, as the BOCW Act defines it', () => {
  it.each(['marammat ka kaam', 'pipeline', 'nahar ki khudai', 'kuan khodna', 'painting', 'site par safai', 'मरम्मत', 'नहर'])('"%s" → construction', (a) => {
    expect(last(run([...HAPPY.slice(0, 4), a])[5])).toBe('week_work_type');
  });
  it.each(['kheti', 'factory mein', 'dukaan par', 'ghar ka kaam'])('"%s" → not construction', (a) => {
    expect(keys(run([...HAPPY.slice(0, 4), a])[5])).toEqual(['non_construction', 'readback']);
  });
});
