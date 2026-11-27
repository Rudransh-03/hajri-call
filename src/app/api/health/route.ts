import type { HealthResponse } from '@/contracts';
import { getDb } from '@/db';
import { now } from '@/lib/clock';
import { APP_VERSION, config } from '@/lib/config';
import { log } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Docker healthcheck + provider panel data. ok:true with zero keys (spec §1 rule 2). */
export async function GET(): Promise<Response> {
  let db: HealthResponse['db'] = 'ok';
  try {
    getDb().prepare('SELECT 1').get();
  } catch (e) {
    db = 'error';
    log.error('health.db_error', { error: String(e) });
  }
  let providers: HealthResponse['providers'] = [];
  try {
    providers = await config.providerStatus();
  } catch (e) {
    log.warn('health.providers_error', { error: String(e) });
  }
  const body: HealthResponse = {
    ok: db === 'ok',
    db,
    version: APP_VERSION,
    demoMode: config.demoMode,
    now: now().toISOString(),
    providers,
  };
  return Response.json(body, { status: body.ok ? 200 : 503, headers: { 'cache-control': 'no-store' } });
}
