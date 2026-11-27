/**
 * The app clock: real time + the demo time-travel offset stored in app_meta (§15).
 * Never throws: if the DB can't be read, the offset is 0.
 */
import type { ClockApi } from '@/contracts';
import { getClockOffsetMs } from '@/db/meta';

export function offsetMs(): number {
  try {
    return getClockOffsetMs();
  } catch {
    return 0;
  }
}

export function now(): Date {
  return new Date(Date.now() + offsetMs());
}

export const clock = { now } satisfies ClockApi;
