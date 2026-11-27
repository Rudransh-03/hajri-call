/**
 * Repository (contract: `Repo` in src/contracts/services.ts). Synchronous, better-sqlite3.
 * DB rows are snake_case; returned shapes are the camelCase contract types.
 */
import type {
  CallDirection,
  CallOutcome,
  CallPurpose,
  CallRecord,
  Contractor,
  ContractorBatch,
  EntryView,
  ExtractorVia,
  Flag,
  ISODate,
  KnownSite,
  Level,
  MergeCandidate,
  Progress,
  Repo,
  SessionState,
  Site,
  SttProvider,
  TurnLog,
  WorkType,
  Worker,
  WorkerFilter,
  WorkerSummary,
} from '@/contracts';
import { computeProgress, isCounted, TARGET_DAYS, type CountRow } from '@/domain/counting';
import { toFlag, type FlagRow } from '@/domain/flags';
import { similar } from '@/domain/fraud';
import { now } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { maskPhone, normalizePhone } from '@/lib/phone';
import { getDb } from './index';
import { getClockOffsetMs as metaGetOffset, setClockOffsetMs as metaSetOffset } from './meta';

// ───────────────────────── row types & mappers ─────────────────────────

export interface WorkerRow {
  id: string;
  name_spoken: string;
  name_latin: string | null;
  father_name_spoken: string | null;
  age: number | null;
  village: string | null;
  district: string | null;
  home_state: string | null;
  work_state: string | null;
  preferred_day: number | null;
  preferred_time: string | null;
  call_mode: string | null;
  consent_at: string;
  contractor_call_consent: number | null;
  referral_source: string | null;
  status: string | null;
  created_at: string;
  current_site_id: string | null;
  current_contractor_id: string | null;
  current_work_type: string | null;
}

export function toWorker(r: WorkerRow): Worker {
  return {
    id: r.id,
    nameSpoken: r.name_spoken,
    nameLatin: r.name_latin,
    fatherNameSpoken: r.father_name_spoken,
    age: r.age,
    village: r.village,
    district: r.district,
    homeState: r.home_state,
    workState: r.work_state,
    preferredDay: r.preferred_day ?? 0,
    preferredTime: r.preferred_time ?? '19:00',
    callMode: (r.call_mode ?? 'weekly') as Worker['callMode'],
    consentAt: r.consent_at,
    contractorCallConsent: r.contractor_call_consent === 1,
    referralSource: r.referral_source,
    status: (r.status ?? 'active') as Worker['status'],
    createdAt: r.created_at,
  };
}

interface EntryViewRow {
  id: string;
  worker_id: string;
  week_start: string;
  site_id: string | null;
  contractor_id: string | null;
  contractor_unknown: number;
  days: number;
  is_construction: number;
  work_type: string | null;
  level: string;
  voice_match: string;
  channel: string | null;
  call_id: string | null;
  status: string;
  created_at: string;
  s_spoken: string | null;
  s_latin: string | null;
  s_state: string | null;
  s_established: number | null;
  c_spoken: string | null;
  c_latin: string | null;
}

const ENTRY_VIEW_SQL = `
  SELECT e.*, s.name_spoken AS s_spoken, s.name_latin AS s_latin, s.state AS s_state, s.established AS s_established,
         c.name_spoken AS c_spoken, c.name_latin AS c_latin
    FROM entries e
    LEFT JOIN sites s ON s.id = e.site_id
    LEFT JOIN contractors c ON c.id = e.contractor_id`;

function toEntryView(r: EntryViewRow, at: Date): EntryView {
  const isConstruction = r.is_construction === 1;
  const status = r.status as EntryView['status'];
  return {
    id: r.id,
    workerId: r.worker_id,
    weekStart: r.week_start,
    siteId: r.site_id,
    contractorId: r.contractor_id,
    contractorUnknown: r.contractor_unknown === 1,
    days: r.days,
    isConstruction,
    workType: (r.work_type as WorkType | null) ?? null,
    level: r.level as Level,
    voiceMatch: r.voice_match as EntryView['voiceMatch'],
    channel: r.channel as EntryView['channel'],
    callId: r.call_id,
    status,
    createdAt: r.created_at,
    siteName: r.s_latin ?? r.s_spoken,
    siteState: r.s_state,
    siteEstablished: r.s_established === 1,
    contractorName: r.c_latin ?? r.c_spoken,
    counted: r.days > 0 && isCounted({ weekStart: r.week_start, isConstruction, status }, at),
  };
}

