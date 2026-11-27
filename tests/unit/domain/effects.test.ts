import { mkWorker, wk } from './helpers';
import { describe, expect, it } from 'vitest';
import type { Effect, WeekLine } from '@/contracts';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { applyEffects } from '@/domain/effects';
import { shortLabel } from '@/domain/week';

const line = (o: Partial<WeekLine> = {}): WeekLine => ({
  siteName: 'Bailey Road wali site',
  siteNameLatin: 'Bailey Road wali site',
  contractorName: 'Sharma',
  contractorNameLatin: 'Sharma',
  contractorUnknown: false,
  days: 5,
  workType: 'chunai',
  ...o,
});

function save(workerId: string, weekStart: string, lines: WeekLine[], isConstruction = true) {
  const e: Effect = { type: 'saveEntry', workerId, weekStart, isConstruction, lines, channel: 'browser', callId: 'c1' };
  return applyEffects([e], { callId: 'c1' })[0];
}

describe('saveEntry', () => {
  it('saves the current week, resolves/creates the site and contractor, reports a human message', () => {
    const w = mkWorker();
    const r = save(w, wk(0), [line({ days: 6 })]);
    expect(r.ok).toBe(true);
    expect(r.message).toBe(`Saved 6 days for week of ${shortLabel(wk(0))}`);
    expect(r.data?.countedDays).toBe(6);
    const [e] = repo.listEntries(w);
    expect(e.siteName).toBe('Bailey Road wali site');
    expect(e.siteState).toBe('BR');
    expect(e.contractorName).toBe('Sharma');
    expect(e.counted).toBe(true);
  });

  it('replaces the worker-week atomically (no duplicates on a second save)', () => {
    const w = mkWorker();
    save(w, wk(1), [line({ days: 6 })]);
    const r = save(w, wk(1), [line({ days: 3 }), line({ siteName: 'Danapur naya flat', siteNameLatin: 'Danapur naya flat', contractorName: 'Yadav', contractorNameLatin: 'Yadav', days: 2, workType: 'slab' })]);
    expect(r.ok).toBe(true);
    const entries = repo.listEntries(w);
    expect(entries).toHaveLength(2);
    expect(repo.getProgress(w).countedDays).toBe(5);
    const voided = getDb().prepare(`SELECT COUNT(*) AS n FROM entries WHERE worker_id = ? AND status = 'void'`).get(w) as { n: number };
    expect(voided.n).toBe(1);
  });

  it('reuses an existing site on an exact normalised name match in the district', () => {
    const a = mkWorker();
    const b = mkWorker();
    save(a, wk(0), [line()]);
    save(b, wk(0), [line({ siteName: 'bailey road  WALI site', siteNameLatin: 'bailey road  WALI site', contractorName: 'Sharma ji', contractorNameLatin: 'Sharma ji' })]);
    expect(repo.listEntries(a)[0].siteId).toBe(repo.listEntries(b)[0].siteId);
    expect(repo.listEntries(a)[0].contractorId).toBe(repo.listEntries(b)[0].contractorId);
  });

  it('rejects weeks outside the window, bad day counts and empty lines', () => {
    const w = mkWorker();
    expect(save(w, wk(2), [line()]).ok).toBe(false);
    expect(save(w, wk(-1), [line()]).ok).toBe(false);
    expect(save(w, wk(0), [line({ days: 8 })]).ok).toBe(false);
    expect(save(w, wk(0), [line({ days: 4 }), line({ days: 4 })]).ok).toBe(false);
    expect(save(w, wk(0), []).ok).toBe(false);
    expect(repo.listEntries(w)).toHaveLength(0);
  });

  it('non-construction and 0-day weeks are stored but not counted (F9, E15, E16)', () => {
    const w = mkWorker();
    const r = save(w, wk(0), [line({ days: 4 })], false);
    expect(r.message).toMatch(/not counted/);
    expect(repo.getProgress(w).countedDays).toBe(0);
    const z = save(w, wk(1), [line({ days: 0, siteName: '', siteNameLatin: '', contractorName: undefined, contractorNameLatin: undefined })]);
    expect(z.ok).toBe(true);
    expect(repo.hasEntriesForWeek(w, wk(1))).toBe(true);
  });
});

describe('createWorker / deleteWorker / misc effects', () => {
  it('creates a worker with an active phone; refuses minors (E17)', () => {
    const base = {
      nameSpoken: 'सोनू', nameLatin: 'Sonu', fatherNameSpoken: 'Mohan', village: 'Bihta', district: 'Patna',
      homeState: 'BR', workState: 'BR', preferredDay: 0, preferredTime: '19:00', referralSource: null, consentAt: new Date().toISOString(),
      currentSite: { siteName: 'Kankarbagh market', siteNameLatin: 'Kankarbagh market', contractorName: 'Ansari', contractorNameLatin: 'Ansari', workType: 'plaster' as const },
    };
    const [ok] = applyEffects([{ type: 'createWorker', worker: { ...base, age: 25 }, phone: '9123456789', callId: '' }], { callId: '' });
    expect(ok.ok).toBe(true);
    const id = String(ok.data?.workerId);
    expect(repo.findWorkerByPhone('+919123456789')?.id).toBe(id);
    expect(repo.knownSitesForWorker(id)[0]).toMatchObject({ siteNameLatin: 'Kankarbagh market', contractorNameLatin: 'Ansari', lastWorkType: 'plaster' });
    const [minor] = applyEffects([{ type: 'createWorker', worker: { ...base, age: 16 }, phone: '9123456780', callId: '' }], { callId: '' });
    expect(minor.ok).toBe(false);
    expect(repo.findWorkerByPhone('+919123456780')).toBeNull();
  });

  it('deleteWorker wipes personal data and keeps anonymised entries (E31)', () => {
    const w = mkWorker({ name: 'Delete Me', phone: '+919555555555' });
    save(w, wk(0), [line({ days: 5 })]);
    const [r] = applyEffects([{ type: 'deleteWorker', workerId: w, reason: 'withdrew_consent' }], { callId: '' });
    expect(r.ok).toBe(true);
    const after = repo.getWorker(w)!;
    expect(after.status).toBe('deleted');
    expect(after.nameLatin).toBeNull();
    expect(after.fatherNameSpoken).toBeNull();
    expect(after.village).toBeNull();
    expect(repo.getWorkerPhones(w)).toHaveLength(0);
    expect(repo.findWorkerByPhone('+919555555555')).toBeNull();
    expect(repo.listEntries(w)).toHaveLength(1);
    expect(repo.listWorkerSummaries().some((s) => s.worker.id === w)).toBe(false);
  });

  it('handles flag, scheduleCall, doNotCall, setContractorConsent, generateDeclaration and unknown types without throwing', () => {
    const w = mkWorker();
    const res = applyEffects(
      [
        { type: 'flag', flagType: 'non_construction', severity: 'info', workerId: w, detail: 'loading at a shop' },
        { type: 'scheduleCall', workerId: w, purpose: 'retry', dueAt: new Date().toISOString(), attempt: 2 },
        { type: 'doNotCall', phone: '9000000999' },
        { type: 'setContractorConsent', workerId: w, consent: false },
        { type: 'generateDeclaration', workerId: w },
        { type: 'bogus' } as unknown as Effect,
      ],
      { callId: '' },
    );
    expect(res.map((r) => r.ok)).toEqual([true, true, true, true, false, false]);
    expect(res[4].message).toMatch(/Not eligible/);
    expect(repo.isDoNotCall('+919000000999')).toBe(true);
    expect(repo.dueCalls(new Date(Date.now() + 1000))).toHaveLength(1);
  });
});
