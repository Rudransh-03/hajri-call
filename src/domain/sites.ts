/**
 * Contractor phone numbers given by workers (§4.7, F8) and other names for the same site.
 *
 * Phone claims: every number a worker gives for a contractor is a claim; the contractor's phone is
 * trusted only when ≥ 3 independent workers named the same number and it is no worker's own phone
 * (recomputeContractorTrust, F8). "Nahi / pata nahi" is remembered so that worker is never asked
 * about that contractor again.
 *
 * Site aliases: workers describe one site differently ("Bailey Road wali site", "Zoo ke paas wali
 * site, Sharma ji ki"). A worker's confirmed description becomes an alias that later calls match.
 * A helper can also merge two site records that turned out to be the same place.
 */
import type { ISODate, KnownSite } from '@/contracts';
import { getDb } from '@/db';
import { now } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { log } from '@/lib/logger';
import { normalizePhone } from '@/lib/phone';
import { normSiteName } from './resolve';
import { recompute, recomputeContractorTrust, recomputeSiteStats } from './trust';

// ───────────────────────── contractor phone numbers ─────────────────────────

export class SiteError extends Error {
  constructor(
    public readonly code: 'bad_phone' | 'not_found' | 'same_site',
    message: string,
  ) {
    super(message);
    this.name = 'SiteError';
  }
}

/** Record a number a worker gave for a contractor; recomputes F8 trust. Returns the contractor's trust state. */
export function recordContractorPhone(
  workerId: string,
  contractorId: string,
  rawPhone: string,
  source: 'call' | 'helper' = 'call',
): { phone: string; trusted: boolean; namedBy: number } {
  const db = getDb();
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new SiteError('bad_phone', 'Not a valid Indian mobile number');
  if (!db.prepare('SELECT 1 FROM contractors WHERE id = ?').get(contractorId)) throw new SiteError('not_found', `No contractor ${contractorId}`);
  if (!db.prepare(`SELECT 1 FROM workers WHERE id = ? AND status != 'deleted'`).get(workerId)) throw new SiteError('not_found', `No worker ${workerId}`);
  const at = now().toISOString();
  db.prepare('INSERT OR IGNORE INTO contractor_phone_claims(contractor_id, worker_id, phone, created_at) VALUES (?, ?, ?, ?)').run(contractorId, workerId, phone, at);
  db.prepare('DELETE FROM contractor_phone_declined WHERE worker_id = ? AND contractor_id = ?').run(workerId, contractorId);
  // The contractors row holds the number being checked: the first number given, or the one most workers named.
  const top = db
    .prepare(
      `SELECT phone, COUNT(DISTINCT worker_id) AS n FROM contractor_phone_claims WHERE contractor_id = ?
        GROUP BY phone ORDER BY n DESC, MIN(created_at) ASC LIMIT 1`,
    )
    .get(contractorId) as { phone: string; n: number } | undefined;
  if (top) db.prepare('UPDATE contractors SET phone = ? WHERE id = ?').run(top.phone, contractorId);
  const trusted = recomputeContractorTrust(contractorId);
  const c = db.prepare('SELECT phone_named_by AS n FROM contractors WHERE id = ?').get(contractorId) as { n: number };
  if (source === 'helper') {
    db.prepare('INSERT INTO review_log(id, worker_id, entry_id, flag_id, week_start, action, note, at) VALUES (?, ?, NULL, NULL, NULL, ?, ?, ?)').run(
      newId(),
      workerId,
      'contractor_phone',
      `Helper added a number for contractor ${contractorId}`,
      at,
    );
  }
  log.info('contractor.phone_claim', { contractorId, source, trusted, namedBy: c.n });
  return { phone, trusted, namedBy: c.n };
}

export function recordPhoneDeclined(workerId: string, contractorId: string): void {
  getDb()
    .prepare('INSERT OR IGNORE INTO contractor_phone_declined(worker_id, contractor_id, at) VALUES (?, ?, ?)')
    .run(workerId, contractorId, now().toISOString());
}

/** Contractors this worker already gave a number for, or declined to: the call doesn't ask again. */
export function contractorPhoneKnown(workerId: string): string[] {
  const rows = getDb()
    .prepare(
      `SELECT contractor_id AS c FROM contractor_phone_claims WHERE worker_id = ?
       UNION SELECT contractor_id AS c FROM contractor_phone_declined WHERE worker_id = ?`,
    )
    .all(workerId, workerId) as { c: string }[];
  return rows.map((r) => r.c);
}

/** Contractors on this worker's record, with the number he gave (helper view on /worker/[id]). */
export function workerContractors(workerId: string): { contractorId: string; name: string; phoneGiven: string | null; trusted: boolean }[] {
  return (
    getDb()
      .prepare(
        `SELECT c.id, COALESCE(c.name_latin, c.name_spoken) AS name, c.phone_trusted AS trusted,
                (SELECT phone FROM contractor_phone_claims cl WHERE cl.contractor_id = c.id AND cl.worker_id = ? ORDER BY created_at DESC LIMIT 1) AS given
           FROM contractors c
          WHERE c.id IN (SELECT contractor_id FROM entries WHERE worker_id = ? AND status = 'saved' AND contractor_id IS NOT NULL)
             OR c.id IN (SELECT current_contractor_id FROM workers WHERE id = ? AND current_contractor_id IS NOT NULL)
          ORDER BY name`,
      )
      .all(workerId, workerId, workerId) as { id: string; name: string; trusted: number; given: string | null }[]
  ).map((r) => ({ contractorId: r.id, name: r.name, phoneGiven: r.given, trusted: !!r.trusted }));
}

