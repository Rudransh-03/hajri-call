/** Provider status panel (spec §11, §14): green = active, grey = key not set → fallback. */
import type { ProviderStatus } from '@/contracts';
import { TID } from '@/contracts';

export function ProviderPanel({ providers, error }: { providers: ProviderStatus[]; error?: string | null }) {
  const activeCount = providers.filter((p) => p.active).length;
  return (
    <section data-testid={TID.providerPanel} className="card p-5" aria-labelledby="providers-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="providers-title" className="text-lg font-bold">
          सेवाओं की स्थिति <span className="en">/ Provider status</span>
        </h2>
        <span className="text-sm text-stone-600">
          {activeCount}/{providers.length} active · बिना key के भी चलता है <span className="en">/ works with no keys</span>
        </span>
      </div>
      {error && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
      <ul className="mt-4 divide-y divide-stone-200">
        {providers.map((p) => (
          <li key={p.id} data-testid={TID.providerRow(p.id)} data-active={p.active ? '1' : '0'} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-start sm:gap-4">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <span
                className={`mt-1.5 inline-block h-3 w-3 shrink-0 rounded-full ${p.active ? 'bg-emerald-500 ring-4 ring-emerald-100' : 'bg-stone-400 ring-4 ring-stone-100'}`}
                aria-hidden
              />
              <div className="min-w-0">
                <p className="font-semibold">{p.label}</p>
                <p className="text-sm text-stone-700">{p.role}</p>
                <p className={`text-sm ${p.active ? 'text-stone-500' : 'font-medium text-stone-800'}`}>
                  {p.active ? 'If it fails' : 'Now using'}: {p.fallback}
                </p>
              </div>
            </div>
            <span
              className={`ml-6 w-fit shrink-0 rounded-full px-3 py-1 text-sm font-semibold sm:ml-0 ${
                p.active ? 'bg-emerald-100 text-emerald-900' : 'bg-stone-100 text-stone-700'
              }`}
            >
              {p.message}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