interface SiteRow {
  id: string;
  name_spoken: string | null;
  name_latin: string | null;
  district: string | null;
  state: string | null;
  first_seen_week: string | null;
  distinct_workers: number;
  established: number;
}

export function toSite(r: SiteRow): Site {
  return {
    id: r.id,
    nameSpoken: r.name_spoken ?? r.name_latin ?? '',
    nameLatin: r.name_latin,
    district: r.district,
    state: r.state,
    firstSeenWeek: r.first_seen_week,
    distinctWorkers: r.distinct_workers ?? 0,
    established: r.established === 1,
  };
}

interface ContractorRow {
  id: string;
  name_spoken: string | null;
  name_latin: string | null;
  phone: string | null;
  phone_named_by: number;
  phone_trusted: number;
}

export function toContractor(r: ContractorRow): Contractor {
  return {
    id: r.id,
    nameSpoken: r.name_spoken ?? r.name_latin ?? '',
    nameLatin: r.name_latin,
    phone: r.phone,
    phoneNamedBy: r.phone_named_by ?? 0,
    phoneTrusted: r.phone_trusted === 1,
  };
}

interface CallRow {
  id: string;
  worker_id: string | null;
  phone: string | null;
  direction: string | null;
  purpose: string | null;
  started_at: string | null;
  ended_at: string | null;
  outcome: string | null;
  stt_provider: string | null;
  extractor: string | null;
  transcript_json: string | null;
}

function parseTurns(json: string | null): TurnLog[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? (v as TurnLog[]) : [];
  } catch {
    return [];
  }
}

function toCall(r: CallRow): CallRecord {
  return {
    id: r.id,
    workerId: r.worker_id,
    phone: r.phone,
    direction: (r.direction ?? 'simulated') as CallDirection,
    purpose: (r.purpose ?? 'weekly') as CallPurpose,
    startedAt: r.started_at ?? '',
    endedAt: r.ended_at,
    outcome: (r.outcome ?? 'in_progress') as CallOutcome,
    sttProvider: (r.stt_provider as SttProvider | null) ?? null,
    extractor: (r.extractor as ExtractorVia | null) ?? null,
    turns: parseTurns(r.transcript_json),
  };
}

// ───────────────────────── helpers ─────────────────────────

function workerRow(id: string): WorkerRow | null {
  return (getDb().prepare('SELECT * FROM workers WHERE id = ?').get(id) as WorkerRow | undefined) ?? null;
}

function stateRule(state: string): { mode: string; counts_other_states: number } | null {
  return (
    (getDb().prepare('SELECT mode, counts_other_states FROM state_rules WHERE state = ?').get(state.toUpperCase()) as
      | { mode: string; counts_other_states: number }
      | undefined) ?? null
  );
}

function progressFor(w: WorkerRow, opts?: { excludeWeek?: ISODate; state?: string }): Progress {
  const at = now();
  const rows = getDb()
    .prepare(
      `SELECT e.week_start, e.days, e.is_construction, e.status, e.level, s.state AS site_state
         FROM entries e LEFT JOIN sites s ON s.id = e.site_id
        WHERE e.worker_id = ? AND e.status = 'saved'`,
    )
    .all(w.id) as { week_start: string; days: number; is_construction: number; status: string; level: string; site_state: string | null }[];
  const countRows: CountRow[] = rows.map((r) => ({
    weekStart: r.week_start,
    days: r.days,
    isConstruction: r.is_construction === 1,
    status: r.status as CountRow['status'],
    level: r.level as Level,
    siteState: r.site_state,
  }));
  const state = opts?.state?.toUpperCase();
  return computeProgress(countRows, w.age, at, {
    excludeWeek: opts?.excludeWeek,
    state,
    countsOtherStates: state ? stateRule(state)?.counts_other_states === 1 : undefined,
    fallbackState: w.work_state ?? w.home_state,
  });
}

