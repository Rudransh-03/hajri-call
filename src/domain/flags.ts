/**
 * Flag persistence shared by trust, fraud and effects.
 */
import type { Flag, FlagSeverity, FlagType } from '@/contracts';
import { getDb } from '@/db';
import { now } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { log } from '@/lib/logger';

export interface FlagInput {
  type: FlagType;
  severity: FlagSeverity;
  detail: string;
  workerId?: string | null;
  phone?: string | null;
  siteId?: string | null;
  entryId?: string | null;
}

export interface FlagRow {
  id: string;
  worker_id: string | null;
  phone: string | null;
  site_id: string | null;
  entry_id: string | null;
  type: string;
  severity: string;
  detail: string | null;
  created_at: string;
  resolved_at: string | null;
}

export function toFlag(r: FlagRow): Flag {
  return {
    id: r.id,
    workerId: r.worker_id,
    phone: r.phone,
    siteId: r.site_id,
    entryId: r.entry_id,
    type: r.type as FlagType,
    severity: r.severity as FlagSeverity,
    detail: r.detail ?? '',
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  };
}

/** Insert a flag. With `dedupe` (default), an identical OPEN flag means nothing new is raised (returns null). */
export function raiseFlag(f: FlagInput, opts: { dedupe?: boolean } = {}): Flag | null {
  const db = getDb();
  const dedupe = opts.dedupe ?? true;
  if (dedupe) {
    const existing = db
      .prepare(
        `SELECT id FROM flags WHERE resolved_at IS NULL AND type = ? AND worker_id IS ? AND phone IS ?
           AND site_id IS ? AND entry_id IS ? AND detail IS ?`,
      )
      .get(f.type, f.workerId ?? null, f.phone ?? null, f.siteId ?? null, f.entryId ?? null, f.detail);
    if (existing) return null;
  }
  const row: FlagRow = {
    id: newId(),
    worker_id: f.workerId ?? null,
    phone: f.phone ?? null,
    site_id: f.siteId ?? null,
    entry_id: f.entryId ?? null,
    type: f.type,
    severity: f.severity,
    detail: f.detail,
    created_at: now().toISOString(),
    resolved_at: null,
  };
  db.prepare(
    `INSERT INTO flags(id, worker_id, phone, site_id, entry_id, type, severity, detail, created_at, resolved_at)
     VALUES (@id, @worker_id, @phone, @site_id, @entry_id, @type, @severity, @detail, @created_at, @resolved_at)`,
  ).run(row);
  log.info('flag.raised', { type: f.type, severity: f.severity, workerId: f.workerId ?? undefined });
  return toFlag(row);
}

export function hasOpenFlag(workerId: string, type: FlagType): boolean {
  return !!getDb().prepare('SELECT 1 FROM flags WHERE worker_id = ? AND type = ? AND resolved_at IS NULL').get(workerId, type);
}
