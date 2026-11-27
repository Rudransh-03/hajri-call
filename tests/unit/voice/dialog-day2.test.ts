/** Day-2 dialog features: §4.5 merge, §4.7 contractor call + consent, E34 code request, voice on turns. */
import { describe, expect, it } from 'vitest';
import type { ContractorBatch, DialogContext, Effect, KnownSite, MergeCandidate, StepResult, TurnInput } from '@/contracts';
import { dialog } from '@/voice/dialog';
import { matchBatchNames } from '@/voice/contractor';

const BAILEY: KnownSite = { siteId: 's-bailey', siteName: 'बेली रोड वाली साइट', siteNameLatin: 'Bailey Road wali site', contractorId: 'c-sharma', contractorName: 'शर्मा', contractorNameLatin: 'Sharma', lastWeek: '2026-11-09', lastWorkType: 'chunai', district: 'Patna', state: 'BR' };

function ctx(over: Partial<DialogContext> = {}): DialogContext {
  return {
    now: '2026-11-27T10:00:00.000Z',
    worker: { id: 'w-ramesh', nameSpoken: 'रमेश कुमार', nameLatin: 'Ramesh Kumar', district: 'Patna', workState: 'BR', age: 34 },
    knownSites: [BAILEY],
    districtSites: [],
    countedDaysExcludingWeek: 40,
    allowedWeeks: ['2026-11-23', '2026-11-16'],
    phoneActiveWorkers: 0,
    ...over,
  };
}
function run(flow: 'weekly' | 'onboarding' | 'merge' | 'contractor', answers: (string | TurnInput)[], c: DialogContext | ((i: number) => DialogContext)) {
  const at = (i: number) => (typeof c === 'function' ? c(i) : c);
  const out: StepResult[] = [dialog.start(flow, { callId: 'call-9', channel: 'browser', workerId: flow === 'weekly' ? 'w-ramesh' : undefined, phone: '+919555500001', weekStart: '2026-11-23' }, at(0))];
  answers.forEach((a, i) => out.push(dialog.step(out[out.length - 1].sessionState, typeof a === 'string' ? { text: a } : a, at(i + 1))));
  return out;
}
const keys = (r: StepResult) => r.prompts.map((p) => p.key);
const last = (r: StepResult) => r.prompts[r.prompts.length - 1]?.key;
const effects = (rs: StepResult[]) => rs.flatMap((r) => r.effects);
const WEEK = ['5', 'Bailey Road', 'haan', 'nahi', 'haan', 'chunai', 'haan'];

describe('§4.5 merge on a new number', () => {
  const cand = (voice: MergeCandidate['voice']): MergeCandidate => ({
    workerId: 'w-ramesh', nameSpoken: 'रमेश कुमार', nameLatin: 'Ramesh Kumar', fatherNameSpoken: 'Shyam Lal', village: 'Phulwari', district: 'Patna',
    lastSites: [{ siteName: 'बेली रोड वाली साइट', siteNameLatin: 'Bailey Road wali site', contractorName: 'शर्मा', contractorNameLatin: 'Sharma' }], voice,
  });
  const c = (voice: MergeCandidate['voice'] = 'unknown') => (i: number) => ctx({ worker: null, knownSites: [], mergeCandidates: i >= 6 ? [cand(voice)] : [] });
  const ANS = ['haan', 'haan', 'Ramesh Kumar', 'Shyam Lal', 'Phulwari, Patna'];

  it('asks "pehle jude the?" after consent; haan → name, father, village, then the last-site question', () => {
    const r = run('onboarding', ANS, c());
    expect(r.map(last)).toEqual(['consent', 'ask_prior', 'ask_name', 'ask_father', 'ask_village', 'merge_last_site']);
    expect(r[1].prompts.at(-1)?.text).toBe('Kya aap pehle Hajri Call se jude the?');
    expect(r[5].prompts.at(-1)?.text).toBe('Aapne aakhri baar kaunsi site par, kaunse thekedar ke saath kaam kiya tha?');
  });
  it('never reveals candidate data before the site answer matches', () => {
    const r = run('onboarding', ANS, c());
    const said = JSON.stringify(r.flatMap((x) => x.prompts));
    expect(said).not.toMatch(/Bailey|Sharma|बेली|84/);
  });
  it('site/contractor match + voice unknown → linkPhone active, merge_linked, done', () => {
    const r = run('onboarding', [...ANS, 'Bailey Road par Sharma ke saath'], c('unknown'));
    expect(r[6].effects).toEqual([{ type: 'linkPhone', workerId: 'w-ramesh', phone: '+919555500001', mode: 'active' }]);
    expect(keys(r[6])).toEqual(['merge_linked', 'goodbye']);
    expect(r[6].sessionState).toMatchObject({ done: true, workerId: 'w-ramesh' });
  });
  it('contractor name alone also matches', () => {
    const r = run('onboarding', [...ANS, 'Sharma thekedar'], c());
    expect(r[6].effects[0]).toMatchObject({ type: 'linkPhone', mode: 'active' });
  });
  it('voice mismatch → pending link (§4.5 step 6)', () => {
    const r = run('onboarding', [...ANS, 'Bailey Road'], c('mismatch'));
    expect(r[6].effects).toEqual([expect.objectContaining({ type: 'linkPhone', mode: 'pending' })]);
    expect(keys(r[6])).toEqual(['merge_pending', 'goodbye']);
  });
  it('no match → fresh onboarding continues at age (name/father/village kept)', () => {
    const r = run('onboarding', [...ANS, 'Gandhi Maidan, Verma ji', 'tees', 'Bihar'], c());
    expect(keys(r[6])).toEqual(['merge_not_found', 'ask_age']);
    expect(effects(r)).toEqual([]);
    expect(last(r[7])).toBe('ask_state'); // village already known
    expect(last(r[8])).toBe('ask_slot');
  });
  it("na → normal onboarding; flow 'merge' skips the question", () => {
    expect(last(run('onboarding', ['haan', 'nahi'], c())[2])).toBe('ask_name');
    expect(last(run('merge', ['haan'], c())[1])).toBe('ask_name');
  });
});

