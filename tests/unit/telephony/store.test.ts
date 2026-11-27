import { mkContractor, mkEntry, mkSite, mkWorker, nextPhone, wk } from '../domain/helpers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/db';
import { repo } from '@/db/repo';
import { contractorCallDue, enqueueContractorCalls } from '@/telephony/contractor';
import { MIN_GAP_MS } from '@/telephony/scheduler';
import {
  ensureScheduled,
  getRow,
  onCallStatus,
  onMissedCall,
  onVoiceAnswered,
  placeNow,
  runDue,
  type ScheduleRow,
} from '@/telephony/store';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const ENV_KEYS = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'PUBLIC_BASE_URL'];

function setTwilioEnv(): void {
  process.env.TWILIO_ACCOUNT_SID = 'AC_test';
  process.env.TWILIO_AUTH_TOKEN = 'token';
  process.env.TWILIO_FROM_NUMBER = '+15005550006';
  process.env.PUBLIC_BASE_URL = 'https://hajri.example';
}

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
});

function rows(workerId: string): ScheduleRow[] {
  return getDb().prepare('SELECT * FROM call_schedule WHERE worker_id = ? ORDER BY due_at ASC, attempt ASC').all(workerId) as ScheduleRow[];
}
function openRow(workerId: string): ScheduleRow {
  const r = getDb()
    .prepare(`SELECT * FROM call_schedule WHERE worker_id = ? AND attempt >= 1 AND status IN ('pending','placing','placed','answered')`)
    .all(workerId) as ScheduleRow[];
  expect(r).toHaveLength(1);
  return r[0];
}
function mode(workerId: string): string {
  return (getDb().prepare('SELECT call_mode FROM workers WHERE id = ?').get(workerId) as { call_mode: string }).call_mode;
}
/** A worker who already used the phone path (so the scheduler may call them). */
function phoneWorker(): { id: string; phone: string } {
  const phone = nextPhone();
  const id = mkWorker({ phone });
  const c = repo.createCall({ workerId: id, phone, direction: 'inbound', purpose: 'onboarding' });
  getDb().prepare('UPDATE calls SET started_at = ? WHERE id = ?').run(new Date(Date.now() - 60 * DAY).toISOString(), c);
  return { id, phone };
}
/** Both attempts of the open cycle go unanswered; returns the time after the cycle. */
function missCycle(workerId: string): void {
  for (let i = 0; i < 2; i++) {
    const r = openRow(workerId);
    const at = new Date(Date.parse(r.due_at) + MIN);
    expect(onCallStatus({ scheduleId: r.id, weekStart: null, status: 'no-answer' }, at).handled).toBe(true);
  }
}

describe('missed call (§4.1, E43)', () => {
  it('debounces to one callback per number per 10 minutes', () => {
    const phone = nextPhone();
    const t0 = new Date();
    const first = onMissedCall(phone, t0);
    expect(first).toMatchObject({ scheduled: true, workerId: null });
    expect(onMissedCall(phone, new Date(t0.getTime() + 30_000))).toEqual({ scheduled: false, reason: 'debounced' });
    if (!first.scheduled) throw new Error('unreachable');
    // The callback row shares its id with the inbound call row, which holds the number.
    const row = getRow(first.scheduleId) as ScheduleRow;
    expect(row).toMatchObject({ worker_id: null, attempt: 0, purpose: 'onboarding', status: 'pending' });
    expect(Date.parse(row.due_at) - t0.getTime()).toBe(30_000);
    getDb().prepare('UPDATE calls SET started_at = ? WHERE id = ?').run(new Date(t0.getTime() - 11 * MIN).toISOString(), first.scheduleId);
    expect(onMissedCall(phone, t0)).toMatchObject({ scheduled: true });
  });

  it('respects do-not-call and ignores numbers it cannot parse', () => {
    const phone = nextPhone();
    getDb().prepare('INSERT INTO do_not_call(phone, created_at) VALUES (?, ?)').run(phone, new Date().toISOString());
    expect(onMissedCall(phone, new Date())).toEqual({ scheduled: false, reason: 'do_not_call' });
    expect(onMissedCall('anonymous', new Date())).toEqual({ scheduled: false, reason: 'bad_number' });
  });

  it('a known worker in monthly mode goes back to weekly; the far-off monthly call is cancelled', () => {
    const { id, phone } = phoneWorker();
    getDb().prepare(`UPDATE workers SET call_mode = 'monthly' WHERE id = ?`).run(id);
    getDb()
      .prepare(`INSERT INTO call_schedule(id, worker_id, due_at, purpose, attempt, status) VALUES ('m1', ?, ?, 'monthly', 1, 'pending')`)
      .run(id, new Date(Date.now() + 20 * DAY).toISOString());
    const r = onMissedCall(phone, new Date());
    expect(r).toMatchObject({ scheduled: true, workerId: id });
    expect(mode(id)).toBe('weekly');
    expect(getRow('m1')?.status).toBe('cancelled');
    expect(ensureScheduled(new Date())).toBeGreaterThanOrEqual(1);
    expect(openRow(id).purpose).toBe('weekly');
  });
});

