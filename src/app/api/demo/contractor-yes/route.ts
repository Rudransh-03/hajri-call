import { z } from 'zod';
import { simulateContractorYes } from '@/domain/demo';
import { config } from '@/lib/config';
import { jsonError, readJson, safe } from '@/lib/http';
import { repo } from '@/db/repo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ workerId: z.string().min(1) });

/** POST /api/demo/contractor-yes { workerId } → { upgraded } (a trusted contractor says "haan"). */
export const POST = safe('POST /api/demo/contractor-yes', async (req: Request) => {
  if (!config.demoMode) return jsonError(404, 'Not found');
  const body = Body.safeParse(await readJson(req));
  if (!body.success) return jsonError(400, 'Bad body', 'Expected { workerId }');
  if (!repo.getWorker(body.data.workerId)) return jsonError(404, 'Worker not found');
  return Response.json(simulateContractorYes(body.data.workerId));
});
