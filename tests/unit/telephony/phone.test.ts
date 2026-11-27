import { mkWorker, nextPhone } from '../domain/helpers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionState, TurnResponse } from '@/contracts';
import { encodeWav, readWavInfo } from '@/audio/wav';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { vectorToBlob } from '@/domain/voice';
import { weekStartOf } from '@/domain/week';

const h = vi.hoisted(() => {
  class CallEndedError extends Error {}
  return {
    startCall: vi.fn(),
    handleTurn: vi.fn(),
    transcribe: vi.fn(),
    CallEndedError,
  };
});
vi.mock('@/voice/engine', () => ({
  engine: { startCall: h.startCall, handleTurn: h.handleTurn },
  CallEndedError: h.CallEndedError,
  NotFoundError: class extends Error {},
  BadRequestError: class extends Error {},
}));
vi.mock('@/voice/stt', () => ({ stt: { transcribe: h.transcribe } }));

const { handleAnswer, handleVoice, to16k } = await import('@/telephony/phone');
const { __setFetch } = await import('@/telephony/voicematch');

const BASE = 'https://hajri.example';
const KEYS = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'PUBLIC_BASE_URL', 'WISPR_API_KEY', 'SARVAM_API_KEY', 'VOICEMATCH_URL', 'TWILIO_TICK_MS'];
const REC = 'https://api.twilio.com/2010-04-01/Accounts/AC_test/Recordings/RE1';

function formOf(p: Record<string, string>) {
  return { get: (k: string) => p[k] ?? '' };
}
function req(path: string): Request {
  return new Request(`http://localhost:3000${path}`, { method: 'POST' });
}
function turn(o: Partial<TurnResponse> = {}): TurnResponse {
  return {
    callId: 'c1',
    prompts: [{ key: 'week_days', text: 'Ramesh ji, namaste. Is hafte aapne kitne din kaam kiya?', deva: 'रमेश जी, नमस्ते। इस हफ्ते आपने कितने दिन काम किया?' }],
    expects: 'number',
    done: false,
    applied: [],
    weekStart: weekStartOf(new Date()),
    hints: ['Bailey Road'],
    ...o,
  };
}
/** 8 kHz 16-bit WAV, like a Twilio recording: 1 s of a 220 Hz tone (or silence). */
function twilioWav(silent = false): Uint8Array {
  const s = new Float32Array(8000);
  if (!silent) for (let i = 0; i < s.length; i++) s[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / 8000);
  return encodeWav(s, 8000);
}
/** A fetch Response carrying the WAV bytes (ArrayBuffer body keeps TS's BodyInit happy). */
function wavResponse(silent = false): Response {
  const b = twilioWav(silent);
  return new Response(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, { status: 200 });
}
function session(callId: string, o: Partial<SessionState>): void {
  const s: SessionState = {
    v: 1,
    callId,
    flow: 'weekly',
    step: 'week_days',
    channel: 'phone',
    weekStart: weekStartOf(new Date()),
    draft: {},
    retries: {},
    readbackLoops: 0,
    silenceCount: 0,
    offTopicCount: 0,
    done: false,
    ...o,
  };
  repo.saveSession(callId, s);
}

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
  process.env.TWILIO_ACCOUNT_SID = 'AC_test';
  process.env.TWILIO_AUTH_TOKEN = 'tok';
  process.env.TWILIO_FROM_NUMBER = '+15005550006';
  process.env.PUBLIC_BASE_URL = BASE;
  process.env.TWILIO_TICK_MS = '0';
  h.startCall.mockReset();
  h.handleTurn.mockReset();
  h.transcribe.mockReset();
  __setFetch(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of KEYS) delete process.env[k];
});

