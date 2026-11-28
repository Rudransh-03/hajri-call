/**
 * Full weekly call for seeded Ramesh through the real engine + repo + effects
 * (vitest sets DB_PATH=:memory:; the seed runs on first getDb()).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { repo } from '@/db/repo';
import { engine, CallEndedError, NotFoundError, BadRequestError } from '@/voice/engine';

process.env.HAJRI_LOG = 'silent';
delete process.env.GEMINI_API_KEY;

let rameshId = '';
beforeAll(() => {
  const r = repo.listWorkerSummaries().find((w) => w.worker.nameLatin === 'Ramesh Kumar');
  expect(r).toBeTruthy();
  rameshId = r!.worker.id;
});

describe('engine: canonical typed weekly call', () => {
  it('Ramesh 84 → 90, declaration code read twice, call logged', async () => {
    let r = await engine.startCall({ flow: 'weekly', workerId: rameshId });
    expect(r.prompts.at(-1)?.key).toBe('week_days');
    expect(r.progress?.countedDays).toBe(84);
    expect(r.worker?.name).toBe('Ramesh Kumar');
    expect(r.hints).toContain('Bailey Road wali site');
    expect(r.choices?.length).toBe(8);

    const steps: [string, string][] = [
      ['6', 'week_site'], ['Bailey Road', 'confirm_site'], ['haan', 'week_more_sites'], ['nahi', 'week_is_construction'],
      ['haan', 'week_work_type'], ['chunai', 'readback'],
    ];
    for (const [text, key] of steps) {
      r = await engine.handleTurn(r.callId, { text, stt: 'typed' });
      expect(r.prompts.at(-1)?.key, text).toBe(key);
      expect(r.applied).toEqual([]);
    }
    expect(r.heard).toMatchObject({ text: 'chunai', stt: 'typed', parsed: 'chunai', via: 'rules' });

    r = await engine.handleTurn(r.callId, { text: 'haan', stt: 'typed' });
    expect(r.prompts.map((p) => p.key)).toEqual(['saved', 'progress', 'eligible', 'eligible_summary', 'eligible_confirm']);
    expect(r.applied[0]).toMatchObject({ type: 'saveEntry', ok: true });
    expect(r.progress?.countedDays).toBe(90);

    r = await engine.handleTurn(r.callId, { text: 'haan', stt: 'typed' });
    expect(r.done).toBe(true);
    expect(r.outcome).toBe('completed');
    const decl = r.applied.find((a) => a.type === 'generateDeclaration');
    expect(decl?.ok).toBe(true);
    const code = String(decl?.data?.code);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(r.prompts.map((p) => p.key)).toEqual(['code_read', 'goodbye']);
    const spelled = code.split('').join(', ');
    expect(r.prompts[0].text).toBe(`Aapka code hai: ${spelled}. Dobara: ${spelled}. Apne nazdeeki CSC ya cyber cafe par yeh code dikhayein.`);

    const call = repo.getCall(r.callId);
    expect(call?.outcome).toBe('completed');
    expect(call?.turns.map((t) => t.q)).toEqual(['week_days', 'week_site', 'confirm_site', 'week_more_sites', 'week_is_construction', 'week_work_type', 'readback', 'eligible_confirm']);
    expect(call?.turns[0]).toMatchObject({ text: '6', parsed: 6, via: 'rules', stt: 'typed' });

    await expect(engine.handleTurn(r.callId, { text: 'haan' })).rejects.toBeInstanceOf(CallEndedError);
  });

  it('typed errors for unknown call / worker / week', async () => {
    await expect(engine.handleTurn('nope', { text: 'x' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(engine.startCall({ flow: 'weekly', workerId: 'nope' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(engine.startCall({ flow: 'weekly' })).rejects.toBeInstanceOf(BadRequestError);
    await expect(engine.startCall({ flow: 'weekly', workerId: rameshId, weekStart: '2020-01-06' })).rejects.toBeInstanceOf(BadRequestError);
    await expect(engine.startCall({ flow: 'onboarding' })).rejects.toBeInstanceOf(BadRequestError);
  });

  it('a call that drops before haan saves nothing (E3)', async () => {
    const before = repo.listEntries(rameshId).length;
    let r = await engine.startCall({ flow: 'weekly', workerId: rameshId });
    r = await engine.handleTurn(r.callId, { text: '3' });
    r = await engine.handleTurn(r.callId, { silence: true });
    r = await engine.handleTurn(r.callId, { silence: true });
    expect(r.done).toBe(true);
    expect(r.outcome).toBe('dropped');
    expect(r.applied[0]).toMatchObject({ type: 'scheduleCall', ok: true });
    expect(repo.listEntries(rameshId).length).toBe(before);
  });
});

describe('engine: onboarding', () => {
  it('creates the worker at the end and links the call', async () => {
    let r = await engine.startCall({ flow: 'onboarding', phone: '9123456780' });
    expect(r.prompts.at(-1)?.key).toBe('consent');
    // After the site, the contractor's number is asked once (§4.7/F8): he doesn't know it.
    for (const t of ['haan', 'nahi', 'Mohan Das', 'Shiv Das', 'tees', 'Bihta, Patna', 'Bihar', 'Ravivar shaam 7 baje', 'Bailey Road', 'haan', 'pata nahi', 'chunai']) {
      r = await engine.handleTurn(r.callId, { text: t });
      expect(r.applied, t).toEqual([]);
    }
    expect(r.prompts.at(-1)?.key).toBe('onboard_readback');
    r = await engine.handleTurn(r.callId, { text: 'haan' });
    expect(r.applied[0]).toMatchObject({ type: 'createWorker', ok: true });
    expect(r.done).toBe(true);
    expect(r.worker?.name).toBe('Mohan Das');
    const call = repo.getCall(r.callId);
    expect(call?.workerId).toBe(r.worker?.id);
    expect(call?.turns.length).toBe(13);
  });

  it('under-18 leaves no worker and no answers in the transcript (E17)', async () => {
    let r = await engine.startCall({ flow: 'onboarding', phone: '9123456781' });
    for (const t of ['haan', 'nahi', 'Chhotu', 'Ramu', 'solah']) r = await engine.handleTurn(r.callId, { text: t });
    expect(r.prompts.at(-1)?.key).toBe('under_18');
    expect(r.worker).toBeUndefined();
    const call = repo.getCall(r.callId);
    expect(JSON.stringify(call?.turns)).not.toContain('Chhotu');
    expect(repo.loadSession(r.callId)?.draft).toEqual({});
  });
});
