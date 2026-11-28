import { z } from 'zod';
import { ReviewError, voidWeek } from '@/domain/review';
import { jsonError, readJson, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z
  .object({
    weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().trim().min(3, 'Write why the week is removed').max(500),
  })
  .strict();

/** POST /api/workers/:id/void-week { weekStart, note } → { ok, voided }. Helper review: remove a wrong week (logged). */
export const POST = safe('POST /api/workers/:id/void-week', async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = Body.safeParse((await readJson(req)) ?? undefined);
  if (!body.success) return jsonError(400, 'Bad body', body.error.issues.map((i) => i.message).join('; '));
  try {
    const voided = voidWeek(id, body.data.weekStart, body.data.note);
    return Response.json({ ok: true, voided });
  } catch (e) {
    if (e instanceof ReviewError) return jsonError(404, e.message, e.code);
    throw e;
  }
});
