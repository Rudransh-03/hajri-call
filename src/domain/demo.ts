/**
 * Demo controls (spec §14 `/demo`, DEMO_MODE=1 only). Every action goes through the real engines
 * (effects, trust, fraud) so what the demo shows is what production would do.
 */
import type { Flag, ISODate, ISODateTime, WorkType } from '@/contracts';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { FAMILY_PHONE } from '@/db/seed';
import { now, offsetMs } from '@/lib/clock';
import { newId } from '@/lib/ids';
import { maskPhone } from '@/lib/phone';
import { applyEffects } from './effects';
import { evaluate } from './fraud';
import { recompute } from './trust';
import { allowedWeeks } from './week';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function clockAction(action: 'advance_week' | 'reset'): { now: ISODateTime; offsetMs: number } {
  const next = action === 'reset' ? 0 : offsetMs() + WEEK_MS;
  repo.setClockOffsetMs(next);
  return { now: now().toISOString(), offsetMs: next };
}

/** Two demo co-workers, independent of everyone (own phones, different referral sources). */
const DEMO_COWORKERS = [
  { nameSpoken: 'विनोद कुमार', nameLatin: 'Vinod Kumar (demo)', father: 'Ram Bahadur', phone: '+919000000101', referral: 'ngo_patna' },
  { nameSpoken: 'असलम खान', nameLatin: 'Aslam Khan (demo)', father: 'Rahim Khan', phone: '+919000000102', referral: 'cement_meet' },
];

function ensureDemoCoworker(i: number, district: string | null, state: string | null): string {
  const c = DEMO_COWORKERS[i];
  const existing = repo.findWorkerByPhone(c.phone);
  if (existing) return existing.id;
  const callId = repo.createCall({ phone: c.phone, direction: 'simulated', purpose: 'onboarding' });
  const [res] = applyEffects(
    [
      {
        type: 'createWorker',
        phone: c.phone,
        callId,
        worker: {
          nameSpoken: c.nameSpoken,
          nameLatin: c.nameLatin,
          fatherNameSpoken: c.father,
          age: 30 + i,
          village: null,
          district,
          homeState: state,
          workState: state,
          preferredDay: 0,
          preferredTime: '19:00',
          referralSource: c.referral,
          consentAt: new Date(now().getTime() - (i + 1) * 60 * 60 * 1000).toISOString(),
        },
      },
    ],
    { callId },
  );
  repo.endCall(callId, 'completed');
  if (!res.ok) throw new Error(res.message);
  const id = String(res.data?.workerId);
  // Joined at different times so the 10-minute rule (§9.2) can't link them.
  getDb().prepare('UPDATE workers SET created_at = ? WHERE id = ?').run(new Date(now().getTime() - (i + 1) * 3 * 60 * 60 * 1000).toISOString(), id);
  return id;
}

/**
 * Co-worker entries at this worker's site for the current week (and the previous week, so a brand-new
 * site can become established: ≥ 2 weeks). Returns the number of entries written.
 */
export function simulateCoworkers(workerId: string): { created: number; message: string } {
  const w = repo.getWorker(workerId);
  if (!w || w.status === 'deleted') throw new Error('Worker not found');
  const [cur, prev] = allowedWeeks(now());
  const mine = repo.listEntries(workerId).filter((e) => e.weekStart === cur && e.siteId && e.days > 0);
  const top = mine.sort((a, b) => b.days - a.days)[0];
  const known = repo.knownSitesForWorker(workerId)[0];
  const site = top
    ? { siteId: top.siteId!, siteName: top.siteName ?? '', contractorId: top.contractorId ?? undefined, workType: top.workType }
    : known
      ? { siteId: known.siteId, siteName: known.siteNameLatin, contractorId: known.contractorId ?? undefined, workType: known.lastWorkType }
      : null;
  if (!site) return { created: 0, message: 'This worker has no site yet; log a week first' };
  const workType: WorkType = site.workType ?? 'chunai';
  let created = 0;
  DEMO_COWORKERS.forEach((_, i) => {
    const cw = ensureDemoCoworker(i, w.district, w.workState);
    for (const wk of [prev, cur] as ISODate[]) {
      if (wk === prev && repo.hasEntriesForWeek(cw, wk)) continue;
      const callId = repo.createCall({ workerId: cw, direction: 'simulated', purpose: 'weekly' });
      const [r] = applyEffects(
        [
          {
            type: 'saveEntry',
            workerId: cw,
            weekStart: wk,
            isConstruction: true,
            channel: 'browser',
            callId,
            lines: [{ siteId: site.siteId, siteName: site.siteName, siteNameLatin: site.siteName, contractorId: site.contractorId, contractorUnknown: !site.contractorId, days: 5, workType }],
          },
        ],
        { callId },
      );
      repo.endCall(callId, 'completed');
      if (r.ok) created++;
    }
  });
  recompute(site.siteId, cur);
  return { created, message: `${created} co-worker entries at ${site.siteName} (${workType})` };
}

