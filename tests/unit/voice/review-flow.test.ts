/**
 * Helper review of a disputed record, end to end on the seeded DB:
 * summary "nahi" → older weeks → record_disputed flag → helper voids a week / resolves the flag →
 * 'review' call scheduled → review call tells the result (summary + code if still ≥ 90).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { ReviewError, hasPendingReviewCall, listReviewLog, resolveFlag, voidWeek } from '@/domain/review';
import { BadRequestError, engine, hangup } from '@/voice/engine';

process.env.HAJRI_LOG = 'silent';
delete process.env.GEMINI_API_KEY;

const ids: Record<string, string> = {};
beforeAll(() => {
  for (const w of repo.listWorkerSummaries()) ids[w.worker.nameLatin ?? ''] = w.worker.id;
});

const keys = (r: { prompts: { key: string }[] }) => r.prompts.map((p) => p.key);
const WEEK = ['6 din', 'Bailey Road wali site', 'haan', 'nahi', 'haan', 'chunai', 'haan'];

async function talk(callId: string, answers: string[]) {
  let r = null as Awaited<ReturnType<typeof engine.handleTurn>> | null;
  for (const t of answers) r = await engine.handleTurn(callId, { text: t, stt: 'typed' });
  return r!;
}

function openDisputeFlag(workerId: string): string | null {
  const f = getDb().prepare(`SELECT id FROM flags WHERE worker_id = ? AND type = 'record_disputed' AND resolved_at IS NULL`).get(workerId) as
    | { id: string }
    | undefined;
  return f?.id ?? null;
}

describe('review workflow', () => {
  it('summary "nahi" about older weeks raises record_disputed and gives no code', async () => {
    const ramesh = ids['Ramesh Kumar'];
    const s = await engine.startCall({ flow: 'weekly', workerId: ramesh });
    let r = await talk(s.callId, WEEK);
    expect(keys(r)).toContain('eligible_summary');
    r = await talk(s.callId, ['nahi', 'nahi']);
    expect(keys(r)).toEqual(['earlier_weeks_review', 'goodbye']);
    expect(r.applied.some((a) => a.type === 'flag' && a.ok)).toBe(true);
    expect(r.applied.some((a) => a.type === 'generateDeclaration')).toBe(false);
    expect(openDisputeFlag(ramesh)).not.toBeNull();
  });

  it('resolving the flag schedules a one-off review call (attempt 0, never a cadence row)', () => {
    const ramesh = ids['Ramesh Kumar'];
    const flagId = openDisputeFlag(ramesh)!;
    const out = resolveFlag(flagId, 'Phoned Ramesh; the old weeks are right after all');
    expect(out.reviewCallScheduled).toBe(true);
    const row = getDb().prepare(`SELECT purpose, attempt, status FROM call_schedule WHERE worker_id = ? AND purpose = 'review'`).get(ramesh) as {
      purpose: string;
      attempt: number;
      status: string;
    };
    expect(row).toEqual({ purpose: 'review', attempt: 0, status: 'pending' });
    expect(hasPendingReviewCall(ramesh)).toBe(true);
    expect(listReviewLog(ramesh).map((l) => l.action)).toContain('resolve_flag');
    expect(() => resolveFlag(flagId, 'again')).toThrow(ReviewError);
  });

  it('the review call tells the result, reads the summary and issues the code on "haan"', async () => {
    const ramesh = ids['Ramesh Kumar'];
    const s = await engine.startCall({ flow: 'review', workerId: ramesh, purpose: 'review' });
    expect(keys(s)).toEqual(['review_done', 'progress', 'eligible', 'eligible_summary', 'eligible_confirm']);
    expect(s.prompts[1].text).toContain('90');
    expect(s.expects).toBe('yesno');
    const r = await engine.handleTurn(s.callId, { text: 'haan', stt: 'typed' });
    expect(keys(r)).toContain('code_read');
    expect(r.applied.find((a) => a.type === 'generateDeclaration')?.ok).toBe(true);
    expect(r.done).toBe(true);
  });

  it('"nahi" on a review call goes back to the helper (no "this week" question)', async () => {
    const ramesh = ids['Ramesh Kumar'];
    const s = await engine.startCall({ flow: 'review', workerId: ramesh });
    const r = await engine.handleTurn(s.callId, { text: 'nahi', stt: 'typed' });
    expect(keys(r)).toEqual(['earlier_weeks_review', 'goodbye']);
    expect(openDisputeFlag(ramesh)).not.toBeNull();
  });

  it('a voided week drops the worker below 90: the review call says the progress and offers no code', async () => {
    const ramesh = ids['Ramesh Kumar'];
    const weekStart = (await engine.startCall({ flow: 'weekly', workerId: ramesh })).weekStart;
    expect(voidWeek(ramesh, weekStart, 'Worker says he was at home this week')).toBe(1);
    expect(repo.getProgress(ramesh).countedDays).toBe(84);
    const s = await engine.startCall({ flow: 'review', workerId: ramesh });
    expect(keys(s)).toEqual(['review_done', 'progress', 'goodbye']);
    expect(s.prompts[1].text).toContain('84');
    expect(s.done).toBe(true);
    expect(listReviewLog(ramesh).some((l) => l.action === 'void_week' && l.weekStart === weekStart)).toBe(true);
  });

  it('silence twice on a review call reschedules the review call (not a weekly retry)', async () => {
    const irfan = ids['Mohammad Irfan']; // eligible, so the call waits at the summary question
    const s = await engine.startCall({ flow: 'review', workerId: irfan });
    expect(s.done).toBe(false);
    await engine.handleTurn(s.callId, { silence: true });
    const r = await engine.handleTurn(s.callId, { silence: true });
    expect(r.done).toBe(true);
    expect(r.applied.find((a) => a.type === 'scheduleCall')?.ok).toBe(true);
    const row = getDb().prepare(`SELECT purpose, attempt FROM call_schedule WHERE worker_id = ? ORDER BY rowid DESC LIMIT 1`).get(irfan);
    expect(row).toEqual({ purpose: 'review', attempt: 0 });
  });

  it('rejects bad input clearly', async () => {
    expect(() => voidWeek('nobody', '2026-11-23', 'x reason')).toThrow(/No worker/);
    expect(() => voidWeek(ids['Ali Hussain'], '2001-01-01', 'x reason')).toThrow(/No saved entries/);
    expect(() => resolveFlag('nope', 'x reason')).toThrow(/No flag/);
    await expect(engine.startCall({ flow: 'review' })).rejects.toBeInstanceOf(BadRequestError);
  });
});

describe('review API routes', () => {
  it('validate the body and map errors to 400 / 404 / 409', async () => {
    const voidRoute = await import('@/app/api/workers/[id]/void-week/route');
    const resolveRoute = await import('@/app/api/flags/[id]/resolve/route');
    const post = (body: unknown) => new Request('http://x/api', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const p = (id: string) => ({ params: Promise.resolve({ id }) });

    expect((await voidRoute.POST(post({ weekStart: 'bad' }), p(ids['Ali Hussain']))).status).toBe(400);
    expect((await voidRoute.POST(post({ weekStart: '2001-01-01', note: 'wrong week' }), p('nobody'))).status).toBe(404);
    expect((await resolveRoute.POST(post({}), p('x'))).status).toBe(400);
    expect((await resolveRoute.POST(post({ note: 'checked it' }), p('nope'))).status).toBe(404);
  });

  it('call/start accepts flow review and needs a worker', async () => {
    const start = await import('@/app/api/call/start/route');
    const res = await start.POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ flow: 'review' }) }));
    expect(res.status).toBe(400);
    const ok = await start.POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ flow: 'review', workerId: ids['Sunita Devi'] }) }));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { callId: string; prompts: { key: string }[] };
    expect(body.prompts[0].key).toBe('review_done');
    await hangup(body.callId).catch(() => undefined);
  });
});
