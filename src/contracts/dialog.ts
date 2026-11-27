/**
 * AGREED INTERFACE: dialog state machine, effects and turn I/O (spec §4, §6, §7, §20).
 *
 * The dialog is a PURE function: `step(state, input, ctx) → { prompts, sessionState, effects }`.
 * It never touches the DB or network. The call engine (agent B, src/voice/engine.ts) loads the
 * context from the repo (agent A), runs the extractor, calls `step`, applies the returned effects
 * through `applyEffects` (agent A), then persists the session.
 */
import type {
  CallDirection,
  CallOutcome,
  CallPurpose,
  Channel,
  ExtractorVia,
  FlagSeverity,
  FlagType,
  ISODate,
  ISODateTime,
  KnownSite,
  Progress,
  StateCode,
  SttProvider,
  VoiceMatch,
  Worker,
  WorkType,
} from './domain';

/** A line the system speaks. `text` is the romanised Hindi from spec §6 (exact wording). */
export interface PromptOut {
  key: string; // prompt key from src/voice/prompts.hi.ts, e.g. 'week_days', 'readback'
  text: string; // romanised Hindi, shown as the bubble text
  deva?: string; // Devanagari version, used for TTS (hi-IN voices read it far better)
  en?: string; // short English caption for the UI / demo video
}

/** What kind of answer the current question expects; the UI shows matching quick buttons. */
export type Expect = 'yesno' | 'number' | 'text' | 'worktype' | 'which_wrong' | 'none';

export interface Choice {
  value: string; // what gets sent back as typed text when the button is pressed
  label: string; // button label, Hindi + English, e.g. 'हाँ / Haan'
}

/** Intents detected in any turn (§10 E21–E23, E31, §4.4). */
export type Intent =
  | 'faq_labour_card'
  | 'human_help'
  | 'stop_calls'
  | 'delete_data'
  | 'someone_else'
  | 'off_topic'
  | 'abuse';

/** Output of `extract(questionKey, text)` (§7.6). `value` type depends on `field`. */
export interface Extraction {
  field: string; // 'days' | 'yesno' | 'name' | 'site' | 'contractor' | 'work_type' | 'age' | 'which_wrong' | …
  value: unknown; // number | boolean | string | WorkType | null
  ambiguous: boolean; // ranges like 'teen-chaar', 'pura hafta' → true
  confidence: number; // 0–1
  via: ExtractorVia;
  intent?: Intent;
}

export interface TurnInput {
  text?: string; // transcript or typed text
  dtmf?: string; // keypad digit(s) on the phone path
  silence?: boolean; // the user said nothing (E25)
  extraction?: Extraction; // supplied by the engine (LLM or rules); the dialog falls back to rules if absent
  stt?: SttProvider;
}

/** One site line of a week (multi-site weeks have several; days must sum to the week total). */
export interface WeekLine {
  siteId?: string; // set when the worker confirmed a fuzzy match to an existing site
  siteName: string; // as spoken (Devanagari if STT gave Devanagari)
  siteNameLatin: string;
  contractorId?: string;
  contractorName?: string;
  contractorNameLatin?: string;
  contractorUnknown: boolean;
  days: number;
  workType: WorkType;
}

export type Flow = 'weekly' | 'onboarding';

/**
 * Persisted between turns (calls.session_json). Treat as OPAQUE outside agent B, except the
 * documented top-level fields below. `draft` and `step` values are B's internal business.
 */
export interface SessionState {
  v: 1;
  callId: string;
  flow: Flow;
  step: string; // current question key
  channel: Channel;
  workerId?: string;
  phone?: string;
  weekStart: ISODate; // the week being logged (current or previous only)
  draft: Record<string, unknown>;
  retries: Record<string, number>; // re-asks per field (max 2, then button/keypad fallback)
  readbackLoops: number; // 'na' at read-back (max 2, E24)
  silenceCount: number; // E25
  offTopicCount: number; // E23
  done: boolean;
  outcome?: CallOutcome;
}

/** Read-only data the dialog needs, loaded by the engine before each step. */
export interface DialogContext {
  now: ISODateTime; // clock.now() (includes demo offset)
  worker: Pick<Worker, 'id' | 'nameSpoken' | 'nameLatin' | 'district' | 'workState' | 'age'> | null;
  knownSites: KnownSite[]; // this worker's past sites, most recent first
  districtSites: KnownSite[]; // other sites in the worker's district (for fuzzy match, §7.4)
  countedDaysExcludingWeek: number; // counted days in the 365-day window EXCLUDING state.weekStart
  allowedWeeks: [ISODate, ISODate]; // [current week, previous week]
  phoneActiveWorkers: number; // onboarding: active workers already on this phone (F1 cap = 3)
}

