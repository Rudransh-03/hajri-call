/**
 * DB layer for the phone scheduler (spec §4.3, §8 call_schedule / calls / workers.call_mode).
 * Thin: every rule lives in ./scheduler.ts; this file only maps rows onto it and places calls.
 *
 * call_schedule.status lifecycle (owned by agent D, documented in docs/decisions/D.md):
 *   pending → placing → placed → answered → done | empty | no_answer
 *   pending → skipped (no phone, do-not-call, deleted/stopped worker) | cancelled (missed call reset)
 * A closed cycle is the row whose status is 'done' (week logged) or 'empty' (all attempts unanswered).
 * attempt = 0 marks a worker-initiated callback (missed call / "Call my phone"); it is not one of the
 * 2 cycle attempts. A missed-call callback row shares its id with the inbound `calls` row, which
 * holds the number (call_schedule has no phone column). A contractor row (§4.7, purpose 'contractor')
 * carries its target in the id: `ctr:<contractorId>:<weekStart>:<siteId>` (see ./contractor.ts).
 */
import type { CallMode, CallPurpose, ISODate } from '@/contracts';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { newId } from '@/lib/ids';
import { log } from '@/lib/logger';
import { maskPhone, normalizePhone } from '@/lib/phone';
import {
  RETRY_DELAY_MS,
  callKindOf,
  callbackDue,
  cyclePurpose,
  cycleClassOf,
  modeAfter,
  nextCycleDue,
  normalizeSlot,
  pickWeekStart,
  retryDue,
  retryPurpose,
  shouldCallBack,
  type CallKind,
  type HistoryItem,
} from './scheduler';
import { contractorCalledThisWeek, contractorScheduleId, enqueueContractorCalls, parseContractorScheduleId } from './contractor';
import { createCall, publicBaseUrl, twilioCreds, webhookUrl, type FetchLike } from './twilio';

export type ScheduleStatus =
  | 'pending'
  | 'placing'
  | 'placed'
  | 'answered'
  | 'done'
  | 'empty'
  | 'no_answer'
  | 'cancelled'
  | 'skipped';

const OPEN: ScheduleStatus[] = ['pending', 'placing', 'placed', 'answered'];
const STALE_MS = 2 * 60 * 60 * 1000; // a placed call with no status callback after 2 h is settled

export interface ScheduleRow {
  id: string;
  worker_id: string | null;
  due_at: string;
  purpose: string;
  attempt: number;
  status: string;
}

// ───────────────────────── row helpers ─────────────────────────

export function getRow(id: string): ScheduleRow | null {
  return (getDb().prepare('SELECT * FROM call_schedule WHERE id = ?').get(id) as ScheduleRow | undefined) ?? null;
}

/** Compare-and-set: only moves the row when its current status is one of `from` (if given). */
function setStatus(id: string, status: ScheduleStatus, from?: ScheduleStatus[]): boolean {
  if (!from) return getDb().prepare('UPDATE call_schedule SET status = ? WHERE id = ?').run(status, id).changes > 0;
  const marks = from.map(() => '?').join(',');
  return getDb().prepare(`UPDATE call_schedule SET status = ? WHERE id = ? AND status IN (${marks})`).run(status, id, ...from).changes > 0;
}

function insertRow(r: { id?: string; workerId: string | null; dueAt: Date; purpose: CallPurpose; attempt: number }): string {
  const id = r.id ?? newId();
  getDb()
    .prepare(`INSERT INTO call_schedule(id, worker_id, due_at, purpose, attempt, status) VALUES (?, ?, ?, ?, ?, 'pending')`)
    .run(id, r.workerId, r.dueAt.toISOString(), r.purpose, r.attempt);
  return id;
}

/** An unsettled weekly/monthly/retry row (callbacks excluded). Keeps one cadence row per worker. */
function hasOpenCadenceRow(workerId: string, excludeId?: string): boolean {
  const marks = OPEN.map(() => '?').join(',');
  return !!getDb()
    .prepare(`SELECT 1 FROM call_schedule WHERE worker_id = ? AND attempt >= 1 AND status IN (${marks}) AND id != ? LIMIT 1`)
    .get(workerId, ...OPEN, excludeId ?? '');
}

