/**
 * Drives the scheduler. Two ways, both safe to use together:
 *  1. In-process: the first Twilio webhook starts a 20 s interval (TWILIO_TICK_MS; 0 disables),
 *     and a missed call kicks one extra tick ~31 s later so the callback goes out on time.
 *  2. External: POST /api/twilio/tick from cron or a curl loop (see docs/decisions/D.md).
 * Ticks never overlap and never throw.
 */
import { now } from '@/lib/clock';
import { log } from '@/lib/logger';
import { twilioConfigured } from './http';
import type { DueCall } from './store';

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

export async function tick(): Promise<DueCall[]> {
  if (running) return [];
  running = true;
  try {
    const { runDue } = await import('./store');
    const due = await runDue(now());
    if (due.length) log.info('telephony.tick', { due: due.length, placed: due.filter((d) => d.placed).length });
    return due;
  } catch (e) {
    log.warn('telephony.tick_failed', { error: String(e) });
    return [];
  } finally {
    running = false;
  }
}

export function tickIntervalMs(): number {
  const v = Number(process.env.TWILIO_TICK_MS ?? '');
  return Number.isFinite(v) && v >= 0 && process.env.TWILIO_TICK_MS?.trim() ? v : 20_000;
}

/** Idempotent. Does nothing without Twilio keys or when TWILIO_TICK_MS=0. */
export function startTicker(): void {
  const ms = tickIntervalMs();
  if (timer || ms === 0 || !twilioConfigured()) return;
  timer = setInterval(() => void tick(), Math.max(5_000, ms));
  (timer as { unref?: () => void }).unref?.();
}

export function stopTicker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** One extra tick after `ms` (used after a missed call so the ~30 s callback isn't late). */
export function kickSoon(ms: number): void {
  if (tickIntervalMs() === 0) return;
  const t = setTimeout(() => void tick(), ms);
  (t as { unref?: () => void }).unref?.();
}
