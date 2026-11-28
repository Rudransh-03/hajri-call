/** A contractor's question back ("kaun Suresh? kitne din?") is not a dispute: explain, ask again, nothing recorded. */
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
    contractorId: 'c1', contractorName: 'Sharma', contractorPhone: '+919431012345', siteId: 's1',
    siteName: 'Bailey Road wali site', siteNameLatin: 'Bailey Road wali site', weekStart: '2026-11-23',
    workers: [
      { id: 'w1', name: 'Ramesh Kumar' },
      { id: 'w2', name: 'Suresh Paswan' },
    ],
  },
};

function fresh(): SessionState {
  const s: SessionState = {
    v: 1, callId: 'c', flow: 'contractor', step: 'contractor_batch', channel: 'browser', weekStart: '2026-11-23',
    draft: {}, retries: {}, readbackLoops: 0, silenceCount: 0, offTopicCount: 0, done: false,
  };
  return contractorStart(s, ctx).sessionState;
}
const answers = (r: ReturnType<typeof contractorStep>) => r.effects.filter((e) => e.type === 'contractorAnswer');

describe('contractor batch: a question is not a dispute', () => {
  it.each(['कौन रमेश? कितने दिन काम किया उसने?', 'kaun Ramesh?', 'Ramesh kitne din aaya tha?', 'kab ki baat hai?'])('"%s" → explain + ask again, no effect', (said) => {
    const r = contractorStep(fresh(), { text: said }, ctx);
    expect(answers(r)).toHaveLength(0);
    expect(r.sessionState.done).toBe(false);
    expect(r.prompts.map((p) => p.key)).toContain('contractor_explain');
  });
  it('then "haan" confirms everyone', () => {
    const s = contractorStep(fresh(), { text: 'kaun Ramesh?' }, ctx).sessionState;
    const r = contractorStep(s, { text: 'haan' }, ctx);
    const a = answers(r)[0];
    expect(a && a.type === 'contractorAnswer' ? a.confirmedWorkerIds : []).toEqual(['w1', 'w2']);
  });
  it('a name with a negative is still a dispute', () => {
    const r = contractorStep(fresh(), { text: 'Suresh nahi aaya tha' }, ctx);
    const a = answers(r)[0];
    expect(a && a.type === 'contractorAnswer' ? a.disputedWorkerIds : []).toEqual(['w2']);
  });
  it('keeps asking questions → after 2 explanations the batch is left unchanged', () => {
    let s = fresh();
    let r = contractorStep(s, { text: 'kaun?' }, ctx);
    s = r.sessionState;
    r = contractorStep(s, { text: 'kitne din?' }, ctx);
    s = r.sessionState;
    r = contractorStep(s, { text: 'kab?' }, ctx);
    expect(answers(r)).toHaveLength(0);
    expect(r.sessionState.done).toBe(true);
  });
});
