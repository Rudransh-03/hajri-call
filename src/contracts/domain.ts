/**
 * AGREED INTERFACE: shared domain types (spec §5, §8, §9).
 *
 * Owned by the orchestrator. Agents A–E import from `@/contracts` and never redefine these.
 * If you need a change, don't edit this file: write the request in docs/decisions/<agent>.md
 * and adapt locally. Database columns are snake_case; these TypeScript shapes are camelCase.
 */

/** 'YYYY-MM-DD' (IST calendar date). */
export type ISODate = string;
/** Full ISO-8601 timestamp in UTC, e.g. new Date().toISOString(). */
export type ISODateTime = string;

export type Channel = 'browser' | 'phone';

/** Trust level of one worker-week entry (§9.1), strongest last. */
export type Level = 'self_declared' | 'coworker_confirmed' | 'contractor_confirmed';
export const LEVELS: readonly Level[] = ['self_declared', 'coworker_confirmed', 'contractor_confirmed'];

/** §7.5 work-type vocabulary. */
export const WORK_TYPES = ['slab', 'chunai', 'plaster', 'painting', 'tiles', 'sariya', 'mitti', 'other'] as const;
export type WorkType = (typeof WORK_TYPES)[number];

export type VoiceMatch = 'match' | 'mismatch' | 'unknown';
export type CallMode = 'weekly' | 'monthly' | 'stopped';
export type WorkerStatus = 'active' | 'pending_merge' | 'deleted';
export type EntryStatus = 'saved' | 'void';

export type CallDirection = 'outbound' | 'inbound' | 'simulated';
/** 'review' = the call after a helper resolved a disputed record (tells the worker the result; 90-day summary if eligible). */
export type CallPurpose = 'onboarding' | 'weekly' | 'retry' | 'monthly' | 'merge' | 'contractor' | 'coworker_vouch' | 'review';
export type CallOutcome = 'in_progress' | 'completed' | 'no_answer' | 'dropped' | 'declined' | 'someone_else';

export type FlagSeverity = 'info' | 'warn' | 'block';
/** §9.3 flag types (plus voice_mismatch / non_construction / contractor_disputed used by entries). */
export type FlagType =
  | 'phone_overloaded' // F1
  | 'voice_reuse' // F2
  | 'closed_cluster' // F5
  | 'high_days_pattern' // F6
  | 'contractor_unverified' // F8
  | 'possible_duplicate' // F10
  | 'voice_drift' // F11
  | 'code_abuse' // F12
  | 'referral_source_disabled' // F13
  | 'contractor_unreliable' // F14
  | 'contractor_disputed' // §4.7
  | 'voice_mismatch' // §4.4
  | 'non_construction' // F9
  | 'record_disputed'; // worker said the 90-day summary is wrong about weeks that can no longer be edited by phone

/** Which speech-to-text path produced the user's text for a turn (§12.4). */
export type SttProvider = 'wispr' | 'sarvam' | 'browser' | 'twilio' | 'typed' | 'dtmf' | 'none';
/** Which extractor produced the structured value (§7.6). */
export type ExtractorVia = 'llm:gemini' | 'llm:sarvam' | 'rules';

/** State codes used everywhere: BR, OD, DL, PB, UP, HR, … (2-letter, uppercase). */
export type StateCode = string;

export interface Worker {
  id: string;
  nameSpoken: string;
  nameLatin: string | null;
  fatherNameSpoken: string | null;
  age: number | null;
  village: string | null;
  district: string | null;
  homeState: StateCode | null;
  workState: StateCode | null;
  preferredDay: number; // 0 = Sunday
  preferredTime: string; // 'HH:MM' IST
  callMode: CallMode;
  consentAt: ISODateTime;
  contractorCallConsent: boolean;
  referralSource: string | null;
  status: WorkerStatus;
  createdAt: ISODateTime;
}

