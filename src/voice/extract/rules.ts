/**
 * Rule-based extractor (spec §7.2–§7.5): always available, no network. The LLM extractor
 * (llm.ts) falls back to this on any failure.
 */
import type { Extraction } from '@/contracts';
import { detectIntent } from '../parse/intents';
import { extractContractorName, extractPersonName, extractSiteName, isDontKnow, isNoneAnswer } from '../parse/names';
import { latinText } from '../parse/normalize';
import { parseAge, parseDays } from '../parse/numbers';
import { parseSlot, parseState, parseVillage } from '../parse/place';
import { parseWorkType } from '../parse/worktype';
import { parseYesNo } from '../parse/yesno';
import { fieldForStep } from '../steps';
import { parseSpokenPhone } from '../phone-number';

export type WhichWrong = 'days' | 'site' | 'contractor' | 'work_type';

/** "din" / "site" / "thekedar" / "kaam" → field to re-ask (E24). */
export function parseWhichWrong(text: string): WhichWrong | null {
  const t = ` ${latinText(text)} `;
  const hits: WhichWrong[] = [];
  if (/\b(din|dino|dinon|days?|ginti|number|1)\b/.test(t)) hits.push('days');
  if (/\b(site|sait|saait|jagah|jaga|place|location|2)\b/.test(t)) hits.push('site');
  if (/\b(thekedar|thekedaar|thekadar|thikedar|contractor|munshi|malik|3)\b/.test(t)) hits.push('contractor');
  if (/\b(kaam|kam|work|chunai|slab|plaster|painting|tiles|sariya|mitti|4)\b/.test(t) && !/\bkaam kiya\b/.test(t)) hits.push('work_type');
  return hits.length === 1 ? hits[0] : hits.length > 1 ? hits[0] : null;
}

/** Yes/no questions whose "haan" saves data or gives consent: a filler like "hmm" is not enough. */
export const SAVE_CONFIRM_STEPS = new Set(['readback', 'onboard_readback', 'eligible_confirm', 'consent', 'confirm_delete_1', 'confirm_delete_2', 'contractor_batch']);

const CONSTRUCTION_WORDS =
  /\b(building|bilding|biulding|imarat|imaarat|makaan|makan|makkan|ghar\s+ban|flat|apartment|mall|sadak|sarak|road|rasta|raasta|pul|pull|bridge|naali|nali|chhat|deewar|diwar|plaster|chunai|slab|dhalai|lenter|construction|nirmaan|nirman|niraman|site|marammat|maramat|marammaat|repair|repairing|pipeline|pip\w*|paip\w*|nahar|nahr|canal|kuan|kuaan|kuwan|kua|kuaa|well|dam|baandh|railway|rail|relve|patri|tower|taawar|khamba|khambha|bijli\s+ka\s+khamba|cable|todna|todai|todaai|tod\s+fod|demolition|painting|paint|putai|tiles|tile|sariya|saria|mitti|khudai|khodai|khodna|khudna|beldari|safai\s+site|site\s+par\s+safai)\b/;
const NOT_CONSTRUCTION_WORDS =
  /\b(dukaan|dukan|shop|loading|unloading|godown|gowdown|factory|fectory|faiktri|kheti|khet|kisani|hotel|dhaba|restaurant|bartan|jhadu|rickshaw|riksha|thela|gaadi\s+chala|driver|security|guard|chowkidar|ghar\s+ka\s+kaam|gharelu|household|dukandari)\b/;

/**
 * Answers that are yes/no in context even without "haan"/"nahi":
 *  - confirm_site ("wahi pichhle hafte wali?") → "wahi" = yes;
 *  - week_more_sites → "bas yahi", "sirf ek" = no;
 *  - week_is_construction → naming the work ("sadak ka kaam") answers it.
 */
function contextualYesNo(questionKey: string, text: string): boolean | null {
  const t = ` ${latinText(text)} `;
  if (questionKey === 'confirm_site' && /\b(wahi|vahi|wohi|vohi|wahin|same)\b/.test(t)) return true;
  if (questionKey === 'week_more_sites' && /\b(bas|sirf|keval|kewal|yahi|isi|ek\s+hi|ekhi|only)\b/.test(t)) return false;
  if (questionKey === 'week_is_construction') {
    const c = CONSTRUCTION_WORDS.test(t);
    const n = NOT_CONSTRUCTION_WORDS.test(t);
    if (c !== n) return c;
  }
  return null;
}

export function extractRules(questionKey: string, text: string): Extraction {
  const field = fieldForStep(questionKey);
  const intent = detectIntent(text) ?? undefined;
  const base = { field, via: 'rules' as const, intent };
  switch (field) {
    case 'days': {
      const p = parseDays(text);
      return { ...base, value: p.value, ambiguous: p.ambiguous, confidence: p.confidence };
    }
    case 'age': {
      const p = parseAge(text);
      return { ...base, value: p.value, ambiguous: p.ambiguous, confidence: p.confidence };
    }
    case 'yesno': {
      const p = parseYesNo(text);
      let value = p.value;
      // A bare "hmm" is not an answer (he may be thinking): ask again. "ji" alone is a polite yes.
      // At steps that save or give consent this matters most (SAVE_CONFIRM_STEPS); we apply it everywhere.
      if (p.weak && !/\b(ji|jee)\b/.test(latinText(text))) value = null;
      if (value === null) value = contextualYesNo(questionKey, text);
      return { ...base, value, ambiguous: false, confidence: value === p.value ? p.confidence : 0.75 };
    }
    case 'work_type': {
      const p = parseWorkType(text);
      return { ...base, value: p.value, ambiguous: p.ambiguous, confidence: p.confidence };
    }
    case 'which_wrong': {
      const v = parseWhichWrong(text);
      return { ...base, value: v, ambiguous: false, confidence: v ? 0.85 : 0 };
    }
    case 'site': {
      const v = extractSiteName(text);
      return { ...base, value: v, ambiguous: false, confidence: v ? 0.7 : 0 };
    }
    case 'contractor': {
      // "pata nahi", but also a plain "nahi" / "koi nahi" / "nahi hai" (no contractor or munshi he can name).
      if (isDontKnow(text) || isNoneAnswer(text)) return { ...base, value: null, ambiguous: false, confidence: 0.85 };
      const v = extractContractorName(text);
      return { ...base, value: v, ambiguous: false, confidence: v ? 0.7 : 0 };
    }
    case 'name': {
      const v = extractPersonName(text);
      return { ...base, value: v, ambiguous: false, confidence: v ? 0.7 : 0 };
    }
    case 'village': {
      const v = parseVillage(text);
      return { ...base, value: v.village ? v : null, ambiguous: false, confidence: v.village ? 0.7 : 0 };
    }
    case 'state': {
      const v = parseState(text);
      return { ...base, value: v, ambiguous: false, confidence: v ? 0.85 : 0 };
    }
    case 'slot': {
      const v = parseSlot(text);
      return { ...base, value: v, ambiguous: false, confidence: v.defaulted ? 0.4 : 0.8 };
    }
    case 'phone': {
      // A 10-digit Indian mobile (digits, words, Devanagari, "double nau"); "nahi / pata nahi" → null.
      const v = parseSpokenPhone(text);
      return { ...base, value: v, ambiguous: false, confidence: v ? 0.9 : isDontKnow(text) ? 0.85 : 0 };
    }
    default:
      return { ...base, value: String(text ?? '').trim() || null, ambiguous: false, confidence: 0.5 };
  }
}
