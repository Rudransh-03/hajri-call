/**
 * Trust engine (spec §9.1, §9.2, F4, F5, F7, F8).
 *
 * Per entry (worker-week line at a site):
 *  - contractor_confirmed: the entry's contractor has a TRUSTED phone and answered 'yes' for this
 *    worker at this site-week (contractor_confirmations);
 *  - coworker_confirmed: the site is established (F4) and ≥ 2 co-workers besides the worker logged the
 *    same site_id, same week_start and the same work type (F7), each independent of the worker and of
 *    each other (§9.2, incl. closed clusters F5);
 *  - self_declared: everything else.
 */
import type { ISODate, Level, TrustApi, WorkType } from '@/contracts';
import { getDb } from '@/db';
import { log } from '@/lib/logger';
import { bestCosine, VOICE_MATCH_THRESHOLD, voiceprintsOf } from './voice';

const TEN_MIN_MS = 10 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

interface WorkerInfo {
  id: string;
  createdAt: number;
  referral: string | null;
  status: string;
}

/**
 * Memoised lookups for one recompute pass. Create a fresh one per top-level operation
 * (data changes between operations).
 */
export class IndependenceCtx {
  private db = getDb();
  private infoCache = new Map<string, WorkerInfo | null>();
  private phoneCache = new Map<string, Set<string>>();
  private voiceCache = new Map<string, Float32Array[]>();
  private peerCache = new Map<string, Set<string>>();
  private clusterCache = new Map<string, Set<string> | null>();
  private pairCache = new Map<string, boolean>();

  info(id: string): WorkerInfo | null {
    if (!this.infoCache.has(id)) {
      const r = this.db.prepare('SELECT id, created_at, referral_source, status FROM workers WHERE id = ?').get(id) as
        | { id: string; created_at: string; referral_source: string | null; status: string }
        | undefined;
      this.infoCache.set(
        id,
        r ? { id: r.id, createdAt: Date.parse(r.created_at), referral: r.referral_source, status: r.status } : null,
      );
    }
    return this.infoCache.get(id) ?? null;
  }

  /** Every number ever linked to the worker (active, inactive or pending). */
  phones(id: string): Set<string> {
    let s = this.phoneCache.get(id);
    if (!s) {
      const rows = this.db.prepare('SELECT number FROM phones WHERE worker_id = ?').all(id) as { number: string }[];
      s = new Set(rows.map((r) => r.number));
      this.phoneCache.set(id, s);
    }
    return s;
  }

  voice(id: string): Float32Array[] {
    let v = this.voiceCache.get(id);
    if (!v) {
      v = voiceprintsOf(id);
      this.voiceCache.set(id, v);
    }
    return v;
  }

  /** Workers who shared any site-week with this worker (saved entries). */
  peers(id: string): Set<string> {
    let s = this.peerCache.get(id);
    if (!s) {
      const rows = this.db
        .prepare(
          `SELECT DISTINCT e2.worker_id AS w FROM entries e1
             JOIN entries e2 ON e2.site_id = e1.site_id AND e2.week_start = e1.week_start
            WHERE e1.worker_id = ? AND e1.site_id IS NOT NULL AND e1.status = 'saved' AND e2.status = 'saved'
              AND e2.worker_id != e1.worker_id`,
        )
        .all(id) as { w: string }[];
      s = new Set(rows.map((r) => r.w));
      this.peerCache.set(id, s);
    }
    return s;
  }

  /**
   * F5 closed cluster containing this worker, or null: a group of ≥ 3 workers who share site-weeks
   * only with each other, all from the same referral source, all joined within the same 7 days.
   */
  closedCluster(id: string): Set<string> | null {
    if (this.clusterCache.has(id)) return this.clusterCache.get(id) ?? null;
    const group = new Set([id, ...this.peers(id)]);
    let result: Set<string> | null = null;
    if (group.size >= 3) {
      const infos = [...group].map((w) => this.info(w));
      const ref = infos[0]?.referral ?? null;
      const sameRef = ref !== null && infos.every((i) => i !== null && i.referral === ref);
      const times = infos.map((i) => i?.createdAt ?? NaN);
      const span = Math.max(...times) - Math.min(...times);
      const closed = [...group].every((m) => {
        const mine = new Set([m, ...this.peers(m)]);
        return mine.size === group.size && [...mine].every((x) => group.has(x));
      });
      if (sameRef && Number.isFinite(span) && span <= SEVEN_DAYS_MS && closed) result = group;
    }
    for (const m of result ?? [id]) this.clusterCache.set(m, result);
    return result;
  }

  /** §9.2: A and B are independent only if ALL rules hold. */
  independent(a: string, b: string): boolean {
    if (a === b) return false;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    const cached = this.pairCache.get(key);
    if (cached !== undefined) return cached;
    const res = this.computeIndependent(a, b);
    this.pairCache.set(key, res);
    return res;
  }

