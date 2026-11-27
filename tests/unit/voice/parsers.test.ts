import { describe, expect, it } from 'vitest';
import type { KnownSite } from '@/contracts';
import { parseYesNo } from '@/voice/parse/yesno';
import { parseWorkType } from '@/voice/parse/worktype';
import { detectIntent } from '@/voice/parse/intents';
import { devaToLatin, phonetic } from '@/voice/parse/normalize';
import { extractContractorName, extractPersonName, extractSiteName, isDontKnow, jaroWinkler, matchSite, nameSimilarity } from '@/voice/parse/names';
import { parseSlot, parseState, parseVillage } from '@/voice/parse/place';
import { parseWhichWrong } from '@/voice/extract/rules';

describe('parseYesNo (§7.3)', () => {
  const yes = ['haan', 'haa', 'ha', 'ji', 'ji haan', 'sahi', 'theek', 'theek hai', 'bilkul', 'hmm haan', 'yes', 'ok', 'okay', 'हाँ', 'हां', 'जी', 'सही', 'ठीक', 'haan sahi hai', 'galat nahi hai'];
  const no = ['na', 'nahi', 'nahin', 'galat', 'no', 'mat', 'नहीं', 'ना', 'गलत', 'ji nahi', 'sahi nahi hai', 'nahi galat hai'];
  it.each(yes)('%s → yes', (t) => expect(parseYesNo(t).value).toBe(true));
  it.each(no)('%s → no', (t) => expect(parseYesNo(t).value).toBe(false));
  it.each(['Bailey Road', 'kal', '', 'haan nahi'])('%s → null', (t) => expect(parseYesNo(t).value).toBeNull());
});

describe('parseWorkType (§7.5)', () => {
  const cases: [string, string][] = [
    ['slab', 'slab'], ['dhalai', 'slab'], ['lenter', 'slab'],
    ['chunai', 'chunai'], ['eent', 'chunai'], ['int', 'chunai'], ['brick', 'chunai'], ['चुनाई', 'chunai'], ['ईंट का काम', 'chunai'],
    ['plaster', 'plaster'], ['palstar', 'plaster'],
    ['painting', 'painting'], ['putty', 'painting'], ['rang', 'painting'],
    ['tiles', 'tiles'], ['tile', 'tiles'], ['marble', 'tiles'], ['pathar', 'tiles'],
    ['sariya', 'sariya'], ['saria', 'sariya'], ['rod', 'sariya'], ['steel', 'sariya'], ['सरिया', 'sariya'],
    ['mitti', 'mitti'], ['khudai', 'mitti'], ['excavation', 'mitti'], ['मिट्टी', 'mitti'],
    ['chunai ka kaam chala', 'chunai'], ['helper ka kaam', 'other'], ['wiring', 'other'],
  ];
  it.each(cases)('%s → %s', (t, wt) => expect(parseWorkType(t).value).toBe(wt));
  it('two different types → ambiguous', () => expect(parseWorkType('slab aur plaster').ambiguous).toBe(true));
});

