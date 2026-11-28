/**
 * Call engine (spec §20 interface; orchestrator decision "one engine for browser + Twilio").
 * Loads the DialogContext from the repo, runs the extractor, steps the pure dialog, applies the
 * effects (agent A), logs the turn and persists the session server-side.
 */
import type {
  CallOutcome,
  DialogContext,
  EffectResult,
  EngineApi,
  Extraction,
  PromptOut,
  SessionState,
  StartCallInput,
  TurnLog,
  TurnRequest,
  TurnResponse,
} from '@/contracts';
import { repo } from '@/db/repo';
import { applyEffects } from '@/domain/effects';
import { contractorPhoneKnown, withAliases } from '@/domain/sites';
import { week } from '@/domain/week';
import { clock } from '@/lib/clock';
import { log } from '@/lib/logger';
import { normalizePhone } from '@/lib/phone';
import { dialog, type Draft } from './dialog';
import { extractor } from './extract';
import { latinName } from './parse/names';
import { prompt } from './prompts.hi';
import { BadRequestError, CallEndedError, NotFoundError } from './errors';

export { BadRequestError, CallEndedError, NotFoundError } from './errors';

/**
 * Session as persisted by the engine: the dialog state, plus onboarding turns held back until the worker exists,
 * plus the contractor call's target (§4.7).
 */
type EngineSession = SessionState & { pendingTurns?: TurnLog[]; contractor?: { contractorId: string; siteId: string } };

const isOnboardingFlow = (flow: string) => flow === 'onboarding' || flow === 'merge';

const HINT_WORDS = ['thekedar', 'munshi', 'site', 'din', 'haan', 'nahi', 'slab', 'chunai', 'plaster', 'painting', 'tiles', 'sariya', 'mitti', 'dhalai', 'lenter'];

function buildContext(
  s: { flow?: string; workerId?: string; phone?: string; weekStart: string; draft?: Record<string, unknown>; contractor?: EngineSession['contractor'] },
  now: Date,
): DialogContext {
  const worker = s.workerId ? repo.getWorker(s.workerId) : null;
  const draft = (s.draft ?? {}) as Draft;
  const weekly = s.flow === 'weekly' && !!worker;
  const review = s.flow === 'review' && !!worker;
  const knownSites = worker ? withAliases(repo.knownSitesForWorker(worker.id)) : [];
  const district = worker?.district ?? ((s.draft as Draft | undefined)?.district || null);
  const districtSites = district ? repo.sitesInDistrict(district, worker?.id) : [];
  const own = new Set(knownSites.map((k) => k.siteId));
  return {
    now: now.toISOString(),
    worker: worker
      ? { id: worker.id, nameSpoken: worker.nameSpoken, nameLatin: worker.nameLatin, district: worker.district, workState: worker.workState, age: worker.age }
      : null,
    knownSites,
    districtSites: withAliases(districtSites.filter((k) => !own.has(k.siteId))),
    countedDaysExcludingWeek: worker ? repo.getProgress(worker.id, { excludeWeek: s.weekStart }).countedDays : 0,
    allowedWeeks: week.allowedWeeks(now),
    phoneActiveWorkers: s.phone ? repo.countActiveWorkersOnPhone(s.phone) : 0,
    latestDeclaration: weekly || review ? repo.latestDeclaration(worker!.id) : null,
    ...(review ? { countedDaysTotal: repo.getProgress(worker!.id).countedDays } : {}),
    contractorPhoneKnown: worker ? contractorPhoneKnown(worker.id) : [],
    askContractorConsent: weekly ? repo.contractorConsentTarget(worker!.id) : null,
    mergeCandidates:
      s.flow && isOnboardingFlow(s.flow) && draft.merge && draft.name && draft.father && draft.village
        ? repo.findMergeCandidates({
            names: variants(draft.name),
            fathers: variants(draft.father),
            villages: variants(draft.village),
          })
        : [],
    contractorBatch: s.flow === 'contractor' && s.contractor ? repo.contractorBatch(s.contractor.contractorId, s.contractor.siteId, s.weekStart) : null,
  };
}

/** As spoken + Latin transliteration, for fuzzy matching against stored names. */
function variants(x: string): string[] {
  return [...new Set([x, latinName(x)].filter(Boolean))];
}

function hintsFor(ctx: DialogContext): string[] {
  const out: string[] = [];
  for (const k of [...ctx.knownSites, ...ctx.districtSites]) {
    out.push(k.siteNameLatin, k.siteName);
    if (k.contractorNameLatin) out.push(k.contractorNameLatin);
    if (k.contractorName) out.push(k.contractorName);
  }
  for (const w of ctx.contractorBatch?.workers ?? []) out.push(w.name);
  out.push(...HINT_WORDS);
  return [...new Set(out.map((x) => (x ?? '').trim()).filter(Boolean))].slice(0, 60);
}

