import { mkEntry, mkSite, mkWorker, wk } from '../domain/helpers';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { SCHEMA_VERSION } from '@/db/schema';
import { generate, getDeclaration } from '@/domain/declaration';
import { addWeeks, weekStartOf } from '@/domain/week';
import { now } from '@/lib/clock';
import { sha256Hex } from '@/lib/hash';

describe('repo', () => {
  it('migrates to the latest user_version with reference data', () => {
    expect(getDb().pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION);
    const rules = getDb().prepare('SELECT state, mode FROM state_rules ORDER BY state').all();
    expect(rules).toContainEqual({ state: 'BR', mode: 'self_declaration' });
    expect(rules).toContainEqual({ state: 'UP', mode: 'contractor_certificate' });
    expect((getDb().prepare('SELECT COUNT(*) AS n FROM referral_sources').get() as { n: number }).n).toBe(3);
  });

  it('progress: rolling 365 days, excludeWeek, counted flag on entries', () => {
    const w = mkWorker({ age: 40 });
    const s = mkSite();
    mkEntry(w, s, wk(1), 6);
    mkEntry(w, s, wk(0), 5);
    const old = mkEntry(w, s, wk(53), 6); // > 365 days ago
    expect(repo.getProgress(w).countedDays).toBe(11);
    expect(repo.getProgress(w, { excludeWeek: wk(0) }).countedDays).toBe(6);
    const view = repo.listEntries(w);
    expect(view[0].weekStart).toBe(wk(0)); // newest first
    expect(view.find((e) => e.id === old)?.counted).toBe(false);
  });

  it('demo clock offset moves now() and the 365-day window (E29)', () => {
    const w = mkWorker();
    const s = mkSite();
    mkEntry(w, s, wk(50), 6);
    const before = weekStartOf(now());
    expect(repo.getProgress(w).countedDays).toBe(6);
    repo.setClockOffsetMs(3 * 7 * 86400_000);
    expect(weekStartOf(now())).toBe(addWeeks(before, 3));
    expect(repo.getProgress(w).countedDays).toBe(0);
    repo.setClockOffsetMs(0);
    expect(repo.getClockOffsetMs()).toBe(0);
  });

  it('calls: create, turns, session, end', () => {
    const w = mkWorker();
    const id = repo.createCall({ workerId: w, direction: 'simulated', purpose: 'weekly' });
    repo.appendTurn(id, { q: 'week_days', text: '5 din', parsed: 5, confidence: 0.9, at: now().toISOString() });
    repo.setCallMeta(id, { sttProvider: 'typed', extractor: 'rules' });
    repo.saveSession(id, { v: 1, callId: id, flow: 'weekly', step: 'x', channel: 'browser', weekStart: wk(0), draft: {}, retries: {}, readbackLoops: 0, silenceCount: 0, offTopicCount: 0, done: false });
    expect(repo.loadSession(id)?.step).toBe('x');
    repo.endCall(id, 'completed');
    const c = repo.getCall(id)!;
    expect(c.turns).toHaveLength(1);
    expect(c.outcome).toBe('completed');
    expect(c.sttProvider).toBe('typed');
    expect(repo.listCalls(w)[0].id).toBe(id);
    expect(repo.loadSession('nope')).toBeNull();
  });

  it('declaration: frozen snapshot, sha256 record hash, 30-day code, state mode (E28)', () => {
    const w = mkWorker({ age: 30 });
    const s = mkSite('Bailey', 'BR');
    for (let k = 1; k <= 16; k++) mkEntry(w, s, wk(k), 6); // 96 days
    const code = generate(w, 'BR');
    const d = getDeclaration(code.toLowerCase())!;
    expect(d.recordHash).toBe(sha256Hex(d.snapshotJson));
    expect(d.snapshot.mode).toBe('self_declaration');
    expect(d.snapshot.totals.countedDays).toBe(96);
    expect(Date.parse(d.expiresAt) - Date.parse(d.createdAt)).toBe(30 * 86400_000);
    expect(generate(w, 'BR')).toBe(code); // unchanged content → same code (E34)
    expect(() => generate(w, 'UP')).toThrow(/Not eligible/); // UP counts only UP sites
  });
});
