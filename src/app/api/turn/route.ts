/** POST /api/turn: body { callId } & TurnRequest → TurnResponse. 404 unknown call · 409 ended · 400 bad body. */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { engine } from '@/voice/engine';
import { errorToHttp } from '@/voice/errors';
import { log } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({
  callId: z.string().min(1).max(100),
  text: z.string().max(2000).optional(),
  dtmf: z.string().regex(/^[0-9*#]{1,4}$/).optional(),
  silence: z.boolean().optional(),
  stt: z.enum(['wispr', 'sarvam', 'browser', 'twilio', 'typed', 'dtmf', 'none']).optional(),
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
  const { callId, ...turn } = parsed.data;
  try {
    return NextResponse.json(await engine.handleTurn(callId, turn));
  } catch (err) {
    const { status, body } = errorToHttp(err);
    if (status >= 500) log.error('api.turn', { callId, error: body.detail });
    return NextResponse.json(body, { status });
  }
}
