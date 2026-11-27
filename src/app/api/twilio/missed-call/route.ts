/**
 * Twilio number's voice webhook: an inbound call is a missed call. <Reject/> it (free for the
 * worker), debounce (E43), and schedule a callback in ~30 s (§4.1, §4.3).
 */
import { twimlWebhook, webhookGet } from '@/telephony/http';
import { reject, response } from '@/telephony/twilio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = twimlWebhook(
  'missed_call',
  async (_req, form) => (await import('@/telephony/phone')).handleMissedCall(form),
  () => response(reject()),
);
export const GET = webhookGet;
