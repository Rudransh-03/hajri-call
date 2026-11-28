/**
 * Yes / no parsing (spec §7.3). Works on Latin and Devanagari input.
 * Anything else → null, and the dialog re-asks once, then falls back to buttons / keypad.
 */
import { isDontKnow } from './names';
import { latinTokens, normalizeText } from './normalize';

/** Latin tokens (after Devanagari transliteration: हाँ → "han", नहीं → "nahin"). */
const STRONG_YES = new Set([
  'haan', 'haa', 'ha', 'han', 'haanji', 'hanji', 'haji', 'haan ji',
  'sahi', 'theek', 'thik', 'thiik', 'bilkul', 'yes', 'yeah', 'yep', 'yup', 'ok', 'okay', 'okk', 'oke',
  'achha', 'accha', 'acha', 'achchha', 'correct', 'right', 'hanji', 'jarur', 'zaroor', 'jaroor', 'pakka', 'sure',
]);
const WEAK_YES = new Set(['ji', 'jee', 'hmm', 'hm', 'hmmm', 'haanh', 'un']);
const NO = new Set(['na', 'naa', 'nahi', 'nahin', 'nahiin', 'nai', 'nahee', 'nhi', 'nako', 'galat', 'galt', 'ghalat', 'gallat', 'galath', 'galti', 'galati', 'ghalti', 'glt', 'no', 'nope', 'nah', 'mat', 'wrong', 'incorrect']);

/** Devanagari words checked before transliteration (exact, after nukta/chandrabindu clean-up). */
const DEVA_YES = new Set(['हां', 'हाँ', 'हा', 'जी', 'सही', 'ठीक', 'बिल्कुल', 'बिलकुल', 'हाँजी', 'हांजी', 'अच्छा', 'ओके', 'पक्का']);
const DEVA_NO = new Set(['नहीं', 'नही', 'ना', 'गलत', 'ग़लत', 'गलती', 'ग़लती', 'मत', 'नो']);

export interface YesNoParse {
  value: boolean | null;
  confidence: number;
  /** true when the only evidence is a filler such as "hmm" / "ji": callers that SAVE something should re-ask. */
  weak?: boolean;
}

export function parseYesNo(text: string): YesNoParse {
  const norm = normalizeText(text);
  if (!norm) return { value: null, confidence: 0 };
  const deva = norm.split(' ');
  const lat = latinTokens(text);
  const joined = ` ${lat.join(' ')} `;

  // "pata nahi" / "yaad nahi" / "samajh nahi aaya" contain "nahi" but mean "I don't know", not "no".
  // "awaaz nahi aa rahi" (can't hear you) is not "no" either: the question is asked again.
  if (
    isDontKnow(text) ||
    / (samajh|samjha|samjhi|sunai|awaaz|awaz|aawaz|aavaz|aawaaz) (nahi|nahin|nai|na) /.test(joined) ||
    /समझ नहीं|सुनाई नहीं|पता नहीं|मालूम नहीं|याद नहीं|आवाज़ नहीं|आवाज नहीं/.test(norm)
  ) {
    return { value: null, confidence: 0.2 };
  }
  // Negated positives / negatives first: "sahi nahi hai" = no, "galat nahi" / "koi galti nahi" = yes.
  if (/ (sahi|thik|theek) (nahi|nahin|nai|na) /.test(joined) || /(सही|ठीक) (नहीं|नही)/.test(norm)) return { value: false, confidence: 0.85 };
  if (/ (galat|galt|galti|galati|gallat|ghalat|ghalti) (nahi|nahin|nai) /.test(joined) || /(गलत|ग़लत|गलती|ग़लती) (नहीं|नही)/.test(norm)) {
    return { value: true, confidence: 0.8 };
  }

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
  if (weakYes && !no && !strongYes) return { value: true, confidence: 0.7, weak: true }; // "ji", "hmm"
  return { value: null, confidence: 0.2 }; // both or neither
}

/** DTMF on the phone path: 1 = haan, 2 = na. */
export function yesNoFromDtmf(d: string): boolean | null {
  if (d === '1') return true;
  if (d === '2') return false;
  return null;
}
