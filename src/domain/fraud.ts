/**
 * Fraud rules (spec §9.3). `evaluate(workerId)` runs every rule that can be checked from stored data
 * and returns the flags NEWLY raised (identical open flags are not raised twice).
 *
 * Implemented: F1 phone_overloaded, F2 voice_reuse (only when voiceprints exist), F5 closed_cluster,
 * F6 high_days_pattern, F8 contractor_unverified, F10 possible_duplicate, F12 code_abuse (on access).
 * F3 is impossible by design (week.isLoggableWeek); F4/F7 live in trust.ts; F9 in counting.
 * TODO(F11 voice_drift): needs per-entry voice_match history from the sidecar (3 consecutive 'mismatch').
 * TODO(F13 referral_source_disabled): flag rate per referral source ≥ 30% with ≥ 10 workers → disable.
 * TODO(F14 contractor_unreliable): contractor disputes > 50% of names → his answers stop downgrading.
 */
import type { Flag, FraudApi } from '@/contracts';
import { getDb } from '@/db';
import { addWeeks } from './week';
import { raiseFlag } from './flags';
import { IndependenceCtx, recomputeWorker } from './trust';
import { bestCosine, VOICE_MATCH_THRESHOLD, voiceprintsOf } from './voice';

export const PHONE_CAP = 3;

interface WorkerLite {
  id: string;
  name_spoken: string;
  name_latin: string | null;
  father_name_spoken: string | null;
  village: string | null;
  status: string;
}

function label(w: Pick<WorkerLite, 'name_latin' | 'name_spoken'>): string {
  return w.name_latin || w.name_spoken;
}

// ───────── F1 ─────────
function f1PhoneOverloaded(workerId: string): Flag[] {
  const db = getDb();
  const phones = db.prepare('SELECT number FROM phones WHERE worker_id = ? AND active = 1').all(workerId) as { number: string }[];
  const out: Flag[] = [];
  for (const { number } of phones) {
    const n = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT p.worker_id) AS n FROM phones p JOIN workers w ON w.id = p.worker_id
            WHERE p.number = ? AND p.active = 1 AND w.status != 'deleted'`,
        )
        .get(number) as { n: number }
    ).n;
    if (n > PHONE_CAP) {
      const f = raiseFlag({
        type: 'phone_overloaded',
        severity: 'block',
        phone: number,
        detail: `${n} active workers on one phone (cap ${PHONE_CAP})`,
      });
      if (f) out.push(f);
    }
  }
  return out;
}

// ───────── F2 ─────────
function f2VoiceReuse(workerId: string): Flag[] {
  const mine = voiceprintsOf(workerId);
  if (!mine.length) return [];
  const db = getDb();
  const me = db.prepare('SELECT id, name_spoken, name_latin FROM workers WHERE id = ?').get(workerId) as WorkerLite;
  const others = db
    .prepare(
      `SELECT DISTINCT w.id, w.name_spoken, w.name_latin FROM voiceprints v JOIN workers w ON w.id = v.worker_id
        WHERE v.worker_id != ? AND w.status != 'deleted'`,
    )
    .all(workerId) as WorkerLite[];
  const out: Flag[] = [];
  for (const o of others) {
    const cos = bestCosine(mine, voiceprintsOf(o.id));
    if (cos === null || cos < VOICE_MATCH_THRESHOLD) continue;
    const a = raiseFlag({
      type: 'voice_reuse',
      severity: 'warn',
      workerId,
      detail: `Same voice as ${label(o)} (worker ${o.id.slice(0, 8)}), cosine ${cos.toFixed(2)}; mutual confirmations ignored`,
    });
    const b = raiseFlag({
      type: 'voice_reuse',
      severity: 'warn',
      workerId: o.id,
      detail: `Same voice as ${label(me)} (worker ${workerId.slice(0, 8)}), cosine ${cos.toFixed(2)}; mutual confirmations ignored`,
    });
    if (a) out.push(a);
    if (b) out.push(b);
    if (a || b) recomputeWorker(o.id);
  }
  return out;
}

// ───────── F5 ─────────
function f5ClosedCluster(workerId: string): Flag[] {
  const cluster = new IndependenceCtx().closedCluster(workerId);
  if (!cluster) return [];
  const out: Flag[] = [];
  const members = [...cluster].sort();
  for (const m of members) {
    const f = raiseFlag({
      type: 'closed_cluster',
      severity: 'warn',
      workerId: m,
      detail: `Closed cluster of ${members.length} workers (same referral, joined within 7 days, confirm only each other); their mutual confirmations are ignored`,
    });
    if (f) out.push(f);
  }
  return out;
}

// ───────── F6 ─────────
/** 7 days a week for ≥ 3 weeks in a row, or > 26 days in any 4-week window. */
export function highDaysPattern(weeks: { weekStart: string; days: number }[]): string | null {
  const byWeek = new Map<string, number>();
  for (const w of weeks) byWeek.set(w.weekStart, (byWeek.get(w.weekStart) ?? 0) + w.days);
  const starts = [...byWeek.keys()].sort();
  for (const s of starts) {
    const run = [0, 1, 2].map((i) => byWeek.get(addWeeks(s, i)) ?? 0);
    if (run.every((d) => d >= 7)) return `7 days a week for 3 weeks in a row from ${s}`;
    const four = [0, 1, 2, 3].reduce((sum, i) => sum + (byWeek.get(addWeeks(s, i)) ?? 0), 0);
    if (four > 26) return `${four} days in the 4 weeks from ${s} (more than 26)`;
  }
  return null;
}

function f6HighDays(workerId: string): Flag[] {
  const rows = getDb()
    .prepare(`SELECT week_start, days FROM entries WHERE worker_id = ? AND status = 'saved' AND is_construction = 1`)
    .all(workerId) as { week_start: string; days: number }[];
  const detail = highDaysPattern(rows.map((r) => ({ weekStart: r.week_start, days: r.days })));
  if (!detail) return [];
  const f = raiseFlag({ type: 'high_days_pattern', severity: 'info', workerId, detail });
  return f ? [f] : [];
}

// ───────── F8 ─────────
function f8ContractorUnverified(workerId: string): Flag[] {
  const rows = getDb()
    .prepare(
      `SELECT cl.phone, COALESCE(c.name_latin, c.name_spoken) AS cname FROM contractor_phone_claims cl
         JOIN contractors c ON c.id = cl.contractor_id
        WHERE cl.worker_id = ? AND EXISTS (SELECT 1 FROM phones p WHERE p.number = cl.phone)`,
    )
    .all(workerId) as { phone: string; cname: string | null }[];
  const out: Flag[] = [];
  for (const r of rows) {
    const f = raiseFlag({
      type: 'contractor_unverified',
      severity: 'warn',
      workerId,
      phone: r.phone,
      detail: `Number given for contractor ${r.cname ?? '?'} is a worker's own phone; contractor calls not used`,
    });
    if (f) out.push(f);
  }
  return out;
}

