/**
 * Extractor chain (spec §7.6, §12.4): Gemini (only when GEMINI_API_KEY is set) → rules.
 * Never throws. `via` on the result says which path produced the value.
 */
import type { ExtractApi, Extraction } from '@/contracts';
import { log } from '@/lib/logger';
import { extractWithGemini } from './llm';
import { extractRules } from './rules';

async function extract(questionKey: string, text: string): Promise<Extraction> {
  const rules = extractRules(questionKey, text);
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || !String(text ?? '').trim()) return rules;
  const t0 = Date.now();
  try {
    const llm = await extractWithGemini(questionKey, text, { apiKey, model: process.env.GEMINI_MODEL?.trim() || undefined });
    // Safety net for "never guess": if the rules see a range / vague day count, keep it ambiguous.
    if (rules.field === 'days' && rules.ambiguous && !llm.ambiguous) {
      return { ...llm, value: null, ambiguous: true, confidence: Math.min(llm.confidence, rules.confidence) };
    }
    // Strong rule-detected intents (stop/delete) are never dropped by the LLM.
    if (!llm.intent && rules.intent && (rules.intent === 'delete_data' || rules.intent === 'stop_calls')) {
      return { ...llm, intent: rules.intent };
    }
    log.info('extract.llm', { q: questionKey, ms: Date.now() - t0, via: llm.via });
    return llm;
  } catch (err) {
    log.warn('extract.llm_fallback', { q: questionKey, ms: Date.now() - t0, error: err instanceof Error ? err.message : String(err) });
    return rules;
  }
}

export const extractor = { extract } satisfies ExtractApi;
export { extractRules };
