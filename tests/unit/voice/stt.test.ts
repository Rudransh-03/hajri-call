import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeWav } from '@/audio/wav';
import { stt } from '@/voice/stt';
import { wisprBody, WISPR_URL } from '@/voice/stt/wispr';
import { AudioTooLongError, BadRequestError } from '@/voice/errors';

process.env.HAJRI_LOG = 'silent';
const wav = (sec: number, rate = 16000) => encodeWav(new Float32Array(Math.round(sec * rate)), rate);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('stt chain', () => {
  it('no keys → provider none, fast, no network', async () => {
    vi.stubEnv('WISPR_API_KEY', '');
    vi.stubEnv('SARVAM_API_KEY', '');
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const t0 = Date.now();
    const r = await stt.transcribe(wav(1));
    expect(r).toMatchObject({ text: '', provider: 'none', attempts: [] });
    expect(Date.now() - t0).toBeLessThan(50);
    expect(f).not.toHaveBeenCalled();
  });

  it('rejects audio over 20 s (E42) and non-WAV input', async () => {
    await expect(stt.transcribe(wav(21, 8000))).rejects.toBeInstanceOf(AudioTooLongError);
    await expect(stt.transcribe(new Uint8Array(64))).rejects.toBeInstanceOf(BadRequestError);
  });

  it('Wispr: posts the spec body with the bearer key and returns its text', async () => {
    vi.stubEnv('WISPR_API_KEY', 'test-key');
    vi.stubEnv('SARVAM_API_KEY', '');
    const f = vi.fn(async (_url: string, init: RequestInit) => new Response(JSON.stringify({ id: 'x', text: 'paanch din', detected_language: 'hi' }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const r = await stt.transcribe(wav(1, 48000), { hints: ['Bailey Road'] });
    expect(r).toMatchObject({ text: 'paanch din', provider: 'wispr' });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(WISPR_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key');
    const body = JSON.parse(String(init.body));
    expect(body.language).toEqual(['hi']);
    expect(body.context.app).toEqual({ name: 'Hajri Call', type: 'other' });
    expect(body.context.dictionary_context).toEqual(['Bailey Road']);
    expect(body.properties).toBeUndefined();
  });

  it('Wispr 400 → retried once with properties.language', async () => {
    vi.stubEnv('WISPR_API_KEY', 'k');
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('bad', { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ text: 'haan' }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const r = await stt.transcribe(wav(1));
    expect(r.provider).toBe('wispr');
    expect(JSON.parse(String(f.mock.calls[1][1].body)).properties).toEqual({ language: 'hi' });
  });

  it('Wispr 500 → falls back to Sarvam; both failing → none', async () => {
    vi.stubEnv('WISPR_API_KEY', 'SECRET-WISPR-123');
    vi.stubEnv('SARVAM_API_KEY', 'SECRET-SARVAM-456');
    const f = vi.fn(async (url: string) =>
      url.includes('wisprflow') ? new Response('boom', { status: 500 }) : new Response(JSON.stringify({ transcript: 'chhe din' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', f);
    const r = await stt.transcribe(wav(1));
    expect(r).toMatchObject({ text: 'chhe din', provider: 'sarvam' });
    expect(r.attempts.map((a) => [a.provider, a.ok])).toEqual([['wispr', false], ['sarvam', true]]);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    const none = await stt.transcribe(wav(1));
    expect(none.provider).toBe('none');
    expect(JSON.stringify(none)).not.toMatch(/SECRET/);
  });

  it('wisprBody adds properties only on retry', () => {
    expect(wisprBody('AAA', [], true).properties).toEqual({ language: 'hi' });
  });
});

describe('extractor', () => {
  it('uses rules without a Gemini key, and falls back to rules when Gemini fails', async () => {
    const { extractor } = await import('@/voice/extract');
    vi.stubEnv('GEMINI_API_KEY', '');
    expect(await extractor.extract('week_days', 'paanch din')).toMatchObject({ value: 5, via: 'rules' });
    vi.stubEnv('GEMINI_API_KEY', 'g');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));
    expect(await extractor.extract('week_days', 'paanch din')).toMatchObject({ value: 5, via: 'rules' });
  });
  it('uses validated Gemini JSON, but keeps ranges ambiguous', async () => {
    const { extractor } = await import('@/voice/extract');
    vi.stubEnv('GEMINI_API_KEY', 'g');
    const reply = (obj: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });
    vi.stubGlobal('fetch', vi.fn(async () => reply({ field: 'days', value: 5, ambiguous: false, confidence: 0.95, intent: null })));
    expect(await extractor.extract('week_days', 'panch roz')).toMatchObject({ via: 'llm:gemini', ambiguous: true, value: null });
    expect(await extractor.extract('week_days', 'paanch')).toMatchObject({ via: 'llm:gemini', value: 5 });
    vi.stubGlobal('fetch', vi.fn(async () => reply({ field: 'days', value: 'five', ambiguous: false, confidence: 0.9 })));
    expect(await extractor.extract('week_days', 'paanch')).toMatchObject({ via: 'rules', value: 5 });
  });
});