function activePhoneOf(workerId: string): string | null {
  const r = getDb()
    .prepare('SELECT number FROM phones WHERE worker_id = ? ORDER BY active DESC, linked_at DESC LIMIT 1')
    .get(workerId) as { number: string } | undefined;
  return r?.number ?? null;
}

function summaryFor(w: WorkerRow): WorkerSummary {
  const db = getDb();
  const phone = activePhoneOf(w.id);
  const last = db
    .prepare('SELECT started_at, outcome FROM calls WHERE worker_id = ? ORDER BY started_at DESC LIMIT 1')
    .get(w.id) as { started_at: string; outcome: string } | undefined;
  const openFlags = (
    db.prepare('SELECT COUNT(*) AS n FROM flags WHERE worker_id = ? AND resolved_at IS NULL').get(w.id) as { n: number }
  ).n;
  return {
    worker: toWorker(w),
    phoneMasked: phone ? maskPhone(phone) : '',
    progress: progressFor(w),
    lastCall: last ? { at: last.started_at, outcome: (last.outcome ?? 'in_progress') as CallOutcome } : null,
    openFlags,
  };
}

function normPhone(p: string): string {
  return normalizePhone(p) ?? p;
}

interface KnownSiteRow {
  site_id: string;
  s_spoken: string | null;
  s_latin: string | null;
  district: string | null;
  state: string | null;
  contractor_id: string | null;
  c_spoken: string | null;
  c_latin: string | null;
  last_week: string | null;
  work_type: string | null;
}

function toKnownSite(r: KnownSiteRow): KnownSite {
  const latin = r.s_latin ?? r.s_spoken ?? '';
  return {
    siteId: r.site_id,
    siteName: r.s_spoken ?? latin,
    siteNameLatin: latin,
    contractorId: r.contractor_id,
    contractorName: r.c_spoken ?? r.c_latin,
    contractorNameLatin: r.c_latin ?? r.c_spoken,
    lastWeek: r.last_week,
    lastWorkType: (r.work_type as WorkType | null) ?? null,
    district: r.district,
    state: r.state,
  };
}

/** Latest saved entry per site for a worker (or for everyone when workerId is null). */
const LATEST_PER_SITE_SQL = (whereWorker: boolean) => `
  SELECT s.id AS site_id, s.name_spoken AS s_spoken, s.name_latin AS s_latin, s.district, s.state,
         e.contractor_id, c.name_spoken AS c_spoken, c.name_latin AS c_latin, e.week_start AS last_week, e.work_type
    FROM entries e
    JOIN sites s ON s.id = e.site_id
    LEFT JOIN contractors c ON c.id = e.contractor_id
   WHERE e.status = 'saved' AND e.site_id IS NOT NULL ${whereWorker ? 'AND e.worker_id = @w' : ''}
     AND e.id = (SELECT e2.id FROM entries e2 WHERE e2.site_id = e.site_id AND e2.status = 'saved'
                  ${whereWorker ? 'AND e2.worker_id = @w' : ''}
                  ORDER BY e2.week_start DESC, e2.days DESC, e2.created_at DESC LIMIT 1)`;

// ───────────────────────── the repo ─────────────────────────

