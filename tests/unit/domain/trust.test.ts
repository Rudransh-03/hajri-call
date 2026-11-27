import { claim, levelOf, mkContractor, mkEntry, mkSite, mkWorker, setVoice, siteRow, wk } from './helpers';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/db';
import { IndependenceCtx, recompute, recomputeAll, recomputeContractorTrust } from '@/domain/trust';
import { newId } from '@/lib/ids';
import { now } from '@/lib/clock';

describe('co-worker confirmation (§9.1, F4, F7)', () => {
  it('needs an established site and ≥ 2 independent co-workers with the same work type', () => {
    const [a, b, c, d] = [mkWorker(), mkWorker(), mkWorker(), mkWorker()];
    const s = mkSite('Bailey Road');
    const w1 = [mkEntry(a, s, wk(3), 6), mkEntry(b, s, wk(3), 5), mkEntry(c, s, wk(3), 6)];
    const w2 = [mkEntry(a, s, wk(2), 6), mkEntry(b, s, wk(2), 6), mkEntry(c, s, wk(2), 6, 'chunai')];
    const mismatch = mkEntry(d, s, wk(2), 6, 'plaster'); // F7: different work type
    const pair = [mkEntry(a, s, wk(4), 6), mkEntry(b, s, wk(4), 6)]; // only one co-worker each
    recomputeAll();
    expect(siteRow(s).established).toBe(1);
    expect(siteRow(s).distinct_workers).toBe(4);
    expect(siteRow(s).first_seen_week).toBe(wk(4));
    for (const e of [...w1, ...w2]) expect(levelOf(e)).toBe('coworker_confirmed');
    expect(levelOf(mismatch)).toBe('self_declared');
    for (const e of pair) expect(levelOf(e)).toBe('self_declared');
  });

  it('a site seen in only one week is not established (F4)', () => {
    const ws = [mkWorker(), mkWorker(), mkWorker()];
    const s = mkSite();
    const es = ws.map((w) => mkEntry(w, s, wk(2), 5));
    recompute(s, wk(2));
    expect(siteRow(s).established).toBe(0);
    for (const e of es) expect(levelOf(e)).toBe('self_declared');
  });

  it('establishing a site re-levels its earlier weeks', () => {
    const [a, b, c] = [mkWorker(), mkWorker(), mkWorker()];
    const s = mkSite();
    const first = [mkEntry(a, s, wk(3), 5), mkEntry(b, s, wk(3), 5), mkEntry(c, s, wk(3), 5)];
    recompute(s, wk(3));
    expect(levelOf(first[0])).toBe('self_declared');
    mkEntry(a, s, wk(2), 5);
    recompute(s, wk(2)); // now 2 weeks → established → week 3 upgrades too
    for (const e of first) expect(levelOf(e)).toBe('coworker_confirmed');
  });
});

