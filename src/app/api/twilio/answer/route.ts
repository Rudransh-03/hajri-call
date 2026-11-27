/** Twilio: one answer (Record → Wispr/Sarvam, Gather speech, or keypad) → engine turn → next TwiML (§12.3). */
import { twimlWebhook, webhookGet } from '@/telephony/http';
import { sorryTwiml } from '@/telephony/twilio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = twimlWebhook('answer', async (req, form) => (await import('@/telephony/phone')).handleAnswer(req, form), sorryTwiml);
export const GET = webhookGet;
