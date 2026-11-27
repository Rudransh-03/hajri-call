/**
 * Call engine (spec §20 interface; orchestrator decision "one engine for browser + Twilio").
 * Loads the DialogContext from the repo, runs the extractor, steps the pure dialog, applies the
 * effects (agent A), logs the turn and persists the session server-side.
 */
import type {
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
import { week } from '@/domain/week';
import { clock } from '@/lib/clock';
import { log } from '@/lib/logger';
import { normalizePhone } from '@/lib/phone';
import { dialog, type Draft } from './dialog';
import { extractor } from './extract';
import { prompt } from './prompts.hi';
import { BadRequestError, CallEndedError, NotFoundError } from './errors';

export { BadRequestError, CallEndedError, NotFoundError } from './errors';

/** Session as persisted by the engine: the dialog state plus onboarding turns held back until the worker exists. */
type EngineSession = SessionState & { pendingTurns?: TurnLog[] };

const HINT_WORDS = ['thekedar', 'munshi', 'site', 'din', 'haan', 'nahi', 'slab', 'chunai', 'plaster', 'painting', 'tiles', 'sariya', 'mitti', 'dhalai', 'lenter'];

function buildContext(s: { workerId?: string; phone?: string; weekStart: string; draft?: Record<string, unknown> }, now: Date): DialogContext {
  const worker = s.workerId ? repo.getWorker(s.workerId) : null;
  const knownSites = worker ? repo.knownSitesForWorker(worker.id) : [];
  const district = worker?.district ?? ((s.draft as Draft | undefined)?.district || null);
  const districtSites = district ? repo.sitesInDistrict(district, worker?.id) : [];
  const own = new Set(knownSites.map((k) => k.siteId));
  return {
    now: now.toISOString(),
    worker: worker
      ? { id: worker.id, nameSpoken: worker.nameSpoken, nameLatin: worker.nameLatin, district: worker.district, workState: worker.workState, age: worker.age }
      : null,
    knownSites,
    districtSites: districtSites.filter((k) => !own.has(k.siteId)),
    countedDaysExcludingWeek: worker ? repo.getProgress(worker.id, { excludeWeek: s.weekStart }).countedDays : 0,
    allowedWeeks: week.allowedWeeks(now),
    phoneActiveWorkers: s.phone ? repo.countActiveWorkersOnPhone(s.phone) : 0,
  };
}

function hintsFor(ctx: DialogContext): string[] {
  const out: string[] = [];
  for (const k of [...ctx.knownSites, ...ctx.districtSites]) {
    out.push(k.siteNameLatin, k.siteName);
    if (k.contractorNameLatin) out.push(k.contractorNameLatin);
    if (k.contractorName) out.push(k.contractorName);
  }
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

/** Insert the code read-out (§4.8 step 4) from the declaration effect's result, before goodbye. */
function withCodePrompt(prompts: PromptOut[], applied: EffectResult[]): PromptOut[] {
  const decl = applied.find((r) => r.type === 'generateDeclaration');
  if (!decl) return prompts;
  const code = typeof decl.data?.code === 'string' ? decl.data.code : null;
  const line = decl.ok && code ? prompt('code_read', { code }) : prompt('declaration_failed');
  const out = [...prompts];
  const at = out.findIndex((p) => p.key === 'goodbye');
  out.splice(at >= 0 ? at : out.length, 0, line);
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
  if (input.flow === 'weekly') {
    if (!input.workerId) throw new BadRequestError('worker_required', 'workerId is required for a weekly call');
    const w = repo.getWorker(input.workerId);
    if (!w || w.status === 'deleted') throw new NotFoundError('worker_not_found', `No worker ${input.workerId}`);
    workerId = w.id;
  } else if (!phone) {
    throw new BadRequestError('phone_required', 'phone is required for an onboarding (missed-call) call');
  }
  const channel = input.channel ?? 'browser';
  const callId = repo.createCall({ workerId, phone, direction: input.direction ?? 'simulated', purpose: input.purpose ?? input.flow });
  const ctx = buildContext({ workerId, phone, weekStart }, now);
  const r = dialog.start(input.flow, { callId, channel, workerId, phone, weekStart }, ctx);
  const applied = applyEffects(r.effects, { callId });
  repo.saveSession(callId, r.sessionState);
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
  const r = dialog.step(state, { text, dtmf, silence, extraction, stt }, ctx);
  const next = r.sessionState as EngineSession;
  next.pendingTurns = state.pendingTurns;

  const applied = applyEffects(r.effects, { callId });
  for (const res of applied) {
    if (res.type === 'createWorker' && res.ok && typeof res.data?.workerId === 'string') {
      next.workerId = res.data.workerId;
      repo.setCallMeta(callId, { workerId: next.workerId });
    }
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
  if (state.flow === 'onboarding' && !next.workerId) {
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

  const prompts = withCodePrompt(r.prompts, applied);
  const heard = silence ? undefined : { text: redact ? '' : text || dtmf, stt, parsed, via: extraction?.via ?? ('rules' as const), confidence: turn.confidence };
  const ctxAfter = next.workerId && next.workerId !== state.workerId ? buildContext(next, now) : ctx;
  return response(next, prompts, r, applied, ctxAfter, heard);
}

export const engine = { startCall, handleTurn } satisfies EngineApi;
