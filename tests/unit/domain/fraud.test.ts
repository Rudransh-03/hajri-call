import { claim, mkContractor, mkEntry, mkSite, mkWorker, setVoice, wk } from './helpers';
import { describe, expect, it } from 'vitest';
import type { NewWorker } from '@/contracts';
import { repo } from '@/db/repo';
import { applyEffects } from '@/domain/effects';
import { evaluate, similar } from '@/domain/fraud';
import { now } from '@/lib/clock';

const newWorker = (name: string): NewWorker => ({
  nameSpoken: name,
  nameLatin: name,
  fatherNameSpoken: 'Father',
  age: 25,
  village: 'Fatuha',
  district: 'Patna',
  homeState: 'BR',
  workState: 'BR',
  preferredDay: 0,
  preferredTime: '19:00',
  referralSource: 'Partner NGO Patna',
  consentAt: now().toISOString(),
});

describe('fraud rules (§9.3)', () => {
  it('F1: the 4th worker on one phone is blocked with a phone_overloaded block flag', () => {
    const phone = '9000011111';
    const res = ['A One', 'B Two', 'C Three', 'D Four'].map(
      (n) => applyEffects([{ type: 'createWorker', worker: newWorker(n), phone, callId: '' }], { callId: '' })[0],
    );
    expect(res.slice(0, 3).every((r) => r.ok)).toBe(true);
    expect(res[3].ok).toBe(false);
    expect(res[3].message).toMatch(/Blocked/);
    expect(repo.countActiveWorkersOnPhone('+919000011111')).toBe(3);
    const flags = repo.listFlags({ open: true }).filter((f) => f.type === 'phone_overloaded');
    expect(flags).toHaveLength(1);
    expect(flags[0].severity).toBe('block');
    expect(flags[0].phone).toBe('+919000011111');
  });

  it('F2: same voiceprint on two workers → voice_reuse on both; skipped without prints', () => {
    const a = mkWorker();
    const b = mkWorker();
    const c = mkWorker();
    expect(evaluate(c).filter((f) => f.type === 'voice_reuse')).toHaveLength(0);
    setVoice(a, [0.3, 0.9, 0.1, 0.4]);
    setVoice(b, [0.31, 0.88, 0.1, 0.41]);
    const raised = evaluate(a).filter((f) => f.type === 'voice_reuse');
    expect(raised.map((f) => f.workerId).sort()).toEqual([a, b].sort());
    expect(evaluate(a).filter((f) => f.type === 'voice_reuse')).toHaveLength(0); // not raised twice
  });

  it('F5: a closed cluster raises closed_cluster on every member', () => {
    const t = now().getTime() - 40 * 86400_000;
    const ring = [0, 1, 2].map((i) => mkWorker({ ref: 'coworker', createdAt: new Date(t + i * 3600_000).toISOString() }));
    const s = mkSite();
    for (const k of [3, 2]) ring.forEach((w) => mkEntry(w, s, wk(k), 6));
    const flags = evaluate(ring[0]).filter((f) => f.type === 'closed_cluster');
    expect(flags.map((f) => f.workerId).sort()).toEqual([...ring].sort());
  });

  it('F6: inflated days → high_days_pattern (info)', () => {
    const w = mkWorker();
    const s = mkSite();
    [4, 3, 2].forEach((k) => mkEntry(w, s, wk(k), 7));
    const f = evaluate(w).find((x) => x.type === 'high_days_pattern');
    expect(f?.severity).toBe('info');
  });

  it("F8: a contractor number that is a worker's phone → contractor_unverified", () => {
    const workerPhone = '+919444444444';
    mkWorker({ phone: workerPhone });
    const w = mkWorker();
    claim(mkContractor('Ansari', '+919444000000'), w, workerPhone);
    expect(evaluate(w).some((f) => f.type === 'contractor_unverified' && f.phone === workerPhone)).toBe(true);
  });

  it('F10: same name, father and village on two numbers → possible_duplicate on both', () => {
    const a = mkWorker({ name: 'Ramesh Kumar', father: 'Shyam Lal', village: 'Phulwari' });
    const b = mkWorker({ name: 'Ramesh Kumaar', father: 'Shyam Lal', village: 'Phulwari' });
    const other = mkWorker({ name: 'Ramesh Kumar', father: 'Mohan Lal', village: 'Bihta' });
    const flags = evaluate(a).filter((f) => f.type === 'possible_duplicate');
    expect(flags.map((f) => f.workerId).sort()).toEqual([a, b].sort());
    expect(flags.some((f) => f.workerId === other)).toBe(false);
    expect(similar('Suresh', 'Ramesh')).toBe(false);
  });
});