interface WorkerSlotRow {
  id: string;
  call_mode: string | null;
  preferred_day: number | null;
  preferred_time: string | null;
  status: string | null;
}

function workerSlot(workerId: string): WorkerSlotRow | null {
  return (
    (getDb()
      .prepare('SELECT id, call_mode, preferred_day, preferred_time, status FROM workers WHERE id = ?')
      .get(workerId) as WorkerSlotRow | undefined) ?? null
  );
}

function asMode(v: string | null | undefined): CallMode {
  return v === 'monthly' || v === 'stopped' ? v : 'weekly';
}

function setMode(workerId: string, mode: CallMode): void {
  getDb().prepare('UPDATE workers SET call_mode = ? WHERE id = ?').run(mode, workerId);
}

/** Has this worker ever used the phone path (a missed call, or a real outbound call)? */
function hasPhoneHistory(workerId: string): boolean {
  return !!getDb()
    .prepare(
      `SELECT 1 FROM calls c WHERE c.direction IN ('inbound', 'outbound')
         AND (c.worker_id = ? OR c.phone IN (SELECT number FROM phones WHERE worker_id = ?)) LIMIT 1`,
    )
    .get(workerId, workerId);
}

/** When we last accepted a missed call from this number (only accepted ones are stored). */
function lastCallbackAt(phone: string): Date | null {
  const r = getDb()
    .prepare(`SELECT MAX(started_at) AS at FROM calls WHERE phone = ? AND direction = 'inbound'`)
    .get(phone) as { at: string | null } | undefined;
  return r?.at ? new Date(r.at) : null;
}

/** Closed cycles and missed calls, newest first. */
export function cycleHistory(workerId: string, limit = 40): HistoryItem[] {
  const db = getDb();
  const cycles = db
    .prepare(
      `SELECT due_at AS at, purpose, status FROM call_schedule
        WHERE worker_id = ? AND attempt >= 1 AND status IN ('done', 'empty') ORDER BY due_at DESC LIMIT ?`,
    )
    .all(workerId, limit) as { at: string; purpose: string; status: string }[];
  const missed = db
    .prepare(
      `SELECT started_at AS at FROM calls WHERE direction = 'inbound'
         AND (worker_id = ? OR phone IN (SELECT number FROM phones WHERE worker_id = ?)) ORDER BY started_at DESC LIMIT ?`,
    )
    .all(workerId, workerId, limit) as { at: string }[];
  const items: { at: string; item: HistoryItem }[] = [
    ...cycles.map((c) => ({
      at: c.at,
      item: { kind: 'cycle', cls: cycleClassOf(c.purpose), result: c.status === 'done' ? 'logged' : 'empty' } as HistoryItem,
    })),
    ...missed.map((m) => ({ at: m.at, item: { kind: 'missed_call' } as HistoryItem })),
  ];
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return items.slice(0, limit).map((x) => x.item);
}

// ───────────────────────── cadence ─────────────────────────

function scheduleNextCycle(w: WorkerSlotRow, mode: CallMode, now: Date, lastCycleDue: Date | null): string | null {
  if (mode === 'stopped' || hasOpenCadenceRow(w.id)) return null;
  const due = nextCycleDue(mode, now, normalizeSlot(w.preferred_day, w.preferred_time), lastCycleDue);
  if (!due) return null;
  return insertRow({ workerId: w.id, dueAt: due, purpose: cyclePurpose(mode), attempt: 1 });
}

