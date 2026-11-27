import { z } from 'zod';
import { clockAction } from '@/domain/demo';
import { config } from '@/lib/config';
import { jsonError, readJson, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ action: z.enum(['advance_week', 'reset']) });

/** POST /api/demo/clock { action } → { now, offsetMs }. Time travel for the 90-day demo (DEMO_MODE=1 only). */
export const POST = safe('POST /api/demo/clock', async (req: Request) => {
  if (!config.demoMode) return jsonError(404, 'Not found');
  const body = Body.safeParse(await readJson(req));
  if (!body.success) return jsonError(400, 'Bad body', "Expected { action: 'advance_week' | 'reset' }");
  return Response.json(clockAction(body.data.action));
});
