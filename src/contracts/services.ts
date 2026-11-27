/**
 * AGREED INTERFACE: module APIs between agents (spec §20 "Interfaces to agree first").
 *
 * Each interface names the file that must implement it. Implementations are checked with
 * `satisfies`, e.g. in src/db/repo.ts: `export const repo = { … } satisfies Repo;`
 */
import type { Effect, EffectResult, Extraction, SessionState } from './dialog';
import type {
  CallDirection,
  CallOutcome,
  CallPurpose,
  CallRecord,
  EntryView,
  Flag,
  ISODate,
  ISODateTime,
  KnownSite,
  Progress,
  ProviderStatus,
  Site,
  SttProvider,
  TurnLog,
  Worker,
  WorkerSummary,
} from './domain';

// ───────────────────────── Agent A: src/db/repo.ts ─────────────────────────
// Synchronous (better-sqlite3). The DB is opened lazily on first use: path = DB_PATH, else
// `${DATA_DIR ?? './data'}/hajri.db`. Migrations + idempotent seed run on first open
// (seed skipped when HAJRI_SKIP_SEED=1). Never open the DB at module import time.

export type WorkerFilter = 'all' | 'eligible' | 'near90' | 'flagged';

export interface Repo {
  // workers & phones
  getWorker(id: string): Worker | null;
  findWorkerByPhone(phone: string): Worker | null; // active link only
  listWorkerSummaries(filter?: WorkerFilter): WorkerSummary[];
  getWorkerSummary(id: string): WorkerSummary | null;
  getWorkerPhones(workerId: string): { number: string; active: boolean; masked: string }[];
  countActiveWorkersOnPhone(phone: string): number;

  // entries
  listEntries(workerId: string): EntryView[]; // saved entries, newest week first
  hasEntriesForWeek(workerId: string, weekStart: ISODate): boolean;

  // sites & contractors
  knownSitesForWorker(workerId: string): KnownSite[]; // most recent first
  sitesInDistrict(district: string, excludeWorkerId?: string): KnownSite[];
  listSites(): (Site & { contractorNames: string[]; weeks: number })[];

  // counting (§5); `excludeWeek` lets the dialog compute "total after this save"
  getProgress(workerId: string, opts?: { excludeWeek?: ISODate; state?: string }): Progress;

  // calls & sessions
  createCall(c: { workerId?: string; phone?: string; direction: CallDirection; purpose: CallPurpose }): string;
  getCall(id: string): CallRecord | null;
  listCalls(workerId: string): CallRecord[]; // newest first
  appendTurn(callId: string, turn: TurnLog): void;
  setCallMeta(callId: string, meta: { workerId?: string; sttProvider?: SttProvider; extractor?: string }): void;
  endCall(callId: string, outcome: CallOutcome): void;
  saveSession(callId: string, state: SessionState): void;
  loadSession(callId: string): SessionState | null;

  // flags
  listFlags(opts?: { workerId?: string; open?: boolean }): Flag[];

  // demo clock (stored in DB table app_meta)
  getClockOffsetMs(): number;
  setClockOffsetMs(ms: number): void;
}

// ───────────────────────── Agent A: src/domain/* and src/lib/* ─────────────────────────

/** src/domain/week.ts: pure, IST-based (Monday 00:00 → Sunday 23:59 IST). */
export interface WeekApi {
  weekStartOf(d: Date): ISODate;
  allowedWeeks(now: Date): [ISODate, ISODate]; // [current, previous]
  isLoggableWeek(weekStart: ISODate, now: Date): boolean;
  weekRange(weekStart: ISODate): { from: ISODate; to: ISODate }; // Mon..Sun
  windowStart(now: Date): ISODate; // IST date of now − 365 days
  addWeeks(weekStart: ISODate, n: number): ISODate;
}

/** src/lib/clock.ts: `now()` = real time + demo offset from the DB. */
export interface ClockApi {
  now(): Date;
}

/** src/domain/trust.ts (§9.1, §9.2, F4, F5, F7). Recompute levels for one site-week. */
export interface TrustApi {
  recompute(siteId: string, weekStart: ISODate): void;
}

/** src/domain/fraud.ts (§9.3). Returns flags newly raised for this worker. */
export interface FraudApi {
  evaluate(workerId: string): Flag[];
}

/** src/domain/effects.ts: applies dialog effects in order, inside one transaction where possible. */
export interface EffectsApi {
  applyEffects(effects: Effect[], meta: { callId: string }): EffectResult[];
}

/** src/lib/config.ts: env read once; never throws on missing keys. */
export interface ConfigApi {
  keys: { wispr: boolean; sarvam: boolean; gemini: boolean; twilio: boolean };
  demoMode: boolean;
  publicBaseUrl: string | null;
  voicematchUrl: string | null;
  providerStatus(): Promise<ProviderStatus[]>; // voicematch via a ≤800 ms health check
}

// ───────────────────────── Agent B: src/voice/* ─────────────────────────

/** src/voice/stt/index.ts: fallback chain Wispr → Sarvam → provider 'none' (§12.4). */
export interface SttResult {
  text: string; // '' when provider is 'none'
  provider: SttProvider; // 'wispr' | 'sarvam' | 'none'
  ms: number;
  attempts: { provider: SttProvider; ok: boolean; ms: number; error?: string }[];
}
export interface SttApi {
  transcribe(wav: Uint8Array, opts?: { hints?: string[] }): Promise<SttResult>;
}

/** src/voice/extract/index.ts: LLM if key (4 s timeout, zod-validated) → rules (§7.6). */
export interface ExtractApi {
  extract(questionKey: string, text: string): Promise<Extraction>;
}

// ───────────────────────── HTTP API (Next.js route handlers) ─────────────────────────
// POST /api/call/start   body StartCallInput                → TurnResponse        (agent B)
// POST /api/turn         body { callId } & TurnRequest      → TurnResponse        (agent B)
//                        404 unknown callId · 409 call already ended · 400 bad body
// POST /api/stt          body { audio: base64 WAV 16 kHz mono 16-bit, hints?: string[] }
//                        → SttResult  (no keys → { text: '', provider: 'none' } in < 50 ms) (agent B)
// GET  /api/health       → HealthResponse                                         (agent A)
// POST /api/twilio/*     TwiML webhooks; 503 JSON "Twilio key not set" when unconfigured (agent D)

export interface HealthResponse {
  ok: boolean;
  db: 'ok' | 'error';
  version: string;
  demoMode: boolean;
  now: ISODateTime; // clock.now() incl. demo offset
  providers: ProviderStatus[];
}

/** Error body for every non-2xx JSON response. */
export interface ApiError {
  error: string;
  detail?: string;
}

export type { ISODateTime };