describe('cadence: retry, monthly, stop (§4.3)', () => {
  it('only workers who used the phone path get scheduled (never seed data)', () => {
    const browserOnly = mkWorker();
    const { id } = phoneWorker();
    ensureScheduled(new Date());
    expect(rows(browserOnly)).toHaveLength(0);
    const r = openRow(id);
    expect(r).toMatchObject({ purpose: 'weekly', attempt: 1, status: 'pending' });
    expect(Date.parse(r.due_at)).toBeGreaterThan(Date.now() + MIN_GAP_MS - MIN);
  });

  it('no answer → retry next day at the same time → empty week → next weekly call', () => {
    const { id } = phoneWorker();
    ensureScheduled(new Date());
    const first = openRow(id);
    onCallStatus({ scheduleId: first.id, weekStart: null, status: 'busy' }, new Date(Date.parse(first.due_at) + MIN));
    expect(getRow(first.id)?.status).toBe('no_answer');
    const retry = openRow(id);
    expect(retry).toMatchObject({ purpose: 'retry', attempt: 2 });
    expect(Date.parse(retry.due_at) - Date.parse(first.due_at)).toBe(DAY);
    onCallStatus({ scheduleId: retry.id, weekStart: null, status: 'no-answer' }, new Date(Date.parse(retry.due_at) + MIN));
    expect(getRow(retry.id)?.status).toBe('empty');
    const next = openRow(id);
    expect(next).toMatchObject({ purpose: 'weekly', attempt: 1 });
    expect(Date.parse(next.due_at) - Date.parse(first.due_at)).toBe(7 * DAY);
    expect(mode(id)).toBe('weekly');
  });

  it('3 empty weeks → monthly; 3 missed monthly calls → stopped; a missed call → weekly again', () => {
    const { id, phone } = phoneWorker();
    ensureScheduled(new Date());
    missCycle(id);
    missCycle(id);
    expect(mode(id)).toBe('weekly');
    const thirdStart = Date.parse(openRow(id).due_at);
    missCycle(id);
    expect(mode(id)).toBe('monthly');
    const monthly = openRow(id);
    expect(monthly.purpose).toBe('monthly');
    expect(Date.parse(monthly.due_at) - thirdStart).toBe(28 * DAY);
    missCycle(id);
    missCycle(id);
    expect(mode(id)).toBe('monthly');
    missCycle(id);
    expect(mode(id)).toBe('stopped');
    expect(rows(id).filter((r) => r.status === 'pending')).toHaveLength(0);
    expect(repo.getWorker(id)?.status).toBe('active'); // record kept
    const later = new Date(Date.now() + 200 * DAY);
    expect(onMissedCall(phone, later)).toMatchObject({ scheduled: true });
    expect(mode(id)).toBe('weekly');
  });

  it('an answered call that saved the week closes the cycle; a dropped one retries (E3)', () => {
    const { id, phone } = phoneWorker();
    ensureScheduled(new Date());
    const r1 = openRow(id);
    // The call is placed once due: make it due a few minutes ago, then the engine call starts.
    getDb().prepare('UPDATE call_schedule SET due_at = ? WHERE id = ?').run(new Date(Date.now() - 3 * MIN).toISOString(), r1.id);
    onVoiceAnswered(r1.id);
    const engineCall = repo.createCall({ workerId: id, phone, direction: 'outbound', purpose: 'weekly' });
    const dropped = onCallStatus({ scheduleId: r1.id, weekStart: wk(0), status: 'completed' }, new Date());
    expect(dropped).toEqual({ handled: true, danglingCallId: engineCall });
    expect(openRow(id)).toMatchObject({ attempt: 2 });
    // Twilio retries the same callback: idempotent.
    expect(onCallStatus({ scheduleId: r1.id, weekStart: wk(0), status: 'completed' }, new Date()).handled).toBe(false);

    const r2 = openRow(id);
    onVoiceAnswered(r2.id);
    mkEntry(id, mkSite(), wk(0), 5);
    onCallStatus({ scheduleId: r2.id, weekStart: wk(0), status: 'completed' }, new Date(Date.parse(r2.due_at) + 5 * MIN));
    expect(getRow(r2.id)?.status).toBe('done');
    expect(openRow(id)).toMatchObject({ purpose: 'weekly', attempt: 1 });
  });

  it('does not stack a retry on top of one the dialog already scheduled', () => {
    const { id } = phoneWorker();
    ensureScheduled(new Date());
    const r1 = openRow(id);
    onVoiceAnswered(r1.id);
    // e.g. "someone else answered, call at 8" → the dialog's scheduleCall effect
    getDb()
      .prepare(`INSERT INTO call_schedule(id, worker_id, due_at, purpose, attempt, status) VALUES ('dlg', ?, ?, 'retry', 2, 'pending')`)
      .run(id, new Date(Date.parse(r1.due_at) + 60 * MIN).toISOString());
    onCallStatus({ scheduleId: r1.id, weekStart: wk(0), status: 'completed' }, new Date(Date.parse(r1.due_at) + 5 * MIN));
    expect(openRow(id).id).toBe('dlg');
  });
});

