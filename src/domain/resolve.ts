/**
 * Resolve spoken site / contractor names to rows (§7.4, E13, E14). Fuzzy matching and the
 * "wahi pichhle hafte wali?" confirmation happen in the dialog (agent B); by the time an effect
 * arrives, a confirmed match carries siteId/contractorId. Here we only do an EXACT match after
 * normalisation, and otherwise create a new row.
 */
import type { WorkType } from '@/contracts';
import { WORK_TYPES } from '@/contracts';
import { getDb } from '@/db';
import { newId } from '@/lib/ids';

const SITE_FILLER = new Set(['wali', 'wala', 'waali', 'waala', 'vali', 'vala', 'site', 'saait', 'ki', 'ka', 'ke', 'the', 'par', 'pe']);
const CONTRACTOR_FILLER = new Set(['ji', 'thekedar', 'thekedaar', 'thikedar', 'theekedar', 'sahab', 'saheb', 'sahib', 'babu', 'mr', 'shri', 'sri']);

function normWith(s: string | null | undefined, filler: Set<string>): string {
  const words = (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !filler.has(w));
  return words.join(' ');
}

export function normSiteName(s: string | null | undefined): string {
  return normWith(s, SITE_FILLER);
}

export function normContractorName(s: string | null | undefined): string {
  return normWith(s, CONTRACTOR_FILLER);
}

export function asWorkType(v: unknown): WorkType | null {
  return typeof v === 'string' && (WORK_TYPES as readonly string[]).includes(v) ? (v as WorkType) : null;
}

export interface WorkerPlace {
  id: string;
  district: string | null;
  workState: string | null;
  homeState: string | null;
}

export function workerPlace(workerId: string): WorkerPlace | null {
  const r = getDb().prepare('SELECT id, district, work_state, home_state FROM workers WHERE id = ?').get(workerId) as
    | { id: string; district: string | null; work_state: string | null; home_state: string | null }
    | undefined;
  return r ? { id: r.id, district: r.district, workState: r.work_state, homeState: r.home_state } : null;
}

/** Returns the site id, creating the site when nothing matches. null when the line names no site. */
export function resolveSite(line: { siteId?: string; siteName?: string; siteNameLatin?: string }, w: WorkerPlace): string | null {
  const db = getDb();
  if (line.siteId) {
    const s = db.prepare('SELECT id FROM sites WHERE id = ?').get(line.siteId) as { id: string } | undefined;
    if (s) return s.id;
  }
  const spoken = (line.siteName ?? '').trim();
  const latin = (line.siteNameLatin ?? '').trim();
  if (!spoken && !latin) return null;
  const wantLatin = normSiteName(latin || spoken);
  const wantSpoken = normSiteName(spoken);
  const candidates = db
    .prepare(
      `SELECT id, name_spoken, name_latin FROM sites
        WHERE (district IS NULL AND ? IS NULL) OR lower(district) = lower(?)
        ORDER BY first_seen_week ASC`,
    )
    .all(w.district, w.district) as { id: string; name_spoken: string | null; name_latin: string | null }[];
  for (const c of candidates) {
    const cl = normSiteName(c.name_latin ?? c.name_spoken);
    const cs = normSiteName(c.name_spoken);
    if ((wantLatin && cl === wantLatin) || (wantSpoken && cs === wantSpoken)) return c.id;
  }
  // Another name for an existing site in the district ("Zoo ke paas wali site" → Bailey Road wali site).
  const aliases = db
    .prepare(
      `SELECT a.site_id, a.alias_spoken, a.alias_latin FROM site_aliases a JOIN sites s ON s.id = a.site_id
        WHERE (s.district IS NULL AND ? IS NULL) OR lower(s.district) = lower(?)`,
    )
    .all(w.district, w.district) as { site_id: string; alias_spoken: string; alias_latin: string | null }[];
  for (const a of aliases) {
    const al = normSiteName(a.alias_latin ?? a.alias_spoken);
    const as = normSiteName(a.alias_spoken);
    if ((wantLatin && al === wantLatin) || (wantSpoken && as === wantSpoken)) return a.site_id;
  }
  const id = newId();
  db.prepare('INSERT INTO sites(id, name_spoken, name_latin, district, state) VALUES (?, ?, ?, ?, ?)').run(
    id,
    spoken || latin,
    latin || null,
    w.district,
    w.workState ?? w.homeState,
  );
  return id;
}

/**
 * Returns the contractor id, creating one when nothing matches (E14: the same name at another
 * site stays a separate record). null when unknown (E12) or not named.
 */
export function resolveContractor(
  line: { contractorId?: string; contractorName?: string; contractorNameLatin?: string; contractorUnknown?: boolean },
  siteId: string | null,
  workerId: string,
): string | null {
  const db = getDb();
  if (line.contractorId) {
    const c = db.prepare('SELECT id FROM contractors WHERE id = ?').get(line.contractorId) as { id: string } | undefined;
    if (c) return c.id;
  }
  if (line.contractorUnknown) return null;
  const spoken = (line.contractorName ?? '').trim();
  const latin = (line.contractorNameLatin ?? '').trim();
  if (!spoken && !latin) return null;
  const wantLatin = normContractorName(latin || spoken);
  const wantSpoken = normContractorName(spoken);
  const pools: { id: string; name_spoken: string | null; name_latin: string | null }[][] = [];
  if (siteId) {
    pools.push(
      db
        .prepare(
          `SELECT DISTINCT c.id, c.name_spoken, c.name_latin FROM contractors c
             WHERE c.id IN (SELECT contractor_id FROM entries WHERE site_id = ? AND contractor_id IS NOT NULL)
                OR c.id IN (SELECT current_contractor_id FROM workers WHERE current_site_id = ? AND current_contractor_id IS NOT NULL)`,
        )
        .all(siteId, siteId) as { id: string; name_spoken: string | null; name_latin: string | null }[],
    );
  }
  pools.push(
    db
      .prepare(
        `SELECT DISTINCT c.id, c.name_spoken, c.name_latin FROM contractors c
          WHERE c.id IN (SELECT contractor_id FROM entries WHERE worker_id = ? AND contractor_id IS NOT NULL)`,
      )
      .all(workerId) as { id: string; name_spoken: string | null; name_latin: string | null }[],
  );
  for (const pool of pools) {
    for (const c of pool) {
      const cl = normContractorName(c.name_latin ?? c.name_spoken);
      const cs = normContractorName(c.name_spoken);
      if ((wantLatin && cl === wantLatin) || (wantSpoken && cs === wantSpoken)) return c.id;
    }
  }
  const id = newId();
  db.prepare('INSERT INTO contractors(id, name_spoken, name_latin) VALUES (?, ?, ?)').run(id, spoken || latin, latin || null);
  return id;
}
