/**
 * Dialog state machine (spec §4.1, §4.2, §4.4, §4.8, §6, §7, §10). PURE: no DB, no network,
 * no clock (time comes from ctx.now). The engine (engine.ts) loads the context, runs the
 * extractor, calls `step`, applies the returned effects and persists the session.
 *
 * Invariants:
 *  - Nothing is saved for a week until the worker says "haan" at the read-back (E3).
 *  - Onboarding creates the worker only at the very end; under-18 / over-60 store nothing.
 *  - The LAST prompt of every non-final turn is the question being asked; `state.step` names it.
 */
import type {
  Choice,
  DialogApi,
  DialogContext,
  Effect,
  Extraction,
  Flow,
  Intent,
  KnownSite,
  MergeCandidate,
  NewWorker,
  PromptOut,
  SessionState,
  StepResult,
  TurnInput,
  VoiceMatch,
  WeekLine,
  WorkType,
} from '@/contracts';
import { contractorStart, contractorStep } from './contractor';
import { WORK_TYPES } from '@/contracts';
import { extractRules, type WhichWrong } from './extract/rules';
import { detectIntent, STRONG_INTENTS } from './parse/intents';
import { detectQuestionBack } from './parse/questions';
import {
  extractContractorName,
  extractSiteName,
  isDontKnow,
  latinName,
  matchContractor,
  matchSite,
  MATCH_THRESHOLD,
  nameSimilarity,
} from './parse/names';
import { hasDevanagari, latinText } from './parse/normalize';
import { devaNumberWord } from './parse/numbers';
import { parseSlot, STATE_NAMES } from './parse/place';
import { WORK_TYPE_LABELS } from './parse/worktype';
import { parseYesNo } from './parse/yesno';
import { DAY_NAMES, prompt as P, spokenTime } from './prompts.hi';
import { expectsFor, fieldForStep } from './steps';
import { parseSpokenPhone, spellPhone } from './phone-number';

export const TARGET_DAYS = 90;
export const PHONE_CAP = 3;
const MAX_READBACK_LOOPS = 2;
const IST_MS = 330 * 60 * 1000;

// ───────────────────────── draft ─────────────────────────

interface LineDraft {
  siteId?: string;
  siteName?: string;
  siteNameLatin?: string;
  contractorId?: string;
  contractorName?: string;
  contractorNameLatin?: string;
  contractorUnknown?: boolean;
  days?: number;
  workType?: WorkType;
  contractorPhone?: string; // §4.7/F8 number the worker gave for this contractor
  contractorPhoneDeclined?: boolean;
  siteAlias?: string; // his own description of a site he confirmed is an existing one
}

/** "Kya yeh Sharma thekedar ki Bailey Road wali site hai?": an unmatched site description + a known contractor. */
interface AliasCandidate {
  siteId: string;
  siteName: string;
  siteNameLatin: string;
  contractorId: string;
  contractorName: string | null;
  contractorNameLatin: string | null;
}

interface PendingMatch {
  siteId: string;
  siteName: string;
  siteNameLatin: string;
  contractorId: string | null;
  contractorName: string | null;
  contractorNameLatin: string | null;
  source: 'worker' | 'district';
  spoken: string;
}

type FixField = WhichWrong;

/** B's private session draft (opaque to everyone else). */
export interface Draft {
  // weekly + onboarding site lines
  total?: number;
  lines?: LineDraft[];
  idx?: number;
  pending?: PendingMatch;
  isConstruction?: boolean;
  fix?: { field: FixField; idx: number };
  mismatches?: number;
  resumeStep?: string;
  someoneElse?: boolean; // engine redacts transcript text while set (§4.4)
  // onboarding
  consentAt?: string;
  name?: string;
  nameLatin?: string;
  father?: string;
  age?: number;
  village?: string | null;
  district?: string | null;
  state?: string | null;
  slot?: { day: number; time: string };
  noSite?: boolean;
  // day 2
  merge?: boolean; // §4.5 branch: "Kya aap pehle Hajri Call se jude the?" → haan
  mergeTried?: boolean;
  voice?: VoiceMatch; // worst voice-match seen on this call's turns (§9.4)
  summaryTotal?: number; // the 90-day summary's total, to read it again on request
  consentAsked?: boolean; // §4.7 contractor-consent question asked in this call
  consentFor?: { contractorId: string; contractorName: string };
  pendingTotal?: number; // counted total, held while the consent question is asked
  // contractor phone (§4.7/F8) + site aliases
  phoneAsked?: string[]; // contractor keys already asked about on this call
  phoneTries?: number;
  phoneCandidate?: string;
  rejectedSiteIds?: string[]; // sites he said "nahi" to on this call (never offered again)
  aliasCand?: AliasCandidate;
}

/** Onboarding-like flows: plain onboarding, and the §4.5 merge branch (which falls back to onboarding). */
/** Calls to a known worker about his own record: the weekly call and the review-result call. */
function workerFlow(s: SessionState): boolean {
  return s.flow === 'weekly' || s.flow === 'review';
}

function onb(s: SessionState): boolean {
  return s.flow === 'onboarding' || s.flow === 'merge';
}

function D(s: SessionState): Draft {
  return s.draft as Draft;
}

function lines(s: SessionState): LineDraft[] {
  const d = D(s);
  if (!d.lines) d.lines = [{}];
  return d.lines;
}

function cur(s: SessionState): LineDraft {
  const d = D(s);
  const ls = lines(s);
  const i = d.idx ?? 0;
  if (!ls[i]) ls[i] = {};
  return ls[i];
}

// ───────────────────────── helpers ─────────────────────────

const YESNO: Choice[] = [
  { value: 'haan', label: 'हाँ / Haan' },
  { value: 'na', label: 'ना / Na' },
];
const DEVA_DIGITS = '०१२३४५६७८९';
const dayChoices = (from: number): Choice[] =>
  Array.from({ length: 8 - from }, (_, k) => k + from).map((n) => ({ value: String(n), label: `${DEVA_DIGITS[n]} / ${n}` }));
const WORKTYPE_CHOICES: Choice[] = WORK_TYPES.map((w) => ({ value: w, label: `${WORK_TYPE_LABELS[w].deva} / ${WORK_TYPE_LABELS[w].en}` }));
const WHICH_WRONG_CHOICES: Choice[] = [
  { value: 'din', label: 'दिन / Days' },
  { value: 'site', label: 'साइट / Site' },
  { value: 'thekedar', label: 'ठेकेदार / Contractor' },
];
const STATE_CHOICES: Choice[] = ['BR', 'UP', 'JH', 'DL', 'HR', 'PB', 'OD'].map((c) => ({ value: STATE_NAMES[c].latin, label: `${STATE_NAMES[c].deva} / ${STATE_NAMES[c].latin}` }));
const SLOT_CHOICES: Choice[] = [
  { value: 'Ravivar shaam 7 baje', label: 'रविवार शाम 7 / Sunday 7 PM' },
  { value: 'Shanivar shaam 8 baje', label: 'शनिवार शाम 8 / Saturday 8 PM' },
  { value: 'Ravivar subah 9 baje', label: 'रविवार सुबह 9 / Sunday 9 AM' },
];

function go(s: SessionState, step: string): void {
  delete s.retries[s.step];
  s.step = step;
}

function end(s: SessionState, outcome: NonNullable<SessionState['outcome']>): void {
  s.done = true;
  s.outcome = outcome;
}

function workerNames(ctx: DialogContext): { latin: string; deva: string } {
  const spoken = ctx.worker?.nameSpoken ?? '';
  const latin = (ctx.worker?.nameLatin || latinName(spoken) || '').split(' ')[0] ?? '';
  const deva = hasDevanagari(spoken) ? spoken.trim().split(/\s+/)[0] : latin;
  return { latin, deva };
}

function greet(ctx: DialogContext): PromptOut {
  const n = workerNames(ctx);
  return P('week_days', { name: n.latin }, { name: n.deva });
}

function goodbye(ctx: DialogContext): PromptOut {
  const n = workerNames(ctx);
  return P('goodbye', { name: n.latin }, { name: n.deva });
}

function siteText(l: LineDraft): { text: string; deva: string } {
  const text = l.siteNameLatin || l.siteName || 'site';
  return { text, deva: l.siteName || text };
}

function contractorText(l: LineDraft): { text: string; deva: string; en: string; unknown: boolean } {
  if (l.contractorUnknown || !(l.contractorName || l.contractorNameLatin)) {
    return { text: 'thekedar ka naam pata nahi', deva: 'ठेकेदार का नाम पता नहीं', en: 'contractor unknown', unknown: true };
  }
  const text = l.contractorNameLatin || l.contractorName || '';
  return { text: `${text} thekedar`, deva: `${l.contractorName || text} ठेकेदार`, en: `contractor ${text}`, unknown: false };
}

