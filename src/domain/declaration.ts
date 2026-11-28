/**
 * Declarations (spec §4.8, §13, E28, E30, E34–E36).
 *
 * generate(workerId, state?) freezes the worker fields, entries and totals into snapshot_json,
 * stores record_hash = sha256(snapshot_json) and returns a 6-char code (no 0/O/1/I) valid 30 days.
 * The mode comes from state_rules: 'self_declaration' or 'contractor_certificate'.
 * Regenerating with unchanged content while a code is still valid returns the same code.
 */
import type { ISODate, ISODateTime, Level, StateCode, VoiceMatch, WorkType } from '@/contracts';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { now } from '@/lib/clock';
import { sha256Hex } from '@/lib/hash';
import { newCode, newId } from '@/lib/ids';
import { log } from '@/lib/logger';
import { computeProgress, isAgeEligible, TARGET_DAYS, type CountRow } from './counting';
import { checkCodeAbuse, findDuplicates } from './fraud';
import { istDate, weekRange, windowStart } from './week';

export const CODE_VALID_DAYS = 30;

export type DeclarationMode = 'self_declaration' | 'contractor_certificate';

export interface SnapshotEntry {
  weekStart: ISODate;
  weekEnd: ISODate;
  siteName: string | null; // as spoken
  siteNameLatin: string | null;
  siteDistrict: string | null;
  siteState: StateCode | null;
  contractorName: string | null;
  contractorPhone: string | null; // only when the phone is trusted (§13)
  workType: WorkType | null;
  days: number;
  isConstruction: boolean;
  level: Level;
  voiceMatch: VoiceMatch;
  counted: boolean; // counted toward THIS declaration's state
}

export interface DeclarationSnapshot {
  v: 1;
  mode: DeclarationMode;
  state: StateCode;
  countsOtherStates: boolean;
  ruleNotes: string | null;
  asOf: ISODate;
  windowStart: ISODate;
  worker: {
    id: string;
    nameSpoken: string;
    nameLatin: string | null;
    fatherNameSpoken: string | null;
    age: number | null;
    village: string | null;
    district: string | null;
    homeState: StateCode | null;
    workState: StateCode | null;
    phone: string | null; // full on the print; mask it on /verify
  };
  entries: SnapshotEntry[];
  totals: {
    countedDays: number;
    byLevel: Record<Level, number>;
    byState: Record<StateCode, number>;
    sites: number;
    contractors: number;
    weeks: number;
  };
  /** Contractor-certificate mode: the contractor covering the most counted days (§13). */
  certificateContractor: { id: string; name: string; phone: string | null; days: number } | null;
  flags: { type: string; severity: string; detail: string }[];
  calls: { count: number; first: ISODate | null; last: ISODate | null };
}

export interface DeclarationRecord {
  code: string;
  workerId: string;
  state: StateCode;
  snapshot: DeclarationSnapshot;
  snapshotJson: string;
  recordHash: string;
  createdAt: ISODateTime;
  expiresAt: ISODateTime;
  expired: boolean;
}

export class DeclarationError extends Error {
  constructor(
    public readonly reason: 'not_found' | 'deleted' | 'not_eligible' | 'duplicate',
    message: string,
  ) {
    super(message);
    this.name = 'DeclarationError';
  }
}

interface SnapRow {
  week_start: string;
  days: number;
  is_construction: number;
  status: string;
  level: string;
  voice_match: string;
  work_type: string | null;
  s_spoken: string | null;
  s_latin: string | null;
  s_district: string | null;
  s_state: string | null;
  contractor_id: string | null;
  c_spoken: string | null;
  c_latin: string | null;
  c_phone: string | null;
  c_trusted: number | null;
}

