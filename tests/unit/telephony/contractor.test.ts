import { describe, expect, it } from 'vitest';
import {
  batchesOf,
  contractorCallDue,
  contractorScheduleId,
  parseContractorScheduleId,
  planContractorCalls,
  targetContractorWeek,
  type ContractorEntryRow,
} from '@/telephony/contractor';

function row(o: Partial<ContractorEntryRow>): ContractorEntryRow {
  return { contractorId: 'c1', contractorPhone: '+919700000001', phoneTrusted: true, siteId: 's1', workerId: 'w1', workerName: 'Ramesh', consent: true, ...o };
}
const opts = { weekStart: '2026-11-23', alreadyCalled: () => false, doNotCall: () => false };

describe('contractor call selection (§4.7)', () => {
  it('reads names in batches of 10', () => {
    const names = Array.from({ length: 23 }, (_, i) => `n${i}`);
    expect(batchesOf(names).map((b) => b.length)).toEqual([10, 10, 3]);
    expect(batchesOf([])).toEqual([]);
  });

  it('one call per contractor: the site with the most consenting workers, names only', () => {
    const rows = [
      row({ workerId: 'w1', workerName: 'Suresh' }),
      row({ workerId: 'w2', workerName: 'Ali' }),
      row({ workerId: 'w2', workerName: 'Ali' }), // two entry lines, same worker
      row({ workerId: 'w3', workerName: 'Ramesh', consent: false }),
      row({ siteId: 's2', workerId: 'w4', workerName: 'Mohan' }),
    ];
    const plans = planContractorCalls(rows, opts);
    expect(plans).toEqual([
      { contractorId: 'c1', phone: '+919700000001', siteId: 's1', weekStart: '2026-11-23', workers: [{ id: 'w2', name: 'Ali' }, { id: 'w1', name: 'Suresh' }], batches: 1 },
    ]);
  });

  it('skips untrusted phones (F8), missing phones, do-not-call (E32) and contractors already called this week', () => {
    expect(planContractorCalls([row({ phoneTrusted: false })], opts)).toEqual([]);
    expect(planContractorCalls([row({ contractorPhone: null })], opts)).toEqual([]);
    expect(planContractorCalls([row({})], { ...opts, doNotCall: (p) => p === '+919700000001' })).toEqual([]);
    expect(planContractorCalls([row({})], { ...opts, alreadyCalled: (c) => c === 'c1' })).toEqual([]);
    expect(planContractorCalls([row({ consent: false })], opts)).toEqual([]);
  });

  it('calls for week W go out on Tuesday 11:00 IST of week W+1', () => {
    expect(contractorCallDue('2026-11-23').toISOString()).toBe('2026-12-01T05:30:00.000Z');
    expect(targetContractorWeek(new Date('2026-12-01T05:29:00Z'))).toBeNull();
    expect(targetContractorWeek(new Date('2026-12-01T05:30:00Z'))).toBe('2026-11-23');
    expect(targetContractorWeek(new Date('2026-12-06T13:30:00Z'))).toBe('2026-11-23');
  });

  it('encodes the target in the schedule row id', () => {
    const id = contractorScheduleId('c-1:x', '2026-11-23', 'site-9');
    expect(parseContractorScheduleId(id)).toEqual({ contractorId: 'c-1:x', weekStart: '2026-11-23', siteId: 'site-9' });
    expect(parseContractorScheduleId('some-uuid')).toBeNull();
  });
});
