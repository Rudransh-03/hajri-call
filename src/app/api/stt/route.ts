/**
 * POST /api/stt: { audio: base64 WAV (16 kHz mono 16-bit), hints?: string[] } → SttResult.
 * Wispr → Sarvam → { provider: 'none' }. Keys stay server-side. Audio > 20 s → 413 (E42).
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { stt } from '@/voice/stt';
import { errorToHttp } from '@/voice/errors';
import { log } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({
  audio: z.string().min(16).max(12_000_000),
  hints: z.array(z.string().max(120)).max(200).optional(),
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
  const b64 = parsed.data.audio.replace(/^data:[^,]*,/, '');
  const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
  try {
    return NextResponse.json(await stt.transcribe(bytes, { hints: parsed.data.hints }));
  } catch (err) {
    const { status, body } = errorToHttp(err);
    if (status >= 500) log.error('api.stt', { error: body.detail });
    return NextResponse.json(body, { status });
  }
}
