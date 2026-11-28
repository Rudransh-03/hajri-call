import { mkWorker } from './domain/helpers';
import { describe, expect, it } from 'vitest';
import { getDb } from '@/db';
import { newId } from '@/lib/ids';
import { flagsRaisedSince, lookupCode } from '@/components/declaration/status';

const SNAP = JSON.stringify({ v: 1, worker: { nameSpoken: 'X' }, entries: [], totals: {}, flags: [], calls: {} });

function mkDecl(workerId: string, code: string, o: { createdAt?: string; expiresAt?: string } = {}) {
  const created = o.createdAt ?? new Date(Date.now() - 60_000).toISOString();
  const expires = o.expiresAt ?? new Date(Date.now() + 29 * 86400_000).toISOString();
  getDb()
    .prepare('INSERT INTO declarations(code, worker_id, state, snapshot_json, record_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(code, workerId, 'BR', SNAP, 'h'.repeat(64), created, expires);
  return created;
}

function mkFlag(workerId: string, type: string, createdAt: string, resolved = false) {
  getDb()
    .prepare('INSERT INTO flags(id, worker_id, type, severity, detail, created_at, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(newId(), workerId, type, 'warn', `${type} detail`, createdAt, resolved ? createdAt : null);
}

describe('lookupCode (declaration / verify / CSC pages)', () => {
  it('valid code', () => {
    const w = mkWorker();
    mkDecl(w, 'VALID2');
    expect(lookupCode('valid2').kind).toBe('valid');
  });

  it('expired code still returns the record', () => {
    const w = mkWorker();
    mkDecl(w, 'EXPRD2', { expiresAt: new Date(Date.now() - 1000).toISOString() });
    const r = lookupCode('EXPRD2');
    expect(r.kind).toBe('expired');
    expect(r.kind === 'expired' && r.rec.code).toBe('EXPRD2');
  });

  it('unknown code', () => {
    expect(lookupCode('ZZZZZZ').kind).toBe('not_found');
  });

  it('a code whose declaration was deleted after it had been used is "withdrawn"', () => {
    getDb().prepare('INSERT INTO access_log(id, code, action, ip, user_agent, at) VALUES (?, ?, ?, ?, ?, ?)').run(newId(), 'GONE22', 'view', null, null, new Date().toISOString());
    expect(lookupCode('GONE22').kind).toBe('withdrawn');
  });

  it('a declaration of a worker marked deleted is "withdrawn"', () => {
    const w = mkWorker();
    mkDecl(w, 'DELW22');
    getDb().prepare("UPDATE workers SET status = 'deleted' WHERE id = ?").run(w);
    expect(lookupCode('DELW22').kind).toBe('withdrawn');
  });
});

describe('flagsRaisedSince (E37: inspector sees disputes raised after issue)', () => {
  it('returns only open flags created after the declaration', () => {
    const w = mkWorker();
    const issued = mkDecl(w, 'FLAG22', { createdAt: '2026-11-20T10:00:00.000Z' });
    mkFlag(w, 'high_days_pattern', '2026-11-19T10:00:00.000Z'); // before issue: in the snapshot already
    mkFlag(w, 'contractor_disputed', '2026-11-25T10:00:00.000Z'); // after issue, open
    mkFlag(w, 'voice_mismatch', '2026-11-26T10:00:00.000Z', true); // after issue, resolved
    const got = flagsRaisedSince(w, issued);
    expect(got.map((f) => f.type)).toEqual(['contractor_disputed']);
  });
});