describe('voice webhook: call answered', () => {
  it('starts a weekly phone call and records the answer when an STT key is set', async () => {
    process.env.WISPR_API_KEY = 'k';
    h.startCall.mockResolvedValue(turn());
    const ws = weekStartOf(new Date());
    const xml = await handleVoice(req(`/api/twilio/voice?scheduleId=s1&flow=weekly&workerId=w1&purpose=retry&weekStart=${ws}`), formOf({ To: '+919812345678', Direction: 'outbound-api' }));
    expect(h.startCall).toHaveBeenCalledWith({ flow: 'weekly', workerId: 'w1', phone: '+919812345678', channel: 'phone', direction: 'outbound', purpose: 'retry', weekStart: ws });
    expect(xml).toContain('<Say language="hi-IN" voice="Polly.Aditi">रमेश जी, नमस्ते। इस हफ्ते आपने कितने दिन काम किया?</Say>');
    expect(xml).toContain(`<Record maxLength="12" timeout="2" playBeep="false" trim="trim-silence" action="${BASE}/api/twilio/answer?callId=c1" method="POST"/>`);
    expect(xml).toContain(`<Redirect method="POST">${BASE}/api/twilio/answer?callId=c1&amp;silence=1</Redirect>`);
  });

  it('uses Twilio <Gather input="speech"> with no STT key; ignores a week that is no longer loggable', async () => {
    h.startCall.mockResolvedValue(turn());
    const xml = await handleVoice(req('/api/twilio/voice?flow=weekly&workerId=w1&weekStart=2020-01-06'), formOf({ To: '+919812345678' }));
    expect(h.startCall.mock.calls[0][0].weekStart).toBeUndefined();
    expect(xml).toContain('<Gather input="speech" language="hi-IN" speechTimeout="auto"');
    expect(xml).toContain('hints="Bailey Road"');
  });

  it('onboarding and contractor flows', async () => {
    h.startCall.mockResolvedValue(turn());
    await handleVoice(req('/api/twilio/voice?flow=onboarding&purpose=onboarding'), formOf({ To: '+919812345678' }));
    expect(h.startCall).toHaveBeenLastCalledWith({ flow: 'onboarding', phone: '+919812345678', channel: 'phone', direction: 'outbound', purpose: 'onboarding' });
    await handleVoice(req('/api/twilio/voice?flow=contractor&contractorId=c9&siteId=s9'), formOf({ To: '+919777777777' }));
    expect(h.startCall.mock.calls[1][0]).toMatchObject({ flow: 'contractor', contractorId: 'c9', siteId: 's9', channel: 'phone', purpose: 'contractor' });
  });

  it('a real inbound call from an unknown number starts onboarding', async () => {
    h.startCall.mockResolvedValue(turn());
    await handleVoice(req('/api/twilio/voice'), formOf({ From: nextPhone(), Direction: 'inbound' }));
    expect(h.startCall.mock.calls[0][0]).toMatchObject({ flow: 'onboarding', direction: 'inbound' });
  });
});

describe('answer webhook: one turn', () => {
  it('keypad digits → dtmf; Gather speech → twilio text; silence flag → silence', async () => {
    h.handleTurn.mockResolvedValue(turn());
    await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ Digits: '2' }));
    expect(h.handleTurn).toHaveBeenLastCalledWith('c1', { dtmf: '2', stt: 'dtmf' });
    await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ SpeechResult: ' पांच दिन ' }));
    expect(h.handleTurn).toHaveBeenLastCalledWith('c1', { text: 'पांच दिन', stt: 'twilio' });
    await handleAnswer(req('/api/twilio/answer?callId=c1&silence=1'), formOf({}));
    expect(h.handleTurn).toHaveBeenLastCalledWith('c1', { silence: true });
    await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ RecordingUrl: REC, RecordingDuration: '0' }));
    expect(h.handleTurn).toHaveBeenLastCalledWith('c1', { silence: true });
  });

  it('a recording is downloaded (.wav, basic auth), resampled to 16 kHz and transcribed', async () => {
    process.env.WISPR_API_KEY = 'k';
    const fetchMock = vi.fn(async (_url: string) => wavResponse());
    vi.stubGlobal('fetch', fetchMock);
    h.transcribe.mockResolvedValue({ text: 'paanch din', provider: 'wispr', ms: 900, attempts: [] });
    h.handleTurn.mockResolvedValue(turn({ prompts: [{ key: 'goodbye', text: 'Dhanyavaad' }], done: true, expects: 'none' }));
    const xml = await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ RecordingUrl: REC, RecordingDuration: '2' }));
    expect(fetchMock.mock.calls[0][0]).toBe(`${REC}.wav`);
    const sent = h.transcribe.mock.calls[0][0] as Uint8Array;
    expect(readWavInfo(sent)).toMatchObject({ sampleRate: 16000, channels: 1, bitsPerSample: 16, format: 1 });
    expect(h.handleTurn).toHaveBeenLastCalledWith('c1', { text: 'paanch din', stt: 'wispr' });
    expect(xml).toMatch(/<Say [^>]+>Dhanyavaad<\/Say><Hangup\/><\/Response>$/);
  });

  it('a silent recording is a silent turn (E25)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => wavResponse(true)));
    h.handleTurn.mockResolvedValue(turn());
    await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ RecordingUrl: REC, RecordingDuration: '1' }));
    expect(h.transcribe).not.toHaveBeenCalled();
    expect(h.handleTurn).toHaveBeenLastCalledWith('c1', { silence: true });
  });

  it('STT gives nothing (or the download fails) → re-ask with Twilio Gather; the turn is not consumed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => wavResponse()));
    h.transcribe.mockResolvedValue({ text: '', provider: 'none', ms: 5, attempts: [] });
    const xml = await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ RecordingUrl: REC, RecordingDuration: '2' }));
    expect(h.handleTurn).not.toHaveBeenCalled();
    expect(xml).toContain('<Gather input="speech" language="hi-IN"');
    expect(xml).toContain('दोबारा बोलिए');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    expect(await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ RecordingUrl: REC, RecordingDuration: '2' }))).toContain('<Gather input="speech"');
  });

  it('keypad fallback prompt → <Gather input="dtmf speech" numDigits="1">', async () => {
    h.handleTurn.mockResolvedValue(turn({ prompts: [{ key: 'keypad_fallback', text: 'Button dabakar din ki ginti bataiye.' }] }));
    const xml = await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ SpeechResult: 'pata nahi' }));
    expect(xml).toContain('<Gather input="dtmf speech" numDigits="1"');
  });

  it('a turn on an ended call just hangs up', async () => {
    h.handleTurn.mockRejectedValue(new h.CallEndedError('ended'));
    expect(await handleAnswer(req('/api/twilio/answer?callId=c1'), formOf({ Digits: '1' }))).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>',
    );
  });
});

