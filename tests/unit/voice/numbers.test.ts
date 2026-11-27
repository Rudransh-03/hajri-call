import { describe, expect, it } from 'vitest';
import { devaNumberWord, hindiNumberWord, parseAge, parseDays, parseNumberWord } from '@/voice/parse/numbers';

describe('parseNumberWord (§7.2)', () => {
  const cases: [string, number][] = [
    ['5', 5], ['५', 5], ['०', 0], ['७', 7],
    ['ek', 1], ['एक', 1], ['do', 2], ['दो', 2], ['teen', 3], ['तीन', 3],
    ['char', 4], ['chaar', 4], ['चार', 4],
    ['paanch', 5], ['panch', 5], ['पांच', 5], ['पाँच', 5],
    ['chhe', 6], ['chhah', 6], ['chah', 6], ['che', 6], ['छह', 6], ['छः', 6], ['छे', 6],
    ['saat', 7], ['सात', 7],
    ['zero', 0], ['shunya', 0], ['शून्य', 0],
    ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7],
    ['aath', 8], ['nau', 9], ['das', 10], ['barah', 12], ['pandrah', 15], ['atharah', 18], ['bees', 20],
    ['pachees', 25], ['pachchees', 25], ['pachis', 25], ['पच्चीस', 25],
    ['tees', 30], ['paintees', 35], ['chalees', 40], ['chaalis', 40], ['pachaas', 50], ['pachas', 50],
    ['saath', 60], ['sattar', 70], ['assi', 80], ['chaurasi', 84], ['nabbe', 90], ['sau', 100],
    ['पैंतीस', 35], ['चालीस', 40], ['पचास', 50], ['साठ', 60], ['नब्बे', 90],
  ];
  it.each(cases)('%s → %i', (w, n) => expect(parseNumberWord(w)).toBe(n));

  it('covers 0–100 with canonical Hindi words in both scripts', () => {
    for (let n = 0; n <= 100; n++) {
      expect(parseNumberWord(hindiNumberWord(n))).toBe(n);
      expect(parseNumberWord(devaNumberWord(n))).toBe(n);
    }
  });

  it('does not read "no", "tera" or "bara" as numbers', () => {
    expect(parseNumberWord('no')).toBeNull();
    expect(parseNumberWord('tera')).toBeNull();
    expect(parseNumberWord('bara')).toBeNull();
  });
});

describe('parseDays (§7.2)', () => {
  const exact: [string, number][] = [
    ['5', 5], ['५', 5], ['paanch', 5], ['paanch din', 5], ['5 din kaam kiya', 5], ['din paanch', 5],
    ['paanch din kaam kiya', 5], ['is hafte chhe din', 6], ['पाँच दिन', 5], ['छह दिन काम किया', 6],
    ['saat din', 7], ['saath din', 7], ['ek din', 1], ['ek site par paanch din', 5], ['ek hafte mein chaar din', 4],
    ['teen din likh do', 3], ['six days', 6],
    ['kaam nahi mila', 0], ['ek bhi nahi', 0], ['ek din bhi nahi', 0], ['zero', 0], ['0', 0], ['काम नहीं मिला', 0], ['एक भी नहीं', 0],
  ];
  it.each(exact)('%s → %i', (t, n) => {
    const r = parseDays(t);
    expect(r.ambiguous).toBe(false);
    expect(r.value).toBe(n);
  });

  const ambiguous = ['teen-chaar', 'teen chaar din', '4-5', '4 - 5 din', 'chaar paanch', '3 ya 4', 'pura hafta', 'poora hafta', 'hafte bhar', 'roz', 'roz kaam kiya', 'har din', 'पूरा हफ्ता', 'रोज़', 'dedh din', 'lagbhag paanch'];
  it.each(ambiguous)('%s → ambiguous', (t) => {
    const r = parseDays(t);
    expect(r.ambiguous).toBe(true);
    expect(r.value).toBeNull();
  });

  it('returns >7 values so the dialog can say too_many_days', () => {
    expect(parseDays('das din').value).toBe(10);
    expect(parseDays('8').value).toBe(8);
  });

  it('returns null for unparsable text', () => {
    expect(parseDays('pata nahi kya').value).toBeNull();
    expect(parseDays('').value).toBeNull();
  });
});

describe('parseAge (§7.2)', () => {
  const cases: [string, number][] = [
    ['pachees', 25], ['pachees saal', 25], ['tees', 30], ['paintees', 35], ['chalees', 40], ['pachaas', 50],
    ['meri umar 34 saal hai', 34], ['३४', 34], ['पैंतीस साल', 35], ['saath saal', 60], ['satrah', 17], ['twenty five', 25],
  ];
  it.each(cases)('%s → %i', (t, n) => expect(parseAge(t).value).toBe(n));
  it('ranges are ambiguous', () => expect(parseAge('bees-pachees').ambiguous).toBe(true));
});
