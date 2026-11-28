import { z } from 'zod';
import { recordContractorPhone, SiteError } from '@/domain/sites';
import { jsonError, readJson, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ contractorId: z.string().min(1).max(100), phone: z.string().trim().min(10).max(20) }).strict();

/** POST /api/workers/:id/contractor-phone { contractorId, phone } → { ok, phone, trusted, namedBy }. Helper adds a number the worker gave. */
export const POST = safe('POST /api/workers/:id/contractor-phone', async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const body = Body.safeParse((await readJson(req)) ?? undefined);
  if (!body.success) return jsonError(400, 'Bad body', 'Expected { contractorId, phone }');
  try {
    const r = recordContractorPhone(id, body.data.contractorId, body.data.phone, 'helper');
    return Response.json({ ok: true, ...r });
  } catch (e) {
    if (e instanceof SiteError) return jsonError(e.code === 'bad_phone' ? 400 : 404, e.message, e.code);
    throw e;
  }
});
