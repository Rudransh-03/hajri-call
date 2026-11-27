import { z } from 'zod';
import { getDeclaration, logAccess } from '@/domain/declaration';
import { routeRequestInfo } from '@/components/declaration/request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ action: z.literal('print') });

/** POST /api/declaration/:code/log { action: 'print' } → { ok: true } (views/verifies are logged by the pages). */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: 'Bad body', detail: "expected { action: 'print' }" }, { status: 400 });
  try {
    if (!getDeclaration(code)) return Response.json({ error: 'code galat ya purana hai' }, { status: 404 });
    const { ip, ua } = routeRequestInfo(req);
    logAccess(code, 'print', ip, ua);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json({ error: 'Could not log', detail: String(e) }, { status: 500 });
  }
}
