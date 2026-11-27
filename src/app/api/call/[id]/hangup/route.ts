/** POST /api/call/:id/hangup → { ok: true, outcome } (agent B). E3: nothing is saved without a prior "haan". */
import { NextResponse } from 'next/server';
import { hangup } from '@/voice/engine';
import { errorToHttp } from '@/voice/errors';
import { log } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id || id.length > 100) return NextResponse.json({ error: 'bad_request', detail: 'call id required' }, { status: 400 });
  try {
    return NextResponse.json(await hangup(id));
  } catch (err) {
    const { status, body } = errorToHttp(err);
    if (status >= 500) log.error('api.hangup', { callId: id, error: body.detail });
    return NextResponse.json(body, { status });
  }
}
