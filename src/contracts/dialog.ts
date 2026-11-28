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
  | 'abuse'
  | 'code_request'; // E34: "code" / "mera code" → read the latest code again (regenerate if expired)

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
  /** Voice-match result of THIS turn's audio vs the worker's enrolled print (§9.4). Set server-side only
   *  (phone path via the sidecar); the public /api/turn body never accepts it. Absent = 'unknown'. */
  voice?: VoiceMatch;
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
  /** §4.7/F8: the contractor's (or munshi's) number as this worker gave it, '+91…'; stored as a phone claim. */
  contractorPhone?: string;
  /** The worker said he doesn't know / won't give the number: never ask him about this contractor again. */
  contractorPhoneDeclined?: boolean;
  /** The worker's own description of a site he confirmed is an existing site: saved as an alias of that site. */
  siteAlias?: string;
}

/** 'merge' = §4.5 number change (can also be entered as a branch of onboarding); 'contractor' = §4.7 batch call. */
/** 'review' = after a helper resolved a disputed record: tell the result, then the 90-day summary if eligible. */
export type Flow = 'weekly' | 'onboarding' | 'merge' | 'contractor' | 'review';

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

  // ── added 27 Nov evening (all optional; the engine fills them when relevant) ──
  /** §4.5: existing workers fuzzy-matching the name / father's name / village given so far (usually 1–3). */
  mergeCandidates?: MergeCandidate[];
  /** §4.7: the batch a 'contractor' call is about. */
  contractorBatch?: ContractorBatch | null;
  /** E34: the worker's latest declaration code, if any. */
  latestDeclaration?: { code: string; expired: boolean } | null;
  /** §4.7: set when the worker's current contractor has a trusted phone and the worker was never asked; the
   *  weekly flow then asks "Kya hum Sharma ji se aapke din confirm kar sakte hain?" once, after the save. */
  askContractorConsent?: { contractorId: string; contractorName: string } | null;
  /** Review calls: the worker's full counted days (no week is excluded, nothing is logged on this call). */
  countedDaysTotal?: number;
  /** Contractor ids this worker already gave a number for, or declined to: don't ask again (§4.7, F8). */
  contractorPhoneKnown?: string[];
}

/** §4.5 merge-on-new-number candidate. */
export interface MergeCandidate {
  workerId: string;
  nameSpoken: string;
  nameLatin: string | null;
  fatherNameSpoken: string | null;
  village: string | null;
  district: string | null;
  /** Most recent first (last 1–2 site-weeks); the worker's "last site / contractor" answer must match one. */
  lastSites: { siteName: string; siteNameLatin: string; contractorName?: string; contractorNameLatin?: string }[];
  /** 1:1 voice check of this call vs the candidate's print; 'unknown' when the sidecar is off. */
  voice: VoiceMatch;
}

/** §4.7 contractor batch call: names only (never days), batches of 10, exception-based. */
export interface ContractorBatch {
  contractorId: string;
  contractorName: string;
  contractorPhone: string | null;
  siteId: string;
  siteName: string; // as spoken
  siteNameLatin: string;
  weekStart: ISODate;
  /** Consenting workers who logged this site-week with this contractor. */
  workers: { id: string; name: string }[];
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
  currentSite?: {
    siteId?: string;
    siteName: string;
    siteNameLatin: string;
    contractorId?: string;
    contractorName?: string;
    contractorNameLatin?: string;
    workType?: WorkType;
    contractorPhone?: string;
    contractorPhoneDeclined?: boolean;
    siteAlias?: string;
  };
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
  | { type: 'setContractorConsent'; workerId: string; consent: boolean }
  /** §4.7: contractor "haan" → contractor_confirmed for confirmedWorkerIds; named-as-wrong → contractor_disputed
   *  flag (entry kept, E37); F14 contractor_unreliable when he disputes > 50%. */
  | {
      type: 'contractorAnswer';
      contractorId: string;
      siteId: string;
      weekStart: ISODate;
      confirmedWorkerIds: string[];
      disputedWorkerIds: string[];
      callId: string;
    };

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
  // workerId is also required for 'review'
  contractorId?: string; // required for 'contractor'
  siteId?: string; // required for 'contractor'
}

export interface TurnRequest {
  text?: string;
  dtmf?: string;
  silence?: boolean;
  stt?: SttProvider; // which STT path produced `text` ('typed' when typed in the simulator)
  voice?: VoiceMatch; // server-side callers only (Twilio route); never parsed from the public /api/turn body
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