function safeProgress(workerId: string | undefined) {
  if (!workerId) return undefined;
  try {
    return repo.getWorker(workerId) ? repo.getProgress(workerId) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Fill lines that depend on effect results:
 *  - code read-out (§4.8 step 4, E34) from generateDeclaration: replaces a `code_pending` placeholder, else goes before goodbye;
 *  - merge_linked's {days} (§4.5 step 5) from the linked record, or merge_failed if linkPhone failed.
 */
function withResultPrompts(prompts: PromptOut[], applied: EffectResult[], workerId: string | undefined): PromptOut[] {
  let out = [...prompts];
  const decl = applied.find((r) => r.type === 'generateDeclaration');
  if (decl) {
    const code = typeof decl.data?.code === 'string' ? decl.data.code : null;
    const line = decl.ok && code ? prompt('code_read', { code }) : prompt('declaration_failed');
    const ph = out.findIndex((p) => p.key === 'code_pending');
    if (ph >= 0) out[ph] = line;
    else {
      const at = out.findIndex((p) => p.key === 'goodbye');
      out.splice(at >= 0 ? at : out.length, 0, line);
    }
  }
  out = out.filter((p) => p.key !== 'code_pending');
  const link = applied.find((r) => r.type === 'linkPhone');
  const ml = out.findIndex((p) => p.key === 'merge_linked');
  if (ml >= 0) {
    if (link?.ok && workerId) {
      let days = 0;
      try {
        days = repo.getProgress(workerId).countedDays;
      } catch {
        /* keep 0 */
      }
      out[ml] = prompt('merge_linked', { days });
    } else out[ml] = prompt('merge_failed');
  }
  return out;
}

function response(s: SessionState, prompts: PromptOut[], r: { expects: TurnResponse['expects']; choices?: TurnResponse['choices'] }, applied: EffectResult[], ctx: DialogContext, heard?: TurnResponse['heard']): TurnResponse {
  const worker = s.workerId ? repo.getWorker(s.workerId) : null;
  return {
    callId: s.callId,
    prompts,
    expects: r.expects,
    choices: r.choices ?? [],
    done: s.done,
    ...(s.outcome ? { outcome: s.outcome } : {}),
    ...(heard ? { heard } : {}),
    applied,
    ...(worker ? { progress: safeProgress(worker.id), worker: { id: worker.id, name: worker.nameLatin || worker.nameSpoken } } : {}),
    weekStart: s.weekStart,
    hints: hintsFor(ctx),
  };
}

async function startCall(input: StartCallInput): Promise<TurnResponse> {
  const now = clock.now();
  const allowed = week.allowedWeeks(now);
  const weekStart = input.weekStart ?? allowed[0];
  if (!allowed.includes(weekStart)) {
    throw new BadRequestError('week_not_allowed', `Only the current week (${allowed[0]}) or the previous week (${allowed[1]}) can be logged`);
  }
  let workerId: string | undefined;
  let phone: string | undefined;
  if (input.phone) {
    const p = normalizePhone(input.phone);
    if (!p) throw new BadRequestError('bad_phone', 'Phone number not recognised');
    phone = p;
  }
  let contractor: EngineSession['contractor'];
  if (input.flow === 'weekly' || input.flow === 'review') {
    if (!input.workerId) throw new BadRequestError('worker_required', `workerId is required for a ${input.flow} call`);
    const w = repo.getWorker(input.workerId);
    if (!w || w.status === 'deleted') throw new NotFoundError('worker_not_found', `No worker ${input.workerId}`);
    workerId = w.id;
  } else if (input.flow === 'contractor') {
    if (!input.contractorId || !input.siteId) throw new BadRequestError('contractor_required', 'contractorId and siteId are required for a contractor call');
    const batch = repo.contractorBatch(input.contractorId, input.siteId, weekStart);
    if (!batch) throw new NotFoundError('contractor_not_found', 'No such contractor or site');
    if (batch.contractorPhone && repo.isDoNotCall(batch.contractorPhone)) {
      throw new BadRequestError('do_not_call', 'This contractor asked not to be called again (E32)');
    }
    contractor = { contractorId: input.contractorId, siteId: input.siteId };
    phone = phone ?? batch.contractorPhone ?? undefined;
  } else if (!phone) {
    throw new BadRequestError('phone_required', 'phone is required for an onboarding / merge (missed-call) call');
  }
  const channel = input.channel ?? 'browser';
  const purpose = input.purpose ?? (input.flow === 'contractor' ? 'contractor' : input.flow);
  const callId = repo.createCall({ workerId, phone, direction: input.direction ?? 'simulated', purpose });
  const ctx = buildContext({ flow: input.flow, workerId, phone, weekStart, contractor }, now);
  const r = dialog.start(input.flow, { callId, channel, workerId, phone, weekStart }, ctx);
  const applied = applyEffects(r.effects, { callId });
  const session: EngineSession = { ...r.sessionState, ...(contractor ? { contractor } : {}) };
  if (session.done) repo.endCall(callId, session.outcome ?? 'completed');
  repo.saveSession(callId, session);
  log.info('call.start', { callId, flow: input.flow, channel, weekStart });
  return response(r.sessionState, r.prompts, r, applied, ctx);
}

async function handleTurn(callId: string, input: TurnRequest): Promise<TurnResponse> {
  const state = repo.loadSession(callId) as EngineSession | null;
  if (!state) throw new NotFoundError('call_not_found', `No call ${callId}`);
  if (state.done) throw new CallEndedError('call_ended', 'This call has already ended');

  const now = clock.now();
  const text = String(input.text ?? '').trim();
  const dtmf = String(input.dtmf ?? '').trim();
  const silence = !!input.silence || (!text && !dtmf);
  const stt = input.stt ?? (dtmf ? 'dtmf' : 'typed');

  let extraction: Extraction | undefined;
  if (!silence && !dtmf && text) {
    try {
      extraction = await extractor.extract(state.step, text);
    } catch (err) {
      log.warn('turn.extract_failed', { callId, error: String(err) });
    }
  }

  const ctx = buildContext(state, now);
  const r = dialog.step(state, { text, dtmf, silence, extraction, stt, ...(input.voice ? { voice: input.voice } : {}) }, ctx);
  const next = r.sessionState as EngineSession;
  next.pendingTurns = state.pendingTurns;
  if (state.contractor) next.contractor = state.contractor;

  const applied = applyEffects(r.effects, { callId });
  for (const res of applied) {
    if (res.type === 'createWorker' && res.ok && typeof res.data?.workerId === 'string') {
      next.workerId = res.data.workerId;
      repo.setCallMeta(callId, { workerId: next.workerId });
    }
  }
  // §4.5 merge: the dialog set workerId to the matched record; keep it only if the link succeeded.
  if (next.workerId && next.workerId !== state.workerId && r.effects.some((e) => e.type === 'linkPhone')) {
    if (applied.some((a) => a.type === 'linkPhone' && a.ok)) repo.setCallMeta(callId, { workerId: next.workerId });
    else next.workerId = state.workerId;
  }

  // Transcript. Answers given by someone else are never logged (§4.4); onboarding answers are
  // held back until the worker record exists, so an under-18 or declined caller leaves no trace (E17).
  const redact = !!(state.draft as Draft).someoneElse || !!(next.draft as Draft).someoneElse;
  const parsed = silence ? null : dtmf ? dtmf : extraction?.value ?? null;
  const turn: TurnLog = {
    q: state.step,
    text: redact ? '' : silence ? '' : text || dtmf,
    parsed: redact ? null : parsed,
    confidence: extraction?.confidence ?? (dtmf ? 1 : 0),
    via: extraction?.via ?? 'rules',
    stt: silence ? 'none' : stt,
    at: now.toISOString(),
  };
  if (isOnboardingFlow(state.flow) && !next.workerId) {
    next.pendingTurns = [...(next.pendingTurns ?? []), turn];
    if (next.done) {
      next.pendingTurns = undefined;
      repo.appendTurn(callId, { q: 'onboarding', text: '', parsed: { ended: next.outcome, atStep: state.step }, confidence: 1, via: 'rules', stt: 'none', at: turn.at });
    }
  } else {
    for (const t of next.pendingTurns ?? []) repo.appendTurn(callId, t);
    next.pendingTurns = undefined;
    repo.appendTurn(callId, turn);
  }
  repo.setCallMeta(callId, { ...(silence ? {} : { sttProvider: stt }), ...(extraction ? { extractor: extraction.via } : {}) });
  if (next.done) repo.endCall(callId, next.outcome ?? 'completed');
  repo.saveSession(callId, next);

  const prompts = withResultPrompts(r.prompts, applied, next.workerId);
  const heard = silence ? undefined : { text: redact ? '' : text || dtmf, stt, parsed, via: extraction?.via ?? ('rules' as const), confidence: turn.confidence };
  const ctxAfter = next.workerId && next.workerId !== state.workerId ? buildContext(next, now) : ctx;
  return response(next, prompts, r, applied, ctxAfter, heard);
}

/**
 * The caller hung up (browser "end call" / Twilio status callback). E3: nothing is saved without a prior "haan",
 * so this only closes the call. Onboarding drafts are wiped so no personal data stays in the session.
 */
export async function hangup(callId: string): Promise<{ ok: true; outcome: CallOutcome }> {
  const state = repo.loadSession(callId) as EngineSession | null;
  if (!state) throw new NotFoundError('call_not_found', `No call ${callId}`);
  if (state.done) return { ok: true, outcome: state.outcome ?? 'completed' };
  const next: EngineSession = { ...state, done: true, outcome: 'dropped' };
  if (isOnboardingFlow(state.flow) && !state.workerId) {
    next.draft = {};
    next.pendingTurns = undefined;
    repo.appendTurn(callId, { q: 'onboarding', text: '', parsed: { ended: 'hangup', atStep: state.step }, confidence: 1, via: 'rules', stt: 'none', at: clock.now().toISOString() });
  }
  repo.endCall(callId, 'dropped');
  repo.saveSession(callId, next);
  log.info('call.hangup', { callId, step: state.step });
  return { ok: true, outcome: 'dropped' };
}

export const engine = { startCall, handleTurn, hangup } satisfies EngineApi & { hangup: typeof hangup };
