/** POST /api/call/start: body StartCallInput → TurnResponse (agent B). */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { engine } from '@/voice/engine';
import { errorToHttp } from '@/voice/errors';
import { log } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({
  flow: z.enum(['weekly', 'onboarding', 'merge', 'contractor', 'review']),
  workerId: z.string().min(1).max(100).optional(),
  phone: z.string().min(3).max(32).optional(),
  channel: z.enum(['browser', 'phone']).optional(),
  direction: z.enum(['outbound', 'inbound', 'simulated']).optional(),
  purpose: z.enum(['onboarding', 'weekly', 'retry', 'monthly', 'merge', 'contractor', 'coworker_vouch', 'review']).optional(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  contractorId: z.string().min(1).max(100).optional(),
  siteId: z.string().min(1).max(100).optional(),
});

export async function POST(req: Request) {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: 'bad_json', detail: 'Body must be JSON' }, { status: 400 });
  }
  const parsed = Body.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: 'bad_request', detail: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }, { status: 400 });
  try {
    return NextResponse.json(await engine.startCall(parsed.data));
  } catch (err) {
    const { status, body } = errorToHttp(err);
    if (status >= 500) log.error('api.call_start', { error: body.detail });
    return NextResponse.json(body, { status });
  }
}
