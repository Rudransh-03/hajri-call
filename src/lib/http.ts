/** Small helpers for route handlers: JSON errors shaped as ApiError, safe body parsing. */
import type { ApiError } from '@/contracts';
import { log } from './logger';

export function jsonError(status: number, error: string, detail?: string): Response {
  const body: ApiError = detail ? { error, detail } : { error };
  return Response.json(body, { status });
}

/** Parse a JSON body; an empty body is {}. Returns null on malformed JSON. */
export async function readJson(req: Request): Promise<unknown | null> {
  try {
    const text = await req.text();
    return text.trim() ? JSON.parse(text) : {};
  } catch {
    return null;
  }
}

/** Wrap a handler so an unexpected throw becomes a 500 ApiError instead of an HTML error page. */
export function safe<A extends unknown[]>(name: string, fn: (...args: A) => Promise<Response> | Response) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      log.error('route.error', { route: name, error: String(e), stack: e instanceof Error ? e.stack : undefined });
      return jsonError(500, 'Internal error', String(e));
    }
  };
}

export function clientIp(req: Request): string | null {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip');
}
