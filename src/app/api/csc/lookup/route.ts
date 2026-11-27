import { z } from 'zod';
import { getDeclaration, logAccess, normalizeCode } from '@/domain/declaration';
import { log } from '@/lib/logger';
import { CODE_RE, routeRequestInfo } from '@/components/declaration/request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WINDOW_MS = 10 * 60 * 1000;
const MAX_TRIES = 10;
const BAD = 'code galat ya purana hai';

/**
 * In-memory rate limit (spec §14: 10 tries per IP per 10 min). Per process, reset on restart —
 * enough for one container; a multi-instance deploy would move this into SQLite.
 */
const tries = new Map<string, number[]>();

function allow(ip: string): { ok: boolean; retryAfterSec: number } {
  const t = Date.now();
  const recent = (tries.get(ip) ?? []).filter((x) => t - x < WINDOW_MS);
  if (recent.length >= MAX_TRIES) {
    tries.set(ip, recent);
    return { ok: false, retryAfterSec: Math.ceil((WINDOW_MS - (t - recent[0])) / 1000) };
  }
  recent.push(t);
  tries.set(ip, recent);
  if (tries.size > 5000) for (const [k, v] of tries) if (v.every((x) => t - x >= WINDOW_MS)) tries.delete(k);
  return { ok: true, retryAfterSec: 0 };
}

/** POST /api/csc/lookup { code } → { ok: true, code } · 404 · 429 */
export async function POST(req: Request) {
  const { ip, ua } = routeRequestInfo(req);
  const gate = allow(ip ?? 'local');
  if (!gate.ok) {
    return Response.json(
      { error: 'Bahut zyada koshish — 10 minute baad try karein / Too many tries, wait 10 minutes', detail: 'rate_limited' },
      { status: 429, headers: { 'retry-after': String(gate.retryAfterSec) } },
    );
  }
  const parsed = z.object({ code: z.string().max(32) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: BAD, detail: 'bad_body' }, { status: 400 });
  const code = normalizeCode(parsed.data.code);
  if (!CODE_RE.test(code)) return Response.json({ error: BAD, detail: 'bad_format' }, { status: 404 });
  try {
    const rec = getDeclaration(code);
    if (!rec || rec.expired) return Response.json({ error: BAD, detail: rec ? 'expired' : 'not_found' }, { status: 404 });
    logAccess(rec.code, 'csc_lookup', ip, ua);
    return Response.json({ ok: true, code: rec.code });
  } catch (e) {
    log.error('csc.lookup_error', { error: String(e) });
    return Response.json({ error: BAD, detail: 'lookup_failed' }, { status: 500 });
  }
}
