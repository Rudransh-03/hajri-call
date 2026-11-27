import { describe, expect, it } from 'vitest';
import type { DialogContext, KnownSite, StepResult, TurnInput } from '@/contracts';
import { dialog } from '@/voice/dialog';
import { PROMPTS } from '@/voice/prompts.hi';

const site = (id: string, name: string, deva: string, cId: string, c: string): KnownSite => ({
  siteId: id, siteName: deva, siteNameLatin: name, contractorId: cId, contractorName: c, contractorNameLatin: c, lastWeek: '2026-11-09', lastWorkType: 'chunai', district: 'Patna', state: 'BR',
});
const BAILEY = site('s-bailey', 'Bailey Road wali site', 'बेली रोड वाली साइट', 'c-sharma', 'Sharma');
const DANAPUR = site('s-danapur', 'Danapur naya flat', 'दानापुर नया फ्लैट', 'c-yadav', 'Yadav');
const KANKAR = site('s-kankar', 'Kankarbagh market', 'कंकड़बाग मार्केट', 'c-ansari', 'Ansari');

function ctx(over: Partial<DialogContext> = {}): DialogContext {
  return {
    now: '2026-11-27T10:00:00.000Z',
    worker: { id: 'w-ramesh', nameSpoken: 'रमेश कुमार', nameLatin: 'Ramesh Kumar', district: 'Patna', workState: 'BR', age: 34 },
    knownSites: [BAILEY, DANAPUR],
    districtSites: [KANKAR],
    countedDaysExcludingWeek: 84,
    allowedWeeks: ['2026-11-23', '2026-11-16'],
    phoneActiveWorkers: 1,
    ...over,
  };
}

/** Run a weekly (or onboarding) call through a list of answers; returns every StepResult. */
function run(answers: (string | TurnInput)[], c = ctx(), flow: 'weekly' | 'onboarding' = 'weekly', channel: 'browser' | 'phone' = 'browser') {
  const out: StepResult[] = [dialog.start(flow, { callId: 'call-1', channel, workerId: flow === 'weekly' ? 'w-ramesh' : undefined, phone: '+919000000001', weekStart: '2026-11-23' }, c)];
  for (const a of answers) out.push(dialog.step(out[out.length - 1].sessionState, typeof a === 'string' ? { text: a } : a, c));
  return out;
}
const last = (r: StepResult) => r.prompts[r.prompts.length - 1]?.key;
const keys = (r: StepResult) => r.prompts.map((p) => p.key);
const allEffects = (rs: StepResult[]) => rs.flatMap((r) => r.effects);

describe('prompts', () => {
  it('has every §6 key with text, deva and en', () => {
    const six = ['consent', 'ask_name', 'ask_father', 'ask_age', 'ask_village', 'ask_state', 'ask_slot', 'week_days', 'week_site', 'week_contractor', 'week_more_sites', 'week_is_construction', 'week_work_type', 'readback', 'which_wrong', 'progress', 'eligible', 'code_read', 'repeat_simpler', 'keypad_fallback', 'exact_number', 'too_many_days', 'sites_mismatch', 'someone_else', 'off_topic', 'faq_labour_card', 'human_help', 'goodbye'];
    for (const k of six) {
      expect(PROMPTS[k]?.text, k).toBeTruthy();
      expect(PROMPTS[k]?.deva, k).toMatch(/[ऀ-ॿ]/);
      expect(PROMPTS[k]?.en, k).toBeTruthy();
    }
    expect(PROMPTS.readback.text).toBe('Is hafte: {days} din, {site}, {contractor} thekedar, {work_type} ka kaam. Sahi hai? Haan ya na.');
  });
});

