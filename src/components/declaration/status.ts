/**
 * Server-only helpers for the declaration, verify and CSC pages:
 *  - lookupCode: tells a valid / expired / withdrawn / unknown code apart (never throws);
 *  - flagsRaisedSince: open flags on the worker raised AFTER the declaration was issued (spec E37:
 *    "the inspector sees both" — the snapshot is frozen, so later disputes must be shown live).
 *
 * "Withdrawn": when a worker withdraws consent (E31) his declarations are deleted, so the code no
 * longer resolves. A code that is not in `declarations` but appears in `access_log` (it was viewed,
 * printed, verified or looked up at a CSC before) can only have been removed by that deletion.
 * A declaration whose worker row is marked 'deleted' is treated the same way.
 */
import { getDb } from '@/db';
import { getDeclaration, normalizeCode, type DeclarationRecord } from '@/domain/declaration';
import { log } from '@/lib/logger';

export type CodeLookup =
  | { kind: 'valid'; rec: DeclarationRecord }
  | { kind: 'expired'; rec: DeclarationRecord }
  | { kind: 'withdrawn'; code: string }
  | { kind: 'not_found'; code: string };

export function lookupCode(raw: string): CodeLookup {
  const code = normalizeCode(raw);
  try {
    const rec = getDeclaration(code);
    if (rec) {
      const w = getDb().prepare('SELECT status FROM workers WHERE id = ?').get(rec.workerId) as { status: string } | undefined;
      if (!w || w.status === 'deleted') return { kind: 'withdrawn', code };
      return rec.expired ? { kind: 'expired', rec } : { kind: 'valid', rec };
    }
    const seen = getDb().prepare('SELECT 1 FROM access_log WHERE code = ? LIMIT 1').get(code);
    return seen ? { kind: 'withdrawn', code } : { kind: 'not_found', code };
  } catch (e) {
    log.warn('declaration.lookup_failed', { code, error: String(e) });
    return { kind: 'not_found', code };
  }
}

export interface LiveFlag {
  type: string;
  severity: string;
  detail: string | null;
  createdAt: string;
}

/** Open flags on this worker created after `sinceIso` (the declaration's issue time). Never throws. */
export function flagsRaisedSince(workerId: string, sinceIso: string): LiveFlag[] {
  try {
    const rows = getDb()
      .prepare(
        `SELECT type, severity, detail, created_at FROM flags
          WHERE worker_id = ? AND resolved_at IS NULL AND created_at > ?
          ORDER BY created_at ASC`,
      )
      .all(workerId, sinceIso) as { type: string; severity: string; detail: string | null; created_at: string }[];
    return rows.map((r) => ({ type: r.type, severity: r.severity, detail: r.detail, createdAt: r.created_at }));
  } catch (e) {
    log.warn('declaration.live_flags_failed', { workerId, error: String(e) });
    return [];
  }
}
