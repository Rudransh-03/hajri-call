/**
 * Integration: a full TYPED weekly call through the call engine on the seeded in-memory DB
 * (spec §4.2, §4.8, §5, §19). Same invariants as scripts/e2e-typed-call.mjs, plus what only the
 * server can see: the stored transcript, the saved entry lines, and no network use with no keys.
 *
 * DB_PATH=:memory: comes from vitest.config.ts, so this file starts from a fresh seed.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EffectResult, TurnResponse, WorkerSummary } from '@/contracts';
import { repo } from '@/db/repo';
import { week } from '@/domain/week';
import { now } from '@/lib/clock';
import { engine } from '@/voice/engine';
import { chooseAnswer, CODE_RE, WEEK_DAYS } from './answers';

// No provider keys: the rule parser, typed input and no network (runs before the imports above).
vi.hoisted(() => {
  for (const k of ['WISPR_API_KEY', 'SARVAM_API_KEY', 'GEMINI_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'VOICEMATCH_URL']) {
    delete process.env[k];
  }
});

const MAX_TURNS = 20;

interface CallRun {
  callId: string;
  start: TurnResponse;
  final: TurnResponse;
  applied: EffectResult[];
  answers: { key: string | undefined; text: string }[];
}

/** Runs a weekly call, answering adaptively from the LAST prompt's key and `expects`. */
async function runWeeklyCall(workerId: string, opts: { stopBeforeKey?: string } = {}): Promise<CallRun> {
  const start = await engine.startCall({ flow: 'weekly', workerId });
  let res = start;
  const applied = [...res.applied];
  const answers: CallRun['answers'] = [];
  for (let turn = 0; !res.done; turn++) {
    if (turn >= MAX_TURNS) throw new Error(`call did not finish within ${MAX_TURNS} turns; answers: ${JSON.stringify(answers)}`);
    const key = res.prompts.at(-1)?.key;
    if (opts.stopBeforeKey && key === opts.stopBeforeKey) break;
    const text = chooseAnswer(key, res.expects);
    if (text === null) throw new Error(`call not done but prompt "${key}" expects no answer`);
    answers.push({ key, text });
    res = await engine.handleTurn(start.callId, { text, stt: 'typed' });
    applied.push(...res.applied);
  }
  return { callId: start.callId, start, final: res, applied, answers };
}

function findRamesh(): WorkerSummary {
  const ramesh = repo.listWorkerSummaries('all').find((s) => /ramesh\s*kumar/i.test(`${s.worker.nameLatin ?? ''} ${s.worker.nameSpoken}`));
  if (!ramesh) throw new Error('seed has no "Ramesh Kumar"');
  return ramesh;
}

describe('weekly call through the engine (typed, no keys)', () => {
  let workerId: string;
  let before: number;
  let weekStart: string;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeAll(() => {
    const ramesh = findRamesh();
    workerId = ramesh.worker.id;
    before = ramesh.progress.countedDays;
    weekStart = week.weekStartOf(now());
  });

  beforeEach(() => {
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      throw new Error(`no network expected without keys, got ${String(input instanceof Request ? input.url : input)}`);
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    expect(fetchMock, 'a keyless typed call must not touch the network').not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('seed: Ramesh Kumar starts at 84 counted days with the current week empty (spec §15)', () => {
    expect(before).toBe(84);
    expect(repo.hasEntriesForWeek(workerId, weekStart)).toBe(false);
  });

  it('a call that stops before "haan" at read-back saves nothing (spec §4.2 step 8, E3)', async () => {
    const run = await runWeeklyCall(workerId, { stopBeforeKey: 'readback' });

    expect(run.final.prompts.at(-1)?.key, 'the call should have reached the read-back').toBe('readback');
    expect(run.final.done).toBe(false);
    expect(run.applied.filter((r) => r.type === 'saveEntry')).toEqual([]);
    expect(repo.hasEntriesForWeek(workerId, weekStart)).toBe(false);
    expect(repo.getProgress(workerId).countedDays).toBe(before);
  });

  it('a full call saves 6 days, takes Ramesh to 90, issues a declaration code and stores the transcript', async () => {
    const expected = repo.getProgress(workerId, { excludeWeek: weekStart }).countedDays + WEEK_DAYS;
    const run = await runWeeklyCall(workerId);
    const { final, applied } = run;

    // The call itself.
    expect(run.start.weekStart).toBe(weekStart);
    expect(run.start.worker?.id).toBe(workerId);
    expect(run.start.prompts.at(-1)?.key, 'the call opens by asking the days').toBe('week_days');
    expect(run.start.hints.some((h) => /bailey/i.test(h)), 'STT hints include his known site').toBe(true);
    expect(final.done).toBe(true);
    expect(final.outcome).toBe('completed');

    // Saved, and only after haan.
    const saves = applied.filter((r) => r.type === 'saveEntry');
    expect(saves).toHaveLength(1);
    expect(saves[0].ok, saves[0].message).toBe(true);

    // The count moved by exactly 6 (84 → 90 on a fresh seed).
    expect(final.progress?.countedDays).toBe(expected);
    expect(repo.getProgress(workerId).countedDays).toBe(expected);
    expect(expected).toBe(before + WEEK_DAYS);

    // The saved week: one Bailey Road line, 6 days, chunai, construction, from this call.
    const lines = repo.listEntries(workerId).filter((e) => e.weekStart === weekStart);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ days: WEEK_DAYS, workType: 'chunai', isConstruction: true, channel: 'browser', callId: run.callId, status: 'saved' });
    expect(lines[0].siteName ?? '').toMatch(/bailey/i);
    expect(lines[0].counted).toBe(true);

    // At ≥ 90 counted days the "haan" to the summary issues a 6-char code (spec §4.8).
    expect(final.progress?.countedDays).toBeGreaterThanOrEqual(90);
    expect(final.progress?.eligible).toBe(true);
    const decl = applied.filter((r) => r.type === 'generateDeclaration');
    expect(decl).toHaveLength(1);
    expect(decl[0].ok, decl[0].message).toBe(true);
    expect(String(decl[0].data?.code)).toMatch(CODE_RE);

    // The transcript is stored on the call (spec §8 calls.transcript_json).
    const call = repo.getCall(run.callId);
    expect(call).not.toBeNull();
    expect(call!).toMatchObject({ workerId, purpose: 'weekly', outcome: 'completed' });
    expect(call!.endedAt).toBeTruthy();
    expect(call!.turns.map((t) => t.text)).toEqual(run.answers.map((a) => a.text));
    const daysTurn = call!.turns.find((t) => t.q === 'week_days');
    expect(daysTurn).toMatchObject({ text: String(WEEK_DAYS), stt: 'typed', parsed: WEEK_DAYS });
    expect(call!.turns.every((t) => t.stt === 'typed')).toBe(true);
  });

  it('logging the same week again replaces it instead of double counting', async () => {
    const countBefore = repo.getProgress(workerId).countedDays;
    const run = await runWeeklyCall(workerId);

    expect(run.final.done).toBe(true);
    expect(run.applied.find((r) => r.type === 'saveEntry')?.ok).toBe(true);
    expect(repo.getProgress(workerId).countedDays).toBe(countBefore);
    const lines = repo.listEntries(workerId).filter((e) => e.weekStart === weekStart);
    expect(lines.reduce((sum, e) => sum + e.days, 0)).toBe(WEEK_DAYS);
  });
});