describe('runDue / placing calls', () => {
  it('lists due calls without placing when Twilio is not configured; skips unsafe rows', async () => {
    const browserOnly = mkWorker();
    getDb()
      .prepare(`INSERT INTO call_schedule(id, worker_id, due_at, purpose, attempt, status) VALUES ('seed1', ?, ?, 'weekly', 1, 'pending')`)
      .run(browserOnly, new Date(Date.now() - MIN).toISOString());
    const phone = nextPhone();
    const cb = onMissedCall(phone, new Date(Date.now() - MIN));
    const due = await runDue(new Date());
    expect(due.find((d) => d.scheduleId === 'seed1')).toMatchObject({ placed: false, skipped: 'no_phone_history' });
    if (!cb.scheduled) throw new Error('unreachable');
    expect(due.find((d) => d.scheduleId === cb.scheduleId)).toMatchObject({ placed: false, kind: 'callback' });
    expect(getRow(cb.scheduleId)?.status).toBe('pending'); // still waiting for Twilio keys
  });

  it('places due calls through Twilio with the voice and status webhooks', async () => {
    setTwilioEnv();
    const phone = nextPhone();
    const cb = onMissedCall(phone, new Date(Date.now() - MIN));
    if (!cb.scheduled) throw new Error('unreachable');
    const fetchImpl = vi.fn(async () => Response.json({ sid: 'CA_ok', status: 'queued' }, { status: 201 }));
    const due = await runDue(new Date(), { fetchImpl });
    const mine = due.find((d) => d.scheduleId === cb.scheduleId);
    expect(mine).toMatchObject({ placed: true, sid: 'CA_ok' });
    expect(getRow(cb.scheduleId)?.status).toBe('placed');
    const call = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).find(([, init]) => new URLSearchParams(String(init.body)).get('To') === phone);
    const body = new URLSearchParams(String(call?.[1].body));
    expect(body.get('Url')).toBe(`https://hajri.example/api/twilio/voice?scheduleId=${cb.scheduleId}&flow=onboarding&purpose=onboarding`);
    expect(body.get('StatusCallback')).toBe(`https://hajri.example/api/twilio/status?scheduleId=${cb.scheduleId}`);
  });

  it('a failed REST call counts as no answer (retry next day)', async () => {
    setTwilioEnv();
    const { id } = phoneWorker();
    const due = new Date(Date.now() - MIN);
    getDb()
      .prepare(`INSERT INTO call_schedule(id, worker_id, due_at, purpose, attempt, status) VALUES ('w-fail', ?, ?, 'weekly', 1, 'pending')`)
      .run(id, due.toISOString());
    const fetchImpl = vi.fn(async () => Response.json({ message: 'unverified number' }, { status: 400 }));
    const out = await runDue(new Date(), { fetchImpl });
    expect(out.find((d) => d.scheduleId === 'w-fail')).toMatchObject({ placed: false, error: 'unverified number' });
    expect(getRow('w-fail')?.status).toBe('no_answer');
    expect(openRow(id)).toMatchObject({ attempt: 2 });
  });

  it('placeNow: calls a worker now, then debounces; 404 for unknown workers', async () => {
    setTwilioEnv();
    const { id } = phoneWorker();
    const fetchImpl = vi.fn(async () => Response.json({ sid: 'CA_now', status: 'queued' }, { status: 201 }));
    const r = await placeNow({ workerId: id }, new Date(), fetchImpl);
    expect(r).toMatchObject({ ok: true, call: { placed: true, kind: 'callback', workerId: id } });
    expect(await placeNow({ workerId: id }, new Date(), fetchImpl)).toMatchObject({ ok: false, status: 429 });
    expect(await placeNow({ workerId: 'nobody' }, new Date(), fetchImpl)).toMatchObject({ ok: false, status: 404 });
    expect(await placeNow({ phone: 'xyz' }, new Date(), fetchImpl)).toMatchObject({ ok: false, status: 400 });
  });
});

