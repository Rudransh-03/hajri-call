/**
 * Free speech: callers answer in their own words (Hinglish, Devanagari as Chrome hi-IN returns it,
 * fillers, rambling, rubbish). These pin what the rule extractor understands per question.
 */
import { describe, expect, it } from 'vitest';
import { extractRules } from '@/voice/extract/rules';
import { isNonAnswer } from '@/voice/parse/names';
import { parseYesNo } from '@/voice/parse/yesno';

const v = (q: string, t: string) => extractRules(q, t).value;

describe('days', () => {
  it.each([
    ['arre paanch din', 5], ['matlab paanch', 5], ['ji paanch din kiya', 5], ['five days', 5], ['5 दिन', 5], ['पांच दिन काम किया', 5],
    ['haan bhai is hafte chaar din kaam mila', 4], ['do din', 2], ['dui din', 2], ['chhah din', 6], ['saat', 7],
  ])('%s → %s', (t, n) => expect(v('week_days', t)).toBe(n));
  it.each(['asdfgh', 'hello hello', 'tujhe dekha to ye jaana sanam', 'kya bola aapne', 'hmm'])('rubbish "%s" → nothing', (t) =>
    expect(v('week_days', t)).toBeNull(),
  );
});

describe('yes / no', () => {
  it.each([
    ['haan bhai sahi hai sab', true], ['ji haan bilkul', true], ['हाँ जी', true], ['सही है', true], ['koi galti nahi', true], ['गलती नहीं है', true],
    ['nahi ji galat hai', false], ['gallat', false], ['galti hai', false], ['सही नहीं है', false], ['नहीं', false], ['no', false], ['yes', true],
  ])('readback "%s" → %s', (t, b) => expect(v('readback', t)).toBe(b));
  it.each(['pata nahi', 'samajh nahi aaya', 'पता नहीं', 'phir se boliye', 'asdf', 'hmm'])('readback "%s" → ask again (not a no, not a yes)', (t) =>
    expect(v('readback', t)).toBeNull(),
  );
  it('"ji" alone still counts as yes, "hmm" alone does not confirm a save', () => {
    expect(v('readback', 'ji')).toBe(true);
    expect(v('readback', 'hmm')).toBeNull();
    expect(parseYesNo('hmm').weak).toBe(true);
  });
  it('confirm_site: "wahi" = yes', () => {
    expect(v('confirm_site', 'wahi')).toBe(true);
    expect(v('confirm_site', 'haan wahi wali')).toBe(true);
    expect(v('confirm_site', 'वही')).toBe(true);
  });
  it('week_more_sites: "bas yahi" = no, "haan ek aur" = yes', () => {
    expect(v('week_more_sites', 'bas yahi')).toBe(false);
    expect(v('week_more_sites', 'sirf ek hi site')).toBe(false);
    expect(v('week_more_sites', 'haan ek aur')).toBe(true);
  });
  it('week_is_construction: naming the work answers it', () => {
    expect(v('week_is_construction', 'sadak ka kaam')).toBe(true);
    expect(v('week_is_construction', 'building ban rahi hai')).toBe(true);
    expect(v('week_is_construction', 'dukaan mein loading')).toBe(false);
    expect(v('week_is_construction', 'khet mein kaam')).toBe(false);
  });
});

describe('names and sites never take rubbish', () => {
  it.each(['pata nahi', 'yaad nahi', 'hmm', 'asdf', 'theek hai', 'kya bola', 'hello hello', 'haan', '...', 'पता नहीं', 'ठीक है'])(
    '"%s" is not a name',
    (t) => {
      expect(isNonAnswer(t)).toBe(true);
      expect(v('week_site', t)).toBeNull();
      expect(v('ask_name', t)).toBeNull();
    },
  );
  it.each([['Bailey Road', 'Bailey Road'], ['DLF', 'DLF'], ['बेली रोड', 'बेली रोड'], ['Sector 5', 'Sector 5']])('"%s" is a site', (t, out) =>
    expect(v('week_site', t)).toBe(out),
  );
  it('real names pass', () => {
    expect(v('ask_name', 'mera naam Ramesh Kumar hai')).toBe('Ramesh Kumar');
    expect(v('ask_father', 'Shyam Lal')).toBe('Shyam Lal');
  });
});

describe('work type', () => {
  it.each([['eet ka kaam', 'chunai'], ['ईंट जोड़ाई', 'chunai'], ['chhat ki dhalai', 'slab'], ['rang rogan', 'painting'], ['sariya bandhna', 'sariya']])(
    '%s → %s',
    (t, wt) => expect(v('week_work_type', t)).toBe(wt),
  );
  it.each(['hmm', 'pata nahi', 'asdf', 'kya bola'])('noise "%s" → ask again, not "other"', (t) => expect(v('week_work_type', t)).toBeNull());
  it('an unknown description is still "other" (§7.5)', () => expect(v('week_work_type', 'safai ka kaam')).toBe('other'));
});

describe('more real-world noise', () => {
  it('"ek minute ruko" is not one day', () => expect(v('week_days', 'ek minute ruko')).toBeNull());
  it('"awaaz nahi aa rahi" at read-back is not a no', () => expect(v('readback', 'awaaz nahi aa rahi')).toBeNull());
  it('bare "hmm" is not a yes anywhere', () => {
    for (const q of ['confirm_site', 'week_more_sites', 'week_is_construction', 'readback', 'consent']) expect(v(q, 'hmm')).toBeNull();
  });
  it('"kya bola aapne" is not a name, site or work type', () => {
    expect(v('ask_name', 'kya bola aapne')).toBeNull();
    expect(v('week_site', 'kya bola aapne')).toBeNull();
    expect(v('week_work_type', 'kya bola aapne')).toBeNull();
  });
  it('village does not take "pata nahi" / "hmm"', () => {
    expect(v('ask_village', 'pata nahi')).toBeNull();
    expect(v('ask_village', 'hmm')).toBeNull();
  });
});
