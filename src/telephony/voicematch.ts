/**
 * Client for the optional voice-match sidecar (spec §9.4; contract in src/contracts/services.ts).
 * Never blocks a call and never throws: a missing VOICEMATCH_URL, a timeout or any error means
 * `null` / 'unknown', and the voice-dependent rules are skipped.
 */
import type { VoiceMatch } from '@/contracts';
import { getDb } from '@/db';
import { VOICE_MATCH_THRESHOLD, bestCosine, vectorToBlob, voiceprintsOf } from '@/domain/voice';
import { log } from '@/lib/logger';
import { now } from '@/lib/clock';

export const HEALTH_TIMEOUT_MS = 800;
export const EMBED_TIMEOUT_MS = 4000;
export const COMPARE_TIMEOUT_MS = 1500;
const UP_TTL_MS = 30_000;
const DOWN_TTL_MS = 10_000;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

let fetchImpl: FetchLike = (input, init) => fetch(input, init);
let cache: { url: string; up: boolean; at: number } | null = null;

/** Tests only. */
export function __setFetch(f: FetchLike | null): void {
  fetchImpl = f ?? ((input, init) => fetch(input, init));
  cache = null;
}

export function voicematchUrl(): string | null {
  const v = (process.env.VOICEMATCH_URL ?? '').trim().replace(/\/+$/, '');
  return v || null;
}

/** Match threshold (cosine). VOICEMATCH_THRESHOLD overrides the 0.75 default after calibration. */
export function threshold(): number {
  const t = Number(process.env.VOICEMATCH_THRESHOLD);
  return Number.isFinite(t) && t > 0 && t < 1 ? t : VOICE_MATCH_THRESHOLD;
}

async function call(path: string, init: RequestInit, timeoutMs: number): Promise<Response | null> {
  const base = voicematchUrl();
  if (!base) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(`${base}${path}`, { ...init, signal: ctrl.signal, cache: 'no-store' });
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** ≤ 800 ms health check, cached 30 s when up and 10 s when down. */
async function available(): Promise<boolean> {
  const url = voicematchUrl();
  if (!url) return false;
  const t = Date.now();
  if (cache && cache.url === url && t - cache.at < (cache.up ? UP_TTL_MS : DOWN_TTL_MS)) return cache.up;
  const res = await call('/health', { method: 'GET' }, HEALTH_TIMEOUT_MS);
  const up = !!res && res.ok;
  cache = { url, up, at: Date.now() };
  return up;
}

/** WAV (any rate; 16 kHz mono preferred) → speaker embedding, or null. */
async function embedDetailed(wav: Uint8Array): Promise<{ vector: number[]; model: string } | null> {
  if (!(await available())) return null;
  const res = await call('/embed', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav as unknown as BodyInit }, EMBED_TIMEOUT_MS);
  if (!res || !res.ok) return null;
  try {
    const j = (await res.json()) as { vector?: unknown; model?: unknown };
    if (!Array.isArray(j.vector) || j.vector.length === 0 || !j.vector.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
    return { vector: j.vector as number[], model: typeof j.model === 'string' ? j.model : 'resemblyzer-ge2e' };
  } catch {
    return null;
  }
}

async function embed(wav: Uint8Array): Promise<number[] | null> {
  return (await embedDetailed(wav))?.vector ?? null;
}

/** Sidecar cosine of two vectors → match/mismatch; 'unknown' on any failure. */
async function compare(a: number[], b: number[]): Promise<VoiceMatch> {
  const res = await call('/compare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a, b }) }, COMPARE_TIMEOUT_MS);
  if (!res || !res.ok) return 'unknown';
  try {
    const j = (await res.json()) as { cosine?: unknown };
    if (typeof j.cosine !== 'number' || !Number.isFinite(j.cosine)) return 'unknown';
    return j.cosine >= threshold() ? 'match' : 'mismatch';
  } catch {
    return 'unknown';
  }
}

/** Cosine against the worker's enrolled prints (local math; the sidecar only embeds). */
export function matchVector(vector: ArrayLike<number>, prints: Float32Array[]): VoiceMatch {
  const best = bestCosine([Float32Array.from(vector)], prints);
  if (best === null) return 'unknown';
  return best >= threshold() ? 'match' : 'mismatch';
}

/** This turn's audio vs the worker's enrolled prints. 'unknown' when off, no prints, or any error. */
async function matchWorker(workerId: string, wav: Uint8Array): Promise<VoiceMatch> {
  try {
    const prints = voiceprintsOf(workerId);
    if (!prints.length) return 'unknown';
    const v = await embed(wav);
    return v ? matchVector(v, prints) : 'unknown';
  } catch (e) {
    log.warn('voicematch.match_failed', { error: String(e) });
    return 'unknown';
  }
}

/** Enrol: embed the onboarding name answer and store it in `voiceprints`. Returns true when stored. */
async function enroll(workerId: string, wav: Uint8Array): Promise<boolean> {
  try {
    const e = await embedDetailed(wav);
    if (!e) return false;
    storeVoiceprint(workerId, e.vector, e.model);
    return true;
  } catch (err) {
    log.warn('voicematch.enroll_failed', { error: String(err) });
    return false;
  }
}

export function storeVoiceprint(workerId: string, vector: number[], model: string): void {
  getDb()
    .prepare('INSERT INTO voiceprints(worker_id, embedding, model, created_at) VALUES (?, ?, ?, ?)')
    .run(workerId, vectorToBlob(vector), model, now().toISOString());
}

export const voicematch = { available, embed, matchWorker, compare, embedDetailed, enroll, storeVoiceprint };
