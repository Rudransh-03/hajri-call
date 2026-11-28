/**
 * Hindi / Hinglish / English number parsing (spec §7.2).
 *
 *  - parseDays(text): 0–7 day counts with words around them; ranges and vague answers
 *    ("teen-chaar", "4-5", "pura hafta", "hafte bhar", "roz") → ambiguous; "kaam nahi mila" → 0.
 *  - parseAge(text): ages such as "pachees saal", "35", "पैंतीस".
 *  - parseNumberWord(token): one word → value (0–100), Latin or Devanagari, with spelling variants.
 */
import { asciiDigits, devaToLatin, hasDevanagari, normalizeDeva, normalizeText, phonetic } from './normalize';

/** Romanised Hindi spellings for 0–100 (first = canonical spoken form used by `hindiNumberWord`). */
const HINDI_LATIN: string[][] = [
  /* 0 */ ['shunya', 'shoonya', 'sunya', 'shunye', 'sifar', 'sifr', 'zero'],
  /* 1 */ ['ek', 'ekk', 'aek'],
  /* 2 */ ['do', 'doh', 'dho', 'dui', 'duee', 'duyi', 'du'], // dui/du: Bhojpuri, Maithili (E9)
  /* 3 */ ['teen', 'tin', 'theen', 'tiin', 'tini', 'teeni'],
  /* 4 */ ['chaar', 'char', 'chār', 'chhar', 'chaar', 'chaari', 'chari'],
  /* 5 */ ['paanch', 'panch', 'paach', 'panc', 'paanc', 'pach', 'paanchh', 'panchh', 'pānch'],
  /* 6 */ ['chhe', 'chhah', 'chah', 'che', 'chhai', 'chhay', 'cheh', 'chheh', 'chha', 'chhaa', 'chhaah', 'chhe', 'chhau', 'chhav', 'chhaw'],
  /* 7 */ ['saat', 'sat'],
  /* 8 */ ['aath', 'aat', 'ath', 'aatth'],
  /* 9 */ ['nau', 'nao', 'nav', 'nou'],
  /* 10 */ ['das', 'dus', 'dass'],
  /* 11 */ ['gyarah', 'gyaarah', 'gyara', 'gyaara', 'igyarah', 'gyarha'],
  /* 12 */ ['barah', 'baarah'],
  /* 13 */ ['terah', 'tehra'],
  /* 14 */ ['chaudah', 'chauda', 'chodah', 'choda', 'chaudha', 'chaudaah'],
  /* 15 */ ['pandrah', 'pandra', 'pundrah', 'pandhra', 'pandara', 'pandrha'],
  /* 16 */ ['solah', 'sola', 'solha'],
  /* 17 */ ['satrah', 'satra', 'sattrah', 'sattra', 'satarah'],
  /* 18 */ ['atharah', 'athara', 'attharah', 'athaarah', 'atthara', 'athrah'],
  /* 19 */ ['unnees', 'unnis', 'unees', 'unis', 'unnish'],
  /* 20 */ ['bees', 'bis', 'biss'],
  /* 21 */ ['ikkees', 'ikkis', 'ekkis', 'ikis', 'ekkees'],
  /* 22 */ ['baees', 'bais', 'baais', 'bayees', 'baaees'],
  /* 23 */ ['teyees', 'teis', 'teyis', 'teeis', 'tais', 'teees'],
  /* 24 */ ['chaubees', 'chaubis', 'chobis', 'chaubiss', 'chobees', 'chowbis'],
  /* 25 */ ['pachchees', 'pachees', 'pachis', 'pacchis', 'pachchis', 'pachhis', 'pacchees', 'pachiss'],
  /* 26 */ ['chhabbees', 'chhabbis', 'chabbis', 'chabbees', 'chhabis'],
  /* 27 */ ['sattaees', 'sattais', 'sataees', 'sattaais', 'satais', 'sattayees'],
  /* 28 */ ['atthaees', 'atthais', 'athais', 'athaees', 'attaees', 'athaais', 'atthaais'],
  /* 29 */ ['untees', 'untis', 'unatis', 'unattees', 'unatees'],
  /* 30 */ ['tees', 'tis', 'tiss'],
  /* 31 */ ['iktees', 'iktis', 'ikattis', 'ikatees', 'ekattis'],
  /* 32 */ ['battees', 'battis', 'batis', 'batees'],
  /* 33 */ ['taintees', 'taintis', 'tetis', 'tentees', 'tentis', 'taitis'],
  /* 34 */ ['chauntees', 'chautis', 'chauntis', 'chautees', 'chontis', 'chotis'],
  /* 35 */ ['paintees', 'paintis', 'paitis', 'pentis', 'paitees', 'pentees', 'paintiss'],
  /* 36 */ ['chhattees', 'chhattis', 'chattis', 'chattees', 'chatis'],
  /* 37 */ ['saintees', 'saintis', 'sentis', 'saitis', 'sentees'],
  /* 38 */ ['adtees', 'adtis', 'artis', 'adatis', 'artees', 'arhtis'],
  /* 39 */ ['untaalees', 'untalis', 'untalees', 'unchalis', 'unatalis', 'untaalis'],
  /* 40 */ ['chaalees', 'chalis', 'chaalis', 'chalees', 'chaaliss'],
  /* 41 */ ['iktaalees', 'iktalis', 'iktalees', 'ikatalis', 'iktaalis'],
  /* 42 */ ['bayaalees', 'bayalis', 'bayalees', 'biyalis', 'bayaalis'],
  /* 43 */ ['taintaalees', 'taintalis', 'tetalis', 'taintalees', 'tentalis'],
  /* 44 */ ['chavaalees', 'chavalis', 'chawalis', 'chauvalis', 'chavalees', 'chauwalis'],
  /* 45 */ ['paintaalees', 'paintalis', 'paitalis', 'paintalees', 'pentalis', 'paintaalis'],
  /* 46 */ ['chhiyaalees', 'chhiyalis', 'chiyalis', 'chhiyalees', 'chiyaalis'],
  /* 47 */ ['saintaalees', 'saintalis', 'saintalees', 'sentalis', 'saintaalis'],
  /* 48 */ ['adtaalees', 'adtalis', 'artalis', 'adtalees', 'adtaalis'],
  /* 49 */ ['unchaas', 'unchas', 'unanchas', 'unchaash'],
  /* 50 */ ['pachaas', 'pachas', 'pachaash', 'pachash'],
  /* 51 */ ['ikyaavan', 'ikyavan', 'ikyawan', 'ekyavan', 'ikyaawan'],
  /* 52 */ ['baavan', 'bavan', 'bawan', 'baawan'],
  /* 53 */ ['tirpan', 'tirepan', 'tiripan'],
  /* 54 */ ['chauvan', 'chauwan', 'chowan', 'chauan'],
  /* 55 */ ['pachpan', 'pachapan', 'pachpann'],
  /* 56 */ ['chhappan', 'chappan', 'chhapan'],
  /* 57 */ ['sattaavan', 'sattavan', 'sattawan', 'satavan'],
  /* 58 */ ['atthaavan', 'atthavan', 'athavan', 'atthawan', 'athawan'],
  /* 59 */ ['unsath', 'unsaath', 'unasath'],
  /* 60 */ ['saath', 'sath'],
  /* 61 */ ['iksath', 'iksaath', 'ekasath'],
  /* 62 */ ['baasath', 'basath', 'baasaath'],
  /* 63 */ ['tirsath', 'tirsaath', 'tiresath'],
  /* 64 */ ['chaunsath', 'chausath', 'chausaath', 'chonsath', 'chaunsaath'],
  /* 65 */ ['painsath', 'paisath', 'pensath', 'painsaath'],
  /* 66 */ ['chhiyaasath', 'chhiyasath', 'chiyasath', 'chhiyasaath'],
  /* 67 */ ['sadsath', 'sarsath', 'sadsaath', 'sarsaath'],
  /* 68 */ ['adsath', 'arsath', 'adsaath', 'arsaath'],
  /* 69 */ ['unhattar', 'unattar', 'unahattar'],
  /* 70 */ ['sattar', 'sattur'],
  /* 71 */ ['ikhattar', 'ikattar', 'ikahattar'],
  /* 72 */ ['bahattar', 'bahtar', 'bahattur'],
  /* 73 */ ['tihattar', 'tihtar', 'tihattur'],
  /* 74 */ ['chauhattar', 'chohattar', 'chauhtar'],
  /* 75 */ ['pachhattar', 'pachattar', 'pachahattar', 'pachhatar'],
  /* 76 */ ['chhihattar', 'chihattar', 'chhihtar'],
  /* 77 */ ['satattar', 'sathattar', 'sathhattar', 'satahattar'],
  /* 78 */ ['athattar', 'athhattar', 'athahattar'],
  /* 79 */ ['unyaasi', 'unasi', 'unnasi', 'unyasi', 'unaasi'],
  /* 80 */ ['assi', 'assee'],
  /* 81 */ ['ikyaasi', 'ikyasi', 'ikkyasi', 'ekyasi'],
  /* 82 */ ['bayaasi', 'bayasi', 'biyasi'],
  /* 83 */ ['tiraasi', 'tirasi', 'tiryasi'],
  /* 84 */ ['chauraasi', 'chaurasi', 'chaurasee', 'chourasi'],
  /* 85 */ ['pachaasi', 'pachasi', 'pachchasi'],
  /* 86 */ ['chhiyaasi', 'chhiyasi', 'chiyasi'],
  /* 87 */ ['sattaasi', 'sattasi', 'satasi'],
  /* 88 */ ['atthaasi', 'atthasi', 'athasi', 'athaasi'],
  /* 89 */ ['navaasi', 'navasi', 'nawasi', 'nawaasi'],
  /* 90 */ ['nabbe', 'nabbey', 'nabe', 'nabbay'],
  /* 91 */ ['ikyaanve', 'ikyanve', 'ikyanbe', 'ikyaanbe'],
  /* 92 */ ['baanve', 'banve', 'baanbe', 'banbe'],
  /* 93 */ ['tiraanve', 'tiranve', 'tiraanbe', 'tiranbe'],
  /* 94 */ ['chauraanve', 'chauranve', 'chauraanbe', 'chouranve'],
  /* 95 */ ['pachaanve', 'pachanve', 'panchanve', 'pachaanbe', 'panchaanve'],
  /* 96 */ ['chhiyaanve', 'chhiyanve', 'chiyanve', 'chhiyaanbe'],
  /* 97 */ ['sattaanve', 'sattanve', 'sattaanbe'],
  /* 98 */ ['atthaanve', 'atthanve', 'athanve', 'atthaanbe'],
  /* 99 */ ['ninyaanve', 'ninyanve', 'ninanve', 'ninnanve', 'ninyaanbe'],
  /* 100 */ ['sau', 'hundred'],
];

