/**
 * SMS for the declaration code (spec §4.8 step 4). With Twilio keys the code is sent through the
 * Twilio Messages REST API (plain fetch, no SDK). With no keys nothing is sent and nothing fails:
 * the code is still read twice on the call and shown as an on-screen SMS in the simulator.
 * Logs only the masked phone — never the message body or the keys.
 */
import { log } from '@/lib/logger';
import { maskPhone } from '@/lib/phone';
import { twilioCreds } from './twilio';

const TIMEOUT_MS = 8_000;

export interface SmsResult {
  sent: boolean;
  sid?: string;
  reason?: string;
}

/** True when SID + token + from number are all set (same rule as the provider panel). */
export function smsConfigured(): boolean {
  return twilioCreds() !== null;
}

/** Short Hindi-in-Latin-script message (GSM-7 safe, one segment for typical names). */
export function codeSmsBody(code: string, nameLatin: string | null | undefined): string {
  const name = (nameLatin ?? '').trim();
  return `Hajri Call: ${name ? `${name} ji, ` : ''}aapka 90 din praman patra code ${code} hai. Ise apne CSC / cyber cafe par dikhayein. Code 30 din chalega.`;
}

/** Never throws. */
export async function sendSms(to: string, body: string): Promise<SmsResult> {
  const creds = twilioCreds();
  if (!creds) return { sent: false, reason: 'twilio_not_configured' };
  const masked = maskPhone(to);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(creds.accountSid)}/Messages.json`;
    const auth = Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString('base64');
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: creds.from, Body: body }).toString(),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { code?: number; message?: string } | null;
      const reason = `http_${res.status}${data?.code ? `_${data.code}` : ''}`;
      log.warn('sms.failed', { to: masked, status: res.status, twilioCode: data?.code ?? null });
      return { sent: false, reason };
    }
    const data = (await res.json().catch(() => ({}))) as { sid?: string };
    log.info('sms.sent', { to: masked, sid: data.sid ?? null });
    return { sent: true, ...(data.sid ? { sid: data.sid } : {}) };
  } catch (err) {
    const reason = ctrl.signal.aborted ? 'timeout' : 'network_error';
    log.warn('sms.failed', { to: masked, reason });
    return { sent: false, reason };
  } finally {
    clearTimeout(timer);
  }
}
