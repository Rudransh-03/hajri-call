import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VOICE,
  chooseInputMode,
  computeSignature,
  createCall,
  downloadRecording,
  gatherKeypad,
  gatherSpeech,
  isTwilioMediaUrl,
  record,
  reject,
  response,
  say,
  turnTwiml,
  validateSignature,
  webhookUrl,
  xmlEscape,
} from '@/telephony/twilio';

const creds = { accountSid: 'AC123', authToken: 'tok', from: '+15005550006' };

afterEach(() => {
  delete process.env.TWILIO_VOICE;
});

describe('TwiML builders', () => {
  it('escapes text and attributes', () => {
    expect(xmlEscape(`a & b < c > "d" 'e'`)).toBe('a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;');
    expect(xmlEscape('ok\u0000\u0007bell')).toBe('okbell'); // XML 1.0 forbids C0 controls
    const xml = say('Sharma & Sons <thekedar>');
    expect(xml).toBe(`<Say language="hi-IN" voice="${DEFAULT_VOICE}">Sharma &amp; Sons &lt;thekedar&gt;</Say>`);
    expect(record('https://x.test/api/twilio/answer?callId=1&silence=1')).toContain('action="https://x.test/api/twilio/answer?callId=1&amp;silence=1"');
  });

  it('keeps Devanagari as-is and uses TWILIO_VOICE when set', () => {
    process.env.TWILIO_VOICE = 'Google.hi-IN-Standard-A';
    expect(say('इस हफ्ते आपने कितने दिन काम किया?')).toBe('<Say language="hi-IN" voice="Google.hi-IN-Standard-A">इस हफ्ते आपने कितने दिन काम किया?</Say>');
  });

  it('Record has the §12.3 attributes', () => {
    expect(record('A')).toBe('<Record maxLength="12" timeout="2" playBeep="false" trim="trim-silence" action="A" method="POST"/>');
  });

  it('Gather speech and keypad shapes', () => {
    expect(gatherSpeech('A', '<Say>x</Say>', ['Bailey Road', 'Sharma, ji'])).toBe(
      '<Gather input="speech" language="hi-IN" speechTimeout="auto" action="A" method="POST" hints="Bailey Road,Sharma ji"><Say>x</Say></Gather>',
    );
    expect(gatherKeypad('A')).toContain('<Gather input="dtmf speech" numDigits="1"');
    expect(response(reject())).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Reject reason="busy"/></Response>');
  });

  it('turnTwiml: record mode says the prompts (deva first), records, then redirects on silence', () => {
    const xml = turnTwiml({
      prompts: [{ key: 'week_days', text: 'Ramesh ji, namaste.', deva: 'रमेश जी, नमस्ते।' }, { key: 'x', text: 'Only latin' }],
      done: false,
      mode: 'record',
      expects: 'number',
      action: 'https://h.test/api/twilio/answer?callId=c1',
      silenceUrl: 'https://h.test/api/twilio/answer?callId=c1&silence=1',
    });
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?><Response><Say [^>]+>रमेश जी, नमस्ते।<\/Say><Say [^>]+>Only latin<\/Say><Record [^>]+\/><Redirect method="POST">https:\/\/h.test\/api\/twilio\/answer\?callId=c1&amp;silence=1<\/Redirect><\/Response>$/);
  });

  it('turnTwiml: gather nests the prompts (barge-in), keypad adds a hint, done hangs up', () => {
    const base = { prompts: [{ key: 'readback', text: 'Sahi hai?' }], action: 'A', silenceUrl: 'S', expects: 'yesno' as const };
    expect(turnTwiml({ ...base, done: false, mode: 'gather' })).toContain('<Gather input="speech" language="hi-IN" speechTimeout="auto" action="A" method="POST"><Say');
    const keypad = turnTwiml({ ...base, done: false, mode: 'keypad' });
    expect(keypad).toContain('<Gather input="dtmf speech" numDigits="1"');
    expect(keypad).toContain('1 दबाइए');
    // The dialog's own keypad_fallback prompt already explains the keys: no second hint.
    const own = turnTwiml({ ...base, prompts: [{ key: 'keypad_fallback', text: 'Haan ke liye 1, na ke liye 2 dabaiye.' }], done: false, mode: 'keypad' });
    expect(own.match(/<Say/g)).toHaveLength(1);
    expect(turnTwiml({ ...base, done: true, mode: 'record' })).toMatch(/<\/Say><Hangup\/><\/Response>$/);
  });

  it('chooses Record with an STT key, Gather without, keypad on fallback', () => {
    const p = [{ key: 'week_days' }];
    expect(chooseInputMode({ prompts: p, expects: 'number', sttAvailable: true })).toBe('record');
    expect(chooseInputMode({ prompts: p, expects: 'number', sttAvailable: false })).toBe('gather');
    expect(chooseInputMode({ prompts: [{ key: 'keypad_fallback' }], expects: 'number', sttAvailable: true })).toBe('keypad');
    expect(chooseInputMode({ prompts: p, expects: 'yesno', retries: 2, sttAvailable: true })).toBe('keypad');
    expect(chooseInputMode({ prompts: p, expects: 'text', retries: 5, sttAvailable: true })).toBe('record');
  });

  it('builds webhook URLs and drops empty params', () => {
    expect(webhookUrl('https://h.test/', 'voice', { scheduleId: 'a b', workerId: undefined, weekStart: '' })).toBe('https://h.test/api/twilio/voice?scheduleId=a+b');
  });
});