/** Sharma-style "haan" for this worker's current and previous week entries (§4.7). */
export function simulateContractorYes(workerId: string): { upgraded: number; message: string } {
  const db = getDb();
  const w = repo.getWorker(workerId);
  if (!w || w.status === 'deleted') throw new Error('Worker not found');
  if (!w.contractorCallConsent) return { upgraded: 0, message: 'Worker did not consent to contractor calls (§4.7); nothing changed' };
  const weeks = new Set(allowedWeeks(now()));
  const entries = repo.listEntries(workerId).filter((e) => weeks.has(e.weekStart) && e.contractorId && e.siteId && e.days > 0);
  if (!entries.length) return { upgraded: 0, message: 'No entry with a named contractor in the current or previous week' };
  let upgraded = 0;
  const untrusted: string[] = [];
  for (const e of entries) {
    const c = repo.getContractor(e.contractorId!);
    if (!c?.phoneTrusted) {
      untrusted.push(c?.nameLatin ?? c?.nameSpoken ?? '?');
      continue;
    }
    db.prepare(
      `INSERT INTO contractor_confirmations(id, contractor_id, site_id, week_start, worker_id, answer, created_at) VALUES (?, ?, ?, ?, ?, 'yes', ?)`,
    ).run(newId(), e.contractorId, e.siteId, e.weekStart, workerId, now().toISOString());
    recompute(e.siteId!, e.weekStart);
    const lvl = (db.prepare('SELECT level FROM entries WHERE id = ?').get(e.id) as { level: string } | undefined)?.level;
    if (lvl === 'contractor_confirmed' && e.level !== 'contractor_confirmed') upgraded++;
  }
  const msg = untrusted.length
    ? `${upgraded} upgraded; contractor phone not trusted for ${[...new Set(untrusted)].join(', ')} (F8)`
    : `${upgraded} week(s) upgraded to contractor-confirmed`;
  return { upgraded, message: msg };
}

export function simulateFraud(scenario: 'phone_cap' | 'voice_reuse'): { flags: Flag[]; message: string } {
  const db = getDb();
  if (scenario === 'phone_cap') {
    // Any phone that already has 3 active workers (the seeded family phone by default).
    const row = db
      .prepare(
        `SELECT p.number FROM phones p JOIN workers w ON w.id = p.worker_id WHERE p.active = 1 AND w.status != 'deleted'
          GROUP BY p.number HAVING COUNT(DISTINCT p.worker_id) >= 3 ORDER BY (p.number = ?) DESC LIMIT 1`,
      )
      .get(FAMILY_PHONE) as { number: string } | undefined;
    const phone = row?.number ?? FAMILY_PHONE;
    const before = new Set(repo.listFlags().map((f) => f.id));
    const callId = repo.createCall({ phone, direction: 'simulated', purpose: 'onboarding' });
    const res = applyEffects(
      [
        {
          type: 'createWorker',
          phone,
          callId,
          worker: {
            nameSpoken: 'बबलू राम',
            nameLatin: 'Bablu Ram',
            fatherNameSpoken: 'Ram Pravesh Ram',
            age: 20,
            village: 'Fatuha',
            district: 'Patna',
            homeState: 'BR',
            workState: 'BR',
            preferredDay: 0,
            preferredTime: '19:00',
            referralSource: 'coworker',
            consentAt: now().toISOString(),
          },
        },
      ],
      { callId },
    );
    repo.endCall(callId, 'completed');
    const flags = repo.listFlags().filter((f) => !before.has(f.id));
    return { flags, message: res[0]?.ok ? `Created (phone had room): ${res[0].message}` : `${res[0]?.message} · 4th worker on ${maskPhone(phone)} blocked` };
  }
  // voice_reuse: a "new worker" on another SIM whose voice equals an existing worker's (F2).
  const src = db
    .prepare(
      `SELECT v.worker_id, v.embedding, w.name_latin FROM voiceprints v JOIN workers w ON w.id = v.worker_id
        WHERE w.status != 'deleted' AND w.name_latin = 'Sunita Devi' LIMIT 1`,
    )
    .get() as { worker_id: string; embedding: Buffer; name_latin: string | null } | undefined;
  const fallback = src ?? (db.prepare(`SELECT v.worker_id, v.embedding, w.name_latin FROM voiceprints v JOIN workers w ON w.id = v.worker_id WHERE w.status != 'deleted' LIMIT 1`).get() as typeof src);
  if (!fallback) return { flags: [], message: 'No voiceprints stored; voice match service off' };
  const phone = `+9190000${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`;
  const callId = repo.createCall({ phone, direction: 'simulated', purpose: 'onboarding' });
  const [res] = applyEffects(
    [
      {
        type: 'createWorker',
        phone,
        callId,
        worker: {
          nameSpoken: 'नया वर्कर',
          nameLatin: 'Naya Worker (same voice)',
          fatherNameSpoken: 'Unknown',
          age: 33,
          village: 'Danapur',
          district: 'Patna',
          homeState: 'BR',
          workState: 'BR',
          preferredDay: 0,
          preferredTime: '19:00',
          referralSource: 'cement_meet',
          consentAt: now().toISOString(),
        },
      },
    ],
    { callId },
  );
  repo.endCall(callId, 'completed');
  if (!res.ok) return { flags: [], message: res.message };
  const newWorker = String(res.data?.workerId);
  db.prepare(`INSERT INTO voiceprints(worker_id, embedding, model, created_at) VALUES (?, ?, 'demo-copy', ?)`).run(newWorker, fallback.embedding, now().toISOString());
  const flags = evaluate(newWorker).filter((f) => f.type === 'voice_reuse');
  return { flags, message: `New worker on ${maskPhone(phone)} has the same voice as ${fallback.name_latin ?? 'an existing worker'}: voice_reuse raised (F2)` };
}