describe('§4.7 contractor batch call', () => {
  const batch = (n: number): ContractorBatch => ({
    contractorId: 'c-sharma', contractorName: 'Sharma', contractorPhone: '+919431012345', siteId: 's-bailey', siteName: 'बेली रोड वाली साइट',
    siteNameLatin: 'Bailey Road wali site', weekStart: '2026-11-23',
    workers: ['Ramesh Kumar', 'Suresh Paswan', 'Ali Hussain', 'Mohan Das', 'Raju Yadav', 'Sonu Kumar', 'Pappu Ram', 'Bablu Singh', 'Chhotu Lal', 'Guddu Paswan', 'Vijay Mahto', 'Ajay Rai'].slice(0, n).map((name, i) => ({ id: `w${i}`, name })),
  });
  const cc = (n: number) => ctx({ worker: null, knownSites: [], contractorBatch: batch(n) });
  const ans = (e: Effect) => (e.type === 'contractorAnswer' ? [e.confirmedWorkerIds, e.disputedWorkerIds] : null);

  it('reads names only (never days), in batches of 10; haan confirms the batch', () => {
    const r = run('contractor', ['haan', 'haan'], cc(12));
    expect(r[0].prompts[0].key).toBe('contractor_batch');
    expect(r[0].prompts[0].text).toBe(
      'Namaste Sharma ji, Hajri Call se. Is hafte Bailey Road wali site par in logon ne kaam kiya: Ramesh Kumar, Suresh Paswan, Ali Hussain, Mohan Das, Raju Yadav, Sonu Kumar, Pappu Ram, Bablu Singh, Chhotu Lal aur Guddu Paswan. Kya sab sahi hai? Haan boliye, ya jiska naam galat ho woh boliye.',
    );
    expect(JSON.stringify(r.flatMap((x) => x.prompts))).not.toMatch(/\bdin\b|दिन/);
    expect(ans(r[1].effects[0])).toEqual([['w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w9'], []]);
    expect(r[1].prompts.at(-1)?.text).toMatch(/^Agle naam: Vijay Mahto aur Ajay Rai\./);
    expect(ans(r[2].effects[0])).toEqual([['w10', 'w11'], []]);
    expect(r[2].sessionState).toMatchObject({ done: true, outcome: 'completed' });
    expect(last(r[2])).toBe('contractor_bye');
  });
  it('a spoken name disputes that worker and confirms the rest', () => {
    const r = run('contractor', ['haan, par Ali galat hai'], cc(3));
    expect(ans(r[1].effects[0])).toEqual([['w0', 'w1'], ['w2']]);
  });
  it('"nahi" → asks whose name is wrong → name', () => {
    const r = run('contractor', ['nahi', 'Suresh'], cc(3));
    expect(last(r[1])).toBe('contractor_which');
    expect(r[1].effects).toEqual([]);
    expect(ans(r[2].effects[0])).toEqual([['w0', 'w2'], ['w1']]);
  });
  it('silence ×2 or refusal changes nothing', () => {
    const s = run('contractor', [{ silence: true }, { silence: true }], cc(3));
    expect(effects(s)).toEqual([]);
    expect(s[2].sessionState).toMatchObject({ done: true, outcome: 'dropped' });
    const ref = run('contractor', ['mujhe pata nahi'], cc(3));
    expect(effects(ref)).toEqual([]);
  });
  it('anger / abuse → apology, doNotCall, end (E32)', () => {
    const r = run('contractor', ['pareshan mat karo'], cc(3));
    expect(keys(r[1])).toEqual(['contractor_sorry']);
    expect(r[1].effects).toEqual([{ type: 'doNotCall', phone: '+919431012345' }]);
    expect(r[1].sessionState.outcome).toBe('declined');
  });
  it('empty batch → nothing to confirm', () => {
    const r = run('contractor', [], cc(0));
    expect(r[0].sessionState.done).toBe(true);
    expect(keys(r[0])).toEqual(['contractor_none']);
  });
  it('matchBatchNames works on first names and Devanagari', () => {
    const ws = batch(3).workers;
    expect(matchBatchNames('Ramesh', ws)).toEqual(['w0']);
    expect(matchBatchNames('अली गलत है', ws)).toEqual(['w2']);
    expect(matchBatchNames('haan sab sahi hai', ws)).toEqual([]);
  });
});