/** §6 read-back. Single site → the exact §6 sentence; several sites → one clause per site. */
export function readbackPrompt(d: Draft): PromptOut {
  const ls = d.lines ?? [];
  const single = ls.length <= 1;
  const parts = ls.map((l) => {
    const days = single ? d.total ?? l.days ?? 0 : l.days ?? 0;
    const site = siteText(l);
    const c = contractorText(l);
    const wt = WORK_TYPE_LABELS[l.workType ?? 'other'];
    return {
      text: `${days} din, ${site.text}, ${c.text}, ${wt.latin} ka kaam`,
      deva: `${devaNumberWord(days)} दिन, ${site.deva}, ${c.deva}, ${wt.deva} का काम`,
      en: `${days} days, ${site.text}, ${c.en}, ${wt.en} work`,
    };
  });
  return {
    key: 'readback',
    text: `Is hafte: ${parts.map((p) => p.text).join('; ')}. Sahi hai? Haan ya na.`,
    deva: `इस हफ़्ते: ${parts.map((p) => p.deva).join('; ')}। सही है? हाँ या ना।`,
    en: `This week: ${parts.map((p) => p.en).join('; ')}. Correct? Yes or no.`,
  };
}

function confirmSitePrompt(p: PendingMatch): PromptOut {
  const vars = { site: p.siteNameLatin || p.siteName, contractor: p.contractorNameLatin || p.contractorName || '' };
  const dv = { site: p.siteName || vars.site, contractor: p.contractorName || vars.contractor };
  const variant = p.source === 'worker' ? (vars.contractor ? 'confirm_site' : 'confirm_site.only') : vars.contractor ? 'confirm_site.district' : 'confirm_site.district_only';
  return P(variant, vars, dv);
}

function aboutSite(l: LineDraft): PromptOut {
  const st = siteText(l);
  return P('about_site', { site: st.text }, { site: st.deva });
}

function isMulti(s: SessionState): boolean {
  return lines(s).length > 1;
}

/** The standard question for the current step (used after interruptions and re-asks). */
function questionFor(s: SessionState, ctx: DialogContext): PromptOut[] {
  const d = D(s);
  switch (s.step) {
    case 'week_days':
      return [P('week_days.short')];
    case 'fix_days':
      return [P('week_days.fix')];
    case 'week_site':
      if (d.fix && isMulti(s)) return [aboutSite(cur(s)), P('week_site')];
      return [(d.idx ?? 0) > 0 && !d.fix ? P('week_site.next') : P('week_site')];
    case 'confirm_site':
      return d.pending ? [confirmSitePrompt(d.pending)] : [P('week_site')];
    case 'week_contractor':
      return d.fix && isMulti(s) ? [aboutSite(cur(s)), P('week_contractor')] : [P('week_contractor')];
    case 'site_days': {
      const st = siteText(cur(s));
      return [P('site_days', { site: st.text }, { site: st.deva })];
    }
    case 'week_work_type':
      return isMulti(s) ? [aboutSite(cur(s)), P('week_work_type')] : [P('week_work_type')];
    case 'readback':
      return [readbackPrompt(d)];
    case 'someone_else': {
      const n = workerNames(ctx);
      return [P('someone_else', { name: n.latin }, { name: n.deva })];
    }
    case 'onboard_readback':
      return [onboardReadback(d)];
    case 'contractor_consent':
      return [P('contractor_consent', { contractor: d.consentFor?.contractorName ?? '' })];
    case 'contractor_phone': {
      const c = contractorTexts(cur(s));
      return [P('contractor_phone_ask', { contractor: c.text }, { contractor: c.deva })];
    }
    case 'contractor_phone_confirm':
      return [P('contractor_phone_confirm', { number: spellPhone(d.phoneCandidate ?? '') })];
    case 'confirm_alias_site': {
      const a = d.aliasCand;
      if (!a) return [P('week_site')];
      const ct = a.contractorNameLatin || a.contractorName || '';
      return [P('confirm_alias_site', { contractor: ct, site: a.siteNameLatin || a.siteName }, { contractor: a.contractorName || ct, site: a.siteName || a.siteNameLatin })];
    }
    default:
      return [P(s.step)];
  }
}

function choicesFor(s: SessionState, ctx: DialogContext): Choice[] {
  switch (s.step) {
    case 'week_days':
    case 'fix_days':
      return dayChoices(0);
    case 'site_days':
      return dayChoices(1);
    case 'week_work_type':
      return WORKTYPE_CHOICES;
    case 'which_wrong':
      return WHICH_WRONG_CHOICES;
    case 'week_site':
    case 'ask_current_site': {
      const src = (onb(s) ? ctx.districtSites : ctx.knownSites).filter((k) => !k.canonicalName);
      const names = [...new Set(src.map((k) => k.siteNameLatin || k.siteName).filter(Boolean))];
      return names.slice(0, 6).map((n) => ({ value: n, label: n }));
    }
    case 'week_contractor':
    case 'ask_munshi': {
      const names = [...new Set([...ctx.knownSites, ...ctx.districtSites].map((k) => k.contractorNameLatin || k.contractorName).filter((x): x is string => !!x))];
      return [...names.slice(0, 5).map((n) => ({ value: n, label: n })), { value: 'pata nahi', label: 'पता नहीं / Don’t know' }];
    }
    case 'ask_state':
      return STATE_CHOICES;
    case 'ask_slot':
      return SLOT_CHOICES;
    default:
      return expectsFor(s.step) === 'yesno' ? YESNO : [];
  }
}

function result(s: SessionState, ctx: DialogContext, say: PromptOut[], effects: Effect[] = [], question?: PromptOut[]): StepResult {
  if (s.done) return { prompts: say, sessionState: s, effects, expects: 'none', choices: [] };
  return {
    prompts: [...say, ...(question ?? questionFor(s, ctx))],
    sessionState: s,
    effects,
    expects: expectsFor(s.step),
    choices: choicesFor(s, ctx),
  };
}

/**
 * After how many unclear answers at ONE question the call ends politely (E8/E25): the button / keypad
 * prompt gets two tries, then we stop instead of looping forever and call back tomorrow.
 */
const UNCLEAR_END: Record<'days' | 'yesno' | 'choice' | 'text', number> = { days: 5, yesno: 4, choice: 5, text: 4 };

/** Too many unclear answers at one question: end politely; weekly / review calls are retried tomorrow. */
function unclearEnd(s: SessionState, ctx: DialogContext): StepResult {
  const effects: Effect[] = [];
  const workerId = s.workerId ?? ctx.worker?.id;
  if (s.flow === 'weekly' && workerId) effects.push({ type: 'scheduleCall', workerId, purpose: 'retry', dueAt: addHours(ctx.now, 24), attempt: 2 });
  if (s.flow === 'review' && workerId) effects.push({ type: 'scheduleCall', workerId, purpose: 'review', dueAt: addHours(ctx.now, 24), attempt: 0 });
  if (onb(s)) s.draft = {};
  end(s, 'dropped');
  return result(s, ctx, [P(workerFlow(s) ? 'unclear_end' : 'unclear_end.onboarding')], effects);
}

/** Re-ask the current question. Spec: never more than 2 re-asks, then keypad / buttons, then end (UNCLEAR_END). */
function reask(s: SessionState, ctx: DialogContext, kind: 'days' | 'yesno' | 'choice' | 'text', specific: PromptOut[] = []): StepResult {
  const r = (s.retries[s.step] = (s.retries[s.step] ?? 0) + 1);
  if (r >= UNCLEAR_END[kind]) return unclearEnd(s, ctx);
  const phone = s.channel === 'phone';
  if (kind === 'days') {
    if (r <= 2) return result(s, ctx, [], [], specific.length ? specific : [P('repeat_simpler')]);
    const keep = specific.filter((p) => p.key === 'too_many_days');
    return result(s, ctx, [], [], [...keep, P(phone ? 'keypad_fallback' : 'button_fallback')]);
  }
  if (kind === 'yesno') {
    if (r <= 1) return result(s, ctx, [P('not_understood')]);
    return result(s, ctx, [P(phone ? 'keypad_fallback.yesno' : 'button_fallback.yesno')]);
  }
  if (kind === 'choice') {
    if (r <= 2) return result(s, ctx, [P('not_understood')]);
    return result(s, ctx, [P('button_fallback.choice')]);
  }
  return result(s, ctx, [], [], specific.length ? specific : [P('not_understood'), ...questionFor(s, ctx)]);
}