describe('voice match on the phone path (§9.4)', () => {
  const v = Array.from({ length: 256 }, (_, i) => Math.sin(i + 1));
  function sidecar(vector: number[]) {
    return vi.fn(async (url: string) => {
      if (url.endsWith('/health')) return Response.json({ ok: true });
      if (url.endsWith('/embed')) return Response.json({ vector, model: 'resemblyzer-ge2e-256' });
      if (url.endsWith('.wav')) return wavResponse();
      return new Response('?', { status: 404 });
    });
  }

  it('weekly turns carry voice=match against the enrolled print', async () => {
    process.env.VOICEMATCH_URL = 'http://voicematch:8000';
    const w = mkWorker({ phone: nextPhone() });
    getDb().prepare('INSERT INTO voiceprints(worker_id, embedding, model, created_at) VALUES (?, ?, ?, ?)').run(w, vectorToBlob(v), 'test', new Date().toISOString());
    const callId = repo.createCall({ workerId: w, direction: 'outbound', purpose: 'weekly' });
    session(callId, { flow: 'weekly', workerId: w });
    vi.stubGlobal('fetch', sidecar(v));
    h.transcribe.mockResolvedValue({ text: 'chhe din', provider: 'sarvam', ms: 1, attempts: [] });
    h.handleTurn.mockResolvedValue(turn({ callId }));
    await handleAnswer(req(`/api/twilio/answer?callId=${callId}`), formOf({ RecordingUrl: REC, RecordingDuration: '2' }));
    expect(h.handleTurn).toHaveBeenLastCalledWith(callId, { text: 'chhe din', stt: 'sarvam', voice: 'match' });
  });

  it('without the sidecar, no voice field is sent (= unknown)', async () => {
    const w = mkWorker({ phone: nextPhone() });
    const callId = repo.createCall({ workerId: w, direction: 'outbound', purpose: 'weekly' });
    session(callId, { flow: 'weekly', workerId: w });
    vi.stubGlobal('fetch', vi.fn(async () => wavResponse()));
    h.transcribe.mockResolvedValue({ text: 'chhe din', provider: 'wispr', ms: 1, attempts: [] });
    h.handleTurn.mockResolvedValue(turn({ callId }));
    await handleAnswer(req(`/api/twilio/answer?callId=${callId}`), formOf({ RecordingUrl: REC, RecordingDuration: '2' }));
    expect(h.handleTurn.mock.calls[0][1]).toEqual({ text: 'chhe din', stt: 'wispr' });
  });

  it('onboarding: the name answer is enrolled once the worker record exists', async () => {
    process.env.VOICEMATCH_URL = 'http://voicematch:8000';
    const phone = nextPhone();
    const callId = repo.createCall({ phone, direction: 'outbound', purpose: 'onboarding' });
    session(callId, { flow: 'onboarding', step: 'ask_name', phone });
    vi.stubGlobal('fetch', sidecar(v));
    h.transcribe.mockResolvedValue({ text: 'Ramesh Kumar', provider: 'wispr', ms: 1, attempts: [] });
    h.handleTurn.mockResolvedValueOnce(turn({ callId }));
    await handleAnswer(req(`/api/twilio/answer?callId=${callId}`), formOf({ RecordingUrl: REC, RecordingDuration: '2' }));
    const w = mkWorker({ phone });
    h.handleTurn.mockResolvedValueOnce(turn({ callId, applied: [{ type: 'createWorker', ok: true, message: 'ok', data: { workerId: w } }] }));
    await handleAnswer(req(`/api/twilio/answer?callId=${callId}`), formOf({ Digits: '1' }));
    await vi.waitFor(() => expect(getDb().prepare('SELECT model FROM voiceprints WHERE worker_id = ?').get(w)).toEqual({ model: 'resemblyzer-ge2e-256' }));
  });
});

describe('audio', () => {
  it('to16k upsamples a Twilio 8 kHz WAV and measures loudness', () => {
    const out = to16k(twilioWav());
    expect(readWavInfo(out.wav).sampleRate).toBe(16000);
    expect(out.seconds).toBeCloseTo(1, 2);
    expect(out.rms).toBeGreaterThan(0.1);
    expect(to16k(twilioWav(true)).rms).toBe(0);
  });
});