/** Devanagari words for 0–100 (first = standard spelling, used for TTS). */
export const HINDI_DEVA: string[][] = [
  ['शून्य', 'जीरो', 'ज़ीरो'], ['एक'], ['दो'], ['तीन'], ['चार'], ['पाँच', 'पांच', 'पाच'],
  ['छह', 'छः', 'छे', 'छै', 'छ', 'छेह'], ['सात'], ['आठ'], ['नौ'], ['दस'],
  ['ग्यारह'], ['बारह'], ['तेरह'], ['चौदह'], ['पंद्रह', 'पन्द्रह'], ['सोलह'], ['सत्रह'], ['अठारह'], ['उन्नीस'], ['बीस'],
  ['इक्कीस'], ['बाईस'], ['तेईस'], ['चौबीस'], ['पच्चीस'], ['छब्बीस'], ['सत्ताईस'], ['अट्ठाईस'], ['उनतीस'], ['तीस'],
  ['इकतीस', 'इकत्तीस'], ['बत्तीस'], ['तैंतीस'], ['चौंतीस'], ['पैंतीस'], ['छत्तीस'], ['सैंतीस'], ['अड़तीस'], ['उनतालीस'], ['चालीस'],
  ['इकतालीस'], ['बयालीस'], ['तैंतालीस'], ['चवालीस', 'चौवालीस'], ['पैंतालीस'], ['छियालीस'], ['सैंतालीस'], ['अड़तालीस'], ['उनचास'], ['पचास'],
  ['इक्यावन'], ['बावन'], ['तिरपन'], ['चौवन'], ['पचपन'], ['छप्पन'], ['सत्तावन'], ['अट्ठावन'], ['उनसठ'], ['साठ'],
  ['इकसठ'], ['बासठ'], ['तिरसठ'], ['चौंसठ'], ['पैंसठ'], ['छियासठ'], ['सड़सठ'], ['अड़सठ'], ['उनहत्तर'], ['सत्तर'],
  ['इकहत्तर'], ['बहत्तर'], ['तिहत्तर'], ['चौहत्तर'], ['पचहत्तर'], ['छिहत्तर'], ['सतहत्तर'], ['अठहत्तर'], ['उन्यासी', 'उनासी'], ['अस्सी'],
  ['इक्यासी'], ['बयासी'], ['तिरासी'], ['चौरासी'], ['पचासी'], ['छियासी'], ['सत्तासी'], ['अट्ठासी'], ['नवासी'], ['नब्बे'],
  ['इक्यानवे'], ['बानवे'], ['तिरानवे'], ['चौरानवे'], ['पचानवे', 'पंचानवे'], ['छियानवे'], ['सत्तानवे'], ['अट्ठानवे'], ['निन्यानवे'], ['सौ'],
];

