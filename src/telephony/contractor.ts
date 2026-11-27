/**
 * §4.7 contractor confirmation call: who is called, when, and about which workers.
 * The conversation itself (names in batches of 10, exception-based answer, `contractorAnswer`
 * effect, F14) is agent B's 'contractor' dialog flow; this file only selects and enqueues.
 *
 * Rules:
 *  - only a contractor whose phone is trusted (F8: contractors.phone_trusted, maintained by
 *    agent A — named by ≥ 3 independent workers and not a worker's own number);
 *  - never a number on the do-not-call list (E32: an angry contractor is never called again);
 *  - only workers who consented to the contractor call (workers.contractor_call_consent);
 *  - at most one call per contractor per week: the site-week with the most consenting workers;
 *  - the call for week W goes out on Tuesday 11:00 IST of week W+1, after every worker's Sunday
 *    call and Monday retry, while W is still the "previous week" the engine accepts.
 */
import type { ISODate } from '@/contracts';
import { getDb } from '@/db';
import { addWeeks, parseDate, weekStartOf } from '@/domain/week';
import { fromIst } from './scheduler';

export const CONTRACTOR_BATCH_SIZE = 10;
const CALL_DAY_OFFSET = 8; // Monday + 8 days = the following Tuesday
const CALL_HH = 11;
const CALL_MM = 0;

export function batchesOf<T>(items: readonly T[], size = CONTRACTOR_BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += Math.max(1, size)) out.push(items.slice(i, i + Math.max(1, size)));
  return out;
}

/** Tuesday 11:00 IST after the week that starts on `weekStart`. */
export function contractorCallDue(weekStart: ISODate): Date {
  const d = new Date(parseDate(weekStart));
  return fromIst(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate() + CALL_DAY_OFFSET, CALL_HH, CALL_MM);
}

/** The week whose contractor calls are due at `now` (the previous week, from Tuesday 11:00), or null. */
export function targetContractorWeek(now: Date): ISODate | null {
  const previous = addWeeks(weekStartOf(now), -1);
  return now.getTime() >= contractorCallDue(previous).getTime() ? previous : null;
}

/**
 * call_schedule has no columns for a contractor target, so the row id carries it. The
 * `ctr:<contractor>:<week>:` prefix also makes "one call per contractor per week" a lookup.
 */
export function contractorScheduleId(contractorId: string, weekStart: ISODate, siteId: string): string {
  return `ctr:${contractorId}:${weekStart}:${siteId}`;
}

export function parseContractorScheduleId(id: string): { contractorId: string; weekStart: ISODate; siteId: string } | null {
  const m = /^ctr:(.+?):(\d{4}-\d{2}-\d{2}):(.+)$/.exec(id);
  return m ? { contractorId: m[1], weekStart: m[2], siteId: m[3] } : null;
}

export interface ContractorEntryRow {
  contractorId: string;
  contractorPhone: string | null;
  phoneTrusted: boolean;
  siteId: string;
  workerId: string;
  workerName: string;
  consent: boolean;
}

export interface ContractorCallPlan {
  contractorId: string;
  phone: string;
  siteId: string;
  weekStart: ISODate;
  workers: { id: string; name: string }[];
  batches: number; // name batches of 10 the dialog will read
}

/** Pure selection: one plan per eligible contractor, for the site with the most consenting workers. */
export function planContractorCalls(
  rows: readonly ContractorEntryRow[],
  opts: { weekStart: ISODate; alreadyCalled: (contractorId: string) => boolean; doNotCall: (phone: string) => boolean },
): ContractorCallPlan[] {
  const byContractor = new Map<string, { phone: string; sites: Map<string, Map<string, string>> }>();
  for (const r of rows) {
    if (!r.phoneTrusted || !r.contractorPhone || !r.consent || !r.siteId) continue;
    let c = byContractor.get(r.contractorId);
    if (!c) byContractor.set(r.contractorId, (c = { phone: r.contractorPhone, sites: new Map() }));
    let site = c.sites.get(r.siteId);
    if (!site) c.sites.set(r.siteId, (site = new Map()));
    site.set(r.workerId, r.workerName);
  }
  const plans: ContractorCallPlan[] = [];
  for (const [contractorId, c] of Array.from(byContractor.entries()).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (opts.alreadyCalled(contractorId) || opts.doNotCall(c.phone)) continue;
    const [siteId, workers] = Array.from(c.sites.entries()).sort(([sa, wa], [sb, wb]) => wb.size - wa.size || (sa < sb ? -1 : 1))[0];
    const list = Array.from(workers.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    plans.push({ contractorId, phone: c.phone, siteId, weekStart: opts.weekStart, workers: list, batches: batchesOf(list).length });
  }
  return plans;
}

/** DB rows for one week: saved entries with a known site and contractor. */
export function contractorEntryRows(weekStart: ISODate): ContractorEntryRow[] {
  const rows = getDb()
    .prepare(
      `SELECT e.contractor_id AS contractorId, c.phone AS contractorPhone, c.phone_trusted AS trusted, e.site_id AS siteId,
              w.id AS workerId, COALESCE(w.name_latin, w.name_spoken) AS workerName, w.contractor_call_consent AS consent
         FROM entries e
         JOIN workers w ON w.id = e.worker_id
         JOIN contractors c ON c.id = e.contractor_id
        WHERE e.week_start = ? AND e.status = 'saved' AND e.site_id IS NOT NULL
          AND COALESCE(e.contractor_unknown, 0) = 0 AND w.status != 'deleted'`,
    )
    .all(weekStart) as { contractorId: string; contractorPhone: string | null; trusted: number; siteId: string; workerId: string; workerName: string; consent: number }[];
  return rows.map((r) => ({
    contractorId: r.contractorId,
    contractorPhone: r.contractorPhone,
    phoneTrusted: r.trusted === 1,
    siteId: r.siteId,
    workerId: r.workerId,
    workerName: r.workerName,
    consent: r.consent === 1,
  }));
}

export function contractorCalledThisWeek(contractorId: string, weekStart: ISODate): boolean {
  const prefix = `ctr:${contractorId}:${weekStart}:`;
  return !!getDb().prepare('SELECT 1 FROM call_schedule WHERE substr(id, 1, ?) = ? LIMIT 1').get(prefix.length, prefix);
}

/** Enqueue this week's contractor calls (called from the tick). Returns the plans enqueued. */
export function enqueueContractorCalls(now: Date): ContractorCallPlan[] {
  const weekStart = targetContractorWeek(now);
  if (!weekStart) return [];
  const db = getDb();
  const dnc = db.prepare('SELECT 1 FROM do_not_call WHERE phone = ?');
  const plans = planContractorCalls(contractorEntryRows(weekStart), {
    weekStart,
    alreadyCalled: (id) => contractorCalledThisWeek(id, weekStart),
    doNotCall: (phone) => !!dnc.get(phone),
  });
  const insert = db.prepare(
    `INSERT OR IGNORE INTO call_schedule(id, worker_id, due_at, purpose, attempt, status) VALUES (?, NULL, ?, 'contractor', 1, 'pending')`,
  );
  const added: ContractorCallPlan[] = [];
  for (const p of plans) {
    if (insert.run(contractorScheduleId(p.contractorId, weekStart, p.siteId), now.toISOString()).changes > 0) added.push(p);
  }
  return added;
}
