import { describe, expect, it } from 'vitest';
import { devaToLatin } from '../../../src/voice/parse/normalize';
import { latinName } from '../../../src/voice/parse/names';

describe('Devanagari → Latin: final schwa after a conjunct', () => {
  it.each([
    ['राजेंद्र प्रसाद', 'rajendra prasad'],
    ['मिश्र', 'mishra'],
    ['शुक्ल', 'shukla'],
    ['सत्य', 'satya'],
    ['चंद्र', 'chandra'],
  ])('%s → %s (keeps the final a)', (deva, latin) => {
    expect(devaToLatin(deva)).toBe(latin);
  });
  it.each([
    ['दोस्त', 'dost'],
    ['सुनील कुमार', 'sunil kumar'],
    ['रमेश', 'ramesh'],
  ])('%s → %s (ordinary schwa deletion unchanged)', (deva, latin) => {
    expect(devaToLatin(deva)).toBe(latin);
  });
  it('the sign-up echo of a Chrome-heard father name reads "Rajendra Prasad"', () => {
    expect(latinName('राजेंद्र प्रसाद')).toBe('Rajendra Prasad');
  });
});
