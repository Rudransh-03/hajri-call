import { describe, expect, it } from 'vitest';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { FAMILY_PHONE, RAMESH_PHONE } from '@/db/seed';
import { getDeclaration, listDeclarations } from '@/domain/declaration';
import { allowedWeeks } from '@/domain/week';
import { now } from '@/lib/clock';

function byName(latin: string) {
  const s = repo.listWorkerSummaries('all').find((w) => w.worker.nameLatin === latin);
  if (!s) throw new Error(`seed worker missing: ${latin}`);
  return s;
}

describe('seed (§15)', () => {
  it('is fast, has 10 workers, Ramesh first', () => {
    const t0 = Date.now();
    getDb();
    expect(Date.now() - t0).toBeLessThan(3000); // includes migrations; seed itself targets < 1 s
    const all = repo.listWorkerSummaries('all');
    expect(all).toHaveLength(10);
    expect(all[0].worker.nameLatin).toBe('Ramesh Kumar');
  });

  it('Ramesh: 84 counted days over 15 weeks, mixed levels, current + previous weeks open', () => {
    const r = byName('Ramesh Kumar');
    expect(r.worker.age).toBe(34);
    expect(r.worker.fatherNameSpoken).toBe('Shyam Lal');
    expect(r.worker.village).toBe('Phulwari');
    expect(r.progress.countedDays).toBe(84);
    expect(r.progress.remaining).toBe(6);
    expect(r.progress.eligible).toBe(false);
    expect(repo.findWorkerByPhone(RAMESH_PHONE)?.id).toBe(r.worker.id);
    const entries = repo.listEntries(r.worker.id);
    expect(new Set(entries.map((e) => e.weekStart)).size).toBe(15);
    expect(entries.every((e) => e.counted)).toBe(true);
    const [cur, prev] = allowedWeeks(now());
    expect(repo.hasEntriesForWeek(r.worker.id, cur)).toBe(false);
    expect(repo.hasEntriesForWeek(r.worker.id, prev)).toBe(false);
    const { byLevel } = r.progress;
    expect(byLevel.coworker_confirmed).toBeGreaterThan(0);
    expect(byLevel.contractor_confirmed).toBeGreaterThan(0);
    expect(byLevel.self_declared).toBeGreaterThan(0);
    expect(byLevel.self_declared + byLevel.coworker_confirmed + byLevel.contractor_confirmed).toBe(84);
  });

  it('Suresh and Ali have current-week Bailey Road chunai entries', () => {
    const [cur] = allowedWeeks(now());
    for (const name of ['Suresh Paswan', 'Ali Hussain']) {
      const s = byName(name);
      const e = repo.listEntries(s.worker.id).filter((x) => x.weekStart === cur);
      expect(e).toHaveLength(1);
      expect(e[0].siteName).toBe('Bailey Road wali site');
      expect(e[0].workType).toBe('chunai');
      expect(e[0].contractorName).toBe('Sharma');
    }
  });

  it('Bailey Road is established; Sharma is trusted; no closed-cluster flag on Ramesh', () => {
    const bailey = repo.listSites().find((s) => s.nameLatin === 'Bailey Road wali site')!;
    expect(bailey.established).toBe(true);
    const sharma = getDb().prepare(`SELECT phone_trusted, phone_named_by FROM contractors WHERE name_latin = 'Sharma'`).get() as {
      phone_trusted: number;
      phone_named_by: number;
    };
    expect(sharma.phone_trusted).toBe(1);
    expect(sharma.phone_named_by).toBeGreaterThanOrEqual(3);
    const r = byName('Ramesh Kumar');
    expect(repo.listFlags({ workerId: r.worker.id }).filter((f) => f.type === 'closed_cluster')).toHaveLength(0);
  });

  it('family phone has exactly 3 workers and a blocked 4th attempt; voice_reuse example exists', () => {
    expect(repo.countActiveWorkersOnPhone(FAMILY_PHONE)).toBe(3);
    const flags = repo.listFlags({ open: true });
    expect(flags.some((f) => f.type === 'phone_overloaded' && f.phone === FAMILY_PHONE && f.severity === 'block')).toBe(true);
    expect(flags.filter((f) => f.type === 'voice_reuse').length).toBeGreaterThanOrEqual(2);
  });

  it('progress spread and one eligible worker with a declaration', () => {
    const days = Object.fromEntries(repo.listWorkerSummaries().map((s) => [s.worker.nameLatin, s.progress.countedDays]));
    expect(days['Deepak Ram']).toBe(12);
    expect(days['Manoj Rai']).toBe(37);
    expect(days['Sunita Devi']).toBe(55);
    expect(days['Rajesh Mahto']).toBe(63);
    const eligible = repo.listWorkerSummaries('eligible');
    expect(eligible.map((s) => s.worker.nameLatin)).toEqual(['Mohammad Irfan']);
    const decls = listDeclarations(eligible[0].worker.id);
    expect(decls).toHaveLength(1);
    const d = getDeclaration(decls[0].code)!;
    expect(d.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(d.snapshot.totals.countedDays).toBe(96);
    expect(d.snapshot.mode).toBe('self_declaration');
  });
});

describe('live demo path on the seed', () => {
  it('Ramesh logging this week at Bailey Road / chunai is coworker_confirmed at once', async () => {
    const { applyEffects } = await import('@/domain/effects');
    const r = byName('Ramesh Kumar');
    const bailey = repo.knownSitesForWorker(r.worker.id).find((k) => k.siteNameLatin === 'Bailey Road wali site')!;
    const [cur] = allowedWeeks(now());
    const [res] = applyEffects(
      [
        {
          type: 'saveEntry',
          workerId: r.worker.id,
          weekStart: cur,
          isConstruction: true,
          channel: 'browser',
          callId: 'live',
          lines: [{ siteId: bailey.siteId, siteName: bailey.siteName, siteNameLatin: bailey.siteNameLatin, contractorId: bailey.contractorId ?? undefined, contractorUnknown: false, days: 5, workType: 'chunai' }],
        },
      ],
      { callId: 'live' },
    );
    expect(res.ok).toBe(true);
    expect(res.data?.countedDays).toBe(89);
    expect(repo.listEntries(r.worker.id).find((e) => e.weekStart === cur)?.level).toBe('coworker_confirmed');
  });
});