export interface Site {
  id: string;
  nameSpoken: string;
  nameLatin: string | null;
  district: string | null;
  state: StateCode | null;
  firstSeenWeek: ISODate | null;
  distinctWorkers: number;
  established: boolean; // ≥3 distinct independent workers across ≥2 weeks (F4)
}

export interface Contractor {
  id: string;
  nameSpoken: string;
  nameLatin: string | null;
  phone: string | null;
  phoneNamedBy: number;
  phoneTrusted: boolean;
}

export interface Entry {
  id: string;
  workerId: string;
  weekStart: ISODate; // Monday
  siteId: string | null;
  contractorId: string | null;
  contractorUnknown: boolean;
  days: number; // 0–7
  isConstruction: boolean;
  workType: WorkType | null;
  level: Level;
  voiceMatch: VoiceMatch;
  channel: Channel | null;
  callId: string | null;
  status: EntryStatus;
  createdAt: ISODateTime;
}

/** Entry joined with names, for UI and declarations. */
export interface EntryView extends Entry {
  siteName: string | null;
  siteState: StateCode | null;
  siteEstablished: boolean;
  contractorName: string | null;
  counted: boolean; // inside the rolling 365-day window, construction, saved
}

export interface Flag {
  id: string;
  workerId: string | null;
  phone: string | null;
  siteId: string | null;
  entryId: string | null;
  type: FlagType;
  severity: FlagSeverity;
  detail: string;
  createdAt: ISODateTime;
  resolvedAt: ISODateTime | null;
}

/** One turn of a call transcript (stored in calls.transcript_json). */
export interface TurnLog {
  q: string; // question/prompt key the user was answering
  text: string; // what the user said/typed ('' on silence)
  parsed: unknown; // extracted value
  confidence: number; // 0–1
  via?: ExtractorVia;
  stt?: SttProvider;
  at: ISODateTime;
}

export interface CallRecord {
  id: string;
  workerId: string | null;
  phone: string | null;
  direction: CallDirection;
  purpose: CallPurpose;
  startedAt: ISODateTime;
  endedAt: ISODateTime | null;
  outcome: CallOutcome;
  sttProvider: SttProvider | null;
  extractor: ExtractorVia | null;
  turns: TurnLog[];
}

/** Progress toward 90 counted days (§5). */
export interface Progress {
  countedDays: number; // rolling 365-day window, construction only, status saved
  remaining: number; // max(0, 90 - countedDays)
  eligible: boolean; // ageEligible && countedDays >= 90
  ageEligible: boolean; // 18 ≤ age ≤ 60
  byLevel: Record<Level, number>; // counted days per trust level
  byState: Record<StateCode, number>; // counted days per site state
  windowStart: ISODate; // today − 365 days
}

export interface WorkerSummary {
  worker: Worker;
  phoneMasked: string; // '+91 98xxxxx321' (§10 E45)
  progress: Progress;
  lastCall: { at: ISODateTime; outcome: CallOutcome } | null;
  openFlags: number;
}

/** A site this worker (or district) has used, for fuzzy matching and read-back (§7.4). */
export interface KnownSite {
  siteId: string;
  siteName: string;
  siteNameLatin: string;
  contractorId: string | null;
  contractorName: string | null;
  contractorNameLatin: string | null;
  lastWeek: ISODate | null;
  lastWorkType: WorkType | null;
  district: string | null;
  state: StateCode | null;
  /** Set on an entry that is another name (alias) for this site: siteName/siteNameLatin hold the alias,
   *  canonical* hold the site's own name (used when confirming the match with the worker). */
  canonicalName?: string;
  canonicalNameLatin?: string;
}

export type ProviderId = 'wispr' | 'sarvam' | 'gemini' | 'twilio' | 'voicematch';

/** One row of the provider status panel (§11). */
export interface ProviderStatus {
  id: ProviderId;
  label: string; // e.g. 'Wispr Flow (speech-to-text)'
  active: boolean;
  role: string; // what it does when active
  fallback: string; // what runs instead when inactive, e.g. 'Browser speech / typed input'
  message: string; // 'Active' | 'Key not set — using fallback' | 'Service off'
}