  private computeIndependent(a: string, b: string): boolean {
    const ia = this.info(a);
    const ib = this.info(b);
    if (!ia || !ib || ia.status === 'deleted' || ib.status === 'deleted') return false;
    // 1. different phone numbers, never linked to the other worker
    const pa = this.phones(a);
    for (const n of this.phones(b)) if (pa.has(n)) return false;
    // 2. no voice match (only when both have prints)
    const cos = bestCosine(this.voice(a), this.voice(b));
    if (cos !== null && cos >= VOICE_MATCH_THRESHOLD) return false;
    // 3. not onboarded within 10 minutes of each other from the same referral source
    if (ia.referral && ia.referral === ib.referral && Math.abs(ia.createdAt - ib.createdAt) <= TEN_MIN_MS) return false;
    // 4. not in the same closed cluster
    const cl = this.closedCluster(a);
    if (cl && cl.has(b)) return false;
    return true;
  }

  /** Greedy set of mutually independent workers from `ids` (in the given order). */
  independentSubset(ids: string[], mustBeIndependentOf?: string): string[] {
    const chosen: string[] = [];
    for (const id of ids) {
      if (mustBeIndependentOf && !this.independent(id, mustBeIndependentOf)) continue;
      if (chosen.every((c) => this.independent(c, id))) chosen.push(id);
    }
    return chosen;
  }
}

