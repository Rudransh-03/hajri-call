import { describe, expect, it } from 'vitest';
import { parseSlot } from '@/voice/parse/place';
import { nextSlotIso } from '@/voice/dialog';

describe('parseSlot: a part of the day without a number', () => {
  it.each([
    ['kal shaam', '19:00'],
    ['kal subah', '08:00'],
    ['dopahar mein', '13:00'],
    ['raat ko', '20:00'],
    ['kal shaam 6 baje', '18:00'],
  ])('%s → %s', (text, time) => {
    const s = parseSlot(text, { day: -1, time: '09:28' });
    expect(s.time).toBe(time);
    expect(s.defaulted).toBe(false);
  });

  it('"kal shaam" asked at 09:28 IST schedules tomorrow 19:00 IST, not tomorrow morning', () => {
    const now = '2026-11-28T03:58:00.000Z'; // 09:28 IST, Saturday
    const s = parseSlot('kal shaam', { day: -1, time: '09:28' });
    expect(nextSlotIso(now, null, s.time)).toBe('2026-11-29T13:30:00.000Z'); // Sun 19:00 IST
  });

  it('nothing usable stays defaulted', () => {
    expect(parseSlot('pata nahi', { day: -1, time: '09:28' }).defaulted).toBe(true);
  });
});