function addHours(iso: string, h: number): string {
  return new Date(Date.parse(iso) + h * 3600_000).toISOString();
}

/** Next IST occurrence of (day, HH:MM) at least 30 minutes from now; day null = tomorrow. */
export function nextSlotIso(nowIso: string, day: number | null, time: string): string {
  const now = Date.parse(nowIso);
  const local = new Date(now + IST_MS);
  const [h, m] = time.split(':').map(Number);
  for (let add = day === null ? 1 : 0; add <= 8; add++) {
    const cand = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + add, h || 0, m || 0) - IST_MS;
    const candDay = new Date(cand + IST_MS).getUTCDay();
    if (cand > now + 30 * 60_000 && (day === null || candDay === day)) return new Date(cand).toISOString();
  }
  return addHours(nowIso, 24);
}

function istHHMM(iso: string): string {
  const d = new Date(Date.parse(iso) + IST_MS);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

// ───────────────────────── weekly: saving + progress ─────────────────────────

function toWeekLines(d: Draft): WeekLine[] {
  const ls = d.lines ?? [];
  return ls.map((l) => ({
    ...(l.siteId ? { siteId: l.siteId } : {}),
    siteName: l.siteName ?? '',
    siteNameLatin: l.siteNameLatin ?? latinName(l.siteName ?? ''),
    ...(l.contractorId ? { contractorId: l.contractorId } : {}),
    ...(l.contractorName ? { contractorName: l.contractorName } : {}),
    ...(l.contractorName || l.contractorNameLatin ? { contractorNameLatin: l.contractorNameLatin ?? latinName(l.contractorName ?? '') } : {}),
    contractorUnknown: !!l.contractorUnknown || !(l.contractorName || l.contractorNameLatin),
    days: ls.length === 1 ? d.total ?? l.days ?? 0 : l.days ?? 0,
    workType: l.workType ?? 'other',
    ...(l.contractorPhone ? { contractorPhone: l.contractorPhone } : {}),
    ...(l.contractorPhoneDeclined ? { contractorPhoneDeclined: true } : {}),
    ...(l.siteAlias ? { siteAlias: l.siteAlias } : {}),
  }));
}

function saveEffect(s: SessionState, ctx: DialogContext, isConstruction: boolean, weekLines: WeekLine[]): Effect[] {
  const workerId = s.workerId ?? ctx.worker?.id;
  if (!workerId) return [];
  const voice = D(s).voice;
  return [
    { type: 'saveEntry', workerId, weekStart: s.weekStart, isConstruction, lines: weekLines, channel: s.channel, callId: s.callId, ...(voice ? { voiceMatch: voice } : {}) },
  ];
}

function summaryPrompt(s: SessionState, ctx: DialogContext, total: number): PromptOut {
  const sites = new Set<string>();
  const contractors = new Set<string>();
  for (const k of ctx.knownSites) {
    sites.add(k.siteId);
    if (k.contractorId) contractors.add(k.contractorId);
  }
  for (const l of D(s).lines ?? []) {
    if (!l.siteName && !l.siteId) continue;
    sites.add(l.siteId ?? `new:${(l.siteNameLatin || l.siteName || '').toLowerCase()}`);
    if (l.contractorId) contractors.add(l.contractorId);
    else if (l.contractorName && !l.contractorUnknown) contractors.add(`new:${(l.contractorNameLatin || l.contractorName).toLowerCase()}`);
  }
  return P('eligible_summary', { sites: sites.size, contractors: contractors.size, total });
}

/** After a save (or a 0-day record): progress line, then the 90-day path or goodbye. */
function afterSave(s: SessionState, ctx: DialogContext, say: PromptOut[], effects: Effect[], weekCountedDays: number): StepResult {
  const total = ctx.countedDaysExcludingWeek + weekCountedDays;
  const remaining = Math.max(0, TARGET_DAYS - total);
  say.push(remaining > 0 ? P('progress', { total, remaining }) : P('progress.done', { total }));
  const d = D(s);
  const ask = ctx.askContractorConsent;
  if (ask && !d.consentAsked && (s.workerId || ctx.worker?.id)) {
    // §4.7: ask once, after the save; the answer never affects this week's entry.
    d.consentAsked = true;
    d.consentFor = ask;
    d.pendingTotal = total;
    go(s, 'contractor_consent');
    return result(s, ctx, say, effects);
  }
  return afterProgress(s, ctx, say, effects, total);
}

/** Eligibility path (§4.8) or goodbye, once progress has been spoken. */
function afterProgress(s: SessionState, ctx: DialogContext, say: PromptOut[], effects: Effect[], total: number): StepResult {
  const age = ctx.worker?.age;
  const decl = ctx.latestDeclaration;
  if (s.flow === 'weekly' && total >= TARGET_DAYS && decl && (s.workerId || ctx.worker?.id)) {
    // Already past 90 with a code (E34): no second "Badhai ho", no summary, and the code is not read
    // on every call. He is asked once; "haan" issues a fresh code from the latest entries.
    const rest = say.filter((p) => p.key !== 'progress'); // the line below already says the total
    rest.push(P(decl.expired ? 'already_eligible.expired' : 'already_eligible', { total }));
    go(s, 'code_offer');
    return result(s, ctx, rest, effects);
  }
  if (total >= TARGET_DAYS && age != null && age >= 18 && age <= 60 && (s.workerId || ctx.worker?.id)) {
    say.push(P('eligible'), summaryPrompt(s, ctx, total));
    D(s).summaryTotal = total; // "phir se boliye" at the summary reads it again
    go(s, 'eligible_confirm');
    return result(s, ctx, say, effects);
  }
  say.push(goodbye(ctx));
  end(s, 'completed');
  return result(s, ctx, say, effects);
}

/** At the summary the worker says older weeks are wrong: flag for a helper's review, no code (§5, F3). */
function olderWeeksDisputed(s: SessionState, ctx: DialogContext): StepResult {
  const workerId = s.workerId ?? ctx.worker?.id;
  end(s, 'completed');
  return result(
    s,
    ctx,
    [P('earlier_weeks_review'), goodbye(ctx)],
    workerId
      ? [{ type: 'flag', flagType: 'record_disputed', severity: 'warn', workerId, detail: 'At the 90-day summary the worker said earlier weeks are wrong; review before printing a declaration' }]
      : [],
  );
}

/**
 * Review-result call (after a helper resolved a disputed record): say the record was checked, the
 * current total, then the 90-day summary if he is eligible (or goodbye). Nothing is logged on this call.
 */
function reviewStart(s: SessionState, ctx: DialogContext, pre: PromptOut[] = []): StepResult {
  const n = workerNames(ctx);
  const total = ctx.countedDaysTotal ?? ctx.countedDaysExcludingWeek;
  const remaining = Math.max(0, TARGET_DAYS - total);
  const say = [...pre, P('review_done', { name: n.latin }, { name: n.deva }), remaining > 0 ? P('progress', { total, remaining }) : P('progress.done', { total })];
  return afterProgress(s, ctx, say, [], total);
}

function zeroDays(s: SessionState, ctx: DialogContext): StepResult {
  const d = D(s);
  d.total = 0;
  d.lines = [];
  d.fix = undefined;
  const effects = saveEffect(s, ctx, true, [{ siteName: '', siteNameLatin: '', contractorUnknown: true, days: 0, workType: 'other' }]);
  return afterSave(s, ctx, [P('zero_days')], effects, 0);
}

function mismatch(s: SessionState, ctx: DialogContext): StepResult {
  const d = D(s);
  d.mismatches = (d.mismatches ?? 0) + 1;
  d.fix = undefined;
  d.pending = undefined;
  if (d.mismatches >= 2) {
    // Second mismatch: maybe the total itself was wrong. Start the week again.
    d.mismatches = 0;
    d.total = undefined;
    d.lines = [{}];
    d.idx = 0;
    go(s, 'week_days');
    return result(s, ctx, [P('sites_mismatch')]);
  }
  d.lines = [{}];
  d.idx = 0;
  go(s, 'week_site');
  return result(s, ctx, [P('sites_mismatch')]);
}

function stepForFix(s: SessionState, field: FixField): string {
  if (field === 'days') return isMulti(s) ? 'site_days' : 'fix_days';
  if (field === 'site') return 'week_site';
  if (field === 'contractor') return 'week_contractor';
  return 'week_work_type';
}

/** Advance the which_wrong correction loop to the next site line, or back to the read-back. */
function nextFix(s: SessionState, ctx: DialogContext, say: PromptOut[] = []): StepResult {
  const d = D(s);
  const f = d.fix!;
  const ls = lines(s);
  if (f.idx + 1 < ls.length) {
    f.idx++;
    d.idx = f.idx;
    go(s, stepForFix(s, f.field));
    return result(s, ctx, say);
  }
  if (f.field === 'days' && ls.length > 1) {
    const sum = ls.reduce((a, l) => a + (l.days ?? 0), 0);
    if (sum > 7) {
      f.idx = 0;
      d.idx = 0;
      go(s, 'site_days');
      return result(s, ctx, [...say, P('too_many_days')]);
    }
    d.total = sum;
  }
  d.fix = undefined;
  d.idx = 0;
  go(s, 'readback');
  return result(s, ctx, say);
}

/** A site line has its site + contractor: ask for the contractor's number once (if needed), then go on. */
function afterContractor(s: SessionState, ctx: DialogContext, say: PromptOut[] = []): StepResult {
  const d = D(s);
  if (d.fix) return nextFix(s, ctx, say);
  const ask = maybeAskPhone(s, ctx, say);
  if (ask) return ask;
  return continueAfterContractor(s, ctx, say);
}

/**
 * §4.7/F8: the first time a worker names a contractor he hasn't given (or declined) a number for,
 * ask once, optionally. Contractor calls use a number only once 3+ independent workers gave it.
 */
function maybeAskPhone(s: SessionState, ctx: DialogContext, say: PromptOut[]): StepResult | null {
  const d = D(s);
  const l = cur(s);
  if (!ctx.contractorPhoneKnown) return null; // the engine opts in by passing the list (the pure dialog tests don't)
  if (l.contractorUnknown || !(l.contractorName || l.contractorId) || l.contractorPhone || l.contractorPhoneDeclined) return null;
  if (l.contractorId && (ctx.contractorPhoneKnown ?? []).includes(l.contractorId)) return null;
  const key = l.contractorId ?? `name:${(l.contractorNameLatin || latinName(l.contractorName ?? '')).toLowerCase()}`;
  if ((d.phoneAsked ?? []).includes(key)) return null;
  d.phoneAsked = [...(d.phoneAsked ?? []), key];
  d.phoneTries = 0;
  d.phoneCandidate = undefined;
  go(s, 'contractor_phone');
  return result(s, ctx, say);
}

function contractorTexts(l: LineDraft): { text: string; deva: string } {
  const text = l.contractorNameLatin || latinName(l.contractorName ?? '') || l.contractorName || '';
  return { text, deva: l.contractorName || text };
}

function continueAfterContractor(s: SessionState, ctx: DialogContext, say: PromptOut[] = []): StepResult {
  const d = D(s);
  if (onb(s)) {
    go(s, 'week_work_type');
    return result(s, ctx, say);
  }
  const i = d.idx ?? 0;
  if (i === 0) {
    if ((d.total ?? 0) <= 1) {
      lines(s)[0].days = d.total ?? 0;
      go(s, 'week_is_construction');
    } else go(s, 'week_more_sites'); // §4.2 step 3: only worth asking when > 1 day
  } else go(s, 'site_days');
  return result(s, ctx, say);
}

function applySiteAnswer(s: SessionState, ctx: DialogContext, ext: Extraction, said: string): StepResult {
  const d = D(s);
  const name = (typeof ext.value === 'string' && ext.value.trim()) || extractSiteName(said);
  if (!name) return reask(s, ctx, 'text', [P('week_site.again')]);
  if (onb(s) && noCurrentSite(said)) {
    // "abhi koi site nahi" → no current site
    d.noSite = true;
    d.lines = [];
    go(s, 'onboard_readback');
    return result(s, ctx, []);
  }
  const m = matchSite(name, s.flow === 'weekly' ? ctx.knownSites : [], ctx.districtSites);
  if (m) {
    d.pending = pendingFrom(m.site, m.source, name);
    go(s, 'confirm_site');
    return result(s, ctx, []);
  }
  setNewSite(cur(s), name);
  if (d.fix) return nextFix(s, ctx);
  go(s, 'week_contractor');
  return result(s, ctx, []);
}

/** Onboarding: "abhi koi site nahi", "kaam nahi hai" → no current site. */
function noCurrentSite(said: string): boolean {
  if (parseYesNo(said).value !== false) return false;
  const rest = latinText(said)
    .split(' ')
    .filter((t) => !['nahi', 'nahin', 'nai', 'na', 'koi', 'abhi', 'kahin', 'kahi', 'khali', 'kuch', 'kuchh', 'site', 'kaam', 'kam', 'hai', 'par', 'pe', 'mein', 'no', 'ji', 'filhal', 'bhi', 'mila', 'chal', 'raha'].includes(t));
  return rest.length === 0;
}

function pendingFrom(k: KnownSite, source: 'worker' | 'district', spoken: string): PendingMatch {
  return {
    siteId: k.siteId,
    // An alias entry matched: confirm with the site's real name ("Bailey Road wali site").
    siteName: k.canonicalName ?? k.siteName,
    siteNameLatin: k.canonicalNameLatin ?? k.siteNameLatin,
    contractorId: k.contractorId,
    contractorName: k.contractorName,
    contractorNameLatin: k.contractorNameLatin,
    source,
    spoken,
  };
}

function setNewSite(l: LineDraft, name: string): void {
  l.siteId = undefined;
  l.siteName = name;
  l.siteNameLatin = latinName(name);
}

// ───────────────────────── onboarding helpers ─────────────────────────

function placeText(d: Draft): string {
  return [d.village, d.district ? `zila ${d.district}` : null].filter(Boolean).join(', ');
}

function onboardReadback(d: Draft): PromptOut {
  const st = d.state ? STATE_NAMES[d.state] : null;
  const place = placeText(d) || 'gaon pata nahi';
  return P(
    'onboard_readback',
    { name: d.name ?? '', father: d.father ?? '-', age: d.age ?? 0, place, state: st?.latin ?? '' },
    { place: [d.village, d.district ? `ज़िला ${d.district}` : null].filter(Boolean).join(', ') || place, state: st?.deva ?? '' },
  );
}

function newWorkerFrom(d: Draft): NewWorker {
  const l = (d.lines ?? [])[0];
  const slot = d.slot ?? { day: 0, time: '19:00' };
  return {
    nameSpoken: d.name ?? '',
    nameLatin: d.nameLatin ?? latinName(d.name ?? ''),
    fatherNameSpoken: d.father ?? null,
    age: d.age ?? 0,
    village: d.village ?? null,
    district: d.district ?? null,
    homeState: d.state ?? null,
    workState: d.state ?? null,
    preferredDay: slot.day,
    preferredTime: slot.time,
    referralSource: null,
    consentAt: d.consentAt ?? new Date(0).toISOString(),
    ...(l && l.siteName && !d.noSite
      ? {
          currentSite: {
            ...(l.siteId ? { siteId: l.siteId } : {}),
            siteName: l.siteName,
            siteNameLatin: l.siteNameLatin ?? latinName(l.siteName),
            ...(l.contractorId ? { contractorId: l.contractorId } : {}),
            ...(l.contractorName ? { contractorName: l.contractorName, contractorNameLatin: l.contractorNameLatin ?? latinName(l.contractorName) } : {}),
            ...(l.workType ? { workType: l.workType } : {}),
            ...(l.contractorPhone ? { contractorPhone: l.contractorPhone } : {}),
            ...(l.contractorPhoneDeclined ? { contractorPhoneDeclined: true } : {}),
            ...(l.siteAlias ? { siteAlias: l.siteAlias } : {}),
          },
        }
      : {}),
  };
}

function echo(value: string, deva?: string): PromptOut {
  return P('echo', { value }, deva ? { value: deva } : {});
}

// ───────────────────────── intents ─────────────────────────

const TEXT_FIELDS = new Set(['site', 'contractor', 'name', 'village', 'state', 'slot']);

function handleIntent(s: SessionState, ctx: DialogContext, intent: Intent | null, ext: Extraction): StepResult | null {
  if (!intent) return null;
  const d = D(s);
  const field = fieldForStep(s.step);
  if (intent === 'code_request') {
    if (!workerFlow(s) || s.step === 'code_offer') return null; // at the offer "mera code" means haan
    return codeRequest(s, ctx);
  }
  if (intent === 'stop_calls' || intent === 'delete_data') {
    if (s.step === 'confirm_delete_1' || s.step === 'confirm_delete_2') return null;
    if (s.step === 'consent') return finishDecline(s, ctx);
    d.resumeStep = s.step;
    go(s, 'confirm_delete_1');
    return result(s, ctx, []);
  }
  if (intent === 'someone_else') {
    if (!workerFlow(s) || s.step === 'someone_else' || s.step === 'ask_better_time') return null;
    // Never log entries from another person's answers: drop everything collected so far.
    s.draft = { lines: [{}], idx: 0, someoneElse: true } satisfies Draft;
    s.readbackLoops = 0;
    go(s, 'someone_else');
    return result(s, ctx, []);
  }
  if (intent === 'faq_labour_card' || intent === 'human_help') {
    return result(s, ctx, [P(intent)]);
  }
  // off_topic / abuse: only when the answer itself didn't parse (or the step takes free text).
  const valueOk = ext.value !== null && ext.value !== undefined && ext.confidence > 0.5 && !TEXT_FIELDS.has(field);
  if (valueOk) return null;
  s.offTopicCount += 1;
  if (s.offTopicCount >= 2) {
    if (onb(s)) s.draft = {};
    end(s, 'dropped');
    return result(s, ctx, [P('off_topic_end')]);
  }
  return result(s, ctx, [P('off_topic', { repeat_question: '' })]);
}

/** E34: "mera code" → read the latest code twice (regenerate if expired), then repeat the question. */
function codeRequest(s: SessionState, ctx: DialogContext): StepResult {
  const decl = ctx.latestDeclaration;
  const workerId = s.workerId ?? ctx.worker?.id;
  if (decl && !decl.expired) return result(s, ctx, [P('code_read', { code: decl.code })]);
  if (decl && decl.expired && workerId) {
    // The engine replaces code_pending with the new code (or declaration_failed).
    return result(s, ctx, [P('code_pending')], [{ type: 'generateDeclaration', workerId, ...(ctx.worker?.workState ? { state: ctx.worker.workState } : {}) }]);
  }
  const total = s.flow === 'review' ? ctx.countedDaysTotal ?? ctx.countedDaysExcludingWeek : ctx.countedDaysExcludingWeek;
  const remaining = Math.max(0, TARGET_DAYS - total);
  return result(s, ctx, [P('no_code'), remaining > 0 ? P('progress', { total, remaining }) : P('progress.done', { total })]);
}

/** §4.5 step 4: does the "last site / contractor" answer match one candidate's recent sites? */
export function matchMergeCandidate(answer: string, candidates: MergeCandidate[]): { candidate: MergeCandidate; score: number } | null {
  let best: { candidate: MergeCandidate; score: number } | null = null;
  for (const c of candidates) {
    for (const ls of c.lastSites) {
      const score = Math.max(
        nameSimilarity(answer, ls.siteNameLatin || ''),
        nameSimilarity(answer, ls.siteName || ''),
        ls.contractorNameLatin ? nameSimilarity(answer, ls.contractorNameLatin) : 0,
        ls.contractorName ? nameSimilarity(answer, ls.contractorName) : 0,
      );
      if (score >= MATCH_THRESHOLD && (!best || score > best.score)) best = { candidate: c, score };
    }
  }
  return best;
}

function finishDecline(s: SessionState, ctx: DialogContext): StepResult {
  s.draft = {};
  end(s, 'declined');
  return result(s, ctx, [P('consent_declined')], s.phone ? [{ type: 'doNotCall', phone: s.phone }] : []);
}

// ───────────────────────── the step handlers ─────────────────────────

function handleStep(s: SessionState, ctx: DialogContext, ext: Extraction, said: string): StepResult {
  const d = D(s);
  const yn = ext.field === 'yesno' ? (typeof ext.value === 'boolean' ? ext.value : null) : null;

  switch (s.step) {
    // ── weekly ──
    case 'week_days':
    case 'fix_days': {
      const v = typeof ext.value === 'number' ? ext.value : null;
      if (ext.ambiguous) return reask(s, ctx, 'days', [P('exact_number')]);
      if (v === null || v < 0) return reask(s, ctx, 'days', [P('repeat_simpler')]);
      if (v > 7) return reask(s, ctx, 'days', [P('too_many_days')]);
      if (v === 0) return zeroDays(s, ctx);
      d.total = v;
      if (s.step === 'week_days') {
        d.lines = [{}];
        d.idx = 0;
        d.fix = undefined;
        go(s, 'week_site');
        return result(s, ctx, []);
      }
      lines(s)[0].days = v;
      if (!d.fix) d.fix = { field: 'days', idx: 0 };
      return nextFix(s, ctx);
    }

    case 'week_site':
    case 'ask_current_site':
      return applySiteAnswer(s, ctx, ext, said);

    case 'confirm_site': {
      const p = d.pending;
      if (!p) {
        go(s, onb(s) ? 'ask_current_site' : 'week_site');
        return result(s, ctx, []);
      }
      if (yn === null) return reask(s, ctx, 'yesno');
      const l = cur(s);
      d.pending = undefined;
      if (yn) {
        l.siteId = p.siteId;
        l.siteName = p.siteName;
        l.siteNameLatin = p.siteNameLatin;
        if (p.contractorId) {
          l.contractorId = p.contractorId;
          l.contractorName = p.contractorName ?? undefined;
          l.contractorNameLatin = p.contractorNameLatin ?? undefined;
          l.contractorUnknown = false;
        }
        if (d.fix) return nextFix(s, ctx);
        if (p.contractorId) return afterContractor(s, ctx);
        go(s, 'week_contractor');
        return result(s, ctx, []);
      }
      d.rejectedSiteIds = [...(d.rejectedSiteIds ?? []), p.siteId];
      setNewSite(l, p.spoken);
      if (d.fix) return nextFix(s, ctx);
      go(s, 'week_contractor');
      return result(s, ctx, []);
    }

    case 'week_contractor':
    case 'ask_munshi': {
      const l = cur(s);
      const dontKnow = isDontKnow(said) || (ext.value === null && ext.confidence >= 0.8);
      if (dontKnow) {
        if (s.step === 'week_contractor') {
          go(s, 'ask_munshi');
          return result(s, ctx, []);
        }
        l.contractorId = undefined;
        l.contractorName = undefined;
        l.contractorNameLatin = undefined;
        l.contractorUnknown = true; // §7.4, E12
        return afterContractor(s, ctx);
      }
      const name = (typeof ext.value === 'string' && ext.value.trim()) || extractContractorName(said);
      if (!name) return reask(s, ctx, 'text', [P('repeat_name'), ...questionFor(s, ctx)]);
      const m = matchContractor(name, [...ctx.knownSites, ...ctx.districtSites]);
      l.contractorId = m?.contractorId;
      l.contractorName = m ? m.name : name;
      l.contractorNameLatin = m ? m.nameLatin : latinName(name);
      l.contractorUnknown = false;
      // The site description matched nothing, but this contractor has a site in the district:
      // "Kya yeh Sharma thekedar ki Bailey Road wali site hai?" (same place, described differently).
      if (!l.siteId && l.siteName && !d.fix && m?.contractorId) {
        const k = [...ctx.knownSites, ...ctx.districtSites].find(
          (x) => x.contractorId === m.contractorId && !x.canonicalName && !(d.rejectedSiteIds ?? []).includes(x.siteId),
        );
        if (k) {
          d.aliasCand = {
            siteId: k.siteId,
            siteName: k.siteName,
            siteNameLatin: k.siteNameLatin,
            contractorId: m.contractorId,
            contractorName: k.contractorName,
            contractorNameLatin: k.contractorNameLatin,
          };
          go(s, 'confirm_alias_site');
          return result(s, ctx, []);
        }
      }
      return afterContractor(s, ctx);
    }

    case 'confirm_alias_site': {
      const a = d.aliasCand;
      const l = cur(s);
      if (!a) return afterContractor(s, ctx);
      if (yn === null) return reask(s, ctx, 'yesno');
      d.aliasCand = undefined;
      if (yn) {
        l.siteAlias = l.siteName; // his description becomes another name for the site
        l.siteId = a.siteId;
        l.siteName = a.siteName;
        l.siteNameLatin = a.siteNameLatin;
        l.contractorId = a.contractorId;
        if (a.contractorName) l.contractorName = a.contractorName;
        if (a.contractorNameLatin) l.contractorNameLatin = a.contractorNameLatin;
      } else {
        d.rejectedSiteIds = [...(d.rejectedSiteIds ?? []), a.siteId];
      }
      return afterContractor(s, ctx);
    }

    case 'contractor_phone': {
      const l = cur(s);
      const phone = parseSpokenPhone(said);
      if (phone) {
        d.phoneCandidate = phone;
        go(s, 'contractor_phone_confirm');
        return result(s, ctx, []);
      }
      if (isDontKnow(said) || parseYesNo(said).value === false) {
        l.contractorPhoneDeclined = true; // never asked about this contractor again; no penalty
        return continueAfterContractor(s, ctx, [P('contractor_phone_skip')]);
      }
      d.phoneTries = (d.phoneTries ?? 0) + 1;
      if (d.phoneTries >= 2) return continueAfterContractor(s, ctx, [P('contractor_phone_later')]);
      return result(s, ctx, [], [], [P('contractor_phone_retry')]);
    }

    case 'contractor_phone_confirm': {
      if (yn === null) return reask(s, ctx, 'yesno');
      const l = cur(s);
      if (yn && d.phoneCandidate) {
        l.contractorPhone = d.phoneCandidate;
        d.phoneCandidate = undefined;
        return continueAfterContractor(s, ctx, [P('contractor_phone_saved')]);
      }
      d.phoneCandidate = undefined;
      d.phoneTries = (d.phoneTries ?? 0) + 1;
      if (d.phoneTries >= 2) return continueAfterContractor(s, ctx, [P('contractor_phone_later')]);
      go(s, 'contractor_phone');
      return result(s, ctx, [], [], [P('contractor_phone_retry')]);
    }

    case 'week_more_sites': {
      if (yn === null) return reask(s, ctx, 'yesno');
      const ls = lines(s);
      const total = d.total ?? 0;
      if (yn) {
        if (ls[0].days === undefined) {
          d.idx = 0;
          go(s, 'site_days');
          return result(s, ctx, []);
        }
        if (ls.length >= total) return mismatch(s, ctx);
        ls.push({});
        d.idx = ls.length - 1;
        go(s, 'week_site');
        return result(s, ctx, []);
      }
      if (ls.length === 1) {
        ls[0].days = total;
        go(s, 'week_is_construction');
        return result(s, ctx, []);
      }
      const sum = ls.reduce((a, l) => a + (l.days ?? 0), 0);
      if (sum !== total) return mismatch(s, ctx);
      go(s, 'week_is_construction');
      return result(s, ctx, []);
    }

    case 'site_days': {
      const v = typeof ext.value === 'number' ? ext.value : null;
      if (ext.ambiguous) return reask(s, ctx, 'days', [P('exact_number')]);
      if (v === null || v < 1) return reask(s, ctx, 'days', [P('repeat_simpler'), ...questionFor(s, ctx)]);
      if (v > 7) return reask(s, ctx, 'days', [P('too_many_days')]);
      const ls = lines(s);
      cur(s).days = v;
      if (d.fix) return nextFix(s, ctx);
      const total = d.total ?? 0;
      const sum = ls.reduce((a, l) => a + (l.days ?? 0), 0);
      if (sum > total) return mismatch(s, ctx);
      if (sum === total) {
        // (all days at the first site after all → a single-site week)
        go(s, 'week_is_construction');
        return result(s, ctx, []);
      }
      if (ls.length === 1) {
        ls.push({});
        d.idx = 1;
        go(s, 'week_site');
        return result(s, ctx, []);
      }
      go(s, 'week_more_sites');
      return result(s, ctx, []);
    }

    case 'week_is_construction': {
      if (yn === null) return reask(s, ctx, 'yesno');
      d.isConstruction = yn;
      if (yn) {
        d.idx = 0;
        if (d.fix) d.fix.idx = 0;
        go(s, 'week_work_type');
        return result(s, ctx, []);
      }
      // F9 / E16: logged, not counted, and the worker is told.
      for (const l of lines(s)) l.workType = 'other';
      d.fix = undefined;
      d.idx = 0;
      go(s, 'readback');
      return result(s, ctx, [P('non_construction')]);
    }

    case 'week_work_type': {
      const v = typeof ext.value === 'string' && (WORK_TYPES as readonly string[]).includes(ext.value) ? (ext.value as WorkType) : null;
      if (!v || ext.ambiguous) return reask(s, ctx, 'choice');
      cur(s).workType = v;
      if (onb(s)) {
        go(s, 'onboard_readback');
        return result(s, ctx, []);
      }
      if (d.fix) return nextFix(s, ctx);
      const i = d.idx ?? 0;
      if (i + 1 < lines(s).length) {
        d.idx = i + 1;
        go(s, 'week_work_type');
        return result(s, ctx, []);
      }
      d.idx = 0;
      go(s, 'readback');
      return result(s, ctx, []);
    }

    case 'readback': {
      if (yn === null) return reask(s, ctx, 'yesno');
      if (yn) {
        const isConstruction = d.isConstruction !== false;
        const effects = saveEffect(s, ctx, isConstruction, toWeekLines(d));
        return afterSave(s, ctx, [P('saved')], effects, isConstruction ? d.total ?? 0 : 0);
      }
      s.readbackLoops += 1;
      if (s.readbackLoops > MAX_READBACK_LOOPS) {
        end(s, 'dropped'); // E24: nothing saved; he can give a missed call later
        return result(s, ctx, [P('try_later')]);
      }
      go(s, 'which_wrong');
      return result(s, ctx, []);
    }

    case 'which_wrong': {
      const t = ` ${latinText(said)} `;
      // "kuch nahi, sahi hai" / "sab sahi": nothing is wrong after all → read the week back again.
      if (/\b(kuch|kuchh|kuchch)\s+(nahi|nahin|nai)\b|\b(sab|sabhi|sara|saara)\s+(sahi|theek|thik)\b|^\s*(sahi|theek|thik)(\s+(hai|tha))?\s*$|\bkoi\s+(galti|galati)\s+(nahi|nahin)\b/.test(t)) {
        go(s, 'readback');
        return result(s, ctx, []);
      }
      // "sab kuch" / "sab galat" / "poora galat": ask the whole week again from the days.
      if (/\b(sab|sabhi|sara|saara|sabkuch|sabkuchh|poora|pura|puri|poori|everything|all)\b/.test(t)) {
        s.draft = { lines: [{}], idx: 0, ...(d.voice ? { voice: d.voice } : {}) } satisfies Draft;
        go(s, 'week_days');
        return result(s, ctx, [P('restart_week')]);
      }
      const v = typeof ext.value === 'string' ? (ext.value as WhichWrong) : null;
      if (!v) return reask(s, ctx, 'choice');
      d.fix = { field: v, idx: 0 };
      d.idx = 0;
      if (v === 'work_type') {
        go(s, 'week_is_construction');
        return result(s, ctx, []);
      }
      go(s, stepForFix(s, v));
      return result(s, ctx, []);
    }

    case 'eligible_confirm': {
      if (yn === null) return reask(s, ctx, 'yesno');
      const workerId = s.workerId ?? ctx.worker?.id;
      if (yn && workerId) {
        // The engine inserts the code_read prompt (from the effect result) before goodbye.
        end(s, 'completed');
        return result(s, ctx, [goodbye(ctx)], [{ type: 'generateDeclaration', workerId, ...(ctx.worker?.workState ? { state: ctx.worker.workState } : {}) }]);
      }
      // A review call has no "this week" to fix: anything still wrong goes back to the helper.
      if (s.flow === 'review') return olderWeeksDisputed(s, ctx);
      // "Na" at the summary: find out what is wrong and fix it on this call (never just hang up).
      go(s, 'eligible_which');
      return result(s, ctx, []);
    }

    case 'code_offer': {
      const t = ` ${latinText(said)} `;
      const wants =
        yn === true ||
        (yn === null && (/\b(code|kod|cod|chahiye|chaiye|chahie|de\s*do|dijiye|bata\s*do|bhej\s*do|naya)\b/.test(t) || /कोड|चाहिए|दे दो|दीजिए|बता दो|भेज दो|नया/.test(said)));
      if (!wants && yn === null) return reask(s, ctx, 'yesno');
      end(s, 'completed');
      const workerId = (s.workerId ?? ctx.worker?.id)!;
      if (!wants) return result(s, ctx, [goodbye(ctx)]);
      // The engine replaces code_pending with the fresh code (read twice) or declaration_failed.
      return result(
        s,
        ctx,
        [P('code_pending'), goodbye(ctx)],
        [{ type: 'generateDeclaration', workerId, ...(ctx.worker?.workState ? { state: ctx.worker.workState } : {}) }],
      );
    }

    case 'eligible_which': {
      if (yn === null) return reask(s, ctx, 'yesno');
      if (yn) {
        // This week's entry is wrong: reopen the read-back correction loop. The corrected week is
        // saved again (saveEntry replaces the week), then progress and the summary are read again.
        s.readbackLoops += 1;
        if (s.readbackLoops > MAX_READBACK_LOOPS) {
          end(s, 'completed');
          return result(s, ctx, [P('try_later')]);
        }
        go(s, 'which_wrong');
        return result(s, ctx, []);
      }
      // Older weeks are wrong: they can't be edited by phone (§5, F3), so a helper reviews the record.
      return olderWeeksDisputed(s, ctx);
    }

    // ── any flow ──
    case 'confirm_delete_1':
    case 'confirm_delete_2': {
      if (yn === null) return reask(s, ctx, 'yesno');
      if (!yn) {
        const back = d.resumeStep ?? (s.flow === 'weekly' ? 'week_days' : s.flow === 'review' ? 'eligible_confirm' : 'consent');
        d.resumeStep = undefined;
        go(s, back);
        return result(s, ctx, [P('delete_cancelled')]);
      }
      if (s.step === 'confirm_delete_1') {
        go(s, 'confirm_delete_2');
        return result(s, ctx, []);
      }
      const workerId = s.workerId ?? ctx.worker?.id;
      if (workerFlow(s) && workerId) {
        s.draft = {};
        end(s, 'declined');
        return result(s, ctx, [P('deleted_bye')], [{ type: 'deleteWorker', workerId, reason: 'withdrew_consent' }]);
      }
      s.draft = {};
      end(s, 'declined');
      return result(s, ctx, [P('deleted_bye.onboarding')], s.phone ? [{ type: 'doNotCall', phone: s.phone }] : []);
    }

    case 'someone_else': {
      if (yn === true) {
        d.someoneElse = false;
        if (s.flow === 'review') return reviewStart(s, ctx, [P('someone_else_handover')]);
        go(s, 'week_days');
        return result(s, ctx, [P('someone_else_handover')], [], [greet(ctx)]);
      }
      go(s, 'ask_better_time');
      return result(s, ctx, []);
    }

    case 'ask_better_time': {
      const workerId = s.workerId ?? ctx.worker?.id;
      const slot = parseSlot(said, { day: -1, time: istHHMM(ctx.now) });
      const day = slot.day >= 0 ? slot.day : null;
      // Nothing usable ("pata nahi"): same time tomorrow, rounded up to the next full hour.
      const time = slot.defaulted ? `${String((Number(istHHMM(ctx.now).slice(0, 2)) + 1) % 24).padStart(2, '0')}:00` : slot.time;
      const dueAt = nextSlotIso(ctx.now, day, time);
      const t = spokenTime(time);
      const when = day === null ? { text: `kal ${t.text}`, deva: `कल ${t.deva}`, en: `tomorrow at ${t.en}` } : { text: `${DAY_NAMES.latin[day]} ${t.text}`, deva: `${DAY_NAMES.deva[day]} ${t.deva}`, en: `on ${DAY_NAMES.en[day]} at ${t.en}` };
      s.draft = { someoneElse: true } satisfies Draft;
      end(s, 'someone_else');
      return result(
        s,
        ctx,
        [P('someone_else_bye', { when: when.text, when_en: when.en }, { when: when.deva })],
        workerId ? [{ type: 'scheduleCall', workerId, purpose: 'retry', dueAt, attempt: 2 }] : [],
      );
    }

    // ── onboarding (§4.1) ──
    case 'consent': {
      if (yn === null) return reask(s, ctx, 'yesno');
      if (!yn) return finishDecline(s, ctx);
      d.consentAt = ctx.now;
      // F1: check the phone cap before collecting any personal data.
      if (ctx.phoneActiveWorkers >= PHONE_CAP) {
        s.draft = {};
        end(s, 'completed');
        const effects: Effect[] = s.phone
          ? [{ type: 'flag', flagType: 'phone_overloaded', severity: 'block', phone: s.phone, detail: `A 4th worker tried to join on a phone that already has ${ctx.phoneActiveWorkers} active workers` }]
          : [];
        return result(s, ctx, [P('phone_full'), P('phone_full_bye')], effects);
      }
      go(s, s.flow === 'merge' ? 'ask_name' : 'ask_prior');
      return result(s, ctx, []);
    }

    case 'ask_prior': {
      // §4.5 step 1: "Kya aap pehle Hajri Call se jude the?"
      if (yn === null) return reask(s, ctx, 'yesno');
      d.merge = yn;
      go(s, 'ask_name');
      return result(s, ctx, []);
    }

    case 'merge_last_site': {
      // §4.5 steps 4–7. Nothing about any candidate is said before this answer matches.
      const hit = said.trim() ? matchMergeCandidate(said, ctx.mergeCandidates ?? []) : null;
      if (!hit) {
        d.merge = false;
        d.mergeTried = true;
        go(s, 'ask_age');
        return result(s, ctx, [P('merge_not_found')]);
      }
      if (!s.phone) {
        end(s, 'dropped');
        return result(s, ctx, [P('merge_failed')]);
      }
      const c = hit.candidate;
      const mode = c.voice === 'mismatch' ? 'pending' : 'active';
      s.workerId = c.workerId;
      s.draft = { merge: true } satisfies Draft;
      end(s, 'completed');
      const first = (c.nameLatin || latinName(c.nameSpoken)).split(' ')[0] ?? '';
      const firstDeva = hasDevanagari(c.nameSpoken) ? c.nameSpoken.trim().split(/\s+/)[0] : first;
      return result(
        s,
        ctx,
        // merge_linked's {days} is filled by the engine from the linked record (after linkPhone succeeds).
        [mode === 'active' ? P('merge_linked', { days: 0 }) : P('merge_pending'), P('goodbye', { name: first }, { name: firstDeva })],
        [{ type: 'linkPhone', workerId: c.workerId, phone: s.phone, mode }],
      );
    }

    case 'contractor_consent': {
      if (yn === null) return reask(s, ctx, 'yesno');
      const workerId = s.workerId ?? ctx.worker?.id;
      const name = d.consentFor?.contractorName ?? '';
      const effects: Effect[] = workerId ? [{ type: 'setContractorConsent', workerId, consent: yn }] : [];
      const say = [yn ? P('contractor_consent_yes', { contractor: name }) : P('contractor_consent_no')];
      return afterProgress(s, ctx, say, effects, d.pendingTotal ?? ctx.countedDaysExcludingWeek);
    }

    case 'ask_name':
    case 'ask_father': {
      const name = typeof ext.value === 'string' ? ext.value.trim() : '';
      if (!name) return reask(s, ctx, 'text', [P('repeat_name'), ...questionFor(s, ctx)]);
      if (s.step === 'ask_name') {
        d.name = name;
        d.nameLatin = latinName(name);
        go(s, 'ask_father');
      } else {
        d.father = name;
        go(s, d.merge ? 'ask_village' : 'ask_age');
      }
      return result(s, ctx, [echo(hasDevanagari(name) ? latinName(name) : name, name)]);
    }

    case 'ask_age': {
      const v = typeof ext.value === 'number' ? ext.value : null;
      if (ext.ambiguous || v === null || v < 10 || v > 110) return reask(s, ctx, 'text', [P('repeat_age')]);
      if (v < 18) {
        // E17: end the call and keep nothing about a minor.
        s.draft = {};
        end(s, 'completed');
        return result(s, ctx, [P('under_18')]);
      }
      if (v > 60) {
        s.draft = {};
        end(s, 'completed');
        return result(s, ctx, [P('over_60')]);
      }
      d.age = v;
      go(s, d.village ? 'ask_state' : 'ask_village');
      return result(s, ctx, [P('echo', { value: `${v} saal` }, { value: `${v} साल` })]);
    }

    case 'ask_village': {
      const v = ext.value as { village?: string; district?: string | null } | null;
      if (!v || !v.village) return reask(s, ctx, 'text', [P('not_understood'), ...questionFor(s, ctx)]);
      d.village = v.village;
      d.district = v.district ?? null;
      go(s, d.merge && !d.mergeTried ? 'merge_last_site' : 'ask_state');
      return result(s, ctx, [echo(placeText(d))]);
    }

    case 'ask_state': {
      const v = typeof ext.value === 'string' ? ext.value : null;
      if (!v) {
        if ((s.retries[s.step] ?? 0) < 2) return reask(s, ctx, 'text', [P('repeat_state')]);
        d.state = null;
        go(s, 'ask_slot');
        return result(s, ctx, []);
      }
      d.state = v;
      go(s, 'ask_slot');
      const st = STATE_NAMES[v];
      return result(s, ctx, st ? [echo(st.latin, st.deva)] : []);
    }

    case 'ask_slot': {
      const v = ext.value as { day?: number; time?: string } | null;
      const slot = { day: typeof v?.day === 'number' && v.day >= 0 && v.day <= 6 ? v.day : 0, time: typeof v?.time === 'string' ? v.time : '19:00' };
      d.slot = slot;
      d.lines = [{}];
      d.idx = 0;
      go(s, 'ask_current_site');
      const t = spokenTime(slot.time);
      return result(s, ctx, [echo(`har ${DAY_NAMES.latin[slot.day]} ${t.text}`, `हर ${DAY_NAMES.deva[slot.day]} ${t.deva}`)]);
    }

    case 'onboard_readback': {
      if (yn === null) return reask(s, ctx, 'yesno');
      if (yn) {
        if (!s.phone) {
          end(s, 'dropped');
          return result(s, ctx, [P('try_later.onboarding')]);
        }
        const worker = newWorkerFrom(d);
        const slot = d.slot ?? { day: 0, time: '19:00' };
        const t = spokenTime(slot.time);
        end(s, 'completed');
        return result(
          s,
          ctx,
          [P('onboard_close', { day: DAY_NAMES.latin[slot.day], time: t.text, day_en: DAY_NAMES.en[slot.day], time_en: t.en }, { day: DAY_NAMES.deva[slot.day], time: t.deva })],
          [{ type: 'createWorker', worker, phone: s.phone, callId: s.callId }],
        );
      }
      s.readbackLoops += 1;
      if (s.readbackLoops > MAX_READBACK_LOOPS) {
        s.draft = {};
        end(s, 'dropped');
        return result(s, ctx, [P('try_later.onboarding')]);
      }
      // Ask the details again from the name (consent is kept).
      s.draft = { consentAt: d.consentAt } satisfies Draft;
      go(s, 'ask_name');
      return result(s, ctx, [P('restart_week')], [], [P('ask_name')]);
    }

    default:
      end(s, 'dropped');
      return result(s, ctx, [P('try_later')]);
  }
}

// ───────────────────────── silence (E25) ─────────────────────────

function onSilence(s: SessionState, ctx: DialogContext): StepResult {
  s.silenceCount += 1;
  if (s.silenceCount < 2) return result(s, ctx, [P('silence')]);
  const effects: Effect[] = [];
  const workerId = s.workerId ?? ctx.worker?.id;
  if (s.flow === 'weekly' && workerId) {
    effects.push({ type: 'scheduleCall', workerId, purpose: 'retry', dueAt: addHours(ctx.now, 24), attempt: 2 });
  }
  if (s.flow === 'review' && workerId) {
    // attempt 0: a one-off call, never part of the weekly/monthly cadence.
    effects.push({ type: 'scheduleCall', workerId, purpose: 'review', dueAt: addHours(ctx.now, 24), attempt: 0 });
  }
  if (onb(s)) s.draft = {};
  end(s, 'dropped');
  return result(s, ctx, [P(workerFlow(s) ? 'silence_end' : 'silence_end.onboarding')], effects);
}

// ───────────────────────── public API ─────────────────────────

function dtmfToText(step: string, digit: string): string {
  const f = fieldForStep(step);
  if (f === 'yesno') return digit === '1' ? 'haan' : digit === '2' ? 'na' : digit;
  if (f === 'work_type') {
    const i = Number(digit);
    return Number.isInteger(i) && i >= 1 && i <= WORK_TYPES.length ? WORK_TYPES[i - 1] : digit;
  }
  if (f === 'which_wrong') return ['din', 'site', 'thekedar', 'kaam'][Number(digit) - 1] ?? digit;
  return digit;
}

function clone<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

function start(
  flow: Flow,
  opts: { callId: string; channel: 'browser' | 'phone'; workerId?: string; phone?: string; weekStart: string },
  ctx: DialogContext,
): StepResult {
  const weekStart = ctx.allowedWeeks.includes(opts.weekStart) ? opts.weekStart : ctx.allowedWeeks[0];
  const s: SessionState = {
    v: 1,
    callId: opts.callId,
    flow,
    step: flow === 'weekly' ? 'week_days' : flow === 'review' ? 'eligible_confirm' : 'consent',
    channel: opts.channel,
    ...(opts.workerId ? { workerId: opts.workerId } : {}),
    ...(opts.phone ? { phone: opts.phone } : {}),
    weekStart,
    draft: flow === 'weekly' ? ({ lines: [{}], idx: 0 } satisfies Draft) : flow === 'merge' ? ({ merge: true } satisfies Draft) : {},
    retries: {},
    readbackLoops: 0,
    silenceCount: 0,
    offTopicCount: 0,
    done: false,
  };
  if (flow === 'contractor') return contractorStart(s, ctx);
  if (flow === 'review') return reviewStart(s, ctx);
  return result(s, ctx, [], [], [flow === 'weekly' ? greet(ctx) : P('consent')]);
}

function step(state: SessionState, input: TurnInput, ctx: DialogContext): StepResult {
  const s = clone(state);
  if (s.done) return { prompts: [], sessionState: s, effects: [], expects: 'none', choices: [] };
  if (!s.draft) s.draft = {};
  if (!s.retries) s.retries = {};
  if (s.flow === 'contractor') return contractorStep(s, input, ctx);
  if (input.voice && s.flow === 'weekly') {
    // Keep the worst voice-match result seen on this call for the saved entry (§9.4).
    const rank: Record<VoiceMatch, number> = { unknown: 0, match: 1, mismatch: 2 };
    const d = D(s);
    if (!d.voice || rank[input.voice] > rank[d.voice]) d.voice = input.voice;
  }
  const text = String(input.text ?? '').trim();
  const dtmf = String(input.dtmf ?? '').trim();
  if (input.silence || (!text && !dtmf)) return onSilence(s, ctx);
  s.silenceCount = 0;

  const said = dtmf ? dtmfToText(s.step, dtmf) : text;
  const field = fieldForStep(s.step);
  const ext: Extraction = !dtmf && input.extraction && input.extraction.field === field ? input.extraction : extractRules(s.step, said);
  const intent = dtmf ? null : ext.intent ?? detectIntent(said);

  if (!dtmf && !(intent && STRONG_INTENTS.includes(intent))) {
    const qb = questionBack(s, ctx, ext, said);
    if (qb) return qb;
  }
  return handleIntent(s, ctx, intent, ext) ?? handleStep(s, ctx, ext, said);
}

/** Steps where any parsed value is an answer; a question-back only counts when nothing parsed. */
const VALUE_FIELDS = new Set(['days', 'age', 'work_type', 'which_wrong', 'phone', 'slot', 'state']);

/**
 * "kyu?", "matlab?", "kitna paisa lagega?", "gintī mein nahi aayega?", "phir se boliye", "hello":
 * a short answer, then the same question again (never read as "na" or saved as a name). Capped so a
 * call can't loop: after 4 at one question it ends politely like any unclear answer.
 */
function questionBack(s: SessionState, ctx: DialogContext, ext: Extraction, said: string): StepResult | null {
  const kind = detectQuestionBack(said);
  if (!kind) return null;
  const field = fieldForStep(s.step);
  // (work type: the "anything else = other" fallback is not a real answer when he asked a question)
  const fallbackOther = (field === 'work_type' && ext.value === 'other' && ext.confidence < 0.8) || (field === 'slot' && ext.confidence < 0.5);
  if (VALUE_FIELDS.has(field) && ext.value !== null && ext.value !== undefined && !ext.ambiguous && !fallbackOther) return null;
  const key = `q:${s.step}`;
  const n = (s.retries[key] = (s.retries[key] ?? 0) + 1);
  if (n >= 4) return unclearEnd(s, ctx);
  const d = D(s);
  const nonConstruction = d.isConstruction === false && (s.step === 'readback' || s.step === 'which_wrong');
  const say =
    kind === 'cost'
      ? P('faq_cost')
      : kind === 'counting' || (kind === 'why' && (nonConstruction || s.step === 'week_is_construction'))
        ? P('explain_counting')
        : kind === 'why'
          ? P(s.step === 'contractor_phone' ? 'explain_why.contractor_phone' : 'explain_why')
          : P('repeat_ok');
  // At the 90-day summary, "phir se boliye" / "kyu?" hears the summary again, not only "Kya yeh sab sahi hai?".
  if (s.step === 'eligible_confirm' && d.summaryTotal != null && (kind === 'repeat' || kind === 'why')) {
    return result(s, ctx, [say, summaryPrompt(s, ctx, d.summaryTotal)]);
  }
  return result(s, ctx, [say]);
}

export const dialog = { start, step } satisfies DialogApi;
