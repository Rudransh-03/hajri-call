/**
 * Helper review of a disputed record (flag `record_disputed`, raised when a worker says at the
 * 90-day summary that older weeks are wrong). Older weeks can't be changed by phone (§5, F3), so a
 * helper (partner-organisation staff on the dashboard) phones the worker, removes wrong weeks with a
 * logged reason, and resolves the flag. Resolving schedules a short 'review' call that tells the
 * worker the result and, if he still has 90 days, reads the summary and issues his code.
 */
import type { ISODate } from '@/contracts';
import { getDb } from '@/db';
import { now } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { log } from '@/lib/logger';
import { evaluate } from './fraud';
import { recompute } from './trust';

export class ReviewError extends Error {
  constructor(
    public readonly code: 'worker_not_found' | 'flag_not_found' | 'week_not_found' | 'already_resolved',
    message: string,
  ) {
    super(message);
    this.name = 'ReviewError';
  }
}

export interface ReviewLogRow {
  id: string;
  workerId: string | null;
  entryId: string | null;
  flagId: string | null;
  weekStart: ISODate | null;
  action: 'void_week' | 'resolve_flag';
  note: string | null;
  at: string;
}

function logReview(r: Omit<ReviewLogRow, 'id' | 'at'>): void {
  getDb()
    .prepare('INSERT INTO review_log(id, worker_id, entry_id, flag_id, week_start, action, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(newId(), r.workerId, r.entryId, r.flagId, r.weekStart, r.action, r.note, now().toISOString());
}

/** Remove (void) every saved entry of one worker-week. Returns how many entries were voided. */
export function voidWeek(workerId: string, weekStart: ISODate, note: string): number {
  const db = getDb();
  const w = db.prepare(`SELECT id FROM workers WHERE id = ? AND status != 'deleted'`).get(workerId);
  if (!w) throw new ReviewError('worker_not_found', `No worker ${workerId}`);
  const rows = db
    .prepare(`SELECT id, site_id FROM entries WHERE worker_id = ? AND week_start = ? AND status = 'saved'`)
    .all(workerId, weekStart) as { id: string; site_id: string | null }[];
  if (rows.length === 0) throw new ReviewError('week_not_found', `No saved entries for the week of ${weekStart}`);
  db.transaction(() => {
    for (const r of rows) {
      db.prepare(`UPDATE entries SET status = 'void' WHERE id = ?`).run(r.id);
      logReview({ workerId, entryId: r.id, flagId: null, weekStart, action: 'void_week', note });
    }
  })();
  // Co-worker levels of everyone at those site-weeks may change once this worker's lines are gone.
  for (const siteId of new Set(rows.map((r) => r.site_id).filter((x): x is string => !!x))) recompute(siteId, weekStart);
  evaluate(workerId);
  log.info('review.void_week', { workerId, weekStart, entries: rows.length });
  return rows.length;
}

/**
 * Resolve a flag. For `record_disputed` on an active worker, schedule the 'review' call (stored as
 * attempt 0, so it never counts as a weekly/monthly cadence cycle).
 */
export function resolveFlag(flagId: string, note: string): { reviewCallScheduled: boolean; workerId: string | null } {
  const db = getDb();
  const f = db.prepare('SELECT id, worker_id, type, resolved_at FROM flags WHERE id = ?').get(flagId) as
    | { id: string; worker_id: string | null; type: string; resolved_at: string | null }
    | undefined;
  if (!f) throw new ReviewError('flag_not_found', `No flag ${flagId}`);
  if (f.resolved_at) throw new ReviewError('already_resolved', 'This flag is already resolved');
  const at = now();
  db.prepare('UPDATE flags SET resolved_at = ? WHERE id = ?').run(at.toISOString(), flagId);
  logReview({ workerId: f.worker_id, entryId: null, flagId, weekStart: null, action: 'resolve_flag', note });

  let reviewCallScheduled = false;
  if (f.type === 'record_disputed' && f.worker_id) {
    const w = db.prepare(`SELECT status FROM workers WHERE id = ?`).get(f.worker_id) as { status: string } | undefined;
    if (w && w.status !== 'deleted') {
      db.prepare(`INSERT INTO call_schedule(id, worker_id, due_at, purpose, attempt, status) VALUES (?, ?, ?, 'review', 0, 'pending')`).run(
        newId(),
        f.worker_id,
        new Date(at.getTime() + 60_000).toISOString(),
      );
      reviewCallScheduled = true;
    }
  }
  log.info('review.resolve_flag', { flagId, type: f.type, reviewCallScheduled });
  return { reviewCallScheduled, workerId: f.worker_id };
}

export function listReviewLog(workerId: string): ReviewLogRow[] {
  const rows = getDb()
    .prepare('SELECT * FROM review_log WHERE worker_id = ? ORDER BY at DESC')
    .all(workerId) as { id: string; worker_id: string | null; entry_id: string | null; flag_id: string | null; week_start: string | null; action: string; note: string | null; at: string }[];
  return rows.map((r) => ({
    id: r.id,
    workerId: r.worker_id,
    entryId: r.entry_id,
    flagId: r.flag_id,
    weekStart: r.week_start,
    action: r.action as ReviewLogRow['action'],
    note: r.note,
    at: r.at,
  }));
}

/** True while a 'review' call for this worker is still waiting to be made. */
export function hasPendingReviewCall(workerId: string): boolean {
  return !!getDb()
    .prepare(`SELECT 1 FROM call_schedule WHERE worker_id = ? AND purpose = 'review' AND status IN ('pending', 'placing', 'placed', 'answered') LIMIT 1`)
    .get(workerId);
}

export const review = { voidWeek, resolveFlag, listReviewLog, hasPendingReviewCall };
