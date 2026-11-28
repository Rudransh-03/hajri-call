import Link from 'next/link';
import type { Metadata } from 'next';
import type { Flag, Site, WorkerFilter, WorkerSummary } from '@/contracts';
import { TID } from '@/contracts';
import { repo } from '@/db/repo';
import { Chip, SeverityBadge } from '@/components/badges';
import { FLAG_LABEL, GOAL_DAYS, OUTCOME_LABEL, fmtDate, fmtDateTime, stateName, workerDisplayName } from '@/components/labels';
import { LevelMix, ProgressBar } from '@/components/ProgressBar';
import { MergeSite } from '@/components/dashboard/MergeSite';
import { aliasesOf } from '@/domain/sites';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Dashboard' };

const FILTERS: { id: WorkerFilter; hi: string; en: string }[] = [
  { id: 'all', hi: 'सभी', en: 'All' },
  { id: 'eligible', hi: 'योग्य (90+)', en: 'Eligible' },
  { id: 'near90', hi: '90 के पास', en: 'Near 90' },
  { id: 'flagged', hi: 'चिह्नित', en: 'Flagged' },
];

type SiteRow = Site & { contractorNames: string[]; weeks: number };

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ filter?: string | string[] }> }) {
  const sp = await searchParams;
  const filter: WorkerFilter = FILTERS.some((f) => f.id === sp.filter) ? (sp.filter as WorkerFilter) : 'all';

  let all: WorkerSummary[] = [];
  let shown: WorkerSummary[] = [];
  let sites: SiteRow[] = [];
  let flags: Flag[] = [];
  let error: string | null = null;
  try {
    all = repo.listWorkerSummaries('all');
    shown = filter === 'all' ? all : repo.listWorkerSummaries(filter);
    sites = repo.listSites();
    flags = repo.listFlags({ open: true });
  } catch (e) {
    error = `Could not read the database: ${e instanceof Error ? e.message : String(e)}`;
  }
  let siteAliases = new Map<string, { spoken: string; latin: string | null }[]>();
  try {
    siteAliases = aliasesOf(sites.map((x) => x.id));
  } catch {
    /* no alias table on a very old DB */
  }
  const names = new Map(all.map((s) => [s.worker.id, workerDisplayName(s.worker)]));
  const siteNames = new Map(sites.map((s) => [s.id, s.nameLatin || s.nameSpoken]));
  const eligible = all.filter((s) => s.progress.eligible).length;
  const near = all.filter((s) => !s.progress.eligible && s.progress.countedDays >= GOAL_DAYS - 30).length;

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold sm:text-3xl">
            डैशबोर्ड <span className="font-semibold text-stone-500">/ Helper dashboard</span>
          </h1>
          <p className="mt-1 text-stone-700">Progress toward 90 days, trust levels, sites and fraud flags. Phone numbers are masked.</p>
        </div>
        <Link href="/call" className="btn btn-primary">
          कॉल करें / Start a call
        </Link>
      </header>

      {error && <p className="rounded-xl bg-red-50 p-3 font-semibold text-red-900">{error}</p>}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Summary">
        <Stat label="मज़दूर / Workers" value={all.length} />
        <Stat label="योग्य / Eligible (90+)" value={eligible} tone="good" />
        <Stat label="90 के पास / Near 90" value={near} tone="warn" />
        <Stat label="खुले फ़्लैग / Open flags" value={flags.length} tone={flags.length ? 'bad' : undefined} />
      </section>

      <section aria-labelledby="workers-title" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="workers-title" className="text-xl font-bold">
            मज़दूर <span className="en">/ Workers</span>
          </h2>
          <nav aria-label="Filter workers" className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <Link
                key={f.id}
                href={f.id === 'all' ? '/dashboard' : `/dashboard?filter=${f.id}`}
                aria-current={filter === f.id ? 'page' : undefined}
                data-filter={f.id}
                className={`flex min-h-[44px] items-center rounded-full border-2 px-4 text-sm font-semibold ${
                  filter === f.id ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white hover:border-stone-800'
                }`}
              >
                {f.hi} <span className={`ml-1 font-normal ${filter === f.id ? 'text-stone-300' : 'text-stone-500'}`}>/ {f.en}</span>
              </Link>
            ))}
          </nav>
        </div>
        <div className="card table-wrap">
          <table data-testid={TID.workersTable} className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase tracking-wider text-stone-600">
              <tr>
                <th className="px-4 py-3">नाम / Name</th>
                <th className="px-4 py-3">फ़ोन / Phone</th>
                <th className="w-48 px-4 py-3">दिन / Days (12 mo)</th>
                <th className="px-4 py-3">भरोसा / Trust mix</th>
                <th className="px-4 py-3">आखिरी कॉल / Last call</th>
                <th className="px-4 py-3 text-right">फ़्लैग / Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {shown.map((s) => (
                <tr key={s.worker.id} data-testid={TID.workerRow(s.worker.id)} className="hover:bg-stone-50">
                  <td className="px-4 py-3">
                    <Link href={`/worker/${s.worker.id}`} className="font-semibold text-stone-900 underline-offset-4 hover:underline">
                      {workerDisplayName(s.worker)}
                    </Link>
                    {s.worker.nameSpoken !== workerDisplayName(s.worker) && <span className="block text-xs text-stone-500">{s.worker.nameSpoken}</span>}
                    {s.progress.eligible && (
                      <span className="mt-1 block w-fit">
                        <Chip tone="good">योग्य / Eligible</Chip>
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-[13px]">{s.phoneMasked}</td>
                  <td className="px-4 py-3">
                    <ProgressBar days={s.progress.countedDays} size="sm" />
                  </td>
                  <td className="px-4 py-3">
                    <LevelMix byLevel={s.progress.byLevel} />
                  </td>
                  <td className="px-4 py-3">
                    {s.lastCall ? (
                      <>
                        <span className="block font-medium">{OUTCOME_LABEL[s.lastCall.outcome]?.en ?? s.lastCall.outcome}</span>
                        <span className="block text-xs text-stone-500">{fmtDateTime(s.lastCall.at)}</span>
                      </>
                    ) : (
                      <span className="text-stone-400">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {s.openFlags > 0 ? <Chip tone="bad">{s.openFlags}</Chip> : <span className="text-stone-400">0</span>}
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-stone-500">
                    इस फ़िल्टर में कोई मज़दूर नहीं / No workers match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-8 xl:grid-cols-[1.3fr_1fr]">
        <section aria-labelledby="sites-title" className="space-y-3">
          <h2 id="sites-title" className="text-xl font-bold">
            साइट <span className="en">/ Sites</span>
          </h2>
          <div className="card table-wrap">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase tracking-wider text-stone-600">
                <tr>
                  <th className="px-4 py-3">साइट / Site</th>
                  <th className="px-4 py-3">ठेकेदार / Contractor</th>
                  <th className="px-4 py-3 text-right">मज़दूर / Workers</th>
                  <th className="px-4 py-3 text-right">हफ्ते / Weeks</th>
                  <th className="px-4 py-3">स्थापित / Established</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {sites.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3">
                      <span className="block font-semibold">{s.nameLatin || s.nameSpoken}</span>
                      <span className="block text-xs text-stone-500">
                        {[s.district, stateName(s.state).en].filter(Boolean).join(', ')}
                        {s.firstSeenWeek ? ` · since ${fmtDate(s.firstSeenWeek, true)}` : ''}
                      </span>
                      {(siteAliases.get(s.id) ?? []).length > 0 && (
                        <span className="block text-xs text-stone-600" data-testid={`site-aliases-${s.id}`}>
                          दूसरे नाम / Also called: {(siteAliases.get(s.id) ?? []).map((a) => a.latin || a.spoken).join(' · ')}
                        </span>
                      )}
                      <MergeSite
                        siteId={s.id}
                        siteName={s.nameLatin || s.nameSpoken}
                        others={sites.filter((o) => o.id !== s.id && o.district === s.district).map((o) => ({ id: o.id, name: o.nameLatin || o.nameSpoken }))}
                      />
                    </td>
                    <td className="px-4 py-3">{s.contractorNames.length ? s.contractorNames.join(', ') : <span className="text-stone-400">—</span>}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{s.distinctWorkers}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{s.weeks}</td>
                    <td className="px-4 py-3">
                      {s.established ? (
                        <Chip tone="good">✓ हाँ / Yes</Chip>
                      ) : (
                        <span title="Needs 3+ independent workers across 2+ weeks (F4)">
                          <Chip>नहीं / Not yet</Chip>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {sites.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-stone-500">
                      No sites yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-stone-500">Established = 3+ independent workers across 2+ weeks. Only established sites can give co-worker confirmation (F4).</p>
        </section>

        <section aria-labelledby="flags-title" className="space-y-3">
          <h2 id="flags-title" className="text-xl font-bold">
            फ़्लैग <span className="en">/ Open flags</span>
          </h2>
          <ul data-testid={TID.flagsList} className="space-y-2">
            {flags.map((f) => (
              <li key={f.id} className="card p-4" data-flag-type={f.type}>
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityBadge severity={f.severity} />
                  <span className="font-semibold">
                    {FLAG_LABEL[f.type]?.hi ?? f.type} / {FLAG_LABEL[f.type]?.en ?? f.type}
                  </span>
                  {FLAG_LABEL[f.type]?.code && <span className="text-xs font-semibold text-stone-500">{FLAG_LABEL[f.type].code}</span>}
                </div>
                <p className="mt-1 text-sm text-stone-700">{f.detail}</p>
                <p className="mt-1 text-xs text-stone-500">
                  {f.workerId && names.has(f.workerId) ? (
                    <Link href={`/worker/${f.workerId}`} className="font-semibold text-brand-700 underline underline-offset-2">
                      {names.get(f.workerId)}
                    </Link>
                  ) : f.phone ? (
                    'Phone-level flag'
                  ) : null}
                  {f.siteId && siteNames.has(f.siteId) ? ` · ${siteNames.get(f.siteId)}` : ''}
                  {` · ${fmtDateTime(f.createdAt)}`}
                </p>
              </li>
            ))}
          </ul>
          {flags.length === 0 && <p className="card p-4 text-sm text-stone-500">कोई खुला फ़्लैग नहीं / No open flags.</p>}
          <p className="text-xs text-stone-500">Flags never block on their own; they remove the weight of confirmations and guide the inspector’s checks.</p>
        </section>
      </div>

      <p className="text-sm text-stone-500">Goal: {GOAL_DAYS} counted days of construction work in the last 12 months (BOCW Act, Sec. 12).</p>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'good' | 'warn' | 'bad' }) {
  const c = tone === 'good' ? 'text-brand-700' : tone === 'warn' ? 'text-site-600' : tone === 'bad' ? 'text-red-700' : 'text-stone-900';
  return (
    <div className="card p-4">
      <p className="text-sm font-semibold text-stone-600">{label}</p>
      <p className={`mt-1 text-3xl font-extrabold tabular-nums ${c}`}>{value}</p>
    </div>
  );
}