const ENGLISH_UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const ENGLISH_TENS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

const LATIN_MAP = new Map<string, number>();
const LATIN_SKELETON_MAP = new Map<string, number>();
const DEVA_MAP = new Map<string, number>();

(function build() {
  const skeletonSeen = new Map<string, number>();
  const collisions = new Set<string>();
  HINDI_LATIN.forEach((words, n) => {
    for (const w of words) {
      if (w.includes(' ')) continue;
      if (!LATIN_MAP.has(w)) LATIN_MAP.set(w, n);
      const sk = phonetic(w);
      const prev = skeletonSeen.get(sk);
      if (prev !== undefined && prev !== n) collisions.add(sk);
      skeletonSeen.set(sk, n);
    }
  });
  for (const [sk, n] of skeletonSeen) if (!collisions.has(sk)) LATIN_SKELETON_MAP.set(sk, n);
  ENGLISH_UNITS.forEach((w, n) => LATIN_MAP.set(w, n));
  for (const [w, n] of Object.entries(ENGLISH_TENS)) LATIN_MAP.set(w, n);
  LATIN_MAP.set('hundred', 100);
  HINDI_DEVA.forEach((words, n) => {
    for (const w of words) DEVA_MAP.set(normalizeDeva(w), n);
  });
})();

/** Words that look like numbers but must not be read as one ("no" = English no, not nau). */
const NOT_NUMBERS = new Set(['no', 'to', 'the', 'a', 'sath', 'saath']);

