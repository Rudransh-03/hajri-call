/** Twilio: the outbound (or inbound) call was answered → start the dialog, speak, capture the answer (§12.3). */
import { twimlWebhook, webhookGet } from '@/telephony/http';
import { sorryTwiml } from '@/telephony/twilio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = twimlWebhook('voice', async (req, form) => (await import('@/telephony/phone')).handleVoice(req, form), sorryTwiml);
export const GET = webhookGet;
