/**
 * Twilio adapter (spec §12.3): TwiML builders, REST create-call, recording download and
 * X-Twilio-Signature validation. No Twilio SDK: plain fetch + node:crypto.
 * Credentials are read from env at call time (never at import), so the app boots with no keys.
 */
import crypto from 'node:crypto';
import type { Expect, PromptOut } from '@/contracts';

// ───────────────────────── Env ─────────────────────────

export interface TwilioCreds {
  accountSid: string;
  authToken: string;
  from: string;
}

function env(name: string): string {
  const v = process.env[name];
  return typeof v === 'string' ? v.trim() : '';
}

/** SID + token + from number, or null when any is missing. */
export function twilioCreds(): TwilioCreds | null {
  const accountSid = env('TWILIO_ACCOUNT_SID');
  const authToken = env('TWILIO_AUTH_TOKEN');
  const from = env('TWILIO_FROM_NUMBER');
  return accountSid && authToken && from ? { accountSid, authToken, from } : null;
}

/** hi-IN <Say> voice. Female by default (§6, E20); override with TWILIO_VOICE. */
export const DEFAULT_VOICE = 'Polly.Aditi';
export function twilioVoice(): string {
  return env('TWILIO_VOICE') || DEFAULT_VOICE;
}

/** PUBLIC_BASE_URL without a trailing slash (cloudflared/ngrok URL), or null. */
export function publicBaseUrl(): string | null {
  return env('PUBLIC_BASE_URL').replace(/\/+$/, '') || null;
}

/** Absolute webhook URL under /api/twilio/<path>, with query params (undefined/'' dropped). */
export function webhookUrl(base: string, path: string, query: Record<string, string | number | undefined | null> = {}): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  const s = qs.toString();
  return `${base.replace(/\/+$/, '')}/api/twilio/${path}${s ? `?${s}` : ''}`;
}

// ───────────────────────── TwiML ─────────────────────────

/** XML-escape text and attribute values; strips characters XML 1.0 forbids. */
export function xmlEscape(s: string): string {
  return String(s)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function attrs(a: Record<string, string | number | boolean | undefined>): string {
  return Object.entries(a)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => ` ${k}="${xmlEscape(String(v))}"`)
    .join('');
}

