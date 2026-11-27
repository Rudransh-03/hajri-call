import { z } from 'zod';
import { simulateCoworkers } from '@/domain/demo';
import { config } from '@/lib/config';
import { jsonError, readJson, safe } from '@/lib/http';
import { repo } from '@/db/repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ workerId: z.string().min(1) });

/** POST /api/demo/coworkers { workerId } → { created } (co-worker entries at this worker's current site-week). */
export const POST = safe('POST /api/demo/coworkers', async (req: Request) => {
  if (!config.demoMode) return jsonError(404, 'Not found');
  const body = Body.safeParse(await readJson(req));
  if (!body.success) return jsonError(400, 'Bad body', 'Expected { workerId }');
  if (!repo.getWorker(body.data.workerId)) return jsonError(404, 'Worker not found');
  return Response.json(simulateCoworkers(body.data.workerId));
});
