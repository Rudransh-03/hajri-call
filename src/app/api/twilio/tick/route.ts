/**
 * POST /api/twilio/tick → dispatch due call_schedule rows (weekly/monthly cycles, retries,
 * missed-call callbacks, contractor calls). Drive it from cron or a curl loop (docs/decisions/D.md);
 * the server also ticks itself every 20 s once any Twilio webhook has run.
 */
import { jsonError, notConfigured, twilioConfigured } from '@/telephony/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(): Promise<Response> {
  if (!twilioConfigured()) return notConfigured();
  try {
    const { handleTick } = await import('@/telephony/phone');
    const due = await handleTick();
    return Response.json({ due: due.length, placed: due.filter((d) => d.placed).length, calls: due });
  } catch (e) {
    return jsonError(502, 'Tick failed', e instanceof Error ? e.message : String(e));
  }
}

export function GET(): Response {
  return twilioConfigured() ? jsonError(405, 'POST only') : notConfigured();
}