// ───────── F10 ─────────
export function normName(s: string | null | undefined): string {
  return (s ?? '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\b(ji|shri|sri|mr|smt)\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

export function similar(a: string | null | undefined, b: string | null | undefined, min = 0.8): boolean {
  const x = normName(a);
  const y = normName(b);
  if (!x || !y) return false;
  const d = levenshtein(x, y);
  return 1 - d / Math.max(x.length, y.length) >= min;
}

/** Other live workers with a fuzzy match on name, father's name and village (+ voice when both have prints). */
export function findDuplicates(workerId: string): WorkerLite[] {
  const db = getDb();
  const me = db.prepare('SELECT * FROM workers WHERE id = ?').get(workerId) as WorkerLite | undefined;
  if (!me || me.status === 'deleted') return [];
  const others = db.prepare(`SELECT * FROM workers WHERE id != ? AND status != 'deleted'`).all(workerId) as WorkerLite[];
  const myVoice = voiceprintsOf(workerId);
  return others.filter((o) => {
    const nameMatch = similar(me.name_latin || me.name_spoken, o.name_latin || o.name_spoken) || similar(me.name_spoken, o.name_spoken);
    if (!nameMatch || !similar(me.father_name_spoken, o.father_name_spoken) || !similar(me.village, o.village)) return false;
    // "plus voice match": when both have prints, a clear voice mismatch rules the duplicate out.
    const cos = bestCosine(myVoice, voiceprintsOf(o.id));
    return cos === null || cos >= VOICE_MATCH_THRESHOLD;
  });
}

function f10PossibleDuplicate(workerId: string): Flag[] {
  const me = getDb().prepare('SELECT * FROM workers WHERE id = ?').get(workerId) as WorkerLite | undefined;
  if (!me) return [];
  const out: Flag[] = [];
  for (const o of findDuplicates(workerId)) {
    const pair = [workerId, o.id].sort().map((x) => x.slice(0, 8)).join(' / ');
    const a = raiseFlag({
      type: 'possible_duplicate',
      severity: 'warn',
      workerId,
      detail: `Possible duplicate of ${label(o)} (same name, father's name, village; workers ${pair}); only one record may get a declaration`,
    });
    const b = raiseFlag({
      type: 'possible_duplicate',
      severity: 'warn',
      workerId: o.id,
      detail: `Possible duplicate of ${label(me)} (same name, father's name, village; workers ${pair}); only one record may get a declaration`,
    });
    if (a) out.push(a);
    if (b) out.push(b);
  }
  return out;
}

// ───────── F12 (called from declaration access logging) ─────────
export function checkCodeAbuse(code: string): Flag | null {
  const db = getDb();
  const ips = (
    db.prepare('SELECT COUNT(DISTINCT ip) AS n FROM access_log WHERE code = ? AND ip IS NOT NULL').get(code) as { n: number }
  ).n;
  if (ips <= 5) return null;
  const d = db.prepare('SELECT worker_id FROM declarations WHERE code = ?').get(code) as { worker_id: string } | undefined;
  return raiseFlag({
    type: 'code_abuse',
    severity: 'warn',
    workerId: d?.worker_id ?? null,
    detail: `Declaration code ${code} opened from more than 5 IP addresses`,
  });
}

export function evaluate(workerId: string): Flag[] {
  const w = getDb().prepare('SELECT status FROM workers WHERE id = ?').get(workerId) as { status: string } | undefined;
  if (!w || w.status === 'deleted') return [];
  const raised: Flag[] = [
    ...f1PhoneOverloaded(workerId),
    ...f2VoiceReuse(workerId),
    ...f5ClosedCluster(workerId),
    ...f6HighDays(workerId),
    ...f8ContractorUnverified(workerId),
    ...f10PossibleDuplicate(workerId),
  ];
  if (raised.some((f) => f.type === 'voice_reuse' || f.type === 'closed_cluster')) recomputeWorker(workerId);
  return raised;
}

export const fraud = { evaluate } satisfies FraudApi;
