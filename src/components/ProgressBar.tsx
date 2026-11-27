/** Progress toward 90 counted days (x/90). Server-safe; the animated counter lives in the call simulator. */
import type { Level } from '@/contracts';
import { GOAL_DAYS, LEVEL_LABEL } from './labels';

export function ProgressBar({
  days,
  goal = GOAL_DAYS,
  size = 'md',
  showLabel = true,
}: {
  days: number;
  goal?: number;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
}) {
  const pct = Math.max(0, Math.min(100, (days / goal) * 100));
  const done = days >= goal;
  const h = size === 'lg' ? 'h-4' : size === 'sm' ? 'h-2' : 'h-3';
  return (
    <div className="flex w-full items-center gap-2">
      <div
        className={`relative ${h} flex-1 overflow-hidden rounded-full bg-stone-200`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={days}
        aria-label={`${days} of ${goal} days`}
      >
        <div
          className={`h-full rounded-full transition-[width] duration-500 ${done ? 'bg-brand-600' : 'bg-site-400'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {showLabel && (
        <span className={`shrink-0 tabular-nums ${size === 'sm' ? 'text-xs' : 'text-sm'} font-semibold ${done ? 'text-brand-700' : 'text-stone-700'}`}>
          {days}/{goal}
        </span>
      )}
    </div>
  );
}

const MIX_COLOR: Record<Level, string> = {
  contractor_confirmed: 'bg-emerald-600',
  coworker_confirmed: 'bg-sky-500',
  self_declared: 'bg-stone-400',
};

const MIX_ORDER: Level[] = ['contractor_confirmed', 'coworker_confirmed', 'self_declared'];

/** Stacked bar of counted days per trust level, with a compact legend. */
export function LevelMix({ byLevel, legend = true }: { byLevel: Record<Level, number>; legend?: boolean }) {
  const total = MIX_ORDER.reduce((s, l) => s + (byLevel[l] ?? 0), 0);
  return (
    <div className="min-w-[9rem]">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-stone-200" aria-hidden>
        {total > 0 &&
          MIX_ORDER.map((l) =>
            byLevel[l] ? <div key={l} className={MIX_COLOR[l]} style={{ width: `${(byLevel[l] / total) * 100}%` }} /> : null,
          )}
      </div>
      {legend && (
        <div className="mt-1 flex flex-wrap gap-x-2 text-[11px] leading-4 text-stone-600">
          {MIX_ORDER.map((l) => (
            <span key={l} className="inline-flex items-center gap-1 whitespace-nowrap" title={LEVEL_LABEL[l].en}>
              <span className={`inline-block h-2 w-2 rounded-full ${MIX_COLOR[l]}`} />
              {LEVEL_LABEL[l].en.split(' ')[0]} {byLevel[l] ?? 0}
            </span>
          ))}
        </div>
      )}
      <span className="sr-only">
        {MIX_ORDER.map((l) => `${LEVEL_LABEL[l].en}: ${byLevel[l] ?? 0} days`).join(', ')}
      </span>
    </div>
  );
}