describe('§4.7 worker consent for the contractor call', () => {
  it('asked once after the save when ctx.askContractorConsent is set', () => {
    const c = ctx({ askContractorConsent: { contractorId: 'c-sharma', contractorName: 'Sharma' } });
    const r = run('weekly', [...WEEK, 'haan'], c);
    expect(keys(r[7])).toEqual(['saved', 'progress', 'contractor_consent']);
    expect(r[7].prompts.at(-1)?.text).toBe('Kya hum Sharma ji se aapke din confirm kar sakte hain?');
    expect(r[8].effects).toEqual([{ type: 'setContractorConsent', workerId: 'w-ramesh', consent: true }]);
    expect(keys(r[8])).toEqual(['contractor_consent_yes', 'goodbye']);
    const no = run('weekly', [...WEEK, 'nahi'], c);
    expect(no[8].effects).toEqual([{ type: 'setContractorConsent', workerId: 'w-ramesh', consent: false }]);
    expect(keys(no[8])).toEqual(['contractor_consent_no', 'goodbye']);
  });
  it('then continues to the 90-day path when eligible', () => {
    const c = ctx({ countedDaysExcludingWeek: 85, askContractorConsent: { contractorId: 'c-sharma', contractorName: 'Sharma' } });
    const r = run('weekly', [...WEEK, 'haan'], c);
    expect(keys(r[8])).toEqual(['contractor_consent_yes', 'eligible', 'eligible_summary', 'eligible_confirm']);
  });
  it('not asked without the flag (canonical path unchanged)', () => {
    const r = run('weekly', WEEK, ctx());
    expect(keys(r[7])).toEqual(['saved', 'progress', 'goodbye']);
  });
});

describe('E34 code request', () => {
  it('reads the latest code twice, then repeats the question', () => {
    const r = run('weekly', ['mera code bataiye'], ctx({ latestDeclaration: { code: 'HJ7K2P', expired: false } }));
    expect(keys(r[1])).toEqual(['code_read', 'week_days']);
    expect(r[1].prompts[0].text).toBe('Aapka code hai: H, J, 7, K, 2, P. Dobara: H, J, 7, K, 2, P. Apne nazdeeki CSC ya cyber cafe par yeh code dikhayein.');
    expect(r[1].effects).toEqual([]);
  });
  it('expired → generateDeclaration + placeholder for the engine', () => {
    const r = run('weekly', ['code bhool gaya'], ctx({ latestDeclaration: { code: 'HJ7K2P', expired: true } }));
    expect(r[1].effects).toEqual([{ type: 'generateDeclaration', workerId: 'w-ramesh', state: 'BR' }]);
    expect(keys(r[1])).toEqual(['code_pending', 'week_days']);
  });
  it('no code → says so, with progress', () => {
    const r = run('weekly', ['code'], ctx({ latestDeclaration: null }));
    expect(keys(r[1])).toEqual(['no_code', 'progress', 'week_days']);
    expect(r[1].prompts[1].text).toContain('40 din');
  });
});

describe('voice on turns (§9.4)', () => {
  it('the worst voice result of the call goes into saveEntry.voiceMatch', () => {
    const answers: TurnInput[] = WEEK.map((t, i) => ({ text: t, voice: i === 1 ? 'mismatch' : 'match' }));
    const r = run('weekly', answers, ctx());
    expect(r[7].effects[0]).toMatchObject({ type: 'saveEntry', voiceMatch: 'mismatch' });
    const plain = run('weekly', WEEK, ctx());
    expect((plain[7].effects[0] as { voiceMatch?: string }).voiceMatch).toBeUndefined();
  });
});