/** Update sites.first_seen_week / distinct_workers / established (F4). Returns the new established value. */
export function recomputeSiteStats(siteId: string, ctx = new IndependenceCtx()): boolean {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT e.worker_id AS w, MIN(e.week_start) AS first FROM entries e JOIN workers wk ON wk.id = e.worker_id
        WHERE e.site_id = ? AND e.status = 'saved' AND e.days > 0
        GROUP BY e.worker_id ORDER BY first ASC, e.worker_id ASC`,
    )
    .all(siteId) as { w: string; first: string }[];
  const weeks = (
    db
      .prepare(`SELECT COUNT(DISTINCT week_start) AS n FROM entries WHERE site_id = ? AND status = 'saved' AND days > 0`)
      .get(siteId) as { n: number }
  ).n;
  const first = (
    db.prepare(`SELECT MIN(week_start) AS f FROM entries WHERE site_id = ? AND status = 'saved'`).get(siteId) as {
      f: string | null;
    }
  ).f;
  const independentWorkers = ctx.independentSubset(rows.map((r) => r.w)).length;
  const established = independentWorkers >= 3 && weeks >= 2;
  db.prepare('UPDATE sites SET first_seen_week = COALESCE(?, first_seen_week), distinct_workers = ?, established = ? WHERE id = ?').run(
    first,
    rows.length,
    established ? 1 : 0,
    siteId,
  );
  return established;
}

interface SiteWeekEntry {
  id: string;
  worker_id: string;
  contractor_id: string | null;
  work_type: WorkType | null;
  is_construction: number;
  level: Level;
  wstatus: string;
}

/** Re-level every saved entry of one site-week. Returns how many entries changed level. */
export function relevelSiteWeek(siteId: string, weekStart: ISODate, ctx = new IndependenceCtx()): number {
  const db = getDb();
  const site = db.prepare('SELECT established FROM sites WHERE id = ?').get(siteId) as { established: number } | undefined;
  if (!site) return 0;
  const entries = db
    .prepare(
      `SELECT e.id, e.worker_id, e.contractor_id, e.work_type, e.is_construction, e.level, w.status AS wstatus
         FROM entries e JOIN workers w ON w.id = e.worker_id
        WHERE e.site_id = ? AND e.week_start = ? AND e.status = 'saved' AND e.days > 0
        ORDER BY e.created_at ASC, e.id ASC`,
    )
    .all(siteId, weekStart) as SiteWeekEntry[];
  const confirmed = db.prepare(
    `SELECT 1 FROM contractor_confirmations cc JOIN contractors c ON c.id = cc.contractor_id
      WHERE cc.contractor_id = ? AND cc.site_id = ? AND cc.week_start = ? AND cc.worker_id = ?
        AND cc.answer = 'yes' AND c.phone_trusted = 1
      LIMIT 1`,
  );
  const update = db.prepare('UPDATE entries SET level = ? WHERE id = ?');
  let changed = 0;
  for (const e of entries) {
    let level: Level = 'self_declared';
    if (e.contractor_id && confirmed.get(e.contractor_id, siteId, weekStart, e.worker_id)) {
      level = 'contractor_confirmed';
    } else if (site.established === 1 && e.is_construction === 1 && e.work_type && e.wstatus !== 'deleted') {
      const sameWork = entries
        .filter((o) => o.worker_id !== e.worker_id && o.work_type === e.work_type && o.is_construction === 1 && o.wstatus !== 'deleted')
        .map((o) => o.worker_id);
      const unique = [...new Set(sameWork)];
      if (ctx.independentSubset(unique, e.worker_id).length >= 2) level = 'coworker_confirmed';
    }
    if (level !== e.level) {
      update.run(level, e.id);
      changed++;
    }
  }
  return changed;
}

/** TrustApi: recompute site stats and levels for one site-week (all weeks of the site if F4 status flipped). */
export function recompute(siteId: string, weekStart: ISODate): void {
  const db = getDb();
  const before = db.prepare('SELECT established FROM sites WHERE id = ?').get(siteId) as { established: number } | undefined;
  if (!before) return;
  db.transaction(() => {
    const ctx = new IndependenceCtx();
    const established = recomputeSiteStats(siteId, ctx);
    if ((before.established === 1) !== established) {
      const weeks = db
        .prepare(`SELECT DISTINCT week_start AS w FROM entries WHERE site_id = ? AND status = 'saved'`)
        .all(siteId) as { w: string }[];
      for (const { w } of weeks) relevelSiteWeek(siteId, w, ctx);
      log.info('trust.site_established_changed', { siteId, established });
    } else {
      relevelSiteWeek(siteId, weekStart, ctx);
    }
  })();
}

/** Recompute every site and site-week (seed, demo, after independence-changing flags). */
export function recomputeAll(): void {
  const db = getDb();
  db.transaction(() => {
    const ctx = new IndependenceCtx();
    for (const c of db.prepare('SELECT id FROM contractors').all() as { id: string }[]) recomputeContractorTrust(c.id, ctx, false);
    const sites = db.prepare('SELECT id FROM sites').all() as { id: string }[];
    for (const s of sites) recomputeSiteStats(s.id, ctx);
    const weeks = db
      .prepare(`SELECT DISTINCT site_id AS s, week_start AS w FROM entries WHERE site_id IS NOT NULL AND status = 'saved'`)
      .all() as { s: string; w: string }[];
    for (const { s, w } of weeks) relevelSiteWeek(s, w, ctx);
  })();
}

/** Re-level every site-week this worker has entries in (after a flag changes their independence). */
export function recomputeWorker(workerId: string): void {
  const rows = getDb()
    .prepare(`SELECT DISTINCT site_id AS s, week_start AS w FROM entries WHERE worker_id = ? AND site_id IS NOT NULL`)
    .all(workerId) as { s: string; w: string }[];
  const ctx = new IndependenceCtx();
  getDb().transaction(() => {
    const sites = new Set(rows.map((r) => r.s));
    for (const s of sites) recomputeSiteStats(s, ctx);
    for (const { s, w } of rows) relevelSiteWeek(s, w, ctx);
  })();
}

export function isWorkerPhone(phone: string): boolean {
  return !!getDb().prepare('SELECT 1 FROM phones WHERE number = ? LIMIT 1').get(phone);
}

/**
 * F8: a contractor's phone is trusted only when named by ≥ 3 mutually independent workers and it is
 * not any worker's own number. Updates phone_named_by / phone_trusted; re-levels affected site-weeks
 * when trust flips (unless `relevel` is false).
 */
export function recomputeContractorTrust(contractorId: string, ctx = new IndependenceCtx(), relevel = true): boolean {
  const db = getDb();
  const c = db.prepare('SELECT phone, phone_trusted FROM contractors WHERE id = ?').get(contractorId) as
    | { phone: string | null; phone_trusted: number }
    | undefined;
  if (!c) return false;
  let namedBy = 0;
  let trusted = false;
  if (c.phone) {
    const claimers = db
      .prepare(
        `SELECT DISTINCT cl.worker_id AS w FROM contractor_phone_claims cl JOIN workers wk ON wk.id = cl.worker_id
          WHERE cl.contractor_id = ? AND cl.phone = ? AND wk.status != 'deleted' ORDER BY cl.created_at ASC`,
      )
      .all(contractorId, c.phone) as { w: string }[];
    namedBy = ctx.independentSubset(claimers.map((r) => r.w)).length;
    trusted = namedBy >= 3 && !isWorkerPhone(c.phone);
  }
  db.prepare('UPDATE contractors SET phone_named_by = ?, phone_trusted = ? WHERE id = ?').run(namedBy, trusted ? 1 : 0, contractorId);
  if (relevel && (c.phone_trusted === 1) !== trusted) {
    const weeks = db
      .prepare(`SELECT DISTINCT site_id AS s, week_start AS w FROM contractor_confirmations WHERE contractor_id = ? AND site_id IS NOT NULL`)
      .all(contractorId) as { s: string; w: string }[];
    for (const { s, w } of weeks) relevelSiteWeek(s, w, ctx);
  }
  return trusted;
}

export const trust = { recompute } satisfies TrustApi;