export function response(...verbs: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${verbs.join('')}</Response>`;
}

export function say(text: string, voice: string = twilioVoice()): string {
  return `<Say${attrs({ language: 'hi-IN', voice })}>${xmlEscape(text)}</Say>`;
}

/** Record one answer (§12.3 step 1). Pressing a key also ends it and posts `Digits`. */
export function record(action: string): string {
  return `<Record${attrs({ maxLength: 12, timeout: 2, playBeep: 'false', trim: 'trim-silence', action, method: 'POST' })}/>`;
}

/** Twilio's own speech recognition, used when no Wispr/Sarvam key is set (§12.3 step 5). */
export function gatherSpeech(action: string, inner = '', hints: string[] = []): string {
  const h = hintsAttr(hints);
  return `<Gather${attrs({ input: 'speech', language: 'hi-IN', speechTimeout: 'auto', action, method: 'POST', hints: h })}>${inner}</Gather>`;
}

/** Keypad fallback: one digit (days 0–7, or haan = 1 / na = 2), speech still accepted (§12.3 step 6). */
export function gatherKeypad(action: string, inner = ''): string {
  return `<Gather${attrs({ input: 'dtmf speech', numDigits: 1, timeout: 6, language: 'hi-IN', speechTimeout: 'auto', action, method: 'POST' })}>${inner}</Gather>`;
}

export function redirect(url: string): string {
  return `<Redirect${attrs({ method: 'POST' })}>${xmlEscape(url)}</Redirect>`;
}

export function hangup(): string {
  return '<Hangup/>';
}

/** Missed call: refuse it so it costs the caller nothing; he hears a busy tone and we call back. */
export function reject(): string {
  return '<Reject reason="busy"/>';
}

function hintsAttr(hints: string[]): string {
  const clean = Array.from(new Set(hints.map((h) => h.replace(/[,\s]+/g, ' ').trim()).filter(Boolean)));
  let out = '';
  for (const h of clean) {
    const next = out ? `${out},${h}` : h;
    if (next.length > 900) break; // Twilio caps hints; keep well under
    out = next;
  }
  return out;
}

/** Phone-only lines (not part of the dialog prompts). Devanagari, because hi-IN voices read it best. */
export const PHONE_LINES = {
  keypadYesNo: { text: 'Haan ke liye 1 dabaiye, na ke liye 2 dabaiye.', deva: 'हाँ के लिए 1 दबाइए, ना के लिए 2 दबाइए।' },
  keypadDays: { text: 'Button dabakar din ki ginti bataiye.', deva: 'बटन दबाकर दिन की गिनती बताइए।' },
  sayAgain: { text: 'Maaf kijiye, awaaz saaf nahi aayi. Kripya dobara boliye.', deva: 'माफ़ कीजिए, आवाज़ साफ़ नहीं आई। कृपया दोबारा बोलिए।' },
  sorry: { text: 'Maaf kijiye, abhi takleef hai. Hum baad mein call karenge.', deva: 'माफ़ कीजिए, अभी तकलीफ़ है। हम बाद में कॉल करेंगे।' },
} as const;

export type InputMode = 'record' | 'gather' | 'keypad';

/** What the line speaks: Devanagari when the dialog supplied it, else the romanised text. */
export function spoken(p: Pick<PromptOut, 'text' | 'deva'>): string {
  return (p.deva && p.deva.trim()) || p.text;
}

/**
 * Pick how the next answer is captured.
 *  - keypad: the dialog fell back to the keypad (prompt `keypad_fallback`), or a yes/no / number
 *    question was already re-asked twice (E8);
 *  - record: Wispr or Sarvam can transcribe the recording;
 *  - gather: Twilio's built-in speech recognition (no STT key).
 */
export function chooseInputMode(opts: { prompts: Pick<PromptOut, 'key'>[]; expects: Expect; retries?: number; sttAvailable: boolean }): InputMode {
  const keypadAllowed = opts.expects === 'yesno' || opts.expects === 'number';
  if (keypadAllowed && (opts.prompts.some((p) => p.key === 'keypad_fallback') || (opts.retries ?? 0) >= 2)) return 'keypad';
  return opts.sttAvailable ? 'record' : 'gather';
}

/**
 * TwiML for one dialog turn: speak the prompts, then capture the answer (or hang up when done).
 * A trailing <Redirect> to `silenceUrl` fires when Record/Gather gets nothing (E25).
 * In Gather modes the prompts are nested inside <Gather>, so speaking interrupts them (barge-in, E26).
 */
export function turnTwiml(opts: {
  prompts: Pick<PromptOut, 'key' | 'text' | 'deva'>[];
  done: boolean;
  mode: InputMode;
  expects: Expect;
  action: string;
  silenceUrl: string;
  hints?: string[];
  voice?: string;
}): string {
  const voice = opts.voice ?? twilioVoice();
  const says = opts.prompts.map((p) => say(spoken(p), voice)).join('');
  if (opts.done) return response(says, hangup());
  if (opts.mode === 'record') return response(says, record(opts.action), redirect(opts.silenceUrl));
  if (opts.mode === 'gather') return response(gatherSpeech(opts.action, says, opts.hints ?? []), redirect(opts.silenceUrl));
  // The dialog's `keypad_fallback` prompt (days or yes/no variant) already explains the keys.
  let hint = '';
  if (!opts.prompts.some((p) => p.key === 'keypad_fallback')) {
    hint = say((opts.expects === 'yesno' ? PHONE_LINES.keypadYesNo : PHONE_LINES.keypadDays).deva, voice);
  }
  return response(gatherKeypad(opts.action, says + hint), redirect(opts.silenceUrl));
}

/** Re-ask with Twilio speech recognition after Wispr/Sarvam could not transcribe a recording (§12.4). */
export function sayAgainTwiml(action: string, silenceUrl: string, hints: string[] = []): string {
  return response(gatherSpeech(action, say(PHONE_LINES.sayAgain.deva), hints), redirect(silenceUrl));
}

export function sorryTwiml(): string {
  return response(say(PHONE_LINES.sorry.deva), hangup());
}

// ───────────────────────── REST API ─────────────────────────

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function basicAuth(c: Pick<TwilioCreds, 'accountSid' | 'authToken'>): string {
  return `Basic ${Buffer.from(`${c.accountSid}:${c.authToken}`).toString('base64')}`;
}

async function withTimeout<T>(ms: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fn(ctrl.signal);
  } finally {
    clearTimeout(t);
  }
}

export type CreateCallResult = { ok: true; sid: string; status: string } | { ok: false; error: string; httpStatus?: number };

/** POST /2010-04-01/Accounts/{sid}/Calls.json. Never throws. */
export async function createCall(
  opts: { to: string; url: string; statusCallback: string; ringSeconds?: number },
  creds: TwilioCreds | null = twilioCreds(),
  fetchImpl: FetchLike = fetch,
): Promise<CreateCallResult> {
  if (!creds) return { ok: false, error: 'Twilio key not set' };
  const body = new URLSearchParams({
    To: opts.to,
    From: creds.from,
    Url: opts.url,
    Method: 'POST',
    StatusCallback: opts.statusCallback,
    StatusCallbackMethod: 'POST',
    StatusCallbackEvent: 'completed',
    Timeout: String(opts.ringSeconds ?? 30),
  });
  const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.accountSid)}/Calls.json`;
  try {
    const res = await withTimeout(10_000, (signal) =>
      fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: basicAuth(creds), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal,
      }),
    );
    const json = (await res.json().catch(() => ({}))) as { sid?: string; status?: string; message?: string; code?: number };
    if (!res.ok || !json.sid) {
      return { ok: false, error: json.message || `Twilio HTTP ${res.status}`, httpStatus: res.status };
    }
    return { ok: true, sid: json.sid, status: json.status ?? 'queued' };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Only Twilio's own HTTPS hosts get our credentials (no SSRF / key leak via a forged RecordingUrl). */