export function buildSnapshot(workerId: string, stateArg?: StateCode): DeclarationSnapshot {
  const db = getDb();
  const w = repo.getWorker(workerId);
  if (!w) throw new DeclarationError('not_found', 'Worker not found');
  if (w.status === 'deleted') throw new DeclarationError('deleted', 'Worker record was deleted');
  const at = now();
  const state = (stateArg || w.workState || w.homeState || 'BR').toUpperCase();
  const rule = db.prepare('SELECT mode, counts_other_states, notes FROM state_rules WHERE state = ?').get(state) as
    | { mode: DeclarationMode; counts_other_states: number; notes: string | null }
    | undefined;
  // Unknown state → the conservative contractor-certificate layout.
  const mode: DeclarationMode = rule?.mode ?? 'contractor_certificate';
  const countsOtherStates = rule?.counts_other_states === 1;
  const ws = windowStart(at);

  const rows = db
    .prepare(
      `SELECT e.week_start, e.days, e.is_construction, e.status, e.level, e.voice_match, e.work_type, e.contractor_id,
              s.name_spoken AS s_spoken, s.name_latin AS s_latin, s.district AS s_district, s.state AS s_state,
              c.name_spoken AS c_spoken, c.name_latin AS c_latin, c.phone AS c_phone, c.phone_trusted AS c_trusted
         FROM entries e LEFT JOIN sites s ON s.id = e.site_id LEFT JOIN contractors c ON c.id = e.contractor_id
        WHERE e.worker_id = ? AND e.status = 'saved' AND e.days > 0 AND e.week_start >= ?
        ORDER BY e.week_start ASC, e.days DESC`,
    )
    .all(workerId, ws) as SnapRow[];

  const fallbackState = w.workState ?? w.homeState;
  const countRows: CountRow[] = rows.map((r) => ({
    weekStart: r.week_start,
    days: r.days,
    isConstruction: r.is_construction === 1,
    status: r.status as CountRow['status'],
    level: r.level as Level,
    siteState: r.s_state,
  }));
  const progress = computeProgress(countRows, w.age, at, { state, countsOtherStates, fallbackState });

  const contractorDays = new Map<string, { name: string; phone: string | null; days: number }>();
  const entries: SnapshotEntry[] = rows.map((r) => {
    const st = r.s_state ?? fallbackState ?? 'NA';
    const counted = r.is_construction === 1 && r.week_start <= istDate(at) && (countsOtherStates || st === state);
    const trustedPhone = r.c_trusted === 1 ? r.c_phone : null;
    if (counted && r.contractor_id) {
      const cur = contractorDays.get(r.contractor_id) ?? { name: r.c_spoken ?? r.c_latin ?? '', phone: trustedPhone, days: 0 };
      cur.days += r.days;
      contractorDays.set(r.contractor_id, cur);
    }
    return {
      weekStart: r.week_start,
      weekEnd: weekRange(r.week_start).to,
      siteName: r.s_spoken ?? r.s_latin,
      siteNameLatin: r.s_latin,
      siteDistrict: r.s_district,
      siteState: r.s_state,
      contractorName: r.c_spoken ?? r.c_latin,
      contractorPhone: trustedPhone,
      workType: (r.work_type as WorkType | null) ?? null,
      days: r.days,
      isConstruction: r.is_construction === 1,
      level: r.level as Level,
      voiceMatch: r.voice_match as VoiceMatch,
      counted,
    };
  });
  const countedEntries = entries.filter((e) => e.counted);
  let top: DeclarationSnapshot['certificateContractor'] = null;
  for (const [id, c] of contractorDays) if (!top || c.days > top.days) top = { id, name: c.name, phone: c.phone, days: c.days };

  const flags = db
    .prepare('SELECT type, severity, detail FROM flags WHERE worker_id = ? AND resolved_at IS NULL ORDER BY created_at ASC')
    .all(workerId) as { type: string; severity: string; detail: string | null }[];
  const calls = db
    // The call that is generating this declaration is still in progress, but its week is already saved,
    // so count every call that produced a saved entry as well as completed ones.
    .prepare(
      `SELECT COUNT(*) AS n, MIN(started_at) AS first, MAX(started_at) AS last FROM calls
        WHERE worker_id = ? AND (outcome = 'completed' OR id IN (SELECT call_id FROM entries WHERE worker_id = ? AND status = 'saved'))`,
    )
    .get(workerId, workerId) as { n: number; first: string | null; last: string | null };

  return {
    v: 1,
    mode,
    state,
    countsOtherStates,
    ruleNotes: rule?.notes ?? null,
    asOf: istDate(at),
    windowStart: ws,
    worker: {
      id: w.id,
      nameSpoken: w.nameSpoken,
      nameLatin: w.nameLatin,
      fatherNameSpoken: w.fatherNameSpoken,
      age: w.age,
      village: w.village,
      district: w.district,
      homeState: w.homeState,
      workState: w.workState,
      phone: repo.getActivePhone(workerId),
    },
    entries,
    totals: {
      countedDays: progress.countedDays,
      byLevel: progress.byLevel,
      byState: progress.byState,
      sites: new Set(countedEntries.map((e) => `${e.siteNameLatin ?? e.siteName}|${e.siteDistrict}`)).size,
      contractors: contractorDays.size,
      weeks: new Set(countedEntries.map((e) => e.weekStart)).size,
    },
    certificateContractor: mode === 'contractor_certificate' ? top : null,
    flags: flags.map((f) => ({ type: f.type, severity: f.severity, detail: f.detail ?? '' })),
    calls: {
      count: calls.n,
      first: calls.first ? istDate(new Date(calls.first)) : null,
      last: calls.last ? istDate(new Date(calls.last)) : null,
    },
  };
}

