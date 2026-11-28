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

// ───────────────────────── MODULE EXPORTS (binding names) ─────────────────────────
// Import these exact names; implement these exact names.
//
//  A  src/db/index.ts           export function getDb(): import('better-sqlite3').Database
//  A  src/db/repo.ts            export const repo = { … } satisfies Repo
//  A  src/domain/week.ts        export const week = { … } satisfies WeekApi   (+ the same functions as named exports)
//  A  src/lib/clock.ts          export function now(): Date;  export const clock = { now } satisfies ClockApi
//  A  src/domain/trust.ts       export const trust = { recompute } satisfies TrustApi
//  A  src/domain/fraud.ts       export const fraud = { evaluate } satisfies FraudApi
//  A  src/domain/effects.ts     export function applyEffects(…);  export const effects = { applyEffects } satisfies EffectsApi
//  A  src/lib/config.ts         export const config = { … } satisfies ConfigApi
//  A  src/lib/phone.ts          export function normalizePhone(raw: string): string | null   // → '+91XXXXXXXXXX'
//                               export function maskPhone(e164: string): string             // → '+91 98xxxxx321'
//  A  src/lib/ids.ts            export function newId(): string;  export function newCode(): string  // 6 chars, no 0/O/1/I
//  A  src/lib/hash.ts           export function sha256Hex(s: string): string
//  A  src/lib/logger.ts         export const log: { info(ev: string, data?: object): void; warn(…): void; error(…): void }
//  B  src/voice/dialog.ts       export const dialog = { start, step } satisfies DialogApi
//  B  src/voice/engine.ts       export const engine = { startCall, handleTurn } satisfies EngineApi
//  B  src/voice/stt/index.ts    export const stt = { transcribe } satisfies SttApi
//  B  src/voice/extract/index.ts export const extractor = { extract } satisfies ExtractApi
//  B  src/voice/prompts.hi.ts   export const PROMPTS; export function prompt(key: string, vars?: Record<string, string | number>): PromptOut
//  B  src/audio/wav.ts          (browser-safe: no Buffer, no node: imports)
//                               export function encodeWav(samples: Float32Array | Int16Array, sampleRate: number): Uint8Array  // mono 16-bit PCM
//                               export function decodeWav(bytes: Uint8Array): { sampleRate: number; channels: number; samples: Float32Array } // mono mixdown
//  B  src/audio/resample.ts     (browser-safe) export function resample(samples: Float32Array, fromRate: number, toRate: number): Float32Array
//  B  src/audio/mulaw.ts        export function mulawDecode(bytes: Uint8Array): Int16Array
//  B  src/voice/engine.ts       export async function hangup(callId: string): Promise<{ ok: true; outcome: CallOutcome }>  // E3: nothing new saved
//  D  src/telephony/voicematch.ts  export const voicematch = {
//                                 available(): Promise<boolean>;                       // ≤ 800 ms health check, cached briefly
//                                 embed(wav: Uint8Array): Promise<number[] | null>;    // null when the sidecar is off or fails
//                                 matchWorker(workerId: string, wav: Uint8Array): Promise<VoiceMatch>; // vs enrolled prints; 'unknown' when off
//                               }

// ───────────────────────── HTTP API (Next.js route handlers) ─────────────────────────
// All routes: `export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';`, zod-validated bodies,
// JSON errors as ApiError. Never 500 because a key is missing.
//
// POST /api/call/start   body StartCallInput                → TurnResponse        (agent B)
// POST /api/turn         body { callId } & TurnRequest      → TurnResponse        (agent B)
//                        404 unknown callId · 409 call already ended · 400 bad body
// POST /api/stt          body { audio: base64 WAV 16 kHz mono 16-bit, hints?: string[] }
//                        → SttResult  (no keys → { text: '', provider: 'none' } in < 50 ms) (agent B)
// GET  /api/health       → HealthResponse                                         (agent A)
// GET  /api/workers      ?filter=all|eligible|near90|flagged → WorkerSummary[]     (agent A)
// POST /api/workers/:id/declaration  body { state?: string } → { code: string }   (agent A)
// DELETE /api/workers/:id            → { ok: true }  (E31: delete personal data, keep anonymised counts) (agent A)
// POST /api/demo/clock       { action: 'advance_week' | 'reset' } → { now: ISODateTime; offsetMs: number }   (agent A)
// POST /api/demo/coworkers   { workerId } → { created: number }   (co-worker entries for this worker's current site-week)
// POST /api/demo/contractor-yes { workerId } → { upgraded: number }
// POST /api/demo/fraud       { scenario: 'phone_cap' | 'voice_reuse' } → { flags: Flag[]; message: string }
//                        all /api/demo/* return 404 unless DEMO_MODE=1
// POST /api/call/:id/hangup → { ok: true, outcome }  (agent B) user hung up; nothing saved without a prior "haan" (E3)
// POST /api/workers/:id/void-week  body { weekStart, note } → { ok: true, voided: number }   helper review: remove a wrong week (logged)
// POST /api/flags/:id/resolve      body { note } → { ok: true, reviewCallScheduled: boolean } resolving record_disputed schedules a 'review' call
// POST /api/call/start             also { flow: 'review', workerId } → the review-result call (simulator; Twilio dispatches due 'review' rows)
// POST /api/csc/lookup   body { code } → { ok: true, code } · 404 { error: 'code galat ya purana hai' } · 429 after 10 tries/IP/10 min (agent C)
// POST /api/declaration/:code/log  body { action: 'print' } → { ok: true }  (agent C; view/verify are logged by the pages)
// Pages (agent C): /declaration/[code] (A4 print, §13), /csc (operator code entry), /verify/[code] (public QR summary, masked)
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
