/**
 * Integration: the onboarding (missed-call) path through the call engine on the seeded in-memory DB
 * (spec §4.1, §4.5 step 1, E17). Typed answers, no keys, no network.
 *
 *  - consent "haan" → ask_prior "nahi" → name → father → age → village/district → state → slot →
 *    current site → work type → read-back "haan" → createWorker, phone linked, transcript stored;
 *  - an under-18 caller: the call ends and NOTHING about him is stored (no worker, no phone link,
 *    no name in the transcript or the saved session).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EffectResult, TurnResponse } from '@/contracts';
import { repo } from '@/db/repo';
import { engine } from '@/voice/engine';
import { WORK_TYPE } from './answers';

vi.hoisted(() => {
  for (const k of ['WISPR_API_KEY', 'SARVAM_API_KEY', 'GEMINI_API_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'VOICEMATCH_URL']) {
    delete process.env[k];
  }
});

const MAX_TURNS = 30;

/** A new worker from Bihta (Patna district) who works at the seeded Bailey Road site. */
const SUNIL = {
  phone: '+919812300001',
  name: 'Sunil Paswan',
  father: 'Ram Paswan',
  age: 25,
  village: 'gaon Bihta, zila Patna',
  state: 'Bihar',
  slot: 'Ravivar shaam 7 baje',
  site: 'Bailey Road',
  contractor: 'Sharma',
};

/** Answers keyed on the step the LAST prompt asks (spec §6 keys). */
function onboardingAnswers(p: { name: string; father: string; age: number }): Record<string, string> {
  return {
    consent: 'haan',
    ask_prior: 'nahi', // not a returning worker: plain onboarding, no merge
    ask_name: p.name,
    ask_father: p.father,
    ask_age: String(p.age),
    ask_village: SUNIL.village,
    ask_state: SUNIL.state,
    ask_slot: SUNIL.slot,
    ask_current_site: SUNIL.site,
    week_site: SUNIL.site,
    confirm_site: 'haan',
    week_contractor: SUNIL.contractor,
    contractor_phone_ask: 'nau chaar teen ek shunya ek do teen chaar paanch', // Sharma's number, spoken in words (§4.7)
    contractor_phone_confirm: 'haan',
    week_work_type: WORK_TYPE,
    onboard_readback: 'haan',
  };
}

interface Run {
  callId: string;
  start: TurnResponse;
  final: TurnResponse;
  applied: EffectResult[];
  asked: string[];
}

async function runOnboarding(phone: string, answers: Record<string, string>): Promise<Run> {
  const start = await engine.startCall({ flow: 'onboarding', phone });
  let res = start;
  const applied = [...res.applied];
  const asked: string[] = [];
  for (let turn = 0; !res.done; turn++) {
    if (turn >= MAX_TURNS) throw new Error(`onboarding did not finish within ${MAX_TURNS} turns; asked: ${asked.join(', ')}`);
    const key = res.prompts.at(-1)?.key ?? '';
    const text = answers[key] ?? (res.expects === 'yesno' ? 'haan' : undefined);
    if (text === undefined) throw new Error(`no scripted answer for prompt "${key}" (expects ${res.expects}); asked so far: ${asked.join(', ')}`);
    asked.push(key);
    res = await engine.handleTurn(start.callId, { text, stt: 'typed' });
    applied.push(...res.applied);
  }
  return { callId: start.callId, start, final: res, applied, asked };
}