interface DeclRow {
  code: string;
  worker_id: string;
  state: string;
  snapshot_json: string;
  record_hash: string;
  created_at: string;
  expires_at: string;
}

function toRecord(r: DeclRow): DeclarationRecord {
  return {
    code: r.code,
    workerId: r.worker_id,
    state: r.state,
    snapshot: JSON.parse(r.snapshot_json) as DeclarationSnapshot,
    snapshotJson: r.snapshot_json,
    recordHash: r.record_hash,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    expired: Date.parse(r.expires_at) <= now().getTime(),
  };
}

/**
 * E34 "same content → same code": compare what the declaration says, not when it was made. The call count
 * and as-of date change on every call, so they are left out (record_hash still covers the full snapshot).
 */
function contentKey(snapshotJson: string): string {
  const { calls: _calls, asOf: _asOf, ...content } = JSON.parse(snapshotJson) as DeclarationSnapshot;
  return sha256Hex(JSON.stringify(content));
}

/** Generate (or re-issue, when nothing changed and the code is still valid) a declaration. Returns the code. */
export function generate(workerId: string, state?: StateCode): string {
  const db = getDb();
  const snapshot = buildSnapshot(workerId, state);
  if (!isAgeEligible(snapshot.worker.age) || snapshot.totals.countedDays < TARGET_DAYS) {
    throw new DeclarationError(
      'not_eligible',
      `Not eligible yet: ${snapshot.totals.countedDays}/${TARGET_DAYS} counted days in ${snapshot.state}` +
        (isAgeEligible(snapshot.worker.age) ? '' : ' and age must be 18–60'),
    );
  }
  // F10: only one record of a possible duplicate pair may hold a declaration.
  for (const d of findDuplicates(workerId)) {
    if (db.prepare('SELECT 1 FROM declarations WHERE worker_id = ? LIMIT 1').get(d.id)) {
      throw new DeclarationError('duplicate', 'A possible duplicate record already has a declaration; needs review');
    }
  }
  const snapshotJson = JSON.stringify(snapshot);
  const recordHash = sha256Hex(snapshotJson);
  const at = now();

  // E34: same content + still valid → same code.
  const existing = db
    .prepare('SELECT * FROM declarations WHERE worker_id = ? AND state = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1')
    .get(workerId, snapshot.state, at.toISOString()) as DeclRow | undefined;
  if (existing && (existing.record_hash === recordHash || contentKey(existing.snapshot_json) === contentKey(snapshotJson))) return existing.code;

  let code = newCode();
  for (let i = 0; i < 20 && db.prepare('SELECT 1 FROM declarations WHERE code = ?').get(code); i++) code = newCode();
  const expires = new Date(at.getTime() + CODE_VALID_DAYS * 24 * 60 * 60 * 1000);
  db.prepare(
    'INSERT INTO declarations(code, worker_id, state, snapshot_json, record_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(code, workerId, snapshot.state, snapshotJson, recordHash, at.toISOString(), expires.toISOString());
  log.info('declaration.generated', { workerId, state: snapshot.state, mode: snapshot.mode, days: snapshot.totals.countedDays });
  return code;
}

export function normalizeCode(code: string): string {
  return (code ?? '').trim().toUpperCase().replace(/[\s-]/g, '');
}

/** Lookup by code (case-insensitive). Expired codes are returned with expired: true. */
export function getDeclaration(code: string): DeclarationRecord | null {
  const r = getDb().prepare('SELECT * FROM declarations WHERE code = ?').get(normalizeCode(code)) as DeclRow | undefined;
  return r ? toRecord(r) : null;
}

export function listDeclarations(workerId: string): DeclarationRecord[] {
  const rows = getDb().prepare('SELECT * FROM declarations WHERE worker_id = ? ORDER BY created_at DESC').all(workerId) as DeclRow[];
  return rows.map(toRecord);
}

/** Log a view/print/verify (§4.9 step 4) and run the F12 check. */
export function logAccess(code: string, action: 'view' | 'print' | 'verify' | 'csc_lookup', ip: string | null, userAgent: string | null): void {
  getDb()
    .prepare('INSERT INTO access_log(id, code, action, ip, user_agent, at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(newId(), normalizeCode(code), action, ip, userAgent, now().toISOString());
  checkCodeAbuse(normalizeCode(code));
}

export const declaration = { generate, getDeclaration, listDeclarations, logAccess, buildSnapshot };