describe('independence (§9.2)', () => {
  it('shared phone, same-referral 10-minute sign-ups and voice matches are not independent', () => {
    const phone = '+919111111111';
    const a = mkWorker({ phone });
    const b = mkWorker({ phone });
    const t = now().getTime() - 50 * 86400_000;
    const c = mkWorker({ ref: 'cement_meet', createdAt: new Date(t).toISOString() });
    const d = mkWorker({ ref: 'cement_meet', createdAt: new Date(t + 5 * 60_000).toISOString() });
    const e = mkWorker({ ref: 'cement_meet', createdAt: new Date(t + 60 * 60_000).toISOString() });
    const f = mkWorker();
    const g = mkWorker();
    setVoice(f, [1, 0.5, 0.2, 0.1]);
    setVoice(g, [1, 0.5, 0.2, 0.11]);
    const ctx = new IndependenceCtx();
    expect(ctx.independent(a, b)).toBe(false);
    expect(ctx.independent(c, d)).toBe(false);
    expect(ctx.independent(c, e)).toBe(true);
    expect(ctx.independent(f, g)).toBe(false);
    expect(ctx.independent(a, c)).toBe(true);
  });

  it('two co-workers on one phone count as one confirmation', () => {
    const phone = '+919222222222';
    const [a, x, y, z] = [mkWorker(), mkWorker({ phone }), mkWorker({ phone }), mkWorker()];
    const s = mkSite();
    // establish the site with a, x, z over two weeks
    for (const k of [4, 3]) [a, x, z].forEach((w) => mkEntry(w, s, wk(k), 5));
    const target = mkEntry(a, s, wk(2), 5);
    mkEntry(x, s, wk(2), 5);
    mkEntry(y, s, wk(2), 5);
    recomputeAll();
    expect(siteRow(s).established).toBe(1);
    expect(levelOf(target)).toBe('self_declared');
  });

  it('closed cluster (F5): confirmations inside the cluster are ignored', () => {
    const t = now().getTime() - 60 * 86400_000;
    const ring = [0, 1, 2].map((i) => mkWorker({ ref: 'ngo_patna', createdAt: new Date(t + i * 86400_000).toISOString() }));
    const s = mkSite('Ghost site');
    const es = [3, 2].flatMap((k) => ring.map((w) => mkEntry(w, s, wk(k), 6)));
    recomputeAll();
    expect(new IndependenceCtx().closedCluster(ring[0])?.size).toBe(3);
    expect(siteRow(s).established).toBe(0);
    for (const e of es) expect(levelOf(e)).toBe('self_declared');
  });

  it('the same trio from different referral sources is NOT a closed cluster', () => {
    const t = now().getTime() - 60 * 86400_000;
    const trio = ['ngo_patna', 'cement_meet', 'coworker'].map((ref, i) => mkWorker({ ref, createdAt: new Date(t + i * 86400_000).toISOString() }));
    const s = mkSite('Real site');
    const es = [3, 2].flatMap((k) => trio.map((w) => mkEntry(w, s, wk(k), 6)));
    recomputeAll();
    expect(new IndependenceCtx().closedCluster(trio[0])).toBeNull();
    for (const e of es) expect(levelOf(e)).toBe('coworker_confirmed');
  });
});

describe('contractor confirmation (§4.7, F8)', () => {
  it('only a trusted phone (≥ 3 independent namers, not a worker phone) upgrades', () => {
    const [a, b, c] = [mkWorker(), mkWorker(), mkWorker()];
    const s = mkSite();
    const good = mkContractor('Sharma', '+919431000001');
    const weak = mkContractor('Verma', '+919431000002');
    [a, b, c].forEach((w) => claim(good, w, '+919431000001'));
    [a, b].forEach((w) => claim(weak, w, '+919431000002'));
    const e1 = mkEntry(a, s, wk(2), 6, 'slab', { contractorId: good });
    const e2 = mkEntry(b, s, wk(2), 6, 'tiles', { contractorId: weak });
    const ins = getDb().prepare(
      `INSERT INTO contractor_confirmations(id, contractor_id, site_id, week_start, worker_id, answer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    ins.run(newId(), good, s, wk(2), a, 'yes', now().toISOString());
    ins.run(newId(), weak, s, wk(2), b, 'yes', now().toISOString());
    recomputeAll();
    expect(levelOf(e1)).toBe('contractor_confirmed');
    expect(levelOf(e2)).toBe('self_declared');
    const row = getDb().prepare('SELECT phone_named_by, phone_trusted FROM contractors WHERE id = ?').get(good) as { phone_named_by: number; phone_trusted: number };
    expect(row).toEqual({ phone_named_by: 3, phone_trusted: 1 });
  });

  it("a worker's own phone is never trusted as a contractor phone", () => {
    const workerPhone = '+919333333333';
    const owner = mkWorker({ phone: workerPhone });
    const k = mkContractor('Fake', workerPhone);
    [mkWorker(), mkWorker(), mkWorker()].forEach((w) => claim(k, w, workerPhone));
    expect(recomputeContractorTrust(k)).toBe(false);
    expect(owner).toBeTruthy();
  });

  it("'disputed' never upgrades", () => {
    const [a, b, c] = [mkWorker(), mkWorker(), mkWorker()];
    const k = mkContractor('Gupta', '+919431000003');
    [a, b, c].forEach((w) => claim(k, w, '+919431000003'));
    const s = mkSite();
    const e = mkEntry(a, s, wk(2), 6, 'sariya', { contractorId: k });
    getDb()
      .prepare(`INSERT INTO contractor_confirmations(id, contractor_id, site_id, week_start, worker_id, answer, created_at) VALUES (?, ?, ?, ?, ?, 'disputed', ?)`)
      .run(newId(), k, s, wk(2), a, now().toISOString());
    recomputeAll();
    expect(levelOf(e)).toBe('self_declared');
  });
});
