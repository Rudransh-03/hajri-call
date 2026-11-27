import { mkWorker } from '../domain/helpers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/db';
import { vectorToBlob } from '@/domain/voice';
import { __setFetch, matchVector, voicematch } from '@/telephony/voicematch';

const WAV = new Uint8Array([82, 73, 70, 70]);
const v = [0.6, 0.8, 0];

beforeEach(() => {
  delete process.env.VOICEMATCH_URL;
  delete process.env.VOICEMATCH_THRESHOLD;
  __setFetch(null);
});
afterEach(() => __setFetch(null));

describe('voicematch client (§9.4)', () => {
  it('with no VOICEMATCH_URL: off, null, unknown, and no network', async () => {
    const f = vi.fn();
    __setFetch(f);
    expect(await voicematch.available()).toBe(false);
    expect(await voicematch.embed(WAV)).toBeNull();
    expect(await voicematch.matchWorker('w', WAV)).toBe('unknown');
    expect(await voicematch.compare(v, v)).toBe('unknown');
    expect(f).not.toHaveBeenCalled();
  });

  it('a sidecar that is down or slow means unknown (health ≤ 800 ms, cached)', async () => {
    process.env.VOICEMATCH_URL = 'http://voicematch:8000/';
    const hang = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted')))));
    __setFetch(hang);
    const t0 = Date.now();
    expect(await voicematch.available()).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(await voicematch.available()).toBe(false); // cached: no second probe
    expect(hang).toHaveBeenCalledTimes(1);
    expect(hang.mock.calls[0][0]).toBe('http://voicematch:8000/health');
  });

  it('embeds through the sidecar and matches locally against enrolled prints', async () => {
    process.env.VOICEMATCH_URL = 'http://voicematch:8000';
    const w = mkWorker();
    getDb().prepare('INSERT INTO voiceprints(worker_id, embedding, model, created_at) VALUES (?, ?, ?, ?)').run(w, vectorToBlob(v), 'test', new Date().toISOString());
    let reply = v;
    __setFetch(async (url) => (url.endsWith('/health') ? Response.json({ ok: true }) : Response.json({ vector: reply, model: 'm' })));
    expect(await voicematch.embed(WAV)).toEqual(v);
    expect(await voicematch.matchWorker(w, WAV)).toBe('match');
    reply = [0, 0, 1];
    expect(await voicematch.matchWorker(w, WAV)).toBe('mismatch');
    expect(await voicematch.matchWorker(mkWorker(), WAV)).toBe('unknown'); // nobody enrolled
  });

  it('bad sidecar replies are unknown, never thrown', async () => {
    process.env.VOICEMATCH_URL = 'http://voicematch:8000';
    __setFetch(async (url) => (url.endsWith('/health') ? Response.json({ ok: true }) : new Response('{"vector":"nope"}', { status: 200 })));
    expect(await voicematch.embed(WAV)).toBeNull();
    __setFetch(async (url) => (url.endsWith('/health') ? Response.json({ ok: true }) : Response.json({ cosine: 0.8 })));
    expect(await voicematch.compare(v, v)).toBe('match');
  });

  it('threshold: 0.75 by default, VOICEMATCH_THRESHOLD overrides', () => {
    const p = [Float32Array.from([1, 0])];
    expect(matchVector([0.8, 0.6], p)).toBe('match'); // cosine 0.8
    process.env.VOICEMATCH_THRESHOLD = '0.85';
    expect(matchVector([0.8, 0.6], p)).toBe('mismatch');
    expect(matchVector([1, 0], [])).toBe('unknown');
  });
});
