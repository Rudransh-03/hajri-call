import { describe, expect, it } from 'vitest';
import { addWeeks, allowedWeeks, inWindow, isLoggableWeek, istDate, week, weekRange, weekStartOf, windowStart } from '@/domain/week';

// IST = UTC+05:30. Monday 23 Nov 2026 00:00 IST = Sunday 22 Nov 2026 18:30 UTC.
describe('week math (IST, §5)', () => {
  it('weekStartOf is the IST Monday, across IST midnight boundaries', () => {
    expect(weekStartOf(new Date('2026-11-27T06:00:00Z'))).toBe('2026-11-23'); // Fri
    expect(weekStartOf(new Date('2026-11-22T18:29:59Z'))).toBe('2026-11-16'); // Sun 23:59:59 IST
    expect(weekStartOf(new Date('2026-11-22T18:30:00Z'))).toBe('2026-11-23'); // Mon 00:00 IST
    expect(weekStartOf(new Date('2026-11-29T18:29:59Z'))).toBe('2026-11-23'); // Sun 23:59:59 IST
    expect(weekStartOf(new Date('2026-11-29T18:30:00Z'))).toBe('2026-11-30'); // next Mon 00:00 IST
  });

  it('istDate shifts at 18:30 UTC', () => {
    expect(istDate(new Date('2026-12-31T18:29:00Z'))).toBe('2026-12-31');
    expect(istDate(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
  });

  it('weeks cross month and year ends', () => {
    expect(weekStartOf(new Date('2027-01-01T06:00:00Z'))).toBe('2026-12-28');
    expect(addWeeks('2026-12-28', 1)).toBe('2027-01-04');
    expect(addWeeks('2026-11-23', -2)).toBe('2026-11-09');
    expect(weekRange('2026-12-28')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  });

  it('allowed window = current + previous week only (F3)', () => {
    const now = new Date('2026-11-27T06:00:00Z');
    expect(allowedWeeks(now)).toEqual(['2026-11-23', '2026-11-16']);
    expect(isLoggableWeek('2026-11-23', now)).toBe(true);
    expect(isLoggableWeek('2026-11-16', now)).toBe(true);
    expect(isLoggableWeek('2026-11-09', now)).toBe(false); // older
    expect(isLoggableWeek('2026-11-30', now)).toBe(false); // future
    expect(isLoggableWeek('2026-11-24', now)).toBe(false); // not a Monday
    expect(isLoggableWeek('garbage', now)).toBe(false);
  });

  it('previous week stops being loggable at the IST Monday midnight', () => {
    const lastMinute = new Date('2026-11-29T18:29:00Z'); // Sun 23:59 IST
    const firstMinute = new Date('2026-11-29T18:30:00Z'); // Mon 00:00 IST
    expect(isLoggableWeek('2026-11-16', lastMinute)).toBe(true);
    expect(isLoggableWeek('2026-11-16', firstMinute)).toBe(false);
    expect(isLoggableWeek('2026-11-30', firstMinute)).toBe(true);
  });

  it('rolling 365-day window', () => {
    const now = new Date('2026-11-27T06:00:00Z');
    expect(windowStart(now)).toBe('2025-11-27');
    expect(inWindow('2025-12-01', now)).toBe(true);
    expect(inWindow('2025-11-24', now)).toBe(false); // week started before the window
    expect(inWindow('2026-11-30', now)).toBe(false); // future
    expect(week.windowStart(now)).toBe(windowStart(now));
  });
});
