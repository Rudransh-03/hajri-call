/**
 * Names, sites and contractors (spec §7.4): store as spoken (Devanagari when STT gives
 * Devanagari) plus a Latin transliteration; fuzzy-match with Jaro-Winkler ≥ 0.85 on the
 * normalised phonetic form; "naam nahi pata" → contractor unknown.
 */
import type { KnownSite } from '@/contracts';
import { devaToLatin, hasDevanagari, latinText, normalizeDeva, phonetic } from './normalize';

export const MATCH_THRESHOLD = 0.85;

/** Standard Jaro-Winkler similarity (0–1). */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a.length ? 1 : 0;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aM = new Array<boolean>(a.length).fill(false);
  const bM = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(i + range + 1, b.length);
    for (let j = lo; j < hi; j++) {
      if (bM[j] || a[i] !== b[j]) continue;
      aM[i] = bM[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aM[i]) continue;
    while (!bM[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Filler words removed before matching a site/contractor name. */
const SITE_STOP = new Set([
  'wali', 'wala', 'wale', 'waali', 'waala', 'vali', 'vala', 'site', 'sait', 'saait', 'saite', 'saiet',
  'ki', 'ka', 'ke', 'par', 'pe', 'per', 'mein', 'me', 'men', 'main', 'mai', 'maine', 'hum', 'humne', 'hamne',
  'tha', 'thi', 'the', 'hai', 'hain', 'kaam', 'kam', 'kiya', 'kia', 'karta', 'karte', 'kar', 'raha', 'rahe', 'rha',
  'jagah', 'naam', 'nam', 'wahi', 'vahi', 'wohi', 'us', 'is', 'uss', 'iss', 'paas', 'pas', 'ji', 'jee', 'sahab', 'saheb',
  'thekedar', 'thekedaar', 'thekadar', 'thikedar', 'contractor', 'saath', 'sath', 'mera', 'meri', 'mere', 'unka', 'uska',
  'abhi', 'aaj', 'kal', 'hafte', 'hafta', 'haan', 'han', 'ji', 'bhai', 'babu', 'mistri', 'mistry', 'company',
]);

/** Normalised Latin form of a name: transliterated, lower-case, punctuation-free. */
export function normalizeName(s: string): string {
  return latinText(s);
}

/** Core of a site/contractor phrase: normalised, filler words removed. */
export function coreName(s: string): string {
  return normalizeName(s)
    .split(' ')
    .filter((t) => t && t !== '-' && !SITE_STOP.has(t))
    .join(' ');
}

/** Similarity of two site/contractor names (0–1) on the phonetic core form, with a substring rule. */
export function nameSimilarity(spoken: string, known: string): number {
  const a = phonetic(coreName(spoken));
  const b = phonetic(coreName(known));
  if (!a || !b) return 0;
  if (a === b) return 1;
  // "Bailey Road" vs "Bailey Road wali site" (cores equal) or "Bailey Road ke paas wali" (prefix).
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length >= 4 && (` ${longer} `.includes(` ${shorter} `) || longer.startsWith(`${shorter} `))) return 0.95;
  return jaroWinkler(a, b);
}

export interface SiteMatch {
  site: KnownSite;
  score: number;
  source: 'worker' | 'district';
}

/** Best fuzzy match against the worker's own sites first, then district sites (§7.4). */
export function matchSite(spoken: string, own: KnownSite[], district: KnownSite[] = []): SiteMatch | null {
  const best = (list: KnownSite[], source: SiteMatch['source']): SiteMatch | null => {
    let top: SiteMatch | null = null;
    for (const s of list) {
      const score = Math.max(nameSimilarity(spoken, s.siteNameLatin || ''), nameSimilarity(spoken, s.siteName || ''));
      if (score >= MATCH_THRESHOLD && (!top || score > top.score)) top = { site: s, score, source };
    }
    return top;
  };
  return best(own, 'worker') ?? best(district, 'district');
}

/** Best contractor match among known sites' contractors. */
export function matchContractor(spoken: string, known: KnownSite[]): { contractorId: string; name: string; nameLatin: string; score: number } | null {
  let top: { contractorId: string; name: string; nameLatin: string; score: number } | null = null;
  for (const s of known) {
    if (!s.contractorId) continue;
    const score = Math.max(nameSimilarity(spoken, s.contractorNameLatin ?? ''), nameSimilarity(spoken, s.contractorName ?? ''));
    if (score >= MATCH_THRESHOLD && (!top || score > top.score)) {
      top = { contractorId: s.contractorId, name: s.contractorName ?? s.contractorNameLatin ?? '', nameLatin: s.contractorNameLatin ?? latinName(s.contractorName ?? ''), score };
    }
  }
  return top;
}

const LEAD_FILLERS = new Set([
  'mera', 'meri', 'mere', 'naam', 'nam', 'main', 'mai', 'maine', 'hum', 'humne', 'haan', 'han', 'ji', 'jee', 'ok', 'accha', 'achha',
  'pita', 'pitaji', 'papa', 'father', 'bapu', 'babuji', 'ka', 'ki', 'ke', 'unka', 'uska', 'thekedar', 'thekedaar', 'contractor',
  'site', 'jagah', 'is', 'us', 'woh', 'wo', 'vo', 'abhi', 'gaon', 'gaanv', 'gav', 'gram', 'village', 'hamara', 'hamare', 'humara',
  'naam', 'name', 'my', 'is', 'mere', 'father', 'sahab', 'shri', 'shree',
]);
const TRAIL_FILLERS = new Set([
  'hai', 'hain', 'hu', 'hoon', 'hun', 'tha', 'thi', 'the', 'ji', 'jee', 'sahab', 'saheb', 'kaam', 'kam', 'kiya', 'kia', 'par', 'pe',
  'mein', 'me', 'karta', 'karte', 'kar', 'raha', 'rahe', 'ka', 'ki', 'ke', 'naam', 'thekedar', 'thekedaar', 'hai ji', 'bolte', 'kehte',
]);

/**
 * Strip leading/trailing filler words from an answer, keeping the name as spoken
 * ("mera naam Ramesh Kumar hai" → "Ramesh Kumar"; "Bailey Road wali site par" → "Bailey Road wali site").
 * Works token-wise on Devanagari too (fillers matched on their transliteration).
 */
export function cleanSpoken(text: string, extraLead: string[] = [], extraTrail: string[] = []): string {
  const raw = normalizeDeva(String(text ?? ''))
    .replace(/[।|.,!?;:"“”()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '';
  const toks = raw.split(' ');
  const lat = (t: string) => latinText(t);
  const lead = new Set([...LEAD_FILLERS, ...extraLead]);
  const trail = new Set([...TRAIL_FILLERS, ...extraTrail]);
  let a = 0;
  let b = toks.length;
  while (a < b && lead.has(lat(toks[a]))) a++;
  while (b > a && trail.has(lat(toks[b - 1]))) b--;
  const kept = toks.slice(a, b).join(' ');
  return kept;
}

/** Title-cased Latin form ("ramesh kumar" → "Ramesh Kumar"); Devanagari is transliterated first. */
export function latinName(s: string): string {
  const base = hasDevanagari(s) ? devaToLatin(normalizeDeva(s)) : s;
  return base
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => (/^[A-Z]{2,5}$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())) // keep acronyms: DLF, NH, MG
    .join(' ');
}

/** Spoken form for display: Latin title case, Devanagari kept as is. */
export function displayName(s: string): string {
  return hasDevanagari(s) ? s.trim() : latinName(s);
}

/** A person's name from an answer such as "mera naam Ramesh Kumar hai". */
/** Words that are never a name/site on their own: fillers, interjections, yes/no, "say again". */
const NON_ANSWER = new Set([
  'hmm', 'hm', 'hmmm', 'mm', 'uh', 'um', 'umm', 'aa', 'aaa', 'aaaa', 'arre', 'are', 'arey', 'areh', 'oye', 'haan', 'han', 'ha', 'haa', 'ji', 'jee',
  'nahi', 'nahin', 'na', 'nai', 'ok', 'okay', 'theek', 'thik', 'hai', 'tha', 'hello', 'helo', 'halo', 'hallo', 'haloo', 'kya', 'kyaa', 'kaun',
  'kaunsa', 'kaunsi', 'phir', 'fir', 'se', 'dobara', 'boliye', 'bolo', 'batao', 'bataiye', 'samajh', 'samjha', 'samjhe', 'aaya', 'aya', 'sorry',
  'matlab', 'yaar', 'yar', 'bhai', 'bhaiya', 'sir', 'madam', 'abhi', 'ruko', 'ruk', 'wait', 'ek', 'minute', 'second', 'accha', 'achha', 'acha',
  'sun', 'suno', 'suniye', 'awaz', 'awaaz', 'aawaz', 'aa', 'rahi', 'raha', 'kuch', 'pata', 'malum', 'maloom', 'yaad', 'nahi', 'bas', 'aur',
  'wahi', 'vahi', 'yahi', 'ye', 'yeh', 'wo', 'woh', 'is', 'us', 'kar', 'karo', 'do', 'de', 'mujhe', 'humko', 'aap', 'tum', 'main', 'mai',
  'sab', 'kuchh', 'sabkuch', 'sabkuchh', 'sabhi', 'blah', 'bla', 'test', 'testing', 'mic', 'check', 'bola', 'boli', 'bole', 'bolna', 'kaha', 'kahaa', 'suna', 'suno', 'sunai', 'diya', 'aapne', 'apne', 'tumne', 'maine', 'humne', 'ne', 'ji', 'jee',
]);
/** Trade words alone ("chunai", "plaster") describe the work: never a name, site or village. */
const TRADE_ONLY = new Set(['chunai', 'chunaai', 'chinai', 'slab', 'dhalai', 'lenter', 'plaster', 'palstar', 'painting', 'paint', 'putty', 'tiles', 'tile', 'sariya', 'saria', 'mitti', 'khudai', 'marammat', 'beldari', 'mazdoori', 'majdoori', 'kaam', 'kam', 'ka', 'ki', 'ke', 'tha', 'thi']);

const KEYBOARD_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

function isNoiseToken(t: string): boolean {
  if (!t) return true;
  if (NON_ANSWER.has(t)) return true;
  if (/^\d+$/.test(t)) return true;
  if (/^(h+m+|m+|u+h*|a+h*|e+h*|o+h*)$/.test(t)) return true; // hmm, mmm, uhh, aah
  if (t.length >= 3 && /^[a-z]+$/.test(t) && KEYBOARD_ROWS.some((r) => r.includes(t))) return true; // asdf, qwer
  return false;
}

/**
 * True when an answer carries no name at all: "pata nahi", "hmm", "kya bola", "asdf", "theek hai".
 * Such answers must be re-asked, never saved as a name or site.
 */
export function isNonAnswer(text: string): boolean {
  if (isDontKnow(text)) return true;
  const toks = latinText(String(text ?? '')).split(/[^a-z0-9]+/).filter(Boolean);
  return toks.length === 0 || toks.every(isNoiseToken) || toks.every((t) => isNoiseToken(t) || TRADE_ONLY.has(t));
}

export function extractPersonName(text: string): string | null {
  if (isNonAnswer(text) || hasNoNameWord(text)) return null;
  const n = cleanSpoken(text);
  if (!n || !/[\p{L}]/u.test(n)) return null;
  return displayName(n);
}

/** A site name from an answer such as "Bailey Road wali site par kaam kiya". */
export function extractSiteName(text: string): string | null {
  if (isNonAnswer(text)) return null;
  const n = cleanSpoken(text, ['kaunsi', 'wahi', 'vahi'], ['tha', 'thi']);
  if (!n || !/[\p{L}\p{N}]/u.test(n)) return null;
  return displayName(n);
}

/** A contractor name from "Sharma ji", "thekedar ka naam Yadav hai". */
export function extractContractorName(text: string): string | null {
  if (isNonAnswer(text) || hasNoNameWord(text) || isNoneAnswer(text)) return null;
  const n = cleanSpoken(text, ['munshi', 'supervisor', 'supervaizar'], ['munshi', 'supervisor']);
  if (!n || !/[\p{L}]/u.test(n)) return null;
  return displayName(n);
}

/** Work / trade words: never a person's or contractor's name on their own ("chunai" is not "Chunai thekedar"). */
const WORK_WORDS = new Set([
  'chunai', 'chunaai', 'chinai', 'slab', 'dhalai', 'lenter', 'plaster', 'palstar', 'painting', 'paint', 'putty', 'tiles', 'tile', 'sariya', 'saria',
  'mitti', 'khudai', 'marammat', 'beldari', 'helper', 'mazdoori', 'majdoori', 'kaam', 'kam', 'site', 'din', 'building', 'sadak', 'construction',
  'thekedar', 'thekedaar', 'contractor', 'munshi', 'supervisor', 'ka', 'ki', 'ke', 'tha', 'thi', 'the', 'kiya', 'karta', 'karte', 'chala', 'chal', 'raha',
]);

/** True when every word is filler or a trade word: no name in it. */
function hasNoNameWord(text: string): boolean {
  const toks = latinText(String(text ?? '')).split(/[^a-z0-9]+/).filter(Boolean);
  return toks.length === 0 || toks.every((t) => isNoiseToken(t) || WORK_WORDS.has(t));
}

/** "nahi", "koi nahi", "nahi hai", "koi thekedar nahi tha", "no": there is nobody he can name. */
export function isNoneAnswer(text: string): boolean {
  const t = ` ${latinText(String(text ?? ''))} `.replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ');
  return (
    /^ (nahi|nahin|nai|nhi|na|naa|no|nope|ji nahi|ji nahin|nahi ji|nahin ji|koi nahi|koi nahin|koi nai|nahi hai|nahin hai|nahi tha|nahin tha|koi nahi hai|koi nahin hai|koi nahi tha|koi nahin tha) $/.test(t) ||
    /\bkoi (thekedar|thekedaar|contractor|munshi|supervisor) (nahi|nahin|nai)\b/.test(t) ||
    /\b(thekedar|thekedaar|contractor|munshi|supervisor) (nahi|nahin|nai) (hai|tha|the)\b/.test(t)
  );
}

/** "naam nahi pata", "pata nahi", "yaad nahi", "पता नहीं" → true (§7.4, E12). */
export function isDontKnow(text: string): boolean {
  const t = ` ${latinText(text)} `;
  return (
    /\b(pata|pta|maloom|malum|maalum|maaloom|yaad|yad|gyan|gyaan)\s+(nahi|nahin|nai|na|nhi)\b/.test(t) ||
    /\b(nahi|nahin|nai|nhi)\s+(pata|pta|maloom|malum|maalum|yaad|jaanta|janta|jante|jaante|janti)\b/.test(t) ||
    /\b(dont|do not|don t) know\b|\bnot sure\b|\bno idea\b|\bunknown\b/.test(t) ||
    /\bkoi (naam )?nahi\b/.test(t) ||
    /\bkya pata\b|\bpata nahin?\b|\bnahi maloom\b/.test(t)
  );
}
