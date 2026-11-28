/**
 * §4.7 contractor batch call (flow 'contractor'). PURE, like dialog.ts.
 *
 *  - Names only, read in batches of 10. Days and anything workers said are never mentioned.
 *  - Exception-based: "haan" confirms the batch; a spoken name disputes that worker and confirms the rest.
 *  - Silence, "pata nahi" or a refusal changes nothing.
 *  - Anger or abuse (E32): apologise, mark do-not-call, end.
 *  - One `contractorAnswer` effect per answered batch, so answers already given survive a dropped call.
 */
import type { Choice, ContractorBatch, DialogContext, Effect, PromptOut, SessionState, StepResult, TurnInput } from '@/contracts';
import { detectIntent } from './parse/intents';
import { detectQuestionBack } from './parse/questions';
import { jaroWinkler } from './parse/names';
import { latinTokens, phonetic } from './parse/normalize';
import { parseYesNo } from './parse/yesno';
import { prompt as P } from './prompts.hi';

export const BATCH_SIZE = 10;

interface CDraft {
  batch: number;
}

const STOP = new Set([
  'haan', 'han', 'ha', 'ji', 'sahi', 'sab', 'sabhi', 'galat', 'galt', 'hai', 'hain', 'naam', 'nam', 'ka', 'ki', 'ke', 'nahi', 'nahin', 'na',
  'tha', 'thi', 'the', 'aur', 'wala', 'wale', 'bas', 'sirf', 'baaki', 'baki', 'theek', 'thik', 'kaam', 'kam', 'kiya', 'par', 'site', 'woh',
  'wo', 'ye', 'yeh', 'is', 'us', 'hafte', 'aaya', 'aya', 'nhi', 'mera', 'mere', 'bhi', 'koi', 'log', 'baat', 'ok', 'accha', 'achha', 'bilkul',
]);
const ANGRY = /\b(pareshan|pareshaan|tang|dimag|dimaag|gussa|faltu|bakwas|bakwaas|mat\s+karo|mat\s+karna|band\s+karo|kaun\s+ho|kyun\s+call|kyu\s+call|police)\b/;
const ALL_WRONG = /\b(sab|sabhi|saare|sare)\s+(galat|jhooth|jhoot|jhuth)\b|\b(koi|kisi)\s+(bhi\s+)?(nahi|nahin)\s+(tha|the|aaya|aaye|aya)\b|\bkoi\s+nahi\b/;
/** A question back ("kaun Ramesh? kitne din?") is not a dispute: explain and ask again (no names are disputed). */
const QUESTION = /\b(kaun|kaunsa|kaunsi|kitne|kitna|kitni|kab|kaise|kyun|kyon|kahan|kaha|matlab)\b/;
const NEGATIVE = /\b(nahi|nahin|nai|nhi|galat|jhooth|jhoot|jhuth|jaanta\s+nahi|janta\s+nahi|pehchanta)\b/;
const REFUSE = /\b(pata|maloom|malum|yaad)\s+(nahi|nahin)\b|\bnahi\s+(bataunga|batayenge|bata\s+sakta)\b|\bbaad\s+mein\b/;

function batchOf(b: ContractorBatch, i: number): { id: string; name: string }[] {
  return b.workers.slice(i * BATCH_SIZE, (i + 1) * BATCH_SIZE);
}

