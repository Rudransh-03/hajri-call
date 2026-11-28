/**
 * Spoken Indian mobile numbers (contractor / munshi phone, §4.7): "9876543210", "98765 43210",
 * "+91 98765-43210", "nau aath saat chhe paanch chaar teen do ek shunya", "double nau", Devanagari
 * digits and words. Returns '+91XXXXXXXXXX' only for a valid 10-digit mobile (starts with 6–9).
 * Kept outside src/voice/parse/ on purpose (that folder had another owner when this was added).
 */
import { asciiDigits, latinText } from './parse/normalize';

const DIGIT_WORDS: Record<string, number> = {
  shunya: 0, shunye: 0, sunya: 0, sifar: 0, sifr: 0, zero: 0, jiro: 0, ziro: 0, o: 0,
  ek: 1, one: 1, van: 1,
  do: 2, doo: 2, two: 2,
  teen: 3, tin: 3, three: 3, thri: 3,
  char: 4, chaar: 4, chaarr: 4, four: 4, phor: 4,
  panch: 5, paanch: 5, pach: 5, paach: 5, five: 5, phaiv: 5,
  chhah: 6, chhe: 6, chha: 6, che: 6, chah: 6, chhai: 6, six: 6, siks: 6,
  saat: 7, sat: 7, seven: 7, sevan: 7,
  aath: 8, ath: 8, aat: 8, eight: 8,
  nau: 9, nine: 9, nain: 9, // not 'no' (= nahi)
};
/** Devanagari digit words, replaced before transliteration (which keeps a final 'a': चार → "chara"). */
const DEVA_DIGIT_WORDS: [RegExp, string][] = [
  [/शून्य|ज़ीरो|जीरो|सिफ़र|सिफर/g, ' 0 '],
  [/एक/g, ' 1 '],
  [/दो/g, ' 2 '],
  [/तीन/g, ' 3 '],
  [/चार/g, ' 4 '],
  [/पांच|पाँच/g, ' 5 '],
  [/छह|छः|छे|छै/g, ' 6 '],
  [/सात/g, ' 7 '],
  [/आठ/g, ' 8 '],
  [/नौ|नो/g, ' 9 '],
  [/डबल/g, ' double '],
  [/ट्रिपल/g, ' triple '],
];

const REPEAT: Record<string, number> = { double: 2, dabal: 2, dubal: 2, dbl: 2, triple: 3, tripal: 3, tribal: 3 };

/** All digits spoken in the text, in order (words, digits, Devanagari, "double 9"). */
export function spokenDigits(text: string): string {
  let raw = asciiDigits(String(text ?? ''));
  for (const [re, d] of DEVA_DIGIT_WORDS) raw = raw.replace(re, d);
  const t = latinText(raw).replace(/[+\-–—.,/()]/g, ' ');
  let out = '';
  let repeat = 1;
  for (const tok of t.split(/\s+/).filter(Boolean)) {
    if (/^\d+$/.test(tok)) {
      out += tok.charAt(0).repeat(repeat) + tok.slice(1);
      repeat = 1;
      continue;
    }
    if (REPEAT[tok]) {
      repeat = REPEAT[tok];
      continue;
    }
    const d = DIGIT_WORDS[tok];
    if (d !== undefined) {
      out += String(d).repeat(repeat);
      repeat = 1;
    }
  }
  return out;
}

/** '+91XXXXXXXXXX' for a valid Indian mobile, else null. */
export function parseSpokenPhone(text: string): string | null {
  let d = spokenDigits(text);
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length !== 10 || !/^[6-9]/.test(d)) return null;
  return `+91${d}`;
}

/** "9 8 7 6 5 4 3 2 1 0" for the read-back (digit by digit, §6 "speak numbers as words" on the phone TTS). */
export function spellPhone(e164: string): string {
  return e164.replace(/^\+91/, '').split('').join(' ');
}
