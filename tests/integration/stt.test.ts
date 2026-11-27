/**
 * Integration: POST /api/stt (spec §12.1, §12.4, §19).
 * - no keys → { provider: 'none' } quickly, with no network call;
 * - mocked Wispr → its text, sent the way §12.1 says (endpoint, Bearer key, Hindi, dictionary hints);
 * - Wispr 500 → falls back (to 'none' without a Sarvam key, to Sarvam with one), never a 500.
 *
 * The route reads env through src/lib/config.ts once at import, so each test sets env and fetch
 * first, then calls vi.resetModules() and imports the route fresh.
 */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SttResult } from '@/contracts';

const WISPR_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/api';
const KEY_VARS = ['WISPR_API_KEY', 'SARVAM_API_KEY', 'GEMINI_API_KEY'] as const;
const HINTS = ['Bailey Road', 'Sharma', 'chunai'];

/** 16 kHz mono 16-bit PCM WAV (a quiet 440 Hz tone), base64: what the browser posts. */
function wavBase64(seconds = 0.25, rate = 16_000): string {
  const n = Math.round(seconds * rate);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000), 44 + i * 2);
  return buf.toString('base64');
}

interface SeenCall {
  url: string;
  headers: Headers;
  body: string;
}

/** Normalises fetch(input, init) arguments so assertions don't depend on how the adapter calls fetch. */
async function seen(input: RequestInfo | URL, init?: RequestInit): Promise<SeenCall> {
  if (input instanceof Request) return { url: input.url, headers: input.headers, body: await input.clone().text() };
  const url = input instanceof URL ? input.href : String(input);
  const body = typeof init?.body === 'string' ? init.body : init?.body ? '[non-string body]' : '';
  return { url, headers: new Headers(init?.headers), body };
}

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

/** Installs a fetch stub that answers by host and records every call. */
function stubFetch(handlers: { wispr?: () => Response; sarvam?: () => Response }) {
  const calls: SeenCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = await seen(input, init);
    calls.push(call);
    if (call.url.includes('wisprflow.ai') && handlers.wispr) return handlers.wispr();
    if (call.url.includes('sarvam.ai') && handlers.sarvam) return handlers.sarvam();
    throw new Error(`unexpected network call in test: ${call.url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

async function postStt(body: unknown): Promise<{ status: number; data: SttResult & { error?: string }; raw: string; ms: number }> {
  vi.resetModules();
  const { POST } = await import('@/app/api/stt/route');
  const req = new NextRequest('http://localhost/api/stt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const t0 = performance.now();
  const res = await POST(req);
  const ms = performance.now() - t0;
  const raw = await res.text();
  return { status: res.status, data: JSON.parse(raw), raw, ms };
}

const saved: Partial<Record<(typeof KEY_VARS)[number], string | undefined>> = {};

beforeEach(() => {
  for (const k of KEY_VARS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});

afterEach(() => {
  for (const k of KEY_VARS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('POST /api/stt', () => {
  it('with no keys returns { text: "", provider: "none" } quickly and calls no network', async () => {
    const { fetchMock } = stubFetch({});
    const { status, data, ms } = await postStt({ audio: wavBase64(), hints: HINTS });

    expect(status).toBe(200);
    expect(data.provider).toBe('none');
    expect(data.text).toBe('');
    expect(fetchMock).not.toHaveBeenCalled();
    // Contract target is < 50 ms; allow headroom for a cold test worker.
    expect(ms).toBeLessThan(250);
  });

  it('with a Wispr key returns Wispr\'s text, calling Wispr as spec §12.1 says', async () => {
    process.env.WISPR_API_KEY = 'test-wispr-key';
    const { calls } = stubFetch({
      wispr: () => json({ id: 'wispr-test-1', text: 'छह दिन', detected_language: 'hi', total_time: 0.41, generated_tokens: 4 }),
    });

    const { status, data, raw } = await postStt({ audio: wavBase64(), hints: HINTS });

    expect(status).toBe(200);
    expect(data.provider).toBe('wispr');
    expect(data.text).toBe('छह दिन');
    expect(data.attempts.some((a) => a.provider === 'wispr' && a.ok)).toBe(true);

    const wisprCalls = calls.filter((c) => c.url.includes('wisprflow.ai'));
    expect(wisprCalls.length).toBeGreaterThanOrEqual(1);
    const call = wisprCalls[0];
    expect(call.url).toBe(WISPR_URL);
    expect(call.headers.get('authorization')).toBe('Bearer test-wispr-key');
    const sent = JSON.parse(call.body) as { audio: string; language?: string[]; context?: { dictionary_context?: string[] } };
    expect(typeof sent.audio).toBe('string');
    expect(sent.audio.startsWith('UklGR')).toBe(true); // base64 of "RIFF": a WAV, not raw PCM
    expect(sent.language).toEqual(['hi']);
    expect(sent.context?.dictionary_context).toEqual(expect.arrayContaining(['Bailey Road', 'Sharma']));

    // The key stays on the server (spec §12.1).
    expect(raw).not.toContain('test-wispr-key');
  });

  it('when Wispr returns 500 and no Sarvam key is set, falls back to provider "none" (never a 500)', async () => {
    process.env.WISPR_API_KEY = 'test-wispr-key';
    stubFetch({ wispr: () => json({ error: 'internal' }, 500) });

    const { status, data, raw } = await postStt({ audio: wavBase64(), hints: HINTS });

    expect(status).toBe(200);
    expect(data.provider).toBe('none');
    expect(data.text).toBe('');
    expect(data.attempts[0]).toMatchObject({ provider: 'wispr', ok: false });
    expect(raw).not.toContain('test-wispr-key');
  });

  it('when Wispr returns 500 and a Sarvam key is set, falls back to Sarvam in the same request', async () => {
    process.env.WISPR_API_KEY = 'test-wispr-key';
    process.env.SARVAM_API_KEY = 'test-sarvam-key';
    // Sarvam speech-to-text response shape: { request_id, transcript, language_code }.
    stubFetch({
      wispr: () => json({ error: 'internal' }, 500),
      sarvam: () => json({ request_id: 'sarvam-test-1', transcript: 'छह दिन', language_code: 'hi-IN' }),
    });

    const { status, data, raw } = await postStt({ audio: wavBase64(), hints: HINTS });

    expect(status).toBe(200);
    expect(data.provider).toBe('sarvam');
    expect(data.text).toBe('छह दिन');
    expect(data.attempts.map((a) => [a.provider, a.ok])).toEqual(
      expect.arrayContaining([
        ['wispr', false],
        ['sarvam', true],
      ]),
    );
    expect(raw).not.toContain('test-sarvam-key');
  });

  it('rejects a body without audio with 400 and a JSON error', async () => {
    stubFetch({});
    const { status, data } = await postStt({ hints: HINTS });
    expect(status).toBe(400);
    expect(typeof data.error).toBe('string');
  });
});