describe('onboarding call through the engine (typed, no keys)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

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

  it('consent → not a returning worker → details → read-back "haan" creates the worker and links his phone', async () => {
    expect(repo.findWorkerByPhone(SUNIL.phone), 'test phone must be new').toBeNull();
    const workersBefore = repo.listWorkerSummaries('all').length;

    const run = await runOnboarding(SUNIL.phone, onboardingAnswers(SUNIL));
    expect(run.start.prompts.at(-1)?.key, 'the call opens with the DPDP consent question').toBe('consent');
    expect(run.start.expects).toBe('yesno');

    // Order of questions (spec §4.1 steps 3–8, §4.5 step 1 right after consent).
    expect(run.asked.slice(0, 3)).toEqual(['consent', 'ask_prior', 'ask_name']);
    const order = ['ask_name', 'ask_father', 'ask_age', 'ask_village', 'ask_state', 'ask_slot', 'ask_current_site'].map((k) => run.asked.indexOf(k));
    expect(order.every((i) => i >= 0), `asked: ${run.asked.join(', ')}`).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(run.asked.at(-1)).toBe('onboard_readback');

    expect(run.final.done).toBe(true);
    expect(run.final.outcome).toBe('completed');

    // Exactly one createWorker, and it worked.
    const created = run.applied.filter((r) => r.type === 'createWorker');
    expect(created).toHaveLength(1);
    expect(created[0].ok, created[0].message).toBe(true);
    const workerId = String(created[0].data?.workerId);

    const w = repo.getWorker(workerId);
    expect(w).not.toBeNull();
    expect(w!.nameSpoken).toMatch(/sunil/i);
    expect(w!.fatherNameSpoken ?? '').toMatch(/ram/i);
    expect(w!.age).toBe(SUNIL.age);
    expect(w!.village ?? '').toMatch(/bihta/i);
    expect(w!.district ?? '').toMatch(/patna/i);
    expect(w!.workState).toBe('BR');
    expect(w!.preferredDay).toBe(0); // Ravivar
    expect(w!.preferredTime).toBe('19:00'); // shaam 7 baje
    expect(w!.status).toBe('active');
    expect(w!.consentAt).toBeTruthy();

    // The missed-call number is linked to him; the worker list grew by one.
    expect(repo.findWorkerByPhone(SUNIL.phone)?.id).toBe(workerId);
    expect(repo.countActiveWorkersOnPhone(SUNIL.phone)).toBe(1);
    expect(repo.listWorkerSummaries('all')).toHaveLength(workersBefore + 1);

    // A new worker has no counted days yet (onboarding logs no week).
    expect(repo.getProgress(workerId).countedDays).toBe(0);

    // Transcript: written once the worker exists, one turn per answer, tied to him.
    const call = repo.getCall(run.callId);
    expect(call).toMatchObject({ workerId, purpose: 'onboarding', outcome: 'completed' });
    expect(call!.turns).toHaveLength(run.asked.length);
    expect(call!.turns.every((t) => t.stt === 'typed')).toBe(true);
  });

  it('an under-18 caller is told the service is 18+, and nothing about him is stored (E17)', async () => {
    const phone = '+919812300002';
    const minor = { name: 'Chhotu Ram', father: 'Bhola Ram', age: 16 };
    const workersBefore = repo.listWorkerSummaries('all').length;

    const run = await runOnboarding(phone, onboardingAnswers(minor));

    expect(run.asked).toContain('ask_age');
    expect(run.asked.at(-1)).toBe('ask_age');
    expect(run.final.done).toBe(true);
    expect(run.final.prompts.map((p) => p.key)).toContain('under_18');

    // No worker, no phone link, no stored effects.
    expect(run.applied.filter((r) => r.type === 'createWorker' || r.type === 'linkPhone')).toEqual([]);
    expect(repo.findWorkerByPhone(phone)).toBeNull();
    expect(repo.countActiveWorkersOnPhone(phone)).toBe(0);
    expect(repo.listWorkerSummaries('all')).toHaveLength(workersBefore);

    // His name never reaches the call record or the saved session.
    const stored = JSON.stringify({ call: repo.getCall(run.callId), session: repo.loadSession(run.callId) });
    expect(stored).not.toMatch(/chhotu/i);
    expect(stored).not.toMatch(/bhola/i);
    expect(stored).not.toContain('"16"');
  });
});