describe('weekly dialog: canonical happy path', () => {
  const rs = run(['6', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'haan', 'haan']);
  it('asks the questions in order (last prompt = the question)', () => {
    expect(rs.map(last)).toEqual(['week_days', 'week_site', 'confirm_site', 'week_more_sites', 'week_is_construction', 'week_work_type', 'readback', 'eligible_confirm', 'goodbye']);
    expect(rs[0].prompts[0].text).toBe('Ramesh ji, namaste. Is hafte aapne kitne din kaam kiya?');
    expect(rs[2].prompts[0].text).toBe('Bailey Road wali site, Sharma thekedar, wahi pichhle hafte wali?');
    expect(rs[6].prompts[0].text).toBe('Is hafte: 6 din, Bailey Road wali site, Sharma thekedar, chunai ka kaam. Sahi hai? Haan ya na.');
    expect(rs[6].prompts[0].deva).toContain('छह दिन');
  });
  it('sets expects and choices for buttons', () => {
    expect(rs[0].expects).toBe('number');
    expect(rs[0].choices?.map((c) => c.value)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
    expect(rs[1].choices?.map((c) => c.value)).toContain('Bailey Road wali site');
    expect(rs[2].choices).toEqual([{ value: 'haan', label: 'हाँ / Haan' }, { value: 'na', label: 'ना / Na' }]);
    expect(rs[5].expects).toBe('worktype');
    expect(rs[5].choices).toHaveLength(8);
  });
  it('saves ONLY after haan at the read-back, reusing the confirmed site + contractor ids', () => {
    expect(allEffects(rs.slice(0, 7))).toEqual([]);
    const save = rs[7].effects.find((e) => e.type === 'saveEntry');
    expect(save).toMatchObject({ workerId: 'w-ramesh', weekStart: '2026-11-23', isConstruction: true, channel: 'browser', callId: 'call-1' });
    expect(save && save.type === 'saveEntry' && save.lines).toEqual([
      expect.objectContaining({ siteId: 's-bailey', contractorId: 'c-sharma', days: 6, workType: 'chunai', contractorUnknown: false }),
    ]);
  });
  it('progress 84 + 6 = 90 → eligible, summary, confirmation → generateDeclaration', () => {
    expect(keys(rs[7])).toEqual(['saved', 'progress', 'eligible', 'eligible_summary', 'eligible_confirm']);
    expect(rs[7].prompts[1].text).toContain('90 din');
    expect(rs[7].prompts[3].text).toBe('Aapke 2 site, 2 thekedar, aur kul 90 din darj hain.');
    expect(rs[8].effects).toEqual([{ type: 'generateDeclaration', workerId: 'w-ramesh', state: 'BR' }]);
    expect(rs[8].sessionState).toMatchObject({ done: true, outcome: 'completed' });
    expect(rs[8].expects).toBe('none');
  });
  it('not eligible → progress with remaining days, goodbye', () => {
    const r = run(['5', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'haan'], ctx({ countedDaysExcludingWeek: 40 }));
    expect(keys(r[7])).toEqual(['saved', 'progress', 'goodbye']);
    expect(r[7].prompts[1].text).toBe('Pichhle 12 mahine mein aapke 45 din darj hain. 45 din aur chahiye.');
    expect(r[7].sessionState.done).toBe(true);
  });
});

describe('weekly dialog: days edge cases', () => {
  it('0 days → saves one 0-day line, encouraging line, progress, end (E15)', () => {
    const r = run(['kaam nahi mila'], ctx({ countedDaysExcludingWeek: 40 }));
    expect(keys(r[1])).toEqual(['zero_days', 'progress', 'goodbye']);
    expect(r[1].effects).toEqual([expect.objectContaining({ type: 'saveEntry', lines: [expect.objectContaining({ days: 0, siteName: '' })] })]);
    expect(r[1].sessionState.done).toBe(true);
  });
  it('>7 → too_many_days; range / pura hafta → exact_number; unparsable → repeat_simpler', () => {
    const r = run(['das din', 'teen-chaar', 'pura hafta', 'kuch samajh nahi']);
    expect(last(r[1])).toBe('too_many_days');
    expect(last(r[2])).toBe('exact_number');
    expect(r[3].prompts.map((p) => p.key)).not.toContain('week_site');
    expect(r.every((x) => x.sessionState.step === 'week_days')).toBe(true);
  });
  it('after 2 re-asks keeps asking with the button / keypad fallback', () => {
    const r = run(['abc', 'abc', 'abc']);
    expect(last(r[1])).toBe('repeat_simpler');
    expect(last(r[2])).toBe('repeat_simpler');
    expect(last(r[3])).toBe('button_fallback');
    expect(r[3].choices).toHaveLength(8);
    const p = run(['abc', 'abc', 'abc'], ctx(), 'weekly', 'phone');
    expect(last(p[3])).toBe('keypad_fallback');
  });
  it('accepts DTMF digits on the phone path', () => {
    const r = run([{ dtmf: '5' }, 'Bailey Road', { dtmf: '1' }], ctx(), 'weekly', 'phone');
    expect(last(r[3])).toBe('week_more_sites');
  });
});

describe('weekly dialog: read-back corrections (E24)', () => {
  it('na → which_wrong → re-asks only that field → read-back again', () => {
    const r = run(['6', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'na', 'din', '5', 'haan']);
    expect(last(r[7])).toBe('which_wrong');
    expect(r[7].choices?.map((c) => c.value)).toEqual(['din', 'site', 'thekedar']);
    expect(last(r[8])).toBe('week_days');
    expect(r[8].sessionState.step).toBe('fix_days');
    expect(last(r[9])).toBe('readback');
    expect(r[9].prompts[0].text).toContain('5 din, Bailey Road wali site');
    const save = r[10].effects.find((e) => e.type === 'saveEntry');
    expect(save && save.type === 'saveEntry' && save.lines[0].days).toBe(5);
  });
  it('contractor fix keeps the site', () => {
    const r = run(['6', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'na', 'thekedar', 'Verma ji']);
    expect(last(r[9])).toBe('readback');
    expect(r[9].prompts[0].text).toBe('Is hafte: 6 din, Bailey Road wali site, Verma thekedar, chunai ka kaam. Sahi hai? Haan ya na.');
  });
  it('after 2 correction loops a third na ends with try_later and saves nothing', () => {
    const r = run(['6', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'na', 'din', '6', 'na', 'din', '6', 'na']);
    expect(last(r[r.length - 1])).toBe('try_later');
    expect(r[r.length - 1].sessionState).toMatchObject({ done: true, outcome: 'dropped' });
    expect(allEffects(r)).toEqual([]);
  });
});

describe('weekly dialog: sites', () => {
  it('multi-site loop collects per-site days that add up', () => {
    const r = run(['6', 'Bailey Road', 'haan', 'haan', '4', 'Danapur naya flat', 'haan', '2', 'haan', 'chunai', 'plaster', 'haan']);
    expect(r.map(last)).toEqual(['week_days', 'week_site', 'confirm_site', 'week_more_sites', 'site_days', 'week_site', 'confirm_site', 'site_days', 'week_is_construction', 'week_work_type', 'week_work_type', 'readback', 'eligible_confirm']);
    expect(r[11].prompts[0].text).toBe('Is hafte: 4 din, Bailey Road wali site, Sharma thekedar, chunai ka kaam; 2 din, Danapur naya flat, Yadav thekedar, plaster ka kaam. Sahi hai? Haan ya na.');
    const save = r[12].effects.find((e) => e.type === 'saveEntry');
    expect(save && save.type === 'saveEntry' && save.lines.map((l) => [l.siteId, l.days, l.workType])).toEqual([['s-bailey', 4, 'chunai'], ['s-danapur', 2, 'plaster']]);
  });
  it('site days that do not add up → sites_mismatch and the sites are asked again', () => {
    const r = run(['6', 'Bailey Road', 'haan', 'haan', '4', 'Danapur', 'haan', '1', 'nahi']);
    expect(keys(r[9])).toEqual(['sites_mismatch', 'week_site']);
    expect(r[9].sessionState.step).toBe('week_site');
    const over = run(['3', 'Bailey Road', 'haan', 'haan', '2', 'Danapur', 'haan', '5']);
    expect(keys(over[8])[0]).toBe('sites_mismatch');
  });
  it('week_more_sites is skipped for a 1-day week', () => {
    const r = run(['1', 'Bailey Road', 'haan']);
    expect(last(r[3])).toBe('week_is_construction');
  });
  it('unknown site + unknown contractor → munshi → contractorUnknown', () => {
    const r = run(['2', 'Gandhi Maidan', 'naam nahi pata', 'pata nahi', 'nahi', 'haan', 'mitti', 'haan'], ctx({ countedDaysExcludingWeek: 10 }));
    expect(r.map(last).slice(0, 5)).toEqual(['week_days', 'week_site', 'week_contractor', 'ask_munshi', 'week_more_sites']);
    expect(r[7].prompts[0].text).toBe('Is hafte: 2 din, Gandhi Maidan, thekedar ka naam pata nahi, mitti ka kaam. Sahi hai? Haan ya na.');
    const save = r[8].effects.find((e) => e.type === 'saveEntry');
    expect(save && save.type === 'saveEntry' && save.lines[0]).toMatchObject({ siteName: 'Gandhi Maidan', contractorUnknown: true });
    expect(save && save.type === 'saveEntry' && save.lines[0].siteId).toBeUndefined();
  });
  it('district site match asks for confirmation; "na" keeps the spoken name as a new site', () => {
    const r = run(['3', 'Kankarbagh market', 'na']);
    expect(r[2].prompts[0].text).toBe('Kya aap Kankarbagh market ki baat kar rahe hain, Ansari thekedar wali?');
    expect(last(r[3])).toBe('week_contractor');
  });
  it('non-construction work is logged but not counted, and the worker is told (E16)', () => {
    const r = run(['4', 'Bailey Road', 'haan', 'nahi', 'nahi', 'haan'], ctx({ countedDaysExcludingWeek: 84 }));
    expect(keys(r[5])).toEqual(['non_construction', 'readback']);
    expect(keys(r[6])).toEqual(['saved', 'progress', 'goodbye']);
    expect(r[6].prompts[1].text).toContain('84 din');
    expect(r[6].effects[0]).toMatchObject({ type: 'saveEntry', isConstruction: false });
  });
});

describe('weekly dialog: silence and intents', () => {
  it('silence ×2 → re-prompt once, then end dropped with a retry next day (E25)', () => {
    const r = run([{ silence: true }, { silence: true }]);
    expect(keys(r[1])).toEqual(['silence', 'week_days']);
    expect(r[2].sessionState).toMatchObject({ done: true, outcome: 'dropped' });
    expect(r[2].effects).toEqual([{ type: 'scheduleCall', workerId: 'w-ramesh', purpose: 'retry', dueAt: '2026-11-28T10:00:00.000Z', attempt: 2 }]);
  });
  it('silence mid-call never saves (E3)', () => {
    const r = run(['6', 'Bailey Road', 'haan', { silence: true }, { silence: true }]);
    expect(allEffects(r).some((e) => e.type === 'saveEntry')).toBe(false);
  });
  it('FAQ → answer, then repeat the current question (E21)', () => {
    const r = run(['6', 'labour card kya hai?']);
    expect(keys(r[2])).toEqual(['faq_labour_card', 'week_site']);
    expect(r[2].sessionState.step).toBe('week_site');
  });
  it('human help → helpline line, then the question (E22)', () => {
    const r = run(['kisi insaan se baat karni hai']);
    expect(keys(r[1])).toEqual(['human_help', 'week_days']);
  });
  it('off-topic once → reminder + question; again → polite end (E23)', () => {
    const r = run(['cricket match dekha?', 'tum kaun ho']);
    expect(keys(r[1])).toEqual(['off_topic', 'week_days']);
    expect(r[1].prompts[0].text).toBe('Main sirf aapke kaam ka hisaab rakhti hoon.');
    expect(r[2].sessionState).toMatchObject({ done: true });
    expect(last(r[2])).toBe('off_topic_end');
  });
  it('stop / delete → confirm twice → deleteWorker (E31)', () => {
    const r = run(['6', 'mera data hatao', 'haan', 'haan']);
    expect(last(r[2])).toBe('confirm_delete_1');
    expect(last(r[3])).toBe('confirm_delete_2');
    expect(r[4].effects).toEqual([{ type: 'deleteWorker', workerId: 'w-ramesh', reason: 'withdrew_consent' }]);
    expect(r[4].sessionState).toMatchObject({ done: true, outcome: 'declined' });
    const cancel = run(['band karo', 'na']);
    expect(keys(cancel[2])).toEqual(['delete_cancelled', 'week_days']);
  });
  it('someone else answering: their answers are dropped, better time asked, retry scheduled (§4.4)', () => {
    const r = run(['5', 'main unki patni bol rahi hoon', 'nahi', 'kal shaam 7 baje']);
    expect(last(r[2])).toBe('someone_else');
    expect(r[2].prompts[0].text).toBe('Kya Ramesh ji se baat ho sakti hai?');
    expect((r[2].sessionState.draft as { total?: number }).total).toBeUndefined();
    expect(last(r[3])).toBe('ask_better_time');
    expect(r[4].sessionState).toMatchObject({ done: true, outcome: 'someone_else' });
    expect(r[4].effects).toEqual([expect.objectContaining({ type: 'scheduleCall', purpose: 'retry', dueAt: '2026-11-28T13:30:00.000Z' })]);
    expect(allEffects(r).some((e) => e.type === 'saveEntry')).toBe(false);
  });
  it('someone else hands the phone over → the week starts fresh', () => {
    const r = run(['main unka beta hoon', 'haan']);
    expect(keys(r[2])).toEqual(['someone_else_handover', 'week_days']);
    expect(r[2].sessionState.step).toBe('week_days');
  });
  it('weekStart outside the allowed window falls back to the current week', () => {
    const s = dialog.start('weekly', { callId: 'c', channel: 'browser', workerId: 'w-ramesh', weekStart: '2026-10-05' }, ctx());
    expect(s.sessionState.weekStart).toBe('2026-11-23');
  });
});

describe('onboarding dialog (§4.1)', () => {
  const c = () => ctx({ worker: null, knownSites: [], districtSites: [BAILEY, KANKAR], countedDaysExcludingWeek: 0, phoneActiveWorkers: 0 });
  it('full flow creates the worker only at the very end', () => {
    const r = run(['haan', 'nahi', 'mera naam Suresh Paswan hai', 'Ram Prasad', 'pachees saal', 'gaon Bihta, zila Patna', 'Bihar', 'Ravivar shaam 7 baje', 'Bailey Road', 'haan', 'chunai', 'haan'], c(), 'onboarding');
    expect(r.map(last)).toEqual(['consent', 'ask_prior', 'ask_name', 'ask_father', 'ask_age', 'ask_village', 'ask_state', 'ask_slot', 'ask_current_site', 'confirm_site', 'week_work_type', 'onboard_readback', 'onboard_close']);
    expect(allEffects(r.slice(0, 12))).toEqual([]);
    expect(r[12].prompts[0].text).toBe('Har Ravivar shaam 7 baje hum call karenge. 90 din poore hone par aapka praman patra taiyaar hoga.');
    expect(r[12].effects).toEqual([
      expect.objectContaining({
        type: 'createWorker',
        phone: '+919000000001',
        worker: expect.objectContaining({ nameSpoken: 'Suresh Paswan', fatherNameSpoken: 'Ram Prasad', age: 25, village: 'Bihta', district: 'Patna', workState: 'BR', preferredDay: 0, preferredTime: '19:00', currentSite: expect.objectContaining({ siteName: 'बेली रोड वाली साइट', contractorName: 'Sharma', workType: 'chunai' }) }),
      }),
    ]);
  });
  it('consent na → doNotCall only', () => {
    const r = run(['nahi'], c(), 'onboarding');
    expect(r[1].effects).toEqual([{ type: 'doNotCall', phone: '+919000000001' }]);
    expect(r[1].sessionState).toMatchObject({ done: true, outcome: 'declined' });
  });
  it('under 18 → under_18, end, nothing stored (E17)', () => {
    const r = run(['haan', 'nahi', 'Raju', 'Mohan', 'satrah'], c(), 'onboarding');
    expect(last(r[5])).toBe('under_18');
    expect(r[5].prompts[0].text).toBe('Maaf kijiye, yeh seva 18 saal se upar ke liye hai.');
    expect(r[5].sessionState.done).toBe(true);
    expect(r[5].sessionState.draft).toEqual({});
    expect(allEffects(r)).toEqual([]);
  });
  it('over 60 → over_60, end, no record (E18)', () => {
    const r = run(['haan', 'nahi', 'Raju', 'Mohan', 'painsath'], c(), 'onboarding');
    expect(last(r[5])).toBe('over_60');
    expect(allEffects(r)).toEqual([]);
  });
  it('phone already has 3 workers → phone_full + phone_overloaded flag (F1)', () => {
    const r = run(['haan'], ctx({ worker: null, knownSites: [], phoneActiveWorkers: 3 }), 'onboarding');
    expect(keys(r[1])).toEqual(['phone_full', 'phone_full_bye']);
    expect(r[1].effects).toEqual([expect.objectContaining({ type: 'flag', flagType: 'phone_overloaded', severity: 'block', phone: '+919000000001' })]);
  });
});
