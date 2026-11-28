import { z } from 'zod';
import { resolveFlag, ReviewError } from '@/domain/review';
import { jsonError, readJson, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ note: z.string().trim().min(3, 'Write what was checked').max(500) }).strict();

/** POST /api/flags/:id/resolve { note } → { ok, reviewCallScheduled }. record_disputed → a 'review' call is scheduled. */
export const POST = safe('POST /api/flags/:id/resolve', async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = Body.safeParse((await readJson(req)) ?? undefined);
  if (!body.success) return jsonError(400, 'Bad body', body.error.issues.map((i) => i.message).join('; '));
  try {
    const r = resolveFlag(id, body.data.note);
    return Response.json({ ok: true, reviewCallScheduled: r.reviewCallScheduled, workerId: r.workerId });
  } catch (e) {
    if (e instanceof ReviewError) return jsonError(e.code === 'already_resolved' ? 409 : 404, e.message, e.code);
    throw e;
  }
});