export function isTwilioMediaUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && (u.hostname === 'api.twilio.com' || u.hostname.endsWith('.twilio.com'));
  } catch {
    return false;
  }
}

/**
 * Download a <Record> recording as WAV (`RecordingUrl + '.wav'`, basic auth). Twilio WAVs are
 * 8 kHz mono. A fresh recording can 404 for a moment, so one retry. Returns null on any failure.
 */
export async function downloadRecording(
  recordingUrl: string,
  creds: Pick<TwilioCreds, 'accountSid' | 'authToken'> | null = twilioCreds(),
  fetchImpl: FetchLike = fetch,
  retryDelayMs = 500,
): Promise<Uint8Array | null> {
  if (!creds || !isTwilioMediaUrl(recordingUrl)) return null;
  const url = /\.wav$/i.test(recordingUrl) ? recordingUrl : `${recordingUrl}.wav`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await withTimeout(8_000, (signal) => fetchImpl(url, { headers: { Authorization: basicAuth(creds) }, signal }));
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
      if (res.status !== 404) return null;
    } catch {
      /* retry once */
    }
    if (attempt === 0 && retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs));
  }
  return null;
}

// ───────────────────────── Signature validation ─────────────────────────

export type FormParams = Record<string, string | string[]> | URLSearchParams | [string, string][];

function paramPairs(params: FormParams): [string, string][] {
  if (params instanceof URLSearchParams) return Array.from(params.entries());
  if (Array.isArray(params)) return params;
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) for (const x of v) out.push([k, x]);
    else out.push([k, v]);
  }
  return out;
}

/**
 * X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + concat(sorted name+value))).
 * Names are sorted case-sensitively; repeated names contribute each value, values sorted.
 */
export function computeSignature(authToken: string, url: string, params: FormParams = {}): string {
  const pairs = paramPairs(params)
    .slice()
    .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  const data = pairs.reduce((acc, [k, v]) => acc + k + v, url);
  return crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64');
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** The same URL with and without the default port (Twilio may sign either form). */
function urlVariants(url: string): string[] {
  const out = [url];
  try {
    const u = new URL(url);
    const dflt = u.protocol === 'https:' ? '443' : '80';
    if (u.port) {
      u.port = '';
      out.push(u.toString());
    } else {
      out.push(url.replace(`${u.protocol}//${u.host}`, `${u.protocol}//${u.hostname}:${dflt}`));
    }
  } catch {
    /* keep the original only */
  }
  return out;
}

export function validateSignature(authToken: string, signature: string | null | undefined, url: string, params: FormParams = {}): boolean {
  if (!authToken || !signature) return false;
  return urlVariants(url).some((u) => safeEqual(computeSignature(authToken, u, params), signature));
}
