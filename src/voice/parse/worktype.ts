/**
 * Work-type parsing (spec §7.5): slab/dhalai/lenter=slab; chunai/eent/int/brick=chunai;
 * plaster/palstar=plaster; painting/putty/rang=painting; tiles/tile/marble/pathar=tiles;
 * sariya/saria/rod/steel=sariya; mitti/khudai/excavation=mitti; anything else = other.
 */
import { WORK_TYPES, type WorkType } from '@/contracts';
import { isNonAnswer } from './names';
import { latinTokens, normalizeText, phonetic } from './normalize';

const SYNONYMS: Record<Exclude<WorkType, 'other'>, string[]> = {
  slab: ['slab', 'slaab', 'islab', 'dhalai', 'dhalaai', 'dhalayi', 'dalai', 'lenter', 'lentar', 'lintel', 'linter', 'lanter', 'chhat', 'chhath', 'roof', 'casting', 'shuttering', 'centering', 'sentring'],
  chunai: ['chunai', 'chunaai', 'chinai', 'chinaai', 'chunayi', 'eent', 'eet', 'eeth', 'iit', 'int', 'eint', 'inth', 'eenth', 'brick', 'bricks', 'brickwork', 'masonry', 'deewar', 'diwar', 'deevar', 'divar', 'wall', 'jodai', 'jodaai'],
  plaster: ['plaster', 'palstar', 'palaster', 'plastar', 'plester', 'pilaster', 'plastering', 'palastar'],
  painting: ['painting', 'paint', 'pent', 'penting', 'paintar', 'putty', 'puti', 'putti', 'rang', 'rangai', 'rangaai', 'pentar', 'colour', 'color', 'safedi', 'pothai', 'putai'],
  tiles: ['tiles', 'tile', 'tail', 'tails', 'taail', 'marble', 'marbal', 'marvel', 'pathar', 'patthar', 'patthar', 'granite', 'flooring', 'farsh'],
  sariya: ['sariya', 'saria', 'sariyaa', 'sarya', 'rod', 'rods', 'steel', 'stil', 'bending', 'bandhai', 'loha', 'lohe', 'saryia'],
  mitti: ['mitti', 'miti', 'mittee', 'khudai', 'khudaai', 'khodai', 'excavation', 'digging', 'khudayi', 'bharai', 'bharaai', 'foundation', 'neev', 'neenv', 'nive'],
};
const OTHER_WORDS = ['other', 'anya', 'dusra', 'doosra', 'dusre', 'aur', 'helper', 'labour', 'majdoori', 'mazdoori', 'beldari', 'beldaari', 'safai', 'kuch aur', 'baaki', 'baki'];

/** Devanagari keywords → work type (checked on the normalised original text). */
const DEVA: [RegExp, WorkType][] = [
  [/स्लैब|ढलाई|लेंटर|लेन्टर|छत/, 'slab'],
  [/चुनाई|चिनाई|ईंट|इंट|ईट|दीवार|जोड़ाई|जोडाई/, 'chunai'],
  [/प्लास्टर|पलस्तर|प्लस्तर/, 'plaster'],
  [/पेंटिंग|पेन्टिंग|पेंट|पुट्टी|पुटी|रंग|पुताई/, 'painting'],
  [/टाइल|मार्बल|पत्थर|फर्श|ग्रेनाइट/, 'tiles'],
  [/सरिया|सरीया|रॉड|स्टील|लोहा|लोहे/, 'sariya'],
  [/मिट्टी|मिटटी|खुदाई|खोदाई|भराई|नींव/, 'mitti'],
];

const LOOKUP = new Map<string, WorkType>();
const PHONETIC = new Map<string, WorkType>();
for (const [wt, words] of Object.entries(SYNONYMS) as [WorkType, string[]][]) {
  for (const w of words) {
    LOOKUP.set(w, wt);
    if (w.length >= 4) PHONETIC.set(phonetic(w), wt);
  }
}

export const WORK_TYPE_LABELS: Record<WorkType, { latin: string; deva: string; en: string }> = {
  slab: { latin: 'slab', deva: 'स्लैब', en: 'Slab' },
  chunai: { latin: 'chunai', deva: 'चुनाई', en: 'Brickwork' },
  plaster: { latin: 'plaster', deva: 'प्लास्टर', en: 'Plaster' },
  painting: { latin: 'painting', deva: 'पेंटिंग', en: 'Painting' },
  tiles: { latin: 'tiles', deva: 'टाइल्स', en: 'Tiles' },
  sariya: { latin: 'sariya', deva: 'सरिया', en: 'Steel' },
  mitti: { latin: 'mitti', deva: 'मिट्टी', en: 'Earthwork' },
  other: { latin: 'alag tarah', deva: 'अलग तरह', en: 'Other' },
};

export interface WorkTypeParse {
  value: WorkType | null;
  ambiguous: boolean;
  confidence: number;
}

export function parseWorkType(text: string): WorkTypeParse {
  const norm = normalizeText(text);
  if (!norm) return { value: null, ambiguous: false, confidence: 0 };
  if ((WORK_TYPES as readonly string[]).includes(norm)) return { value: norm as WorkType, ambiguous: false, confidence: 0.95 };

  const found: WorkType[] = [];
  for (const [re, wt] of DEVA) if (re.test(norm) && !found.includes(wt)) found.push(wt);
  const toks = latinTokens(text);
  for (const t of toks) {
    const wt = LOOKUP.get(t) ?? (t.length >= 4 ? PHONETIC.get(phonetic(t)) : undefined);
    if (wt && !found.includes(wt)) found.push(wt);
  }
  if (found.length === 1) return { value: found[0], ambiguous: false, confidence: 0.9 };
  if (found.length > 1) return { value: found[0], ambiguous: true, confidence: 0.5 };
  // Noise ("hmm", "pata nahi", "asdf") is not a description of work: ask again instead of saving 'other'.
  if (isNonAnswer(text)) return { value: null, ambiguous: false, confidence: 0 };
  const joined = ` ${toks.join(' ')} `;
  if (OTHER_WORDS.some((w) => joined.includes(` ${w} `))) return { value: 'other', ambiguous: false, confidence: 0.8 };
  // §7.5: anything else = other (read-back catches mistakes).
  return { value: 'other', ambiguous: false, confidence: 0.5 };
}

/** DTMF / button index (1–8) in WORK_TYPES order. */
export function workTypeFromDtmf(d: string): WorkType | null {
  const i = Number(d);
  return Number.isInteger(i) && i >= 1 && i <= WORK_TYPES.length ? WORK_TYPES[i - 1] : null;
}