// ───────────────────────── site aliases ─────────────────────────

/** Save another name for a site (skipped when it is the site's own name or an existing alias). */
export function addSiteAlias(siteId: string, aliasSpoken: string, aliasLatin: string | null, source: string): boolean {
  const db = getDb();
  const spoken = aliasSpoken.trim();
  if (!spoken) return false;
  const site = db.prepare('SELECT name_spoken, name_latin FROM sites WHERE id = ?').get(siteId) as
    | { name_spoken: string | null; name_latin: string | null }
    | undefined;
  if (!site) return false;
  const key = normSiteName(aliasLatin || spoken);
  const own = [site.name_latin, site.name_spoken].filter(Boolean).map((x) => normSiteName(x));
  if (own.includes(key) || own.includes(normSiteName(spoken))) return false;
  const existing = db.prepare('SELECT alias_spoken, alias_latin FROM site_aliases WHERE site_id = ?').all(siteId) as {
    alias_spoken: string;
    alias_latin: string | null;
  }[];
  if (existing.some((a) => normSiteName(a.alias_latin || a.alias_spoken) === key || normSiteName(a.alias_spoken) === normSiteName(spoken))) return false;
  db.prepare('INSERT INTO site_aliases(id, site_id, alias_spoken, alias_latin, source, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    newId(),
    siteId,
    spoken,
    aliasLatin,
    source,
    now().toISOString(),
  );
  log.info('site.alias_added', { siteId, source });
  return true;
}

export function aliasesOf(siteIds: string[]): Map<string, { spoken: string; latin: string | null }[]> {
  const out = new Map<string, { spoken: string; latin: string | null }[]>();
  if (siteIds.length === 0) return out;
  const rows = getDb()
    .prepare(`SELECT site_id, alias_spoken, alias_latin FROM site_aliases WHERE site_id IN (${siteIds.map(() => '?').join(',')})`)
    .all(...siteIds) as { site_id: string; alias_spoken: string; alias_latin: string | null }[];
  for (const r of rows) out.set(r.site_id, [...(out.get(r.site_id) ?? []), { spoken: r.alias_spoken, latin: r.alias_latin }]);
  return out;
}

/** Known sites plus one extra entry per alias (alias text as the name, the real name as canonical*). */
export function withAliases(sites: KnownSite[]): KnownSite[] {
  const al = aliasesOf([...new Set(sites.map((k) => k.siteId))]);
  const extra: KnownSite[] = [];
  const seen = new Set<string>();
  for (const k of sites) {
    if (seen.has(k.siteId)) continue;
    seen.add(k.siteId);
    for (const a of al.get(k.siteId) ?? []) {
      extra.push({ ...k, siteName: a.spoken, siteNameLatin: a.latin || a.spoken, canonicalName: k.siteName, canonicalNameLatin: k.siteNameLatin });
    }
  }
  return [...sites, ...extra];
}

/**
 * Helper action: site `fromId` is the same place as `intoId`. Entries, contractor confirmations,
 * aliases and current-site pointers move to `intoId`; the old names become aliases; trust levels of
 * every affected week are recomputed; the merge is logged.
 */
export function mergeSites(fromId: string, intoId: string, note: string): { movedEntries: number; weeks: number } {
  const db = getDb();
  if (fromId === intoId) throw new SiteError('same_site', 'Pick two different sites');
  const from = db.prepare('SELECT id, name_spoken, name_latin FROM sites WHERE id = ?').get(fromId) as
    | { id: string; name_spoken: string | null; name_latin: string | null }
    | undefined;
  const into = db.prepare('SELECT id FROM sites WHERE id = ?').get(intoId);
  if (!from || !into) throw new SiteError('not_found', 'Site not found');
  const weeks = new Set<ISODate>(
    (db.prepare('SELECT DISTINCT week_start AS w FROM entries WHERE site_id IN (?, ?)').all(fromId, intoId) as { w: string }[]).map((r) => r.w),
  );
  let moved = 0;
  db.transaction(() => {
    moved = db.prepare('UPDATE entries SET site_id = ? WHERE site_id = ?').run(intoId, fromId).changes;
    db.prepare('UPDATE contractor_confirmations SET site_id = ? WHERE site_id = ?').run(intoId, fromId);
    db.prepare('UPDATE workers SET current_site_id = ? WHERE current_site_id = ?').run(intoId, fromId);
    db.prepare('UPDATE site_aliases SET site_id = ? WHERE site_id = ?').run(intoId, fromId);
    db.prepare('DELETE FROM sites WHERE id = ?').run(fromId);
  })();
  addSiteAlias(intoId, from.name_spoken || from.name_latin || '', from.name_latin, 'merge');
  for (const w of weeks) recompute(intoId, w);
  recomputeSiteStats(intoId);
  db.prepare('INSERT INTO review_log(id, worker_id, entry_id, flag_id, week_start, action, note, at) VALUES (?, NULL, NULL, NULL, NULL, ?, ?, ?)').run(
    newId(),
    'merge_site',
    `${from.name_latin || from.name_spoken} (${fromId}) → ${intoId}: ${note}`,
    now().toISOString(),
  );
  log.info('site.merged', { fromId, intoId, movedEntries: moved, weeks: weeks.size });
  return { movedEntries: moved, weeks: weeks.size };
}
