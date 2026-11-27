/** Server-only helpers for access logging and absolute URLs (declaration, verify, CSC). */
import { headers } from 'next/headers';

export interface ReqInfo {
  ip: string | null;
  ua: string | null;
  origin: string | null;
}

function ipFrom(get: (k: string) => string | null): string | null {
  return get('x-forwarded-for')?.split(',')[0]?.trim() || get('x-real-ip') || null;
}

/** For server components (uses next/headers). */
export async function pageRequestInfo(): Promise<ReqInfo> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const proto = h.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'http';
  return { ip: ipFrom((k) => h.get(k)), ua: h.get('user-agent'), origin: host ? `${proto}://${host}` : null };
}

/** For route handlers. */
export function routeRequestInfo(req: Request): ReqInfo {
  const ip = ipFrom((k) => req.headers.get(k));
  let origin: string | null = null;
  try {
    origin = new URL(req.url).origin;
  } catch {
    /* ignore */
  }
  return { ip: ip ?? 'local', ua: req.headers.get('user-agent'), origin };
}

/** Declaration codes: 6 chars from an alphabet without 0/O/1/I (E35). */
export const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;
