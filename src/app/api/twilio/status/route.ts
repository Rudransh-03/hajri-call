/** Twilio status callback: final call status → retry next day / monthly mode / stop (§4.3, E1–E3). */
import { twimlWebhook, webhookGet } from '@/telephony/http';
import { response } from '@/telephony/twilio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = twimlWebhook(
  'status',
  async (req, form) => {
    await (await import('@/telephony/phone')).handleStatus(req, form);
    return response();
  },
  () => response(),
);
export const GET = webhookGet;