/** Close a cycle: record its result, move the worker's mode, schedule the next cycle. */
function closeCycle(row: ScheduleRow, result: 'logged' | 'empty', now: Date): void {
  setStatus(row.id, result === 'logged' ? 'done' : 'empty');
  if (!row.worker_id) return;
  const w = workerSlot(row.worker_id);
  if (!w || w.status === 'deleted') return;
  const before = asMode(w.call_mode);
  const mode = modeAfter(cycleHistory(w.id), before);
  if (mode !== before) {
    setMode(w.id, mode);
    log.info('telephony.mode', { workerId: w.id, from: before, to: mode });
  }
  const cycleStart = row.attempt >= 2 ? new Date(Date.parse(row.due_at) - RETRY_DELAY_MS) : new Date(row.due_at);
  scheduleNextCycle(w, mode, now, cycleStart);
}

/**
 * One attempt is over. `answered` = the voice webhook ran and Twilio reported 'completed'.
 * Logged (the target week now has entries) → cycle done. Otherwise retry next day while attempts
 * remain (E1, E2; E3: a call dropped before "haan" saved nothing), else the cycle is empty.
 */
export function finishAttempt(row: ScheduleRow, answered: boolean, weekStart: ISODate | null, now: Date): void {
  const kind = callKindOf(row);
  if (kind === 'callback' || kind === 'contractor' || kind === 'review') {
    setStatus(row.id, answered ? 'done' : 'no_answer');
    return;
  }
  const workerId = row.worker_id;
  const logged = answered && !!workerId && !!weekStart && repo.hasEntriesForWeek(workerId, weekStart);
  if (logged) return closeCycle(row, 'logged', now);
  const retryAt = retryDue(new Date(row.due_at), row.attempt, now);
  if (retryAt) {
    setStatus(row.id, 'no_answer');
    if (workerId && !hasOpenCadenceRow(workerId, row.id)) {
      insertRow({ workerId, dueAt: retryAt, purpose: retryPurpose(row.purpose as CallPurpose), attempt: row.attempt + 1 });
    }
    return;
  }
  closeCycle(row, 'empty', now);
}

/** Give every reachable worker one open cadence row (weekly or monthly). */
export function ensureScheduled(now: Date): number {
  const marks = OPEN.map(() => '?').join(',');
  const rows = getDb()
    .prepare(
      `SELECT w.id, w.call_mode, w.preferred_day, w.preferred_time, w.status FROM workers w
        WHERE w.status != 'deleted' AND COALESCE(w.call_mode, 'weekly') IN ('weekly', 'monthly')
          AND EXISTS (SELECT 1 FROM calls c WHERE c.direction IN ('inbound', 'outbound')
                       AND (c.worker_id = w.id OR c.phone IN (SELECT number FROM phones WHERE worker_id = w.id)))
          AND NOT EXISTS (SELECT 1 FROM call_schedule s WHERE s.worker_id = w.id AND s.attempt >= 1 AND s.status IN (${marks}))`,
    )
    .all(...OPEN) as WorkerSlotRow[];
  let n = 0;
  for (const w of rows) {
    const last = getDb()
      .prepare(`SELECT MAX(due_at) AS at FROM call_schedule WHERE worker_id = ? AND attempt = 1 AND purpose IN ('weekly', 'monthly')`)
      .get(w.id) as { at: string | null };
    if (scheduleNextCycle(w, asMode(w.call_mode), now, last.at ? new Date(last.at) : null)) n++;
  }
  return n;
}

/** Settle calls whose status callback never came (server restart, lost webhook). */
function sweepStale(now: Date): void {
  const rows = getDb()
    .prepare(`SELECT * FROM call_schedule WHERE status IN ('placing', 'placed', 'answered') AND due_at < ?`)
    .all(new Date(now.getTime() - STALE_MS).toISOString()) as ScheduleRow[];
  for (const row of rows) {
    const target = row.worker_id ? pickWeekStart({ now: new Date(row.due_at), kind: callKindOf(row), isEmpty: () => true, attemptDue: new Date(row.due_at) }) : null;
    finishAttempt(row, row.status === 'answered', target, now);
  }
}

// ───────────────────────── placing calls ─────────────────────────

export interface CallTarget {
  phone: string;
  workerId: string | null;
  flow: 'weekly' | 'onboarding' | 'contractor' | 'review';
  purpose: CallPurpose;
  kind: CallKind;
  weekStart: ISODate | null;
  contractorId?: string;
  siteId?: string;
}

