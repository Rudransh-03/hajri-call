/**
 * Text normalisation shared by every parser (spec §7.4): lower-casing, Devanagari clean-up,
 * Devanagari digits → ASCII, a simple rule-based Devanagari → Latin transliteration, and a
 * phonetic "skeleton" used for fuzzy matching of romanised Hindi spellings.
 */

const DEVA_DIGITS = '०१२३४५६७८९';

const CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n',
  च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm',
  य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h', ळ: 'l',
};
/** Consonant + nukta (़) */
const NUKTA_CONSONANTS: Record<string, string> = { क: 'q', ख: 'kh', ग: 'g', ज: 'z', ड: 'r', ढ: 'rh', फ: 'f', य: 'y' };
const VOWELS: Record<string, string> = {
  अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऍ: 'e', ऑ: 'o',
};
const MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o',
};
const VIRAMA = '्';
const NUKTA = '़';
const ANUSVARA = 'ं';
const CHANDRABINDU = 'ँ';
const VISARGA = 'ः';

const DEVA_RE = /[ऀ-ॿ]/;

export function hasDevanagari(s: string): boolean {
  return DEVA_RE.test(s);
}

/** Devanagari spelling clean-up: chandrabindu → anusvara, drop nukta, NFC. */
export function normalizeDeva(s: string): string {
  return s
    .normalize('NFD')
    .replace(/़/g, '')
    .replace(/ँ/g, 'ं')
    .normalize('NFC');
}

/** Replace Devanagari digits (५) with ASCII digits (5). */
export function asciiDigits(s: string): string {
  return s.replace(/[०-९]/g, (d) => String(DEVA_DIGITS.indexOf(d)));
}

/**
 * Basic normalisation: NFC, lower-case, Devanagari digits → ASCII, strip punctuation (keeping
 * '-' between tokens as its own token so ranges like "4-5" are visible), collapse spaces.
 */
export function normalizeText(s: string): string {
  return asciiDigits(normalizeDeva(String(s ?? '')))
    .toLowerCase()
    .replace(/[।॥]/g, ' ') // danda
    .replace(/[’'`]/g, '')
    .replace(/\s*[-–—]\s*/g, ' - ')
    .replace(/[^\p{L}\p{M}\p{N}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tokens of the normalised text. */
export function tokens(s: string): string[] {
  const n = normalizeText(s);
  return n ? n.split(' ') : [];
}

/** Rule-based Devanagari → Latin transliteration of one string (Latin passes through). */
export function devaToLatin(input: string): string {
  const s = String(input ?? '').normalize('NFD');
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (CONSONANTS[ch] !== undefined) {
      let base = CONSONANTS[ch];
      let j = i + 1;
      if (s[j] === NUKTA) {
        base = NUKTA_CONSONANTS[ch] ?? base;
        j++;
      }
      out += base;
      const next = s[j];
      if (next === VIRAMA) {
        i = j;
        continue;
      }
      if (next !== undefined && MATRAS[next] !== undefined) {
        out += MATRAS[next];
        i = j;
        continue;
      }
      // Inherent 'a': dropped at the end of a word (schwa deletion), kept elsewhere.
      const atWordEnd = next === undefined || !DEVA_RE.test(next) || next === '।' || next === '॥';
      // …except after a conjunct ending in र/ल/य/व: राजेंद्र → Rajendra, मिश्र → Mishra, शुक्ल → Shukla, सत्य → Satya.
      const keepFinal = atWordEnd && s[i - 1] === VIRAMA && 'रलयव'.includes(ch);
      if (!atWordEnd || keepFinal) out += 'a';
      i = j - 1;
      continue;
    }
    if (ch === NUKTA || ch === VIRAMA) continue;
    if (VOWELS[ch] !== undefined) {
      out += VOWELS[ch];
      continue;
    }
    if (MATRAS[ch] !== undefined) {
      out += MATRAS[ch];
      continue;
    }
    if (ch === ANUSVARA || ch === CHANDRABINDU) {
      out += 'n';
      continue;
    }
    if (ch === VISARGA) {
      out += 'h';
      continue;
    }
    if (ch === '।' || ch === '॥') {
      out += ' ';
      continue;
    }
    const d = DEVA_DIGITS.indexOf(ch);
    if (d >= 0) {
      out += String(d);
      continue;
    }
    out += ch;
  }
  return out.normalize('NFC');
}

/** Normalised text with every Devanagari word transliterated to Latin. */
export function latinText(s: string): string {
  // Keep the nukta here: devaToLatin turns फ़ → f, ज़ → z (normalizeDeva would drop it).
  const pre = String(s ?? '').normalize('NFD').replace(/\u0901/g, '\u0902').normalize('NFC');
  return normalizeText(devaToLatin(pre));
}

/** Latin tokens (Devanagari transliterated). */
export function latinTokens(s: string): string[] {
  const n = latinText(s);
  return n ? n.split(' ') : [];
}

/**
 * Phonetic skeleton for fuzzy matching of romanised Hindi: collapses spelling variants such as
 * "Bailey"/"Beli", "Sharma"/"Sharmaa", "Chaurasia"/"Chourasiya". Input should be Latin.
 */
export function phonetic(s: string): string {
  let t = String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ');
  t = t
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/ck/g, 'k')
    .replace(/c(?!h)/g, 'k')
    .replace(/chh/g, 'ch')
    .replace(/([kgjtdbr])h/g, '$1')
    .replace(/(ai|ay|ey|ei)/g, 'e')
    .replace(/(au|aw|ou|oa)/g, 'o')
    .replace(/ee|ii/g, 'i')
    .replace(/oo|uu/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/y\b/g, 'i')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return t;
}
