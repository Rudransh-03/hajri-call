/**
 * Test fixtures: direct inserts into the (in-memory, unseeded) DB. Import this FIRST in a test file:
 * it sets HAJRI_SKIP_SEED=1 before anything opens the database.
 */
process.env.HAJRI_SKIP_SEED = '1';
process.env.HAJRI_LOG = 'silent';

import type { WorkType } from '@/contracts';
import { getDb } from '@/db';
import { addWeeks, weekStartOf } from '@/domain/week';
import { now } from '@/lib/clock';
import { newId } from '@/lib/ids';

let phoneSeq = 0;
let minuteSeq = 0;

export function nextPhone(): string {
  phoneSeq += 1;
  return `+9198${String(10000000 + phoneSeq).slice(-8)}`;
}

/** Week k weeks before the current one (0 = current). */
export function wk(k: number): string {
  return addWeeks(weekStartOf(now()), -k);
}

export function mkWorker(
  o: {
    name?: string;
    phone?: string;
    ref?: string | null;
    createdAt?: string;
    father?: string;
    village?: string;
    age?: number;
  } = {},
): string {
  const id = newId();
  minuteSeq += 1;
  // Default: joined on different days, so the 10-minute rule never links fixtures by accident.
  const createdAt = o.createdAt ?? new Date(now().getTime() - 200 * 86400_000 + minuteSeq * 86400_000).toISOString();
  getDb()
    .prepare(
      `INSERT INTO workers(id, name_spoken, name_latin, father_name_spoken, age, village, district, home_state, work_state, consent_at,
                           referral_source, status, created_at, contractor_call_consent)
       VALUES (?, ?, ?, ?, ?, ?, 'Patna', 'BR', 'BR', ?, ?, 'active', ?, 1)`,
    )
    .run(id, o.name ?? `Worker ${minuteSeq}`, o.name ?? `Worker ${minuteSeq}`, o.father ?? `Father ${minuteSeq}`, o.age ?? 30, o.village ?? `Village ${minuteSeq}`, createdAt, o.ref === undefined ? `ref${minuteSeq}` : o.ref, createdAt);
  getDb().prepare('INSERT INTO phones(number, worker_id, active, linked_at) VALUES (?, ?, 1, ?)').run(o.phone ?? nextPhone(), id, createdAt);
  return id;
}

export function mkSite(name = `Site ${newId().slice(0, 4)}`, state = 'BR'): string {
  const id = newId();
  getDb().prepare(`INSERT INTO sites(id, name_spoken, name_latin, district, state) VALUES (?, ?, ?, 'Patna', ?)`).run(id, name, name, state);
  return id;
}

export function mkContractor(name = 'Sharma', phone: string | null = null): string {
  const id = newId();
  getDb().prepare('INSERT INTO contractors(id, name_spoken, name_latin, phone) VALUES (?, ?, ?, ?)').run(id, name, name, phone);
  return id;
}

export function mkEntry(
  workerId: string,
  siteId: string | null,
  weekStart: string,
  days: number,
  workType: WorkType | null = 'chunai',
  o: { contractorId?: string; isConstruction?: boolean } = {},
): string {
  const id = newId();
  getDb()
    .prepare(
      `INSERT INTO entries(id, worker_id, week_start, site_id, contractor_id, days, is_construction, work_type, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, workerId, weekStart, siteId, o.contractorId ?? null, days, o.isConstruction === false ? 0 : 1, workType, now().toISOString());
  return id;
}

export function levelOf(entryId: string): string {
  return (getDb().prepare('SELECT level FROM entries WHERE id = ?').get(entryId) as { level: string }).level;
}

export function claim(contractorId: string, workerId: string, phone: string): void {
  getDb()
    .prepare('INSERT INTO contractor_phone_claims(contractor_id, worker_id, phone, created_at) VALUES (?, ?, ?, ?)')
    .run(contractorId, workerId, phone, now().toISOString());
}

export function setVoice(workerId: string, v: number[]): void {
  const f = Float32Array.from(v);
  getDb()
    .prepare(`INSERT INTO voiceprints(worker_id, embedding, model, created_at) VALUES (?, ?, 'test', ?)`)
    .run(workerId, Buffer.from(f.buffer), now().toISOString());
}

export function siteRow(id: string): { established: number; distinct_workers: number; first_seen_week: string | null } {
  return getDb().prepare('SELECT established, distinct_workers, first_seen_week FROM sites WHERE id = ?').get(id) as {
    established: number;
    distinct_workers: number;
    first_seen_week: string | null;
  };
}