export interface DueCall {
  scheduleId: string;
  workerId: string | null;
  phoneMasked: string | null;
  purpose: string;
  attempt: number;
  dueAt: string;
  kind: CallKind;
  weekStart: ISODate | null;
  placed: boolean;
  sid?: string;
  skipped?: string;
  error?: string;
}

function inboundPhone(callId: string): string | null {
  const r = getDb().prepare(`SELECT phone FROM calls WHERE id = ? AND direction = 'inbound'`).get(callId) as { phone: string | null } | undefined;
  return r?.phone ?? null;
}

function contractorPhone(contractorId: string): { phone: string | null; trusted: boolean } | null {
  const r = getDb().prepare('SELECT phone, phone_trusted FROM contractors WHERE id = ?').get(contractorId) as
    | { phone: string | null; phone_trusted: number | null }
    | undefined;
  return r ? { phone: r.phone, trusted: r.phone_trusted === 1 } : null;
}

function contractorTarget(contractorId: string, siteId: string, weekStart: ISODate): CallTarget | { skip: string } {
  const c = contractorPhone(contractorId);
  if (!c || !c.phone) return { skip: 'no_phone' };
  if (!c.trusted) return { skip: 'contractor_unverified' }; // F8
  if (repo.isDoNotCall(c.phone)) return { skip: 'do_not_call' }; // E32
  return { phone: c.phone, workerId: null, flow: 'contractor', purpose: 'contractor', kind: 'contractor', weekStart, contractorId, siteId };
}

export function resolveTarget(row: ScheduleRow, now: Date): CallTarget | { skip: string } {
  const kind = callKindOf(row);
  if (kind === 'contractor') {
    const c = parseContractorScheduleId(row.id);
    return c ? contractorTarget(c.contractorId, c.siteId, c.weekStart) : { skip: 'bad_contractor_row' };
  }
  if (!row.worker_id) {
    const phone = inboundPhone(row.id);
    if (!phone) return { skip: 'no_phone' };
    if (repo.isDoNotCall(phone)) return { skip: 'do_not_call' };
    const known = repo.findWorkerByPhone(phone); // joined via the browser since the missed call
    if (known) return targetForWorker(row, known.id, phone, 'callback', now);
    return { phone, workerId: null, flow: 'onboarding', purpose: 'onboarding', kind: 'callback', weekStart: null };
  }
  const w = repo.getWorker(row.worker_id);
  if (!w || w.status === 'deleted') return { skip: 'worker_deleted' };
  if (kind !== 'callback' && w.callMode === 'stopped') return { skip: 'stopped' };
  const phone = (kind === 'callback' ? inboundPhone(row.id) : null) ?? repo.getActivePhone(w.id);
  if (!phone) return { skip: 'no_phone' };
  if (repo.isDoNotCall(phone)) return { skip: 'do_not_call' };
  // Safety: scheduled calls only go to people who already used the phone path (never to seed data).
  if (kind !== 'callback' && !hasPhoneHistory(w.id)) return { skip: 'no_phone_history' };
  return targetForWorker(row, w.id, phone, kind, now);
}

function targetForWorker(row: ScheduleRow, workerId: string, phone: string, kind: CallKind, now: Date): CallTarget {
  const weekStart = pickWeekStart({
    now,
    kind,
    isEmpty: (ws) => !repo.hasEntriesForWeek(workerId, ws),
    attemptDue: new Date(row.due_at),
  });
  if (kind === 'review') return { phone, workerId, flow: 'review', purpose: 'review', kind, weekStart };
  const purpose = (row.purpose === 'onboarding' ? 'weekly' : row.purpose) as CallPurpose;
  return { phone, workerId, flow: 'weekly', purpose, kind, weekStart };
}

