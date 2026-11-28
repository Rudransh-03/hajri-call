/** A contractor's bare "hmm" must not confirm a whole batch (§4.7: only a clear "haan" upgrades entries). */
import { describe, expect, it } from 'vitest';
import type { DialogContext, SessionState } from '@/contracts';
import { contractorStart, contractorStep } from '@/voice/contractor';

const ctx: DialogContext = {
  now: '2026-11-28T06:00:00.000Z',
  worker: null,
  knownSites: [],
  districtSites: [],
  countedDaysExcludingWeek: 0,
  allowedWeeks: ['2026-11-23', '2026-11-16'],
  phoneActiveWorkers: 0,
  contractorBatch: {
    contractorId: 'c1',
    contractorName: 'Sharma',
    contractorPhone: '+919431012345',
    siteId: 's1',
    siteName: 'Bailey Road wali site',
    siteNameLatin: 'Bailey Road wali site',
    weekStart: '2026-11-16',
    workers: [
      { id: 'w1', name: 'Suresh Paswan' },
      { id: 'w2', name: 'Ali Hussain' },
    ],
  },
};

function fresh(): SessionState {
  const s: SessionState = {
    v: 1, callId: 'c', flow: 'contractor', step: 'contractor_batch', channel: 'browser', weekStart: '2026-11-16',
    draft: {}, retries: {}, readbackLoops: 0, silenceCount: 0, offTopicCount: 0, done: false,
  };
  return contractorStart(s, ctx).sessionState;
}

describe('contractor batch: weak yes', () => {
  it.each(['hmm', 'hmmm', 'ji', 'hmm hmm'])('"%s" is not a confirmation: asks again, no effect', (said) => {
    const r = contractorStep(fresh(), { text: said }, ctx);
    expect(r.effects.filter((e) => e.type === 'contractorAnswer')).toHaveLength(0);
    expect(r.sessionState.done).toBe(false);
  });
  it('a clear "haan" still confirms the batch', () => {
    const r = contractorStep(fresh(), { text: 'haan sab sahi hai' }, ctx);
    const a = r.effects.find((e) => e.type === 'contractorAnswer');
    expect(a && a.type === 'contractorAnswer' ? a.confirmedWorkerIds : []).toEqual(['w1', 'w2']);
  });
});