export const repo = {
  // workers & phones
  getWorker(id: string): Worker | null {
    const r = workerRow(id);
    return r ? toWorker(r) : null;
  },

  /** Active link only. Several workers may share a number (E19): returns the earliest linked one. */
  findWorkerByPhone(phone: string): Worker | null {
    const r = getDb()
      .prepare(
        `SELECT w.* FROM phones p JOIN workers w ON w.id = p.worker_id
          WHERE p.number = ? AND p.active = 1 AND w.status != 'deleted'
          ORDER BY p.linked_at ASC, w.created_at ASC LIMIT 1`,
      )
      .get(normPhone(phone)) as WorkerRow | undefined;
    return r ? toWorker(r) : null;
  },

  /** Non-deleted workers, oldest first (Ramesh Kumar is the first seeded worker). */
  listWorkerSummaries(filter: WorkerFilter = 'all'): WorkerSummary[] {
    const rows = getDb()
      .prepare(`SELECT * FROM workers WHERE status != 'deleted' ORDER BY created_at ASC, id ASC`)
      .all() as WorkerRow[];
    const all = rows.map(summaryFor);
    switch (filter) {
      case 'eligible':
        return all.filter((s) => s.progress.eligible);
      case 'near90':
        return all.filter((s) => !s.progress.eligible && s.progress.countedDays >= TARGET_DAYS - 30);
      case 'flagged':
        return all.filter((s) => s.openFlags > 0);
      default:
        return all;
    }
  },

  getWorkerSummary(id: string): WorkerSummary | null {
    const r = workerRow(id);
    return r ? summaryFor(r) : null;
  },

  getWorkerPhones(workerId: string): { number: string; active: boolean; masked: string }[] {
    const rows = getDb()
      .prepare('SELECT number, active FROM phones WHERE worker_id = ? ORDER BY active DESC, linked_at DESC')
      .all(workerId) as { number: string; active: number }[];
    return rows.map((r) => ({ number: r.number, active: r.active === 1, masked: maskPhone(r.number) }));
  },

  countActiveWorkersOnPhone(phone: string): number {
    return (
      getDb()
        .prepare(
          `SELECT COUNT(DISTINCT p.worker_id) AS n FROM phones p JOIN workers w ON w.id = p.worker_id
            WHERE p.number = ? AND p.active = 1 AND w.status != 'deleted'`,
        )
        .get(normPhone(phone)) as { n: number }
    ).n;
  },

  // entries
  listEntries(workerId: string): EntryView[] {
    const at = now();
    const rows = getDb()
      .prepare(`${ENTRY_VIEW_SQL} WHERE e.worker_id = ? AND e.status = 'saved' ORDER BY e.week_start DESC, e.days DESC, e.created_at ASC`)
      .all(workerId) as EntryViewRow[];
    return rows.map((r) => toEntryView(r, at));
  },

  hasEntriesForWeek(workerId: string, weekStart: ISODate): boolean {
    return !!getDb()
      .prepare(`SELECT 1 FROM entries WHERE worker_id = ? AND week_start = ? AND status = 'saved' LIMIT 1`)
      .get(workerId, weekStart);
  },

  // sites & contractors
  knownSitesForWorker(workerId: string): KnownSite[] {
    const db = getDb();
    const rows = db.prepare(`${LATEST_PER_SITE_SQL(true)} ORDER BY last_week DESC`).all({ w: workerId }) as KnownSiteRow[];
    const out = rows.map(toKnownSite);
    // The site named at onboarding, before any entry exists.
    const w = workerRow(workerId);
    if (w?.current_site_id && !out.some((k) => k.siteId === w.current_site_id)) {
      const s = db.prepare('SELECT * FROM sites WHERE id = ?').get(w.current_site_id) as SiteRow | undefined;
      if (s) {
        const c = w.current_contractor_id
          ? (db.prepare('SELECT * FROM contractors WHERE id = ?').get(w.current_contractor_id) as ContractorRow | undefined)
          : undefined;
        out.unshift(
          toKnownSite({
            site_id: s.id,
            s_spoken: s.name_spoken,
            s_latin: s.name_latin,
            district: s.district,
            state: s.state,
            contractor_id: c?.id ?? null,
            c_spoken: c?.name_spoken ?? null,
            c_latin: c?.name_latin ?? null,
            last_week: null,
            work_type: w.current_work_type,
          }),
        );
      }
    }
    return out;
  },

  sitesInDistrict(district: string, excludeWorkerId?: string): KnownSite[] {
    const db = getDb();
    const rows = db
      .prepare(`${LATEST_PER_SITE_SQL(false)} AND lower(s.district) = lower(@d) ORDER BY last_week DESC`)
      .all({ d: district }) as KnownSiteRow[];
    // Sites registered at onboarding with no entries yet.
    const empty = db
      .prepare(
        `SELECT s.id AS site_id, s.name_spoken AS s_spoken, s.name_latin AS s_latin, s.district, s.state,
                NULL AS contractor_id, NULL AS c_spoken, NULL AS c_latin, NULL AS last_week, NULL AS work_type
           FROM sites s WHERE lower(s.district) = lower(?) AND NOT EXISTS (SELECT 1 FROM entries e WHERE e.site_id = s.id AND e.status = 'saved')`,
      )
      .all(district) as KnownSiteRow[];
    let out = [...rows, ...empty].map(toKnownSite);
    if (excludeWorkerId) {
      const mine = new Set(repo.knownSitesForWorker(excludeWorkerId).map((k) => k.siteId));
      out = out.filter((k) => !mine.has(k.siteId));
    }
    return out;
  },

  listSites(): (Site & { contractorNames: string[]; weeks: number })[] {
    const db = getDb();
    const sites = db.prepare('SELECT * FROM sites ORDER BY established DESC, distinct_workers DESC, name_latin ASC').all() as SiteRow[];
    const names = db.prepare(
      `SELECT DISTINCT COALESCE(c.name_latin, c.name_spoken) AS n FROM entries e JOIN contractors c ON c.id = e.contractor_id
        WHERE e.site_id = ? AND e.status = 'saved' ORDER BY n`,
    );
    const weeks = db.prepare(`SELECT COUNT(DISTINCT week_start) AS n FROM entries WHERE site_id = ? AND status = 'saved'`);
    return sites.map((s) => ({
      ...toSite(s),
      contractorNames: (names.all(s.id) as { n: string | null }[]).map((r) => r.n).filter((n): n is string => !!n),
      weeks: (weeks.get(s.id) as { n: number }).n,
    }));
  },

  // counting (§5)
  getProgress(workerId: string, opts?: { excludeWeek?: ISODate; state?: string }): Progress {
    const w = workerRow(workerId);
    if (!w) return computeProgress([], null, now(), {});
    return progressFor(w, opts);
  },

  // calls & sessions
  createCall(c: { workerId?: string; phone?: string; direction: CallDirection; purpose: CallPurpose }): string {
    const id = newId();
    getDb()
      .prepare(
        `INSERT INTO calls(id, worker_id, phone, direction, purpose, started_at, outcome, transcript_json)
         VALUES (?, ?, ?, ?, ?, ?, 'in_progress', '[]')`,
      )
      .run(id, c.workerId ?? null, c.phone ? normPhone(c.phone) : null, c.direction, c.purpose, now().toISOString());
    return id;
  },

  getCall(id: string): CallRecord | null {
    const r = getDb().prepare('SELECT * FROM calls WHERE id = ?').get(id) as CallRow | undefined;
    return r ? toCall(r) : null;
  },

  listCalls(workerId: string): CallRecord[] {
    const rows = getDb().prepare('SELECT * FROM calls WHERE worker_id = ? ORDER BY started_at DESC').all(workerId) as CallRow[];
    return rows.map(toCall);
  },

  appendTurn(callId: string, turn: TurnLog): void {
    const db = getDb();
    db.transaction(() => {
      const r = db.prepare('SELECT transcript_json FROM calls WHERE id = ?').get(callId) as { transcript_json: string | null } | undefined;
      if (!r) return;
      const turns = parseTurns(r.transcript_json);
      turns.push(turn);
      db.prepare('UPDATE calls SET transcript_json = ? WHERE id = ?').run(JSON.stringify(turns), callId);
    })();
  },

  setCallMeta(callId: string, meta: { workerId?: string; sttProvider?: SttProvider; extractor?: string }): void {
    const db = getDb();
    if (meta.workerId !== undefined) db.prepare('UPDATE calls SET worker_id = ? WHERE id = ?').run(meta.workerId, callId);
    if (meta.sttProvider !== undefined) db.prepare('UPDATE calls SET stt_provider = ? WHERE id = ?').run(meta.sttProvider, callId);
    if (meta.extractor !== undefined) db.prepare('UPDATE calls SET extractor = ? WHERE id = ?').run(meta.extractor, callId);
  },

  endCall(callId: string, outcome: CallOutcome): void {
    getDb().prepare('UPDATE calls SET ended_at = ?, outcome = ? WHERE id = ?').run(now().toISOString(), outcome, callId);
  },

  saveSession(callId: string, state: SessionState): void {
    getDb().prepare('UPDATE calls SET session_json = ? WHERE id = ?').run(JSON.stringify(state), callId);
  },

  loadSession(callId: string): SessionState | null {
    const r = getDb().prepare('SELECT session_json FROM calls WHERE id = ?').get(callId) as { session_json: string | null } | undefined;
    if (!r?.session_json) return null;
    try {
      return JSON.parse(r.session_json) as SessionState;
    } catch {
      return null;
    }
  },

  // flags
  listFlags(opts?: { workerId?: string; open?: boolean }): Flag[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts?.workerId) {
      where.push('worker_id = ?');
      args.push(opts.workerId);
    }
    if (opts?.open) where.push('resolved_at IS NULL');
    const sql = `SELECT * FROM flags ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC`;
    return (getDb().prepare(sql).all(...args) as FlagRow[]).map(toFlag);
  },

  // demo clock
  getClockOffsetMs(): number {
    try {
      return metaGetOffset();
    } catch {
      return 0;
    }
  },

  setClockOffsetMs(ms: number): void {
    metaSetOffset(ms);
  },

  // ───────── extras beyond the contract (documented in docs/decisions/A.md) ─────────

  getSite(id: string): Site | null {
    const r = getDb().prepare('SELECT * FROM sites WHERE id = ?').get(id) as SiteRow | undefined;
    return r ? toSite(r) : null;
  },

  getContractor(id: string): Contractor | null {
    const r = getDb().prepare('SELECT * FROM contractors WHERE id = ?').get(id) as ContractorRow | undefined;
    return r ? toContractor(r) : null;
  },

  /** Full phone for the worker detail page / declaration (unmasked; E45 allows it there only). */
  getActivePhone(workerId: string): string | null {
    return activePhoneOf(workerId);
  },

  isDoNotCall(phone: string): boolean {
    return !!getDb().prepare('SELECT 1 FROM do_not_call WHERE phone = ?').get(normPhone(phone));
  },

  /** Pending scheduled calls due at or before `before` (agent D's scheduler). */
  dueCalls(before: Date): { id: string; workerId: string; dueAt: string; purpose: CallPurpose; attempt: number }[] {
    const rows = getDb()
      .prepare(`SELECT id, worker_id, due_at, purpose, attempt FROM call_schedule WHERE status = 'pending' AND due_at <= ? ORDER BY due_at ASC`)
      .all(before.toISOString()) as { id: string; worker_id: string; due_at: string; purpose: string; attempt: number }[];
    return rows.map((r) => ({ id: r.id, workerId: r.worker_id, dueAt: r.due_at, purpose: r.purpose as CallPurpose, attempt: r.attempt }));
  },

  setScheduleStatus(id: string, status: 'pending' | 'done' | 'cancelled' | 'failed'): void {
    getDb().prepare('UPDATE call_schedule SET status = ? WHERE id = ?').run(status, id);
  },

  // ───────── day-2 loaders for the voice engine (agent B; docs/decisions/B.md) ─────────

  /**
   * §4.5 merge on a new number: live workers whose name, father's name AND village fuzzy-match
   * (same similar() rule as F10 findDuplicates). Each field may carry several spellings (as spoken + Latin).
   */
  findMergeCandidates(q: { names: string[]; fathers: string[]; villages: string[] }): MergeCandidate[] {
    const db = getDb();
    const any = (xs: string[], ys: (string | null)[]) => xs.some((x) => ys.some((y) => similar(x, y)));
    const rows = db.prepare(`SELECT * FROM workers WHERE status != 'deleted'`).all() as WorkerRow[];
    return rows
      .filter((r) => any(q.names, [r.name_spoken, r.name_latin]) && any(q.fathers, [r.father_name_spoken]) && any(q.villages, [r.village]))
      .slice(0, 5)
      .map((r) => ({
        workerId: r.id,
        nameSpoken: r.name_spoken,
        nameLatin: r.name_latin,
        fatherNameSpoken: r.father_name_spoken,
        village: r.village,
        district: r.district,
        lastSites: repo
          .knownSitesForWorker(r.id)
          .slice(0, 2)
          .map((k) => ({
            siteName: k.siteName,
            siteNameLatin: k.siteNameLatin,
            ...(k.contractorName ? { contractorName: k.contractorName } : {}),
            ...(k.contractorNameLatin ? { contractorNameLatin: k.contractorNameLatin } : {}),
          })),
        voice: 'unknown' as const,
      }));
  },

  /** §4.7: consenting workers who logged this site-week with this contractor (names only, never days). */
  contractorBatch(contractorId: string, siteId: string, weekStart: ISODate): ContractorBatch | null {
    const db = getDb();
    const c = db.prepare('SELECT * FROM contractors WHERE id = ?').get(contractorId) as ContractorRow | undefined;
    const site = db.prepare('SELECT * FROM sites WHERE id = ?').get(siteId) as SiteRow | undefined;
    if (!c || !site) return null;
    const workers = db
      .prepare(
        `SELECT DISTINCT w.id, w.name_spoken, w.name_latin FROM entries e JOIN workers w ON w.id = e.worker_id
          WHERE e.site_id = ? AND e.week_start = ? AND e.contractor_id = ? AND e.status = 'saved' AND e.days > 0
            AND w.status != 'deleted' AND w.contractor_call_consent = 1
          ORDER BY COALESCE(w.name_latin, w.name_spoken)`,
      )
      .all(siteId, weekStart, contractorId) as { id: string; name_spoken: string; name_latin: string | null }[];
    return {
      contractorId: c.id,
      contractorName: c.name_latin || c.name_spoken || '',
      contractorPhone: c.phone,
      siteId: site.id,
      siteName: site.name_spoken || site.name_latin || '',
      siteNameLatin: site.name_latin || site.name_spoken || '',
      weekStart,
      workers: workers.map((w) => ({ id: w.id, name: w.name_latin || w.name_spoken })),
    };
  },

  /** E34: the worker's newest declaration code. */
  latestDeclaration(workerId: string): { code: string; expired: boolean } | null {
    const r = getDb().prepare('SELECT code, expires_at FROM declarations WHERE worker_id = ? ORDER BY created_at DESC LIMIT 1').get(workerId) as
      | { code: string; expires_at: string | null }
      | undefined;
    if (!r) return null;
    return { code: r.code, expired: !!r.expires_at && r.expires_at <= now().toISOString() };
  },

  /**
   * §4.7: the contractor to ask consent about: the worker's current / most recent contractor, when his phone is
   * trusted and this worker has never been asked (and hasn't already consented).
   */
  contractorConsentTarget(workerId: string): { contractorId: string; contractorName: string } | null {
    const db = getDb();
    const w = db.prepare('SELECT contractor_call_consent, contractor_consent_asked_at, current_contractor_id FROM workers WHERE id = ?').get(workerId) as
      | { contractor_call_consent: number | null; contractor_consent_asked_at: string | null; current_contractor_id: string | null }
      | undefined;
    if (!w || w.contractor_call_consent === 1 || w.contractor_consent_asked_at) return null;
    const recent = db
      .prepare(`SELECT contractor_id AS c FROM entries WHERE worker_id = ? AND status = 'saved' AND contractor_id IS NOT NULL ORDER BY week_start DESC, created_at DESC LIMIT 1`)
      .get(workerId) as { c: string } | undefined;
    const cid = recent?.c ?? w.current_contractor_id;
    if (!cid) return null;
    const c = db.prepare('SELECT * FROM contractors WHERE id = ?').get(cid) as ContractorRow | undefined;
    if (!c || c.phone_trusted !== 1) return null;
    return { contractorId: c.id, contractorName: c.name_latin || c.name_spoken || '' };
  },
} satisfies Repo & Record<string, unknown>;

export type RepoImpl = typeof repo;