async function placeRow(row: ScheduleRow, t: CallTarget, now: Date, fetchImpl?: FetchLike): Promise<DueCall> {
  const base: DueCall = {
    scheduleId: row.id,
    workerId: t.workerId,
    phoneMasked: maskPhone(t.phone),
    purpose: t.purpose,
    attempt: row.attempt,
    dueAt: row.due_at,
    kind: t.kind,
    weekStart: t.weekStart,
    placed: false,
  };
  const url = publicBaseUrl();
  if (!url || !twilioCreds()) return base;
  if (!setStatus(row.id, 'placing', ['pending'])) return { ...base, skipped: 'already_claimed' };
  const q = {
    scheduleId: row.id,
    flow: t.flow,
    workerId: t.workerId ?? undefined,
    purpose: t.purpose,
    weekStart: t.weekStart ?? undefined,
    contractorId: t.contractorId,
    siteId: t.siteId,
  };
  const res = await createCall(
    { to: t.phone, url: webhookUrl(url, 'voice', q), statusCallback: webhookUrl(url, 'status', { scheduleId: row.id, weekStart: t.weekStart ?? undefined }) },
    twilioCreds(),
    fetchImpl,
  );
  if (res.ok) {
    setStatus(row.id, 'placed', ['placing']);
    log.info('telephony.placed', { scheduleId: row.id, sid: res.sid, purpose: t.purpose, attempt: row.attempt });
    return { ...base, placed: true, sid: res.sid };
  }
  log.warn('telephony.place_failed', { scheduleId: row.id, error: res.error });
  finishAttempt({ ...row, status: 'placing' }, false, t.weekStart, now);
  return { ...base, error: res.error };
}

/**
 * Due calls at `now`. Settles stale calls, tops up the schedule, then — only when Twilio and
 * PUBLIC_BASE_URL are configured and `place` isn't false — places each due call.
 */
export async function runDue(now: Date, opts: { place?: boolean; fetchImpl?: FetchLike; limit?: number } = {}): Promise<DueCall[]> {
  sweepStale(now);
  ensureScheduled(now);
  try {
    enqueueContractorCalls(now);
  } catch (e) {
    log.warn('telephony.contractor_enqueue_failed', { error: String(e) });
  }
  const rows = getDb()
    .prepare(`SELECT * FROM call_schedule WHERE status = 'pending' AND due_at <= ? ORDER BY due_at ASC LIMIT ?`)
    .all(now.toISOString(), opts.limit ?? 25) as ScheduleRow[];
  const canPlace = opts.place !== false && !!twilioCreds() && !!publicBaseUrl();
  const out: DueCall[] = [];
  for (const row of rows) {
    const t = resolveTarget(row, now);
    if ('skip' in t) {
      setStatus(row.id, 'skipped', ['pending']);
      out.push({ scheduleId: row.id, workerId: row.worker_id, phoneMasked: null, purpose: row.purpose, attempt: row.attempt, dueAt: row.due_at, kind: callKindOf(row), weekStart: null, placed: false, skipped: t.skip });
      continue;
    }
    if (!canPlace) {
      out.push({ scheduleId: row.id, workerId: t.workerId, phoneMasked: maskPhone(t.phone), purpose: t.purpose, attempt: row.attempt, dueAt: row.due_at, kind: t.kind, weekStart: t.weekStart, placed: false });
      continue;
    }
    out.push(await placeRow(row, t, now, opts.fetchImpl));
  }
  return out;
}

// ───────────────────────── webhook events ─────────────────────────

/** The voice webhook ran: the call was answered. */
export function onVoiceAnswered(scheduleId: string): void {
  setStatus(scheduleId, 'answered', ['pending', 'placing', 'placed']);
}

/** The engine call left 'in_progress' because the line dropped mid-call (E3), if any. */
function danglingCallFor(row: ScheduleRow): string | null {
  const ctr = parseContractorScheduleId(row.id);
  const phone = row.worker_id ? null : ctr ? contractorPhone(ctr.contractorId)?.phone ?? null : inboundPhone(row.id);
  const r = getDb()
    .prepare(
      `SELECT id FROM calls WHERE direction IN ('outbound', 'inbound') AND outcome = 'in_progress' AND started_at >= ?
         AND (worker_id = ? OR phone = ?) ORDER BY started_at DESC LIMIT 1`,
    )
    .get(new Date(Date.parse(row.due_at) - 60_000).toISOString(), row.worker_id ?? '', phone ?? '') as { id: string } | undefined;
  return r?.id ?? null;
}