/** One token → value, or null. Handles digits, Devanagari digits, Hindi/English words. */
export function parseNumberWord(token: string): number | null {
  const t = asciiDigits(normalizeDeva(String(token ?? '').trim().toLowerCase()));
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  if (hasDevanagari(t)) {
    const v = DEVA_MAP.get(t);
    if (v !== undefined) return v;
    return parseLatinWord(devaToLatin(t));
  }
  return parseLatinWord(t);
}

function parseLatinWord(t: string): number | null {
  const v = LATIN_MAP.get(t);
  if (v !== undefined) return v;
  if (t.length < 3) return null;
  const sk = LATIN_SKELETON_MAP.get(phonetic(t));
  return sk === undefined ? null : sk;
}

/** Canonical romanised Hindi word for 0–100 (e.g. 5 → 'paanch'). */
export function hindiNumberWord(n: number): string {
  return HINDI_LATIN[n]?.[0] ?? String(n);
}

/** Canonical Devanagari word for 0–100 (e.g. 5 → 'पाँच'); used for TTS. */
export function devaNumberWord(n: number): string {
  if (Number.isInteger(n) && n >= 0 && n <= 100) return HINDI_DEVA[n][0];
  return String(n);
}

export interface NumberParse {
  value: number | null;
  ambiguous: boolean;
  confidence: number;
  reason?: 'range' | 'vague' | 'fraction' | 'multiple' | 'none' | 'zero_phrase';
}

const CONNECTORS = new Set(['-', 'ya', 'yaa', 'or', 'se', 'to', 'aur', 'ki', 'athva', 'athwa', 'या', 'से', 'और']);
const DAY_WORDS = new Set(['din', 'dino', 'dinon', 'days', 'day', 'divas', 'diwas', 'roj', 'दिन', 'दिनों', 'दिवस']);