describe('contractor calls (§4.7) from the tick', () => {
  function setup(o: { trusted?: boolean; phone?: string } = {}): { contractor: string; site: string; workers: string[]; phone: string } {
    const phone = o.phone ?? nextPhone().replace('+9198', '+9177');
    const contractor = mkContractor('Sharma', phone);
    getDb().prepare('UPDATE contractors SET phone_trusted = ?, phone_named_by = 3 WHERE id = ?').run(o.trusted === false ? 0 : 1, contractor);
    const site = mkSite('Bailey Road');
    const workers = [mkWorker({ name: 'Suresh' }), mkWorker({ name: 'Ali' }), mkWorker({ name: 'Ramesh' })];
    for (const w of workers) mkEntry(w, site, wk(1), 5, 'chunai', { contractorId: contractor });
    getDb().prepare('UPDATE workers SET contractor_call_consent = 0 WHERE id = ?').run(workers[2]); // Ramesh said no
    return { contractor, site, workers, phone };
  }
  const tuesday = () => new Date(contractorCallDue(wk(1)).getTime() + MIN);

  it('enqueues one call per trusted contractor per week, consenting workers only', () => {
    const { contractor, site, workers } = setup();
    const plans = enqueueContractorCalls(tuesday()).filter((p) => p.contractorId === contractor);
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ siteId: site, weekStart: wk(1), batches: 1 });
    expect(plans[0].workers.map((w) => w.id).sort()).toEqual([workers[0], workers[1]].sort());
    expect(enqueueContractorCalls(tuesday()).filter((p) => p.contractorId === contractor)).toHaveLength(0);
    expect(getRow(`ctr:${contractor}:${wk(1)}:${site}`)).toMatchObject({ purpose: 'contractor', worker_id: null, status: 'pending' });
  });

  it('never calls an untrusted (F8) or do-not-call (E32) contractor, nor before Tuesday 11:00', () => {
    const untrusted = setup({ trusted: false });
    const dnc = setup();
    getDb().prepare('INSERT INTO do_not_call(phone, created_at) VALUES (?, ?)').run(dnc.phone, new Date().toISOString());
    const ids = enqueueContractorCalls(tuesday()).map((p) => p.contractorId);
    expect(ids).not.toContain(untrusted.contractor);
    expect(ids).not.toContain(dnc.contractor);
    const fresh = setup();
    expect(enqueueContractorCalls(new Date(contractorCallDue(wk(1)).getTime() - MIN)).map((p) => p.contractorId)).not.toContain(fresh.contractor);
  });

  it('runDue places the contractor call with the contractor flow', async () => {
    setTwilioEnv();
    const { contractor, site, phone } = setup();
    const fetchImpl = vi.fn(async () => Response.json({ sid: 'CA_ctr', status: 'queued' }, { status: 201 }));
    const out = await runDue(tuesday(), { fetchImpl });
    const mine = out.find((d) => d.scheduleId === `ctr:${contractor}:${wk(1)}:${site}`);
    expect(mine).toMatchObject({ placed: true, kind: 'contractor', purpose: 'contractor' });
    const call = (fetchImpl.mock.calls as unknown as [string, RequestInit][]).find(([, init]) => new URLSearchParams(String(init.body)).get('To') === phone);
    const voiceUrl = new URL(new URLSearchParams(String(call?.[1].body)).get('Url') as string);
    expect(Object.fromEntries(voiceUrl.searchParams)).toMatchObject({ flow: 'contractor', contractorId: contractor, siteId: site, weekStart: wk(1) });
    // No answer from a contractor: nothing changes, no retry.
    onCallStatus({ scheduleId: mine?.scheduleId ?? '', weekStart: wk(1), status: 'no-answer' }, tuesday());
    expect(getRow(mine?.scheduleId ?? '')?.status).toBe('no_answer');
    expect(getDb().prepare(`SELECT COUNT(*) AS n FROM call_schedule WHERE purpose = 'contractor' AND status = 'pending' AND id LIKE ?`).get(`ctr:${contractor}:%`)).toEqual({ n: 0 });
  });
});