/**
 * Twilio's final call status for a placed call (idempotent: Twilio may retry callbacks).
 * Returns the engine call still marked in progress, so the caller can end it as dropped (E3).
 */
export function onCallStatus(
  ev: { scheduleId: string | null; weekStart: string | null; status: string },
  now: Date,
): { handled: boolean; danglingCallId?: string } {
  if (!ev.scheduleId) return { handled: false };
  const row = getRow(ev.scheduleId);
  if (!row || !OPEN.includes(row.status as ScheduleStatus)) return { handled: false };
  const answered = row.status === 'answered' && ev.status === 'completed';
  let dangling: string | null = null;
  if (answered) {
    try {
      dangling = danglingCallFor(row);
    } catch (e) {
      log.warn('telephony.dangling_lookup_failed', { error: String(e) });
    }
  }
  const weekStart = ev.weekStart && /^\d{4}-\d{2}-\d{2}$/.test(ev.weekStart) ? ev.weekStart : null;
  finishAttempt(row, answered, weekStart, now);
  return dangling ? { handled: true, danglingCallId: dangling } : { handled: true };
}

export type MissedCallResult =
  | { scheduled: true; scheduleId: string; dueAt: string; workerId: string | null }
  | { scheduled: false; reason: 'bad_number' | 'do_not_call' | 'debounced' };

/**
 * A missed call (§4.1, §4.3, E43): weekly mode again, and one callback ~30 s later — at most one
 * per number per 10 minutes. Only accepted missed calls are stored (inbound calls row, outcome
 * 'no_answer'), so the debounce window can't be stretched by repeated ringing.
 */
export function onMissedCall(rawPhone: string, now: Date): MissedCallResult {
  const phone = normalizePhone(rawPhone);
  if (!phone) return { scheduled: false, reason: 'bad_number' };
  if (repo.isDoNotCall(phone)) return { scheduled: false, reason: 'do_not_call' };
  if (!shouldCallBack(lastCallbackAt(phone), now)) return { scheduled: false, reason: 'debounced' };
  const worker = repo.findWorkerByPhone(phone);
  const purpose: CallPurpose = worker ? 'weekly' : 'onboarding';
  const callId = repo.createCall({ workerId: worker?.id, phone, direction: 'inbound', purpose });
  repo.endCall(callId, 'no_answer');
  if (worker && worker.callMode !== 'weekly') {
    setMode(worker.id, 'weekly');
    // Drop the far-off monthly row; ensureScheduled puts a weekly one in its place.
    getDb().prepare(`UPDATE call_schedule SET status = 'cancelled' WHERE worker_id = ? AND attempt >= 1 AND status = 'pending'`).run(worker.id);
    log.info('telephony.mode', { workerId: worker.id, from: worker.callMode, to: 'weekly', reason: 'missed_call' });
  }
  const due = callbackDue(now);
  insertRow({ id: callId, workerId: worker?.id ?? null, dueAt: due, purpose, attempt: 0 });
  return { scheduled: true, scheduleId: callId, dueAt: due.toISOString(), workerId: worker?.id ?? null };
}

export type PlaceNowResult =
  | { ok: true; call: DueCall }
  | { ok: false; status: 400 | 404 | 409 | 429 | 502 | 503; error: string };

export interface PlaceNowRequest {
  workerId?: string;
  phone?: string;
  purpose?: 'weekly' | 'onboarding' | 'contractor';
  contractorId?: string;
  siteId?: string;
  weekStart?: ISODate;
}

function lastOutboundTo(phone: string): Date | null {
  const r = getDb()
    .prepare(`SELECT MAX(started_at) AS at FROM calls WHERE phone = ? AND direction = 'outbound'`)
    .get(phone) as { at: string | null } | undefined;
  return r?.at ? new Date(r.at) : null;
}