const ZERO_PHRASES: RegExp[] = [
  /\bek (bhi|bi) (din )?(nahi|nahin|nai|na)\b/,
  /\bek din bhi (nahi|nahin|nai)\b/,
  /\bkaa?m (nahi|nahin|nai|na) (mila|milaa|mili|hua|kiya|kia)\b/,
  /\b(nahi|nahin|nai) (mila|milaa) kaa?m\b/,
  /\bkoi (bhi )?kaa?m (nahi|nahin|nai)\b/,
  /\bkuchh? (bhi )?(kaa?m )?(nahi|nahin|nai) (mila|kiya|kia|hua)\b/,
  /\b(zero|shunya|shoonya|sunya|shuny|sifar)\b/,
  /\bkhali (baitha|baithe|raha|rahe)\b/,
  /\bno work\b/,
];

const VAGUE_PHRASES: RegExp[] = [
  /\b(pura|poora|pure|poore|pura sa|sara|saara|sare|saare) (hafta|hafte|hapta|haphta|haphte|hafte bhar|week)\b/,
  /\b(hafte|hafta|haftey|hapte|haphte|haphta) (bhar|bhr)\b/,
  /\b(roz|roj|rozana|rojana|rozaana|harroz|harroj)\b/,
  /\bhar (din|roz|roj)\b/,
  /\b(sab|saare|sare) din\b/,
  /\b(kuch|kuchh|thode|thoda|kai|kayi|bahut) din\b/,
  /\b(lagbhag|lagabhag|lagbhagh|karib|kareeb|takriban|takreeban|shayad|approx|approximately|around|about)\b/,
  /\bwhole week\b|\bevery ?day\b|\bdaily\b/,
];

const FRACTIONS = /\b(dedh|derh|dhai|dhaai|adha|aadha|aadhe|adhe|half|sawa|saadhe|sadhe)\b/;

interface Cand {
  value: number;
  idx: number;
  word: string;
}

function candidates(toks: string[], mode: 'days' | 'age'): Cand[] {
  const out: Cand[] = [];
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];
    if (!hasDevanagari(tok)) {
      // "saath" is both 60 and "with" (and STT often writes 7 as "saath"): in a day count it is 7
      // only right before "din"; in an age it is 60.
      if (tok === 'saath' || tok === 'sath') {
        if (mode === 'age') out.push({ value: 60, idx: i, word: tok });
        else if (DAY_WORDS.has(toks[i + 1] ?? '')) out.push({ value: 7, idx: i, word: tok });
        continue;
      }
      if (NOT_NUMBERS.has(tok)) continue;
    }
    const v = parseNumberWord(tok);
    if (v === null) continue;
    // English compounds: "twenty five"
    if (ENGLISH_TENS[tok] !== undefined && i + 1 < toks.length) {
      const next = parseNumberWord(toks[i + 1]);
      if (next !== null && next >= 1 && next <= 9) {
        out.push({ value: v + next, idx: i, word: `${tok} ${toks[i + 1]}` });
        i++;
        continue;
      }
    }
    // Hindi hundreds: "ek sau" = 100
    if (v >= 1 && v <= 9 && (toks[i + 1] === 'sau' || toks[i + 1] === 'सौ')) {
      out.push({ value: v * 100, idx: i, word: `${tok} sau` });
      i++;
      continue;
    }
    out.push({ value: v, idx: i, word: tok });
  }
  return out;
}

function hasRange(toks: string[], cands: Cand[]): boolean {
  for (let a = 0; a < cands.length - 1; a++) {
    const x = cands[a];
    const y = cands[a + 1];
    if (x.value === y.value) continue;
    const gap = toks.slice(x.idx + 1, y.idx);
    if (gap.length === 0) return true; // "chaar paanch"
    if (gap.length <= 2 && gap.every((g) => CONNECTORS.has(g))) return true; // "teen-chaar", "3 ya 4"
  }
  return false;
}

