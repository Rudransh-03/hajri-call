import { nextPhone } from '../domain/helpers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db';
import * as answer from '@/app/api/twilio/answer/route';
import * as missedCall from '@/app/api/twilio/missed-call/route';
import * as outbound from '@/app/api/twilio/outbound/route';
import * as status from '@/app/api/twilio/status/route';
import * as tick from '@/app/api/twilio/tick/route';
import * as voice from '@/app/api/twilio/voice/route';
import { NOT_CONFIGURED, NO_PUBLIC_URL } from '@/telephony/http';
import { stopTicker } from '@/telephony/ticker';
import { computeSignature } from '@/telephony/twilio';

const KEYS = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'PUBLIC_BASE_URL', 'TWILIO_TICK_MS'];
const BASE = 'https://hajri.example';

beforeEach(() => {
  for (const k of KEYS) delete process.env[k];
});
afterEach(() => {
  stopTicker();
  for (const k of KEYS) delete process.env[k];
});

function configure(withBase = true): void {
  process.env.TWILIO_ACCOUNT_SID = 'AC_test';
  process.env.TWILIO_AUTH_TOKEN = 'secret-token';
  process.env.TWILIO_FROM_NUMBER = '+15005550006';
  process.env.TWILIO_TICK_MS = '0'; // no background timers in tests
  if (withBase) process.env.PUBLIC_BASE_URL = BASE;
}

function form(path: string, params: Record<string, string>, signature?: string): Request {
  return new Request(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(signature ? { 'X-Twilio-Signature': signature } : {}) },
    body: new URLSearchParams(params).toString(),
  });
}

const routes = [
  ['voice', voice],
  ['answer', answer],
  ['status', status],
  ['missed-call', missedCall],
  ['outbound', outbound],
  ['tick', tick],
] as const;

describe('/api/twilio/* without keys', () => {
  for (const [name, mod] of routes) {
    it(`${name}: POST and GET return 503 JSON, never 500`, async () => {
      expect(mod.runtime).toBe('nodejs');
      expect(mod.dynamic).toBe('force-dynamic');
      const post = await mod.POST(form(`/api/twilio/${name}`, { From: '+919812345678' }));
      expect(post.status).toBe(503);
      expect(post.headers.get('content-type')).toContain('application/json');
      expect(await post.json()).toEqual({ error: NOT_CONFIGURED });
      const get = await mod.GET();
      expect(get.status).toBe(503);
      expect(await get.json()).toEqual({ error: 'Twilio key not set — use the browser simulator at /call' });
    });
  }

  it('a partial key set (no from-number) is still "not configured"', async () => {
    process.env.TWILIO_ACCOUNT_SID = 'AC_test';
    process.env.TWILIO_AUTH_TOKEN = 'secret-token';
    expect((await voice.POST(form('/api/twilio/voice', {}))).status).toBe(503);
  });
});

describe('/api/twilio/* with keys', () => {
  it('rejects webhooks without a valid X-Twilio-Signature', async () => {
    configure();
    expect((await missedCall.POST(form('/api/twilio/missed-call', { From: '+919812345678' }))).status).toBe(403);
    expect((await voice.POST(form('/api/twilio/voice?callId=x', { To: '+919812345678' }, 'bm90LXZhbGlk'))).status).toBe(403);
  });

  it('missed call: signed against PUBLIC_BASE_URL → <Reject/> and a callback ~30 s later', async () => {
    configure();
    const phone = nextPhone();
    const params = { From: phone, To: '+15005550006', CallSid: 'CA_in', CallStatus: 'ringing' };
    const sig = computeSignature('secret-token', `${BASE}/api/twilio/missed-call`, params);
    const res = await missedCall.POST(form('/api/twilio/missed-call', params, sig));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/xml');
    expect(await res.text()).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Reject reason="busy"/></Response>');
    const row = getDb()
      .prepare(`SELECT s.attempt, s.purpose, s.status FROM call_schedule s JOIN calls c ON c.id = s.id WHERE c.phone = ?`)
      .get(phone);
    expect(row).toEqual({ attempt: 0, purpose: 'onboarding', status: 'pending' });
    // Second ring within a minute: still rejected, no second callback (E43).
    const again = await missedCall.POST(form('/api/twilio/missed-call', params, sig));
    expect(await again.text()).toContain('<Reject');
    expect(getDb().prepare(`SELECT COUNT(*) AS n FROM calls WHERE phone = ? AND direction = 'inbound'`).get(phone)).toEqual({ n: 1 });
  });

  it('status callback for an unknown schedule row is a no-op 200', async () => {
    configure();
    const params = { CallSid: 'CA1', CallStatus: 'no-answer' };
    const url = `${BASE}/api/twilio/status?scheduleId=missing`;
    const res = await status.POST(form('/api/twilio/status?scheduleId=missing', params, computeSignature('secret-token', url, params)));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  });

  it('outbound: 503 without PUBLIC_BASE_URL, 400 on a bad body, 404 for an unknown worker', async () => {
    configure(false);
    const json = (b: unknown) => new Request('http://localhost/api/twilio/outbound', { method: 'POST', body: JSON.stringify(b) });
    const noBase = await outbound.POST(json({ workerId: 'w' }));
    expect(noBase.status).toBe(503);
    expect(await noBase.json()).toEqual({ error: NO_PUBLIC_URL });
    configure();
    expect((await outbound.POST(json({}))).status).toBe(400);
    expect((await outbound.POST(new Request('http://localhost/x', { method: 'POST', body: 'not json' }))).status).toBe(400);
    expect((await outbound.POST(json({ workerId: 'nobody' }))).status).toBe(404);
  });

  it('tick: returns the due-call summary', async () => {
    configure();
    const res = await tick.POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ due: expect.any(Number), placed: expect.any(Number) });
  });
});
