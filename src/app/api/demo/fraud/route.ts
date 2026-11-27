import { z } from 'zod';
import { simulateFraud } from '@/domain/demo';
import { config } from '@/lib/config';
import { jsonError, readJson, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z.object({ scenario: z.enum(['phone_cap', 'voice_reuse']) });

/** POST /api/demo/fraud { scenario } → { flags, message }. */
export const POST = safe('POST /api/demo/fraud', async (req: Request) => {
  if (!config.demoMode) return jsonError(404, 'Not found');
  const body = Body.safeParse(await readJson(req));
  if (!body.success) return jsonError(400, 'Bad body', "Expected { scenario: 'phone_cap' | 'voice_reuse' }");
  return Response.json(simulateFraud(body.data.scenario));
});