describe('X-Twilio-Signature', () => {
  const docsParams = { CallSid: 'CA1234567890ABCDE', Caller: '+14158675310', Digits: '1234', From: '+14158675310', To: '+18005551212' };

  it("matches Twilio's documented example", () => {
    // https://www.twilio.com/docs/usage/security, auth token 12345
    expect(computeSignature('12345', 'https://example.com/myapp.php?foo=1&bar=2', docsParams)).toBe('L/OH5YylLD5NRKLltdqwSvS0BnU=');
    // twilio-node's own test vector
    expect(
      computeSignature('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', {
        CallSid: 'CA1234567890ABCDE',
        Caller: '+14158675309',
        Digits: '1234',
        From: '+14158675309',
        To: '+18005551212',
      }),
    ).toBe('RSOYDt4T1cUTdK1PDd93/VVr8B8=');
  });

  it('validates, independent of param order, and rejects tampering', () => {
    const url = 'https://example.com/myapp.php?foo=1&bar=2';
    const pairs = Object.entries(docsParams).reverse() as [string, string][];
    expect(validateSignature('12345', 'L/OH5YylLD5NRKLltdqwSvS0BnU=', url, pairs)).toBe(true);
    expect(validateSignature('12345', 'L/OH5YylLD5NRKLltdqwSvS0BnU=', url, { ...docsParams, Digits: '9' })).toBe(false);
    expect(validateSignature('12345', 'L/OH5YylLD5NRKLltdqwSvS0BnU=', `${url}&x=1`, docsParams)).toBe(false);
    expect(validateSignature('wrong', 'L/OH5YylLD5NRKLltdqwSvS0BnU=', url, docsParams)).toBe(false);
    expect(validateSignature('12345', null, url, docsParams)).toBe(false);
  });

  it('accepts the URL with or without the default port', () => {
    const sig = computeSignature('12345', 'https://example.com:443/myapp.php?foo=1&bar=2', docsParams);
    expect(validateSignature('12345', sig, 'https://example.com/myapp.php?foo=1&bar=2', docsParams)).toBe(true);
  });
});

describe('Twilio REST', () => {
  it('creates a call with basic auth and form-encoded webhooks', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ sid: 'CA9', status: 'queued' }, { status: 201 }));
    const r = await createCall({ to: '+919812345678', url: 'https://h.test/api/twilio/voice?x=1', statusCallback: 'https://h.test/api/twilio/status' }, creds, fetchImpl);
    expect(r).toEqual({ ok: true, sid: 'CA9', status: 'queued' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Calls.json');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from('AC123:tok').toString('base64')}`);
    const body = new URLSearchParams(String(init.body));
    expect(body.get('To')).toBe('+919812345678');
    expect(body.get('From')).toBe('+15005550006');
    expect(body.get('Url')).toBe('https://h.test/api/twilio/voice?x=1');
    expect(body.get('StatusCallback')).toBe('https://h.test/api/twilio/status');
  });

  it('reports errors instead of throwing', async () => {
    const bad = vi.fn(async () => Response.json({ message: 'The number is unverified' }, { status: 400 }));
    expect(await createCall({ to: '+1', url: 'u', statusCallback: 's' }, creds, bad)).toEqual({ ok: false, error: 'The number is unverified', httpStatus: 400 });
    const boom = vi.fn(async () => {
      throw new Error('ECONNRESET');
    });
    expect(await createCall({ to: '+1', url: 'u', statusCallback: 's' }, creds, boom)).toEqual({ ok: false, error: 'ECONNRESET' });
    expect(await createCall({ to: '+1', url: 'u', statusCallback: 's' }, null, bad)).toMatchObject({ ok: false });
  });

  it('downloads RecordingUrl + .wav with basic auth, retrying one 404', async () => {
    const wav = new Uint8Array([82, 73, 70, 70]);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response('not yet', { status: 404 }))
      .mockResolvedValueOnce(new Response(wav, { status: 200 }));
    const out = await downloadRecording('https://api.twilio.com/2010-04-01/Accounts/AC123/Recordings/RE1', creds, fetchImpl, 0);
    expect(out).toEqual(wav);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Recordings/RE1.wav');
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toMatch(/^Basic /);
  });

  it('never sends credentials to a non-Twilio host', async () => {
    const fetchImpl = vi.fn();
    expect(await downloadRecording('https://evil.example/rec', creds, fetchImpl, 0)).toBeNull();
    expect(await downloadRecording('http://api.twilio.com/rec', creds, fetchImpl, 0)).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(isTwilioMediaUrl('https://api.twilio.com.evil.example/x')).toBe(false);
  });
});
