/**
 * LLM extractor (spec §7.6): Gemini REST `generateContent` through global fetch (no SDK).
 * Temperature 0, JSON only, zod-validated, 4 s timeout. Any failure throws, and the caller
 * (extract/index.ts) uses the rule parser for that turn. Sarvam's LLM is a TODO (docs/decisions/B.md).
 */
import { z } from 'zod';
import { WORK_TYPES, type Extraction, type Intent } from '@/contracts';
import { fieldForStep, type Field } from '../steps';

export const GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash';
export const LLM_TIMEOUT_MS = 4000;

const INTENTS = ['faq_labour_card', 'human_help', 'stop_calls', 'delete_data', 'someone_else', 'off_topic', 'abuse'] as const;

export const SYSTEM_PROMPT = `You extract ONE structured answer from a phone call with an Indian construction worker.
The worker speaks Hindi, Hinglish or Bhojpuri-flavoured Hindi; the transcript may be in Devanagari or Latin script and may contain speech-recognition errors.
You get the question the worker was answering ("question_key"), the field to extract ("expected_field") and the transcript.

Reply with ONLY a JSON object, no prose:
{"field": <expected_field>, "value": <value or null>, "ambiguous": <true|false>, "confidence": <0..1>, "intent": <intent or null>}

Value types by field:
- "days": integer 0-7 days worked this week (a larger integer if the worker clearly said more than 7). "kaam nahi mila" / "ek bhi nahi" = 0.
- "age": integer years.
- "yesno": true for haan/ji/sahi/theek, false for na/nahi/galat.
- "work_type": one of ${WORK_TYPES.join(', ')} (dhalai/lenter=slab, eent/brick=chunai, putty/rang=painting, marble/pathar=tiles, rod/steel=sariya, khudai=mitti, anything else=other).
- "which_wrong": one of days, site, contractor, work_type.
- "site": the site or place name exactly as spoken, without filler words ("Bailey Road wali site par kaam kiya" -> "Bailey Road wali site").
- "contractor": the contractor's name as spoken without "ji"/"thekedar"; null if the worker does not know it.
- "name": the person's name as spoken.
- "village": {"village": string, "district": string|null}.
- "state": 2-letter Indian state code (BR, UP, DL, HR, PB, OD, JH, ...).
- "slot": {"day": 0-6 with 0=Sunday, "time": "HH:MM" 24h, "defaulted": false}.

Rules:
- NEVER guess. If you are unsure, set "ambiguous": true and "value": null.
- Ranges or vague amounts ("teen-chaar", "4-5", "chaar paanch", "pura hafta", "hafte bhar", "roz", "lagbhag") are ambiguous: value null, ambiguous true.
- "intent" is null for a normal answer. Otherwise one of: ${INTENTS.join(', ')}.
  faq_labour_card = asks what a labour card is / its benefits; human_help = wants a human/helpline; stop_calls = "band karo", "call mat karo";
  delete_data = "mera data hatao"; someone_else = the speaker is not the worker or the worker is unavailable; off_topic = unrelated talk; abuse = insults.
- confidence is your probability that value is exactly right.`;

const Slot = z.object({ day: z.number().int().min(0).max(6), time: z.string().regex(/^\d{2}:\d{2}$/), defaulted: z.boolean().optional().default(false) });
const Village = z.object({ village: z.string().min(1), district: z.string().nullable().optional().default(null) });

const LlmOut = z.object({
  field: z.string(),
  value: z.unknown(),
  ambiguous: z.boolean(),
  confidence: z.number().min(0).max(1),
  intent: z.enum(INTENTS).nullable().optional(),
});

/** Validate the value's type for the expected field; returns the clean value or throws. */
export function validateValue(field: Field, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (field) {
    case 'days':
      return z.number().int().min(0).max(31).parse(value);
    case 'age':
      return z.number().int().min(1).max(120).parse(value);
    case 'yesno':
      return z.boolean().parse(value);
    case 'work_type':
      return z.enum(WORK_TYPES).parse(value);
    case 'which_wrong':
      return z.enum(['days', 'site', 'contractor', 'work_type']).parse(value);
    case 'state':
      return z.string().regex(/^[A-Z]{2}$/).parse(value);
    case 'slot':
      return Slot.parse(value);
    case 'village':
      return Village.parse(value);
    case 'site':
    case 'contractor':
    case 'name':
      return z.string().trim().min(1).max(120).parse(value);
    default:
      return value;
  }
}

export interface LlmOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Call Gemini once. Throws on timeout, HTTP error, non-JSON or schema mismatch. */
export async function extractWithGemini(questionKey: string, text: string, opts: LlmOptions): Promise<Extraction> {
  const field = fieldForStep(questionKey);
  const model = opts.model || GEMINI_DEFAULT_MODEL;
  const doFetch = opts.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? LLM_TIMEOUT_MS);
  try {
    const generationConfig: Record<string, unknown> = { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: 256 };
    if (/flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    const res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify({ question_key: questionKey, expected_field: field, transcript: text }) }] }],
        generationConfig,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`gemini_http_${res.status}`);
    const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const raw = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    const json = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
    const out = LlmOut.parse(json);
    const value = out.ambiguous ? null : validateValue(field, out.value);
    return {
      field,
      value,
      ambiguous: out.ambiguous,
      confidence: out.confidence,
      via: 'llm:gemini',
      intent: (out.intent ?? undefined) as Intent | undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}