/** Parse a day count for one week (§7.2). value may exceed 7 (the dialog rejects it with too_many_days). */
export function parseDays(text: string): NumberParse {
  const norm = normalizeText(text);
  if (!norm) return { value: null, ambiguous: false, confidence: 0, reason: 'none' };
  const latin = normalizeText(devaToLatin(norm));
  const toks = norm.split(' ');

  // "ek minute ruko" / "do second" / "wait" is not a day count.
  if (/\b(minute|minat|mint|min|second|sec|ruko|ruk|ruka|rukiye|wait|hold)\b/.test(` ${latin} `) && !/\b(din|dino|dinon|day|days)\b/.test(latin)) {
    return { value: null, ambiguous: false, confidence: 0, reason: 'none' };
  }
  const cands = candidates(toks, 'days');
  const zero = ZERO_PHRASES.some((re) => re.test(latin));
  const nonZeroCands = cands.filter((c) => !(c.value === 1 && /^(ek|एक)$/.test(c.word)) && c.value !== 0);
  if (zero) {
    if (nonZeroCands.length === 0) return { value: 0, ambiguous: false, confidence: 0.9, reason: 'zero_phrase' };
    return { value: null, ambiguous: true, confidence: 0.3, reason: 'multiple' };
  }
  if (FRACTIONS.test(latin)) return { value: null, ambiguous: true, confidence: 0.4, reason: 'fraction' };
  if (hasRange(toks, cands)) return { value: null, ambiguous: true, confidence: 0.4, reason: 'range' };
  if (VAGUE_PHRASES.some((re) => re.test(latin))) {
    // "lagbhag" with no number at all is just noise; with a number it is a guess → ambiguous.
    return { value: null, ambiguous: true, confidence: 0.4, reason: 'vague' };
  }
  if (/\bsaaton din\b|\bsaato din\b|\bsatoan din\b/.test(latin)) return { value: 7, ambiguous: false, confidence: 0.85 };
  if (cands.length === 0) return { value: null, ambiguous: false, confidence: 0, reason: 'none' };

  const distinct = (cs: Cand[]) => [...new Set(cs.map((c) => c.value))];
  if (distinct(cands).length === 1) {
    const isDigit = /^\d+$/.test(cands[0].word);
    return { value: cands[0].value, ambiguous: false, confidence: isDigit ? 0.95 : 0.9 };
  }
  // Several numbers: prefer the one attached to "din" ("ek site par paanch din").
  const attached = cands.filter((c) => DAY_WORDS.has(toks[c.idx + 1] ?? '') || DAY_WORDS.has(toks[c.idx - 1] ?? ''));
  if (attached.length && distinct(attached).length === 1) {
    return { value: attached[0].value, ambiguous: false, confidence: 0.8 };
  }
  // Drop the article "ek" ("ek hafte mein chaar") and imperative "do" ("likh do").
  const filtered = cands.filter((c) => !/^(ek|एक|do|दो)$/.test(c.word));
  if (filtered.length && distinct(filtered).length === 1) {
    return { value: filtered[0].value, ambiguous: false, confidence: 0.7 };
  }
  return { value: null, ambiguous: true, confidence: 0.3, reason: 'multiple' };
}

/** Parse a stated age in years (§7.2). Returns null if no single age is clear. */
export function parseAge(text: string): NumberParse {
  const norm = normalizeText(text);
  if (!norm) return { value: null, ambiguous: false, confidence: 0, reason: 'none' };
  const toks = norm.split(' ');
  const cands = candidates(toks, 'age').filter((c) => c.value > 0);
  if (cands.length === 0) return { value: null, ambiguous: false, confidence: 0, reason: 'none' };
  if (hasRange(toks, cands)) return { value: null, ambiguous: true, confidence: 0.4, reason: 'range' };
  const latin = normalizeText(devaToLatin(norm));
  const yearWords = new Set(['saal', 'sal', 'baras', 'baris', 'varsh', 'years', 'year', 'yrs', 'साल', 'वर्ष', 'बरस']);
  const distinct = [...new Set(cands.map((c) => c.value))];
  let value: number | null = null;
  let confidence = 0.9;
  if (distinct.length === 1) value = distinct[0];
  else {
    const attached = cands.filter((c) => yearWords.has(toks[c.idx + 1] ?? ''));
    const d2 = [...new Set(attached.map((c) => c.value))];
    if (d2.length === 1) {
      value = d2[0];
      confidence = 0.75;
    } else {
      // "meri umar ek sau" handled above; otherwise, prefer the largest non-article number.
      const filtered = cands.filter((c) => !/^(ek|एक|do|दो)$/.test(c.word));
      const d3 = [...new Set(filtered.map((c) => c.value))];
      if (d3.length === 1) {
        value = d3[0];
        confidence = 0.7;
      }
    }
  }
  if (value === null) return { value: null, ambiguous: true, confidence: 0.3, reason: 'multiple' };
  if (/\b(lagbhag|karib|kareeb|takriban|shayad|around|about)\b/.test(latin)) confidence = Math.min(confidence, 0.7);
  if (value > 120) return { value: null, ambiguous: false, confidence: 0.2, reason: 'none' };
  return { value, ambiguous: false, confidence };
}
