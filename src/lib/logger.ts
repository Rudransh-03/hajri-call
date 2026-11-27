/**
 * Tiny structured logger: one JSON line per event on stdout/stderr (docker logs friendly).
 * Never throws, even if `data` has cycles.
 */
type Level = 'info' | 'warn' | 'error';

function emit(level: Level, ev: string, data?: object): void {
  if (process.env.HAJRI_LOG === 'silent') return;
  let line: string;
  try {
    line = JSON.stringify({ t: new Date().toISOString(), level, ev, ...(data ?? {}) });
  } catch {
    line = JSON.stringify({ t: new Date().toISOString(), level, ev, data: '[unserialisable]' });
  }
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const log = {
  info(ev: string, data?: object): void {
    emit('info', ev, data);
  },
  warn(ev: string, data?: object): void {
    emit('warn', ev, data);
  },
  error(ev: string, data?: object): void {
    emit('error', ev, data);
  },
};