function batchCount(b: ContractorBatch): number {
  return Math.ceil(b.workers.length / BATCH_SIZE);
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} aur ${names[names.length - 1]}`;
}

function batchPrompt(s: SessionState, ctx: DialogContext): PromptOut {
  const b = ctx.contractorBatch!;
  const i = (s.draft as unknown as CDraft).batch ?? 0;
  const names = joinNames(batchOf(b, i).map((w) => w.name));
  const vars = { contractor: b.contractorName, site: b.siteNameLatin || b.siteName, names };
  if (i > 0) return P('contractor_batch.next', vars);
  return P(b.weekStart === ctx.allowedWeeks[0] ? 'contractor_batch' : 'contractor_batch.prev', vars, { site: b.siteName || vars.site, names: names.replace(/ aur /g, ' और ') });
}

function choices(s: SessionState, ctx: DialogContext): Choice[] {
  const b = ctx.contractorBatch;
  if (!b) return [];
  const names = batchOf(b, (s.draft as unknown as CDraft).batch ?? 0).map((w) => ({ value: `${w.name} galat`, label: `${w.name} galat / wrong` }));
  return s.step === 'contractor_batch' ? [{ value: 'haan', label: 'हाँ, सब सही / All correct' }, ...names] : names;
}

function out(s: SessionState, ctx: DialogContext, say: PromptOut[], effects: Effect[] = [], question?: PromptOut[]): StepResult {
  if (s.done) return { prompts: say, sessionState: s, effects, expects: 'none', choices: [] };
  const q = question ?? (s.step === 'contractor_which' ? [P('contractor_which')] : [batchPrompt(s, ctx)]);
  return { prompts: [...say, ...q], sessionState: s, effects, expects: s.step === 'contractor_which' ? 'text' : 'yesno', choices: choices(s, ctx) };
}

/** Workers in this batch whose name was spoken (best token match; first names count). */
export function matchBatchNames(text: string, workers: { id: string; name: string }[]): string[] {
  const spoken = latinTokens(text).filter((t) => t.length >= 3 && !STOP.has(t)).map(phonetic);
  if (!spoken.length) return [];
  const scored = workers.map((w) => {
    const toks = latinTokens(w.name).map(phonetic).filter((t) => t.length >= 2);
    let hits = 0;
    for (const nt of toks) if (spoken.some((st) => st === nt || jaroWinkler(st, nt) >= 0.88)) hits++;
    return { id: w.id, hits };
  });
  const best = Math.max(0, ...scored.map((x) => x.hits));
  return best > 0 ? scored.filter((x) => x.hits === best).map((x) => x.id) : [];
}

function answer(s: SessionState, ctx: DialogContext, confirmed: string[], disputed: string[]): Effect {
  const b = ctx.contractorBatch!;
  return { type: 'contractorAnswer', contractorId: b.contractorId, siteId: b.siteId, weekStart: b.weekStart, confirmedWorkerIds: confirmed, disputedWorkerIds: disputed, callId: s.callId };
}

function next(s: SessionState, ctx: DialogContext, say: PromptOut[], effects: Effect[]): StepResult {
  const b = ctx.contractorBatch!;
  const d = s.draft as unknown as CDraft;
  d.batch = (d.batch ?? 0) + 1;
  delete s.retries[s.step];
  s.step = 'contractor_batch';
  if (d.batch < batchCount(b)) return out(s, ctx, say, effects);
  s.done = true;
  s.outcome = 'completed';
  return out(s, ctx, [...say, P('contractor_bye', { contractor: b.contractorName })], effects);
}

export function contractorStart(s: SessionState, ctx: DialogContext): StepResult {
  const b = ctx.contractorBatch;
  s.step = 'contractor_batch';
  s.draft = { batch: 0 } satisfies CDraft as unknown as Record<string, unknown>;
  if (!b || b.workers.length === 0) {
    s.done = true;
    s.outcome = 'completed';
    return out(s, ctx, [P('contractor_none', { contractor: b?.contractorName ?? '' })]);
  }
  return out(s, ctx, []);
}

export function contractorStep(s: SessionState, input: TurnInput, ctx: DialogContext): StepResult {
  const b = ctx.contractorBatch;
  if (!b || !b.workers.length) {
    s.done = true;
    s.outcome = 'completed';
    return out(s, ctx, [P('contractor_none', { contractor: b?.contractorName ?? '' })]);
  }
  const text = String(input.text ?? '').trim() || (input.dtmf === '1' ? 'haan' : input.dtmf === '2' ? 'nahi' : '');
  if (input.silence || !text) {
    s.silenceCount += 1;
    if (s.silenceCount < 2) return out(s, ctx, [P('silence')]);
    s.done = true;
    s.outcome = 'dropped'; // no answer: nothing changes, nobody is penalised (§4.7)
    return out(s, ctx, [P('silence_end.contractor')]);
  }
  s.silenceCount = 0;
  const lat = ` ${latinTokens(text).join(' ')} `;
  const intent = detectIntent(text);
  if (intent === 'abuse' || intent === 'stop_calls' || intent === 'delete_data' || ANGRY.test(lat)) {
    // E32: short apology, never call again.
    s.done = true;
    s.outcome = 'declined';
    return out(s, ctx, [P('contractor_sorry')], b.contractorPhone ? [{ type: 'doNotCall', phone: b.contractorPhone }] : []);
  }
  const batch = batchOf(b, (s.draft as unknown as CDraft).batch ?? 0);
  const ids = batch.map((w) => w.id);
  // "kitna paisa lagega?": the call is free. "phir se boliye", "kya bola", "hello", "kaun?": read the
  // same names again. Both capped like questions.
  const qb = detectQuestionBack(text);
  if (qb === 'cost' && !NEGATIVE.test(lat)) {
    const q = (s.retries.contractor_question = (s.retries.contractor_question ?? 0) + 1);
    if (q <= 2) return out(s, ctx, [P('faq_cost')]);
    return next(s, ctx, [], []);
  }
  if (qb === 'repeat' && !NEGATIVE.test(lat)) {
    const q = (s.retries.contractor_question = (s.retries.contractor_question ?? 0) + 1);
    if (q <= 2) return out(s, ctx, [P('repeat_ok')]);
    return next(s, ctx, [], []);
  }
  if ((QUESTION.test(lat) || /[?？]/.test(text)) && !NEGATIVE.test(lat)) {
    const q = (s.retries.contractor_question = (s.retries.contractor_question ?? 0) + 1);
    if (q <= 2) return out(s, ctx, [P('contractor_explain')]);
    return next(s, ctx, [], []); // keeps asking questions: nothing changes for this batch
  }
  const named = matchBatchNames(text, batch);
  if (named.length) {
    return next(s, ctx, [P('contractor_noted')], [answer(s, ctx, ids.filter((id) => !named.includes(id)), named)]);
  }
  if (ALL_WRONG.test(lat)) return next(s, ctx, [P('contractor_noted')], [answer(s, ctx, [], ids)]);
  const ynp = parseYesNo(text);
  // A bare "hmm" / "ji" or a low-confidence yes must not confirm a whole batch of names: ask again.
  const yn = ynp.value === true && (ynp.weak || ynp.confidence < 0.6) ? null : ynp.value;
  if (yn === true) return next(s, ctx, [], [answer(s, ctx, ids, [])]);
  if (yn === false && s.step === 'contractor_batch') {
    s.step = 'contractor_which';
    return out(s, ctx, []);
  }
  if (REFUSE.test(lat)) return next(s, ctx, [], []);
  const r = (s.retries[s.step] = (s.retries[s.step] ?? 0) + 1);
  if (r <= 1) return out(s, ctx, [P('not_understood')]);
  return next(s, ctx, [], []); // still unclear: nothing changes for this batch
}
