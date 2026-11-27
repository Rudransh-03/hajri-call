import { z } from 'zod';
import { repo } from '@/db/repo';
import { jsonError, safe } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Filter = z.enum(['all', 'eligible', 'near90', 'flagged']);

/** GET /api/workers?filter=all|eligible|near90|flagged → WorkerSummary[] (phones masked, E45). */
export const GET = safe('GET /api/workers', (req: Request) => {
  const raw = new URL(req.url).searchParams.get('filter') ?? 'all';
  const parsed = Filter.safeParse(raw);
  if (!parsed.success) return jsonError(400, 'Bad filter', 'Use all, eligible, near90 or flagged');
  return Response.json(repo.listWorkerSummaries(parsed.data), { headers: { 'cache-control': 'no-store' } });
});
