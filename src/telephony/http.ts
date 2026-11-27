/**
 * Shared helpers for the /api/twilio/* route handlers. Imports nothing that touches the DB,
 * so a route can answer 503 "key not set" without opening SQLite or loading the voice engine.
 */
import { config } from '@/lib/config';
import { publicBaseUrl, twilioCreds, validateSignature } from './twilio';

export const NOT_CONFIGURED = 'Twilio key not set — use the browser simulator at /call';
export const NO_PUBLIC_URL = 'PUBLIC_BASE_URL not set — Twilio needs a public webhook URL (e.g. cloudflared)';

/** Twilio is usable only with SID + token + from number (same rule as the provider panel). */
export function twilioConfigured(): boolean {
  return config.keys.twilio && twilioCreds() !== null;
}

export function jsonError(status: number, error: string, detail?: string): Response {
  return Response.json(detail ? { error, detail } : { error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function notConfigured(): Response {
  return jsonError(503, NOT_CONFIGURED);
}

export function twiml(xml: string, status = 200): Response {
  return new Response(xml, { status, headers: { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** Twilio posts application/x-www-form-urlencoded. Returns ordered pairs (for the signature) and a map. */
export async function readForm(req: Request): Promise<{ pairs: [string, string][]; get: (k: string) => string }> {
  let pairs: [string, string][] = [];
  try {
    const text = await req.text();
    pairs = Array.from(new URLSearchParams(text).entries());
  } catch {
    pairs = [];
  }
  const map = new Map<string, string>();
  for (const [k, v] of pairs) map.set(k, v);
  return { pairs, get: (k) => map.get(k) ?? '' };
}

/**
 * The URL Twilio actually requested. Behind cloudflared the request reaches us as
 * http://localhost:3000/…, so the signed URL is PUBLIC_BASE_URL + path + query.
 */
export function signedUrl(req: Request): string {
  const u = new URL(req.url);
  const base = publicBaseUrl();
  if (base) return `${base}${u.pathname}${u.search}`;
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const host = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() || req.headers.get('host');
  if (proto && host) return `${proto}://${host}${u.pathname}${u.search}`;
  return u.toString();
}

/** Enforced whenever the auth token is set. */
export function verifySignature(req: Request, pairs: [string, string][]): boolean {
  const token = twilioCreds()?.authToken ?? (process.env.TWILIO_AUTH_TOKEN ?? '').trim();
  if (!token) return true;
  return validateSignature(token, req.headers.get('x-twilio-signature'), signedUrl(req), pairs);
}

export function forbidden(): Response {
  return jsonError(403, 'Invalid Twilio signature');
}

/** Wispr or Sarvam can transcribe recordings → use <Record>; else Twilio <Gather input="speech">. */
export function sttKeysPresent(): boolean {
  return config.keys.wispr || config.keys.sarvam;
}

export type WebhookForm = Awaited<ReturnType<typeof readForm>>;

/**
 * A Twilio webhook route: 503 JSON when unconfigured, 403 on a bad signature, TwiML otherwise.
 * `run` loads the heavy module lazily. Any error → `fallback()` TwiML (never a 500 to Twilio).
 */
export function twimlWebhook(
  name: string,
  run: (req: Request, form: WebhookForm) => Promise<string>,
  fallback: () => string,
): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    if (!twilioConfigured()) return notConfigured();
    const form = await readForm(req);
    if (!verifySignature(req, form.pairs)) return forbidden();
    try {
      return twiml(await run(req, form));
    } catch (e) {
      const { log } = await import('@/lib/logger');
      log.error(`twilio.${name}_failed`, { error: e instanceof Error ? e.message : String(e) });
      return twiml(fallback());
    }
  };
}

/** GET on a webhook URL (e.g. opened in a browser): 503 when unconfigured, else 405. */
export function webhookGet(): Response {
  return twilioConfigured() ? jsonError(405, 'POST only (Twilio webhook)') : notConfigured();
}
