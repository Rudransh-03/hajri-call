import { repo } from '@/db/repo';
import { applyEffects } from '@/domain/effects';
import { jsonError, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** DELETE /api/workers/:id → { ok: true }. E31: wipe personal data, keep anonymised counts. */
export const DELETE = safe('DELETE /api/workers/:id', async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  if (!repo.getWorker(id)) return jsonError(404, 'Worker not found');
  const [res] = applyEffects([{ type: 'deleteWorker', workerId: id, reason: 'dashboard' }], { callId: '' });
  if (!res?.ok) return jsonError(500, 'Delete failed', res?.message);
  return Response.json({ ok: true });
});