export interface NewWorker {
  nameSpoken: string;
  nameLatin: string;
  fatherNameSpoken: string | null;
  age: number;
  village: string | null;
  district: string | null;
  homeState: StateCode | null;
  workState: StateCode | null;
  preferredDay: number;
  preferredTime: string;
  referralSource: string | null;
  consentAt: ISODateTime;
  currentSite?: { siteName: string; siteNameLatin: string; contractorName?: string; contractorNameLatin?: string; workType?: WorkType };
}

/** Side effects the dialog asks for. Applied in order by `applyEffects` (agent A). */
export type Effect =
  | {
      type: 'saveEntry'; // replaces all saved entries for (workerId, weekStart) with these lines
      workerId: string;
      weekStart: ISODate;
      isConstruction: boolean;
      lines: WeekLine[]; // a 0-day week is one line with days 0 and empty siteName
      channel: Channel;
      callId: string;
      voiceMatch?: VoiceMatch;
    }
  | { type: 'createWorker'; worker: NewWorker; phone: string; callId: string }
  | { type: 'linkPhone'; workerId: string; phone: string; mode: 'active' | 'pending' }
  | { type: 'flag'; flagType: FlagType; severity: FlagSeverity; workerId?: string; phone?: string; siteId?: string; detail: string }
  | { type: 'scheduleCall'; workerId: string; purpose: CallPurpose; dueAt: ISODateTime; attempt: number }
  | { type: 'generateDeclaration'; workerId: string; state?: StateCode }
  | { type: 'deleteWorker'; workerId: string; reason: 'withdrew_consent' | 'dashboard' }
  | { type: 'doNotCall'; phone: string }
  | { type: 'setContractorConsent'; workerId: string; consent: boolean };

export type EffectType = Effect['type'];

export interface EffectResult {
  type: EffectType;
  ok: boolean;
  message: string; // human-readable, shown in the simulator log, e.g. 'Saved 6 days for week 2026-11-23'
  data?: Record<string, unknown>; // e.g. { workerId } for createWorker, { code } for generateDeclaration, { entryIds } for saveEntry
}

export interface StepResult {
  prompts: PromptOut[]; // spoken in order this turn (spec's `nextPrompt`; several lines per turn are common)
  sessionState: SessionState;
  effects: Effect[];
  expects: Expect;
  choices?: Choice[];
}

/** Implemented by agent B in src/voice/dialog.ts. */
export interface DialogApi {
  start(
    flow: Flow,
    opts: { callId: string; channel: Channel; workerId?: string; phone?: string; weekStart: ISODate },
    ctx: DialogContext,
  ): StepResult;
  step(state: SessionState, input: TurnInput, ctx: DialogContext): StepResult;
}

// ───────────────────────── Call engine (agent B, src/voice/engine.ts) ─────────────────────────

export interface StartCallInput {
  flow: Flow;
  workerId?: string; // required for 'weekly'
  phone?: string; // E.164; required for 'onboarding' (the missed-call number)
  channel?: Channel; // default 'browser'
  direction?: CallDirection; // default 'simulated'
  purpose?: CallPurpose; // default = flow
  weekStart?: ISODate; // default current week; must be current or previous (§5)
}

export interface TurnRequest {
  text?: string;
  dtmf?: string;
  silence?: boolean;
  stt?: SttProvider; // which STT path produced `text` ('typed' when typed in the simulator)
}

/** Response of POST /api/call/start and POST /api/turn. */
export interface TurnResponse {
  callId: string;
  prompts: PromptOut[];
  expects: Expect;
  choices?: Choice[];
  done: boolean;
  outcome?: CallOutcome;
  heard?: { text: string; stt: SttProvider; parsed: unknown; via: ExtractorVia; confidence: number };
  applied: EffectResult[];
  progress?: Progress; // recomputed after effects, when the worker is known
  worker?: { id: string; name: string };
  weekStart: ISODate;
  hints: string[]; // dictionary_context for the next STT call (known site/contractor names)
}

export interface EngineApi {
  startCall(input: StartCallInput): Promise<TurnResponse>;
  handleTurn(callId: string, input: TurnRequest): Promise<TurnResponse>;
}
