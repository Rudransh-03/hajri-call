/**
 * Yes / no parsing (spec §7.3). Works on Latin and Devanagari input.
 * Anything else → null, and the dialog re-asks once, then falls back to buttons / keypad.
 */
import { latinTokens, normalizeText } from './normalize';

/** Latin tokens (after Devanagari transliteration: हाँ → "han", नहीं → "nahin"). */
const STRONG_YES = new Set([
  'haan', 'haa', 'ha', 'han', 'haanji', 'hanji', 'haji', 'haan ji',
  'sahi', 'theek', 'thik', 'thiik', 'bilkul', 'yes', 'yeah', 'yep', 'yup', 'ok', 'okay', 'okk', 'oke',
  'achha', 'accha', 'acha', 'achchha', 'correct', 'right', 'hanji', 'jarur', 'zaroor', 'jaroor', 'pakka', 'sure',
]);
const WEAK_YES = new Set(['ji', 'jee', 'hmm', 'hm', 'hmmm', 'haanh', 'un']);
const NO = new Set(['na', 'naa', 'nahi', 'nahin', 'nahiin', 'nai', 'nahee', 'nako', 'galat', 'galt', 'ghalat', 'no', 'nope', 'nah', 'mat', 'wrong', 'incorrect']);

/** Devanagari words checked before transliteration (exact, after nukta/chandrabindu clean-up). */
const DEVA_YES = new Set(['हां', 'हाँ', 'हा', 'जी', 'सही', 'ठीक', 'बिल्कुल', 'बिलकुल', 'हाँजी', 'हांजी', 'अच्छा', 'ओके', 'पक्का']);
const DEVA_NO = new Set(['नहीं', 'नही', 'ना', 'गलत', 'ग़लत', 'मत', 'नो']);

export interface YesNoParse {
  value: boolean | null;
  confidence: number;
}

export function parseYesNo(text: string): YesNoParse {
  const norm = normalizeText(text);
  if (!norm) return { value: null, confidence: 0 };
  const deva = norm.split(' ');
  const lat = latinTokens(text);
  const joined = ` ${lat.join(' ')} `;

  // Negated positives / negatives first: "sahi nahi hai" = no, "galat nahi" = yes.
  if (/ (sahi|thik|theek) (nahi|nahin|nai|na) /.test(joined)) return { value: false, confidence: 0.85 };
  if (/ (galat|galt) (nahi|nahin|nai) /.test(joined)) return { value: true, confidence: 0.8 };

  let strongYes = 0;
  let weakYes = 0;
  let no = 0;
  for (const t of deva) {
    if (DEVA_YES.has(t)) t === 'जी' ? weakYes++ : strongYes++;
    else if (DEVA_NO.has(t)) no++;
  }
  if (strongYes + weakYes + no === 0) {
    for (const t of lat) {
      if (STRONG_YES.has(t)) strongYes++;
      else if (WEAK_YES.has(t)) weakYes++;
      else if (NO.has(t)) no++;
    }
  }
  if (no && !strongYes) return { value: false, confidence: weakYes ? 0.85 : 0.9 }; // "ji nahi" = no
  if (strongYes && !no) return { value: true, confidence: 0.9 };
  if (weakYes && !no && !strongYes) return { value: true, confidence: 0.7 }; // "ji", "hmm"
  return { value: null, confidence: 0.2 }; // both or neither
}

/** DTMF on the phone path: 1 = haan, 2 = na. */
export function yesNoFromDtmf(d: string): boolean | null {
  if (d === '1') return true;
  if (d === '2') return false;
  return null;
}
