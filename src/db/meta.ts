/**
 * app_meta key/value helpers, kept separate from repo.ts so lib/clock.ts can read the demo
 * offset without importing the whole repo (avoids an import cycle).
 */
import { getDb } from './index';

export function getMeta(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM app_meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : null;
}

export function setMeta(key: string, value: string): void {
  getDb()
    .prepare('INSERT INTO app_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}

export const CLOCK_OFFSET_KEY = 'clock_offset_ms';

export function getClockOffsetMs(): number {
  const v = Number(getMeta(CLOCK_OFFSET_KEY) ?? 0);
  return Number.isFinite(v) ? v : 0;
}

export function setClockOffsetMs(ms: number): void {
  setMeta(CLOCK_OFFSET_KEY, String(Math.round(ms)));
}
