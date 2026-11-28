import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import type { CallRecord, EntryView, Flag, Level } from '@/contracts';
import { LEVELS } from '@/contracts';
import { repo } from '@/db/repo';
import { listDeclarations, type DeclarationRecord } from '@/domain/declaration';
import { Chip, LevelBadge, SeverityBadge, SttBadge, VoiceMatchBadge } from '@/components/badges';
import {
  FLAG_LABEL,
  GOAL_DAYS,

  OUTCOME_LABEL,
  PURPOSE_LABEL,
  WORK_TYPE_LABEL,
  fmtDate,
  fmtDateTime,
  fmtParsed,
  fmtWeek,
  stateName,
  workerDisplayName,
} from '@/components/labels';
import { LevelMix, ProgressBar } from '@/components/ProgressBar';
import { DeleteWorker, GenerateDeclaration } from '@/components/worker/WorkerActions';
import { RemoveWeek, ResolveFlag, ReviewCallLink } from '@/components/worker/ReviewActions';
import { hasPendingReviewCall } from '@/domain/review';
import { workerContractors } from '@/domain/sites';
import { ContractorPhoneForm } from '@/components/worker/ContractorPhone';
import { maskPhone } from '@/lib/phone';
import { BREAKDOWN_NOTE, breakdownTotal } from '@/components/declaration/breakdown';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Worker' };

const DAY_NAMES = ['Ravivar / Sun', 'Somvar / Mon', 'Mangalvar / Tue', 'Budhvar / Wed', 'Guruvar / Thu', 'Shukravar / Fri', 'Shanivar / Sat'];

