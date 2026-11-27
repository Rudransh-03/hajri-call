/**
 * POST /api/twilio/outbound  { workerId } | { phone } | { purpose: 'contractor', contractorId, siteId, weekStart? }
 * Places one real call now ("Call my phone"). 503 when Twilio or PUBLIC_BASE_URL is not set.
 */
import { z } from 'zod';
import { NO_PUBLIC_URL, jsonError, notConfigured, twilioConfigured } from '@/telephony/http';
import { publicBaseUrl } from '@/telephony/twilio';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Body = z
  .object({
    workerId: z.string().min(1).max(100).optional(),
    phone: z.string().min(5).max(20).optional(),
    purpose: z.enum(['weekly', 'onboarding', 'contractor']).optional(),
    contractorId: z.string().min(1).max(100).optional(),
    siteId: z.string().min(1).max(100).optional(),
    weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .refine((b) => b.workerId || b.phone || b.purpose === 'contractor', { message: 'Give workerId, phone, or purpose "contractor"' });

export async function POST(req: Request): Promise<Response> {
  if (!twilioConfigured()) return notConfigured();
  if (!publicBaseUrl()) return jsonError(503, NO_PUBLIC_URL);
  let body: z.infer<typeof Body>;
  try {
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) return jsonError(400, 'Bad request', parsed.error.issues.map((i) => i.message).join('; '));
    body = parsed.data;
  } catch {
    return jsonError(400, 'Body must be JSON');
  }
  try {
    const { handleOutbound } = await import('@/telephony/phone');
    const r = await handleOutbound(body);
    return r.ok ? Response.json(r.call) : jsonError(r.status, r.error);
  } catch (e) {
    return jsonError(502, 'Could not place the call', e instanceof Error ? e.message : String(e));
  }
}

export function GET(): Response {
  return twilioConfigured() ? jsonError(405, 'POST only') : notConfigured();
}
