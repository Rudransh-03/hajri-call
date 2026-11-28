import { mkEntry, mkSite, mkWorker, wk } from '../domain/helpers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyEffects } from '@/domain/effects';
import { codeSmsBody, sendSms, smsConfigured } from '@/telephony/sms';

const KEYS = { TWILIO_ACCOUNT_SID: 'AC_test_sid', TWILIO_AUTH_TOKEN: 'tok_secret', TWILIO_FROM_NUMBER: '+15005550006' };
const saved: Record<string, string | undefined> = {};

function setKeys(on: boolean) {
  for (const [k, v] of Object.entries(KEYS)) {
    if (!(k in saved)) saved[k] = process.env[k];
    if (on) process.env[k] = v;
    else delete process.env[k];
  }
}

beforeEach(() => setKeys(false));
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A worker with 90 counted days (18 weeks × 5) and an active phone. Distinct identity per call so the
 *  F10 duplicate rule (same name + father + village) never blocks the declaration. */
const IDS = [
  { name: 'Ramesh Kumar', father: 'Shyam Lal', village: 'Phulwari' },
  { name: 'Birju Mahto', father: 'Jagdish Mahto', village: 'Bihta' },
  { name: 'Kallu Paswan', father: 'Hiralal Paswan', village: 'Maner' },
];
let idx = 0;
function eligibleWorker(phone = '+919812345678'): string {
  const who = IDS[idx++ % IDS.length];
  const w = mkWorker({ phone, ...who });
  const site = mkSite('Bailey Road');
  for (let k = 0; k < 18; k++) mkEntry(w, site, wk(k), 5);
  return w;
}

describe('codeSmsBody', () => {
  it('is short, GSM-7 Latin text with the name and code', () => {
    const b = codeSmsBody('HJ7K2P', 'Ramesh Kumar');
    expect(b).toContain('Ramesh Kumar ji');
    expect(b).toContain('HJ7K2P');
    expect(b.length).toBeLessThanOrEqual(160);
    expect(/^[\x20-\x7e]+$/.test(b)).toBe(true);
  });
  it('works without a name', () => {
    expect(codeSmsBody('HJ7K2P', null)).toMatch(/^Hajri Call: aapka 90 din/);
  });
});

describe('sendSms', () => {
  it('with no keys: not configured, never calls fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(smsConfigured()).toBe(false);
    await expect(sendSms('+919812345678', 'hi')).resolves.toEqual({ sent: false, reason: 'twilio_not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('with keys: POSTs the Twilio Messages API with basic auth and form fields; logs only the masked phone', async () => {
    setKeys(true);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sid: 'SM123' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const r = await sendSms('+919812345678', 'Hajri Call: code HJ7K2P');
    expect(r).toEqual({ sent: true, sid: 'SM123' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC_test_sid/Messages.json');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from('AC_test_sid:tok_secret').toString('base64')}`);
    const form = new URLSearchParams(String(init.body));
    expect(form.get('To')).toBe('+919812345678');
    expect(form.get('From')).toBe('+15005550006');
    expect(form.get('Body')).toBe('Hajri Call: code HJ7K2P');
    const logged = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).not.toContain('+919812345678');
    expect(logged).not.toContain('HJ7K2P');
    expect(logged).not.toContain('tok_secret');
  });

  it('HTTP 400 from Twilio → sent:false, never throws', async () => {
    setKeys(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 21608, message: 'unverified' }), { status: 400 })));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(sendSms('+919812345678', 'x')).resolves.toEqual({ sent: false, reason: 'http_400_21608' });
  });

  it('network error → sent:false, never throws', async () => {
    setKeys(true);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED'); }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(sendSms('+919812345678', 'x')).resolves.toMatchObject({ sent: false, reason: 'network_error' });
  });
});

describe('generateDeclaration effect + SMS', () => {
  it('no keys: code issued, data.sms = not_configured, no fetch', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const w = eligibleWorker('+919812300001');
    const [r] = applyEffects([{ type: 'generateDeclaration', workerId: w }], { callId: 'c1' });
    expect(r.ok).toBe(true);
    expect(r.data?.sms).toBe('not_configured');
    expect(r.message).not.toContain('SMS');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('with keys: data.sms = queued, SMS sent to the active phone with the code', async () => {
    setKeys(true);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ sid: 'SM9' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const w = eligibleWorker('+919812300002');
    const [r] = applyEffects([{ type: 'generateDeclaration', workerId: w }], { callId: 'c1' });
    expect(r.ok).toBe(true);
    expect(r.data?.sms).toBe('queued');
    expect(r.message).toMatch(/· SMS sent$/);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const form = new URLSearchParams(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(form.get('To')).toBe('+919812300002');
    expect(form.get('Body')).toContain(String(r.data?.code));
  });

  it('with keys but an SMS failure: the declaration still succeeds', async () => {
    setKeys(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const w = eligibleWorker('+919812300003');
    const [r] = applyEffects([{ type: 'generateDeclaration', workerId: w }], { callId: 'c1' });
    expect(r.ok).toBe(true);
    expect(r.data?.code).toBeTruthy();
  });
});