export default async function WorkerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const summary = repo.getWorkerSummary(id);
  if (!summary) notFound();
  const { worker: w, progress } = summary;
  const deleted = w.status === 'deleted';
  const phones = repo.getWorkerPhones(id);
  const entries = repo.listEntries(id);
  const calls = repo.listCalls(id);
  const flags = repo.listFlags({ workerId: id });
  let contractors: ReturnType<typeof workerContractors> = [];
  try {
    contractors = workerContractors(id);
  } catch {
    /* none */
  }
  let reviewPending = false;
  try {
    reviewPending = hasPendingReviewCall(id);
  } catch {
    /* table missing on a very old DB: no review call */
  }
  let decls: DeclarationRecord[] = [];
  try {
    decls = listDeclarations(id);
  } catch {
    /* none */
  }

  // Group site lines by week (newest first, as the repo returns them).
  const weeks = new Map<string, EntryView[]>();
  for (const e of entries) weeks.set(e.weekStart, [...(weeks.get(e.weekStart) ?? []), e]);
  const states = Object.keys(progress.byState).filter((s) => progress.byState[s] > 0);
  const name = workerDisplayName(w);

  return (
    <div className="space-y-8">
      <p>
        <Link href="/dashboard" className="font-semibold text-brand-700 underline-offset-4 hover:underline">
          ← डैशबोर्ड / Dashboard
        </Link>
      </p>

      {deleted && (
        <p className="rounded-xl bg-stone-900 p-4 font-semibold text-white">
          यह रिकॉर्ड हटाया जा चुका है / This worker’s personal data was deleted. Only anonymised counts remain.
        </p>
      )}

      <section className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-3xl font-extrabold">{name}</h1>
              {w.nameSpoken !== name && <p className="text-lg text-stone-600">{w.nameSpoken}</p>}
              <p className="mt-1 text-sm text-stone-600">
                {[
                  w.fatherNameSpoken && `पिता / Father: ${w.fatherNameSpoken}`,
                  w.age !== null && `उम्र / Age ${w.age}`,
                  [w.village, w.district].filter(Boolean).join(', '),
                  w.homeState && `Home: ${stateName(w.homeState).en}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
            {progress.eligible ? <Chip tone="good">योग्य / Eligible</Chip> : !progress.ageEligible ? <Chip tone="warn">Age outside 18–60</Chip> : null}
          </div>

          <div className="mt-5">
            <p className="flex items-baseline gap-2">
              <span className="text-5xl font-extrabold tabular-nums">{progress.countedDays}</span>
              <span className="text-lg font-semibold text-stone-500">/ {GOAL_DAYS} दिन / days in the last 12 months</span>
            </p>
            <div className="mt-2">
              <ProgressBar days={progress.countedDays} size="lg" showLabel={false} />
            </div>
            <p className="mt-1 text-sm text-stone-600">
              {progress.remaining > 0 ? `${progress.remaining} दिन और / ${progress.remaining} more days needed` : 'Goal reached'} · window from{' '}
              {fmtDate(progress.windowStart, true)}
            </p>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-stone-500">भरोसा / By trust level</h2>
              <p className="mt-1 text-xs text-stone-500">
                {breakdownTotal(progress.countedDays).hi} / {breakdownTotal(progress.countedDays).en}:
              </p>
              <ul className="mt-2 space-y-1.5">
                {([...LEVELS].reverse() as Level[]).map((l) => (
                  <li key={l} className="flex items-center justify-between gap-2">
                    <LevelBadge level={l} />
                    <span className="font-semibold tabular-nums">{progress.byLevel[l] ?? 0} days</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2">
                <LevelMix byLevel={progress.byLevel} legend={false} />
              </div>
              <p className="mt-1 text-[11px] text-stone-500">{BREAKDOWN_NOTE.en}</p>
            </div>
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-stone-500">राज्य / By state</h2>
              <ul className="mt-2 space-y-1.5">
                {states.length === 0 && <li className="text-sm text-stone-500">No counted days yet.</li>}
                {states.map((s) => (
                  <li key={s} className="flex items-center justify-between gap-2">
                    <span>
                      {stateName(s).hi} <span className="text-stone-500">/ {stateName(s).en}</span>
                    </span>
                    <span className="font-semibold tabular-nums">{progress.byState[s]} days</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <aside className="space-y-4">
          <div className="card space-y-2 p-5 text-sm">
            <h2 className="text-sm font-bold uppercase tracking-wider text-stone-500">संपर्क / Contact</h2>
            {phones.map((p) => (
              <p key={p.number} className="flex items-center justify-between gap-2">
                <span className="font-mono text-base">{p.number}</span>
                <Chip tone={p.active ? 'good' : 'neutral'}>{p.active ? 'Active' : 'Inactive'}</Chip>
              </p>
            ))}
            {phones.length === 0 && <p className="text-stone-500">No phone linked.</p>}
            <p className="text-stone-600">
              Calls: {DAY_NAMES[w.preferredDay] ?? w.preferredDay}, {w.preferredTime} · mode <b>{w.callMode}</b>
            </p>
            {w.referralSource && <p className="text-stone-600">Referral: {w.referralSource}</p>}
            {!deleted && (
              <Link href={`/call?worker=${w.id}`} className="btn btn-secondary mt-2 w-full text-sm">
                इस मज़दूर को कॉल करें / Call this worker
              </Link>
            )}
          </div>
          {!deleted && (
            <div className="card space-y-4 p-5">
              {decls.length > 0 && (
                <div>
                  <h2 className="text-sm font-bold uppercase tracking-wider text-stone-500">घोषणा पत्र / Declarations</h2>
                  <ul className="mt-2 space-y-1.5">
                    {decls.map((d) => (
                      <li key={d.code} className="flex flex-wrap items-center justify-between gap-2">
                        <Link href={`/declaration/${d.code}`} className="font-mono text-lg font-bold tracking-widest text-brand-700 underline underline-offset-4">
                          {d.code}
                        </Link>
                        <span className="text-xs text-stone-600">
                          {d.state} · {d.expired ? 'expired' : `valid to ${fmtDate(d.expiresAt.slice(0, 10))}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <GenerateDeclaration workerId={w.id} states={states.length ? states : w.workState ? [w.workState] : []} eligible={progress.eligible} />
              <hr className="border-stone-200" />
              <DeleteWorker workerId={w.id} name={name} />
            </div>
          )}
        </aside>
      </section>

      <section aria-labelledby="weeks-title" className="space-y-3">
        <h2 id="weeks-title" className="text-xl font-bold">
          हफ्तों का रिकॉर्ड <span className="en">/ Week timeline</span>
        </h2>
        {weeks.size === 0 && <p className="card p-4 text-stone-500">No weeks logged yet.</p>}
        <ol className="space-y-3">
          {[...weeks.entries()].map(([ws, lines]) => (
            <WeekCard key={ws} weekStart={ws} lines={lines} workerId={deleted ? null : id} />
          ))}
        </ol>
      </section>

      {contractors.length > 0 && (
        <section aria-labelledby="contractors-title" className="space-y-3">
          <h2 id="contractors-title" className="text-xl font-bold">
            ठेकेदार के नंबर <span className="en">/ Contractor numbers</span>
          </h2>
          <ul className="card divide-y divide-stone-100">
            {contractors.map((c) => (
              <li key={c.contractorId} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm" data-testid={`contractor-row-${c.contractorId}`}>
                <div>
                  <p className="font-semibold">{c.name}</p>
                  <p className="text-stone-600">
                    {c.phoneGiven ? `इस मज़दूर ने बताया / Given by this worker: ${maskPhone(c.phoneGiven)}` : 'नंबर नहीं दिया / No number from this worker'}
                    {' · '}
                    {c.trusted ? 'भरोसेमंद नंबर / Trusted number (F8)' : 'अभी भरोसेमंद नहीं / Not trusted yet (needs 3 independent workers)'}
                  </p>
                </div>
                {!deleted && !c.phoneGiven && <ContractorPhoneForm workerId={id} contractorId={c.contractorId} name={c.name} />}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="calls-title" className="space-y-3">
        <h2 id="calls-title" className="text-xl font-bold">
          कॉल लॉग <span className="en">/ Call log</span>
        </h2>
        {calls.length === 0 && <p className="card p-4 text-stone-500">No calls yet.</p>}
        <ul className="space-y-2">
          {calls.map((c) => (
            <CallItem key={c.id} c={c} />
          ))}
        </ul>
      </section>

      <section aria-labelledby="wflags-title" className="space-y-3">
        <h2 id="wflags-title" className="text-xl font-bold">
          फ़्लैग <span className="en">/ Flags</span>
        </h2>
        {reviewPending && !deleted && <ReviewCallLink workerId={id} />}
        {flags.length === 0 ? <p className="card p-4 text-stone-500">कोई फ़्लैग नहीं / No flags.</p> : <FlagList flags={flags} canResolve={!deleted} />}
      </section>
    </div>
  );
}

function WeekCard({ weekStart, lines, workerId }: { weekStart: string; lines: EntryView[]; workerId: string | null }) {
  const total = lines.reduce((s, e) => s + e.days, 0);
  const counted = lines.some((e) => e.counted);
  return (
    <li className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-stone-50 px-4 py-2.5">
        <span className="font-bold">{fmtWeek(weekStart)}</span>
        <span className="flex items-center gap-2 text-sm">
          <span className="font-semibold tabular-nums">{total} दिन / days</span>
          {counted ? <Chip tone="good">गिना गया / Counted</Chip> : <Chip>नहीं गिना / Not counted</Chip>}
        </span>
        {workerId && <RemoveWeek workerId={workerId} weekStart={weekStart} label={fmtWeek(weekStart)} />}
      </div>
      <ul className="divide-y divide-stone-100">
        {lines.map((e) => (
          <li key={e.id} className="grid gap-2 px-4 py-3 text-sm sm:grid-cols-[1.4fr_1fr_auto] sm:items-center">
            <div>
              <p className="font-semibold">
                {e.siteName ?? (e.days === 0 ? 'काम नहीं मिला / No work this week' : '—')}
                {e.siteState && <span className="ml-1 font-normal text-stone-500">({e.siteState})</span>}
              </p>
              <p className="text-stone-600">
                ठेकेदार / Contractor: {e.contractorName ?? (e.contractorUnknown ? 'unknown' : '—')}
                {e.workType && ` · ${WORK_TYPE_LABEL[e.workType]?.hi ?? e.workType} / ${WORK_TYPE_LABEL[e.workType]?.en ?? e.workType}`}
              </p>
              {!e.isConstruction && <p className="text-xs font-semibold text-amber-800">Not construction work — logged, not counted (F9)</p>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <LevelBadge level={e.level} compact />
              <VoiceMatchBadge value={e.voiceMatch} compact />
            </div>
            <span className="text-right font-bold tabular-nums">{e.days} d</span>
          </li>
        ))}
      </ul>
    </li>
  );
}

function CallItem({ c }: { c: CallRecord }) {
  return (
    <li className="card">
      <details className="group">
        <summary className="flex min-h-[52px] cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3">
          <span className="text-stone-400 transition group-open:rotate-90" aria-hidden>
            ▶
          </span>
          <span className="font-semibold">{fmtDateTime(c.startedAt)}</span>
          <Chip>
            {PURPOSE_LABEL[c.purpose]?.hi ?? c.purpose} / {PURPOSE_LABEL[c.purpose]?.en ?? c.purpose}
          </Chip>
          <Chip tone={c.outcome === 'completed' ? 'good' : c.outcome === 'in_progress' ? 'neutral' : 'warn'}>
            {OUTCOME_LABEL[c.outcome]?.en ?? c.outcome}
          </Chip>
          <span className="text-xs text-stone-500">
            {c.direction} · {c.turns.length} turns{c.sttProvider ? ` · STT ${c.sttProvider}` : ''}
            {c.extractor ? ` · ${c.extractor}` : ''}
          </span>
        </summary>
        <ol className="space-y-1.5 border-t border-stone-100 px-4 py-3 text-sm">
          {c.turns.length === 0 && <li className="text-stone-500">No answers recorded.</li>}
          {c.turns.map((t, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs text-stone-600">{t.q}</code>
              <span className="font-medium">“{t.text || '(silence)'}”</span>
              <span className="text-stone-500">→ {fmtParsed(t.parsed)}</span>
              {t.stt && <SttBadge provider={t.stt} />}
              {t.via && <span className="text-xs text-stone-500">{t.via}</span>}
            </li>
          ))}
        </ol>
      </details>
    </li>
  );
}

function FlagList({ flags, canResolve }: { flags: Flag[]; canResolve: boolean }) {
  return (
    <ul className="space-y-2">
      {flags.map((f) => (
        <li key={f.id} className="card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={f.severity} />
            <span className="font-semibold">
              {FLAG_LABEL[f.type]?.hi ?? f.type} / {FLAG_LABEL[f.type]?.en ?? f.type}
            </span>
            {f.resolvedAt && <Chip tone="good">Resolved</Chip>}
          </div>
          <p className="mt-1 text-sm text-stone-700">{f.detail}</p>
          <p className="text-xs text-stone-500">{fmtDateTime(f.createdAt)}</p>
          {canResolve && !f.resolvedAt && <ResolveFlag flagId={f.id} workerId={f.workerId} type={f.type} />}
        </li>
      ))}
    </ul>
  );
}

