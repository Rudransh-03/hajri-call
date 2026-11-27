import { z } from 'zod';
import { DeclarationError, generate } from '@/domain/declaration';
import { jsonError, readJson, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ state: z.string().trim().regex(/^[A-Za-z]{2}$/).optional() }).strict();

/** POST /api/workers/:id/declaration { state? } → { code }. 404 unknown worker, 409 not eligible / duplicate. */
export const POST = safe('POST /api/workers/:id/declaration', async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = Body.safeParse((await readJson(req)) ?? undefined);
  if (!body.success) return jsonError(400, 'Bad body', 'Expected { state?: "BR" | "OD" | … }');
  try {
    const code = generate(id, body.data.state?.toUpperCase());
    return Response.json({ code });
  } catch (e) {
    if (e instanceof DeclarationError) {
      const status = e.reason === 'not_found' || e.reason === 'deleted' ? 404 : 409;
      return jsonError(status, e.message, e.reason);
    }
    throw e;
  }
});