describe('names, transliteration and Jaro-Winkler (§7.4)', () => {
  it('transliterates Devanagari', () => {
    expect(devaToLatin('रमेश कुमार')).toBe('ramesh kumar');
    expect(devaToLatin('शर्मा')).toBe('sharma');
    expect(devaToLatin('बेली रोड')).toBe('beli rod');
    expect(devaToLatin('पाँच')).toBe('panch');
  });
  it('Jaro-Winkler basics', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 2);
    expect(jaroWinkler('abc', 'abc')).toBe(1);
    expect(jaroWinkler('abc', 'xyz')).toBe(0);
  });
  it('phonetic skeleton collapses spellings', () => {
    expect(jaroWinkler(phonetic('Bailey Road'), phonetic('Baily Rod'))).toBeGreaterThanOrEqual(0.85);
    expect(phonetic('Sharmaa')).toBe(phonetic('Sharma'));
  });
  it('site similarity: prefix / spelling / script variants match, others do not', () => {
    expect(nameSimilarity('Bailey Road', 'Bailey Road wali site')).toBeGreaterThanOrEqual(0.85);
    expect(nameSimilarity('Baily Rod', 'Bailey Road wali site')).toBeGreaterThanOrEqual(0.85);
    expect(nameSimilarity('बेली रोड', 'Bailey Road wali site')).toBeGreaterThanOrEqual(0.85);
    expect(nameSimilarity('Danapur', 'Bailey Road wali site')).toBeLessThan(0.85);
  });
  const site = (id: string, name: string, c: string): KnownSite => ({ siteId: id, siteName: name, siteNameLatin: name, contractorId: `c-${id}`, contractorName: c, contractorNameLatin: c, lastWeek: null, lastWorkType: null, district: 'Patna', state: 'BR' });
  it('matchSite prefers own sites, then district', () => {
    const own = [site('a', 'Bailey Road wali site', 'Sharma')];
    const dist = [site('b', 'Kankarbagh market', 'Ansari')];
    expect(matchSite('Bailey Road', own, dist)?.site.siteId).toBe('a');
    expect(matchSite('kankarbagh market wali site', own, dist)?.source).toBe('district');
    expect(matchSite('Gandhi Maidan', own, dist)).toBeNull();
  });
  it('cleans spoken answers', () => {
    expect(extractPersonName('mera naam Ramesh Kumar hai')).toBe('Ramesh Kumar');
    expect(extractSiteName('Bailey Road wali site par kaam kiya')).toBe('Bailey Road Wali Site');
    expect(extractContractorName('Sharma ji')).toBe('Sharma');
    expect(extractContractorName('thekedar ka naam Yadav hai')).toBe('Yadav');
  });
  it.each(['naam nahi pata', 'pata nahi', 'maloom nahi', 'yaad nahi', 'पता नहीं'])('"%s" → dont know', (t) => expect(isDontKnow(t)).toBe(true));
  it('a name is not "dont know"', () => expect(isDontKnow('Sharma ji')).toBe(false));
});

describe('intents (§10 E21–E23, E31, §4.4)', () => {
  const cases: [string, string | null][] = [
    ['labour card kya hai', 'faq_labour_card'], ['लेबर कार्ड क्या है', 'faq_labour_card'], ['isse kya fayda hoga', 'faq_labour_card'],
    ['kisi insaan se baat karni hai', 'human_help'], ['helpline number do', 'human_help'],
    ['band karo', 'stop_calls'], ['mujhe call mat karo', 'stop_calls'],
    ['mera data hatao', 'delete_data'], ['naam hata do', 'delete_data'],
    ['main unki patni bol rahi hoon', 'someone_else'], ['woh ghar par nahi hai', 'someone_else'], ['baad mein call karna', 'someone_else'], ['galat number', 'someone_else'],
    ['cricket match dekha?', 'off_topic'], ['tum kaun ho', 'off_topic'],
    ['chutiya', 'abuse'],
    ['paanch din', null], ['Bailey Road', null], ['haan', null], ['helper ka kaam', null],
  ];
  it.each(cases)('%s → %s', (t, i) => expect(detectIntent(t)).toBe(i));
});

describe('which_wrong, state, village, slot', () => {
  it('which_wrong', () => {
    expect(parseWhichWrong('din')).toBe('days');
    expect(parseWhichWrong('site galat hai')).toBe('site');
    expect(parseWhichWrong('thekedar')).toBe('contractor');
    expect(parseWhichWrong('kaam')).toBe('work_type');
    expect(parseWhichWrong('pata nahi')).toBeNull();
  });
  it('state', () => {
    expect(parseState('Bihar mein')).toBe('BR');
    expect(parseState('बिहार')).toBe('BR');
    expect(parseState('Dilli')).toBe('DL');
    expect(parseState('kuch nahi')).toBeNull();
  });
  it('village / district', () => {
    expect(parseVillage('gaon Bihta, zila Patna')).toEqual({ village: 'Bihta', district: 'Patna' });
    expect(parseVillage('Phulwari')).toEqual({ village: 'Phulwari', district: null });
  });
  it('slot defaults to Sunday 19:00', () => {
    expect(parseSlot('Ravivar shaam 7 baje')).toMatchObject({ day: 0, time: '19:00' });
    expect(parseSlot('shanivar raat 8 baje')).toMatchObject({ day: 6, time: '20:00' });
    expect(parseSlot('subah 9 baje somvar')).toMatchObject({ day: 1, time: '09:00' });
    expect(parseSlot('koi bhi')).toMatchObject({ day: 0, time: '19:00', defaulted: true });
  });
});
