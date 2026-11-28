import { z } from 'zod';
import { mergeSites, SiteError } from '@/domain/sites';
import { jsonError, readJson, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z
  .object({
    fromSiteId: z.string().min(1).max(100),
    intoSiteId: z.string().min(1).max(100),
    note: z.string().trim().min(3, 'Write why these are the same place').max(500),
  })
  .strict();

/** POST /api/sites/merge { fromSiteId, intoSiteId, note } → { ok, movedEntries, weeks }. Helper: two records, one place. */
export const POST = safe('POST /api/sites/merge', async (req: Request) => {
  const body = Body.safeParse((await readJson(req)) ?? undefined);
  if (!body.success) return jsonError(400, 'Bad body', body.error.issues.map((i) => i.message).join('; '));
  try {
    return Response.json({ ok: true, ...mergeSites(body.data.fromSiteId, body.data.intoSiteId, body.data.note) });
  } catch (e) {
    if (e instanceof SiteError) return jsonError(e.code === 'not_found' ? 404 : 400, e.message, e.code);
    throw e;
  }
});