/**
 * "Call my phone" / manual dial: place one call now.
 *  - {workerId} or {phone} of a known worker → weekly call (same week rule as a missed-call callback);
 *  - {phone} of an unknown number → onboarding call;
 *  - {purpose:'contractor', contractorId, siteId} → §4.7 batch call (trusted phone only, once per week).
 * Debounced to one call per worker/number per 10 minutes.
 */
export async function placeNow(req: PlaceNowRequest, now: Date, fetchImpl?: FetchLike): Promise<PlaceNowResult> {
  if (!publicBaseUrl() || !twilioCreds()) return { ok: false, status: 503, error: 'Twilio not configured' };

  if (req.purpose === 'contractor') {
    if (!req.contractorId || !req.siteId) return { ok: false, status: 400, error: 'contractorId and siteId are required' };
    const weekStart = req.weekStart ?? pickWeekStart({ now, kind: 'contractor', isEmpty: () => false });
    if (contractorCalledThisWeek(req.contractorId, weekStart)) return { ok: false, status: 429, error: 'This contractor was already called for that week' };
    const t = contractorTarget(req.contractorId, req.siteId, weekStart);
    if ('skip' in t) return { ok: false, status: t.skip === 'no_phone' ? 404 : 409, error: `Cannot call contractor: ${t.skip}` };
    const id = insertRow({ id: contractorScheduleId(req.contractorId, weekStart, req.siteId), workerId: null, dueAt: now, purpose: 'contractor', attempt: 1 });
    return finishPlace(await placeRow(getRow(id) as ScheduleRow, t, now, fetchImpl));
  }

  let workerId = req.workerId;
  let phone: string | null = null;
  if (!workerId) {
    phone = req.phone ? normalizePhone(req.phone) : null;
    if (!phone) return { ok: false, status: 400, error: 'Give a workerId or a valid phone number' };
    workerId = repo.findWorkerByPhone(phone)?.id;
  }

  if (!workerId) {
    const p = phone as string;
    if (repo.isDoNotCall(p)) return { ok: false, status: 409, error: 'Number is on the do-not-call list' };
    if (!shouldCallBack(lastOutboundTo(p), now)) return { ok: false, status: 429, error: 'This number was called in the last 10 minutes' };
    const id = insertRow({ workerId: null, dueAt: now, purpose: 'onboarding', attempt: 0 });
    const t: CallTarget = { phone: p, workerId: null, flow: 'onboarding', purpose: 'onboarding', kind: 'callback', weekStart: null };
    return finishPlace(await placeRow(getRow(id) as ScheduleRow, t, now, fetchImpl));
  }

  const w = repo.getWorker(workerId);
  if (!w || w.status === 'deleted') return { ok: false, status: 404, error: 'Worker not found' };
  const target = phone ?? repo.getActivePhone(workerId);
  if (!target) return { ok: false, status: 409, error: 'Worker has no active phone number' };
  if (repo.isDoNotCall(target)) return { ok: false, status: 409, error: 'Number is on the do-not-call list' };
  const last = getDb()
    .prepare(`SELECT MAX(due_at) AS at FROM call_schedule WHERE worker_id = ? AND attempt = 0`)
    .get(workerId) as { at: string | null };
  if (!shouldCallBack(last.at ? new Date(last.at) : null, now)) {
    return { ok: false, status: 429, error: 'A call to this worker was placed in the last 10 minutes' };
  }
  const id = insertRow({ workerId, dueAt: now, purpose: 'weekly', attempt: 0 });
  const row = getRow(id) as ScheduleRow;
  return finishPlace(await placeRow(row, targetForWorker(row, workerId, target, 'callback', now), now, fetchImpl));
}

function finishPlace(call: DueCall): PlaceNowResult {
  return call.placed ? { ok: true, call } : { ok: false, status: 502, error: call.error ?? 'Twilio call failed' };
}
