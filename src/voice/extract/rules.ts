/**
 * Rule-based extractor (spec §7.2–§7.5): always available, no network. The LLM extractor
 * (llm.ts) falls back to this on any failure.
 */
import type { Extraction } from '@/contracts';
import { detectIntent } from '../parse/intents';
import { extractContractorName, extractPersonName, extractSiteName, isDontKnow } from '../parse/names';
import { latinText } from '../parse/normalize';
import { parseAge, parseDays } from '../parse/numbers';
import { parseSlot, parseState, parseVillage } from '../parse/place';
import { parseWorkType } from '../parse/worktype';
import { parseYesNo } from '../parse/yesno';
import { fieldForStep } from '../steps';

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
      return { ...base, value: p.value, ambiguous: false, confidence: p.confidence };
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
      if (isDontKnow(text)) return { ...base, value: null, ambiguous: false, confidence: 0.85 };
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
    default:
      return { ...base, value: String(text ?? '').trim() || null, ambiguous: false, confidence: 0.5 };
  }
}
