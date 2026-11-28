import type { Metadata } from 'next';
import type { Level } from '@/contracts';
import { TID } from '@/contracts';
import { repo } from '@/db/repo';
import { logAccess } from '@/domain/declaration';
import { log } from '@/lib/logger';
import { LevelBadge } from '@/components/badges';
import { CodeProblem, CodeWithdrawn, LiveFlags } from '@/components/declaration/CodeProblem';
import { flagsRaisedSince, lookupCode } from '@/components/declaration/status';
import { pageRequestInfo } from '@/components/declaration/request';
import { BREAKDOWN_LABEL, BREAKDOWN_NOTE, BREAKDOWN_ORDER, breakdownTotal } from '@/components/declaration/breakdown';
import { fmtDate, fmtDateTime, stateName } from '@/components/labels';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Verify', robots: { index: false } };

const IST_MS = 330 * 60 * 1000;

/** Initials only, e.g. 'R. K.' (§4.10: no full name). */
function initialsOf(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => `${Array.from(p)[0]?.toUpperCase() ?? ''}.`)
      .join(' ') || '—'
  );
}

export default async function VerifyPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const code = decodeURIComponent(raw).trim().toUpperCase();
  const found = lookupCode(code);
  if (found.kind === 'withdrawn') return <CodeWithdrawn code={found.code} />;
  if (found.kind === 'not_found') return <CodeProblem code={found.code} />;
  // Expired codes still show the record (marked expired): the inspector may scan an old print.
  const rec = found.rec;
  const later = flagsRaisedSince(rec.workerId, rec.createdAt);

  const req = await pageRequestInfo();
  try {
    logAccess(rec.code, 'verify', req.ip, req.ua);
  } catch (e) {
    log.warn('verify.log_failed', { code: rec.code, error: String(e) });
  }

  const s = rec.snapshot;
  const last4 = s.worker.phone ? s.worker.phone.replace(/\D/g, '').slice(-4) : null;
  // Call dates (date only) up to the snapshot date; the snapshot keeps first/last if the record is gone.
  let callDates: string[] = [];
  try {
    callDates = [
      ...new Set(
        repo
          .listCalls(rec.workerId)
          .filter((c) => c.outcome === 'completed')
          .map((c) => new Date(Date.parse(c.startedAt) + IST_MS).toISOString().slice(0, 10))
          .filter((d) => d <= s.asOf),
      ),
    ].sort();
  } catch {
    callDates = [s.calls.first, s.calls.last].filter((d): d is string => !!d);
  }
  const weeks = s.entries;
  // Trust can only go up after issue (e.g. the contractor said "haan" on his weekly call): show the live level per week.
  const RANK: Record<Level, number> = { self_declared: 0, coworker_confirmed: 1, contractor_confirmed: 2 };
  const liveByWeek = new Map<string, Level>();
  try {
    for (const e of repo.listEntries(rec.workerId)) {
      const cur = liveByWeek.get(e.weekStart);
      if (!cur || RANK[e.level] > RANK[cur]) liveByWeek.set(e.weekStart, e.level);
    }
  } catch {
    /* record withdrawn: snapshot only */
  }
  const upgradeOf = (weekStart: string, level: Level): Level | null => {
    const live = liveByWeek.get(weekStart);
    return live && RANK[live] > RANK[level] ? live : null;
  };
  const upgradedDays = weeks.reduce((n, e) => n + (e.counted && upgradeOf(e.weekStart, e.level) ? e.days : 0), 0);

  return (
    <div data-testid={TID.verifyPage} className="mx-auto max-w-md space-y-4">
      <header className="card p-5">
        <p className="text-xs font-bold uppercase tracking-wider text-stone-500">सत्यापन / Inspector verification</p>
        <h1 className="mt-1 font-mono text-3xl font-extrabold tracking-[0.15em]">{rec.code}</h1>
        {rec.expired ? (
          <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-900">
            कोड पुराना है / Code expired {fmtDateTime(rec.expiresAt)}. The record below is what was issued.
          </p>
        ) : (
          <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">
            मान्य / Valid until {fmtDateTime(rec.expiresAt)}
          </p>
        )}
        <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
          <div>
            <dt className="text-stone-500">कर्मकार / Worker</dt>
            <dd className="text-lg font-bold">{initialsOf(s.worker.nameLatin || s.worker.nameSpoken)}</dd>
          </div>
          <div>
            <dt className="text-stone-500">मोबाइल / Mobile</dt>
            <dd className="font-mono text-lg font-bold">{last4 ? `xxxxxx${last4}` : '—'}</dd>
          </div>
          <div>
            <dt className="text-stone-500">राज्य / State</dt>
            <dd className="font-semibold">
              {stateName(s.state).hi} / {stateName(s.state).en}
            </dd>
          </div>
          <div>
            <dt className="text-stone-500">प्रकार / Type</dt>
            <dd className="font-semibold">{s.mode === 'contractor_certificate' ? 'Contractor certificate' : 'Self-declaration'}</dd>
          </div>
        </dl>
      </header>

      <section className="card p-5">
        <p className="flex items-baseline gap-2">
          <span className="text-5xl font-extrabold tabular-nums">{s.totals.countedDays}</span>
          <span className="font-semibold text-stone-600">दिन / counted days (12 months)</span>
        </p>
        <p className="mt-3 text-sm font-semibold" data-testid="verify-breakdown-total">
          {breakdownTotal(s.totals.countedDays).hi} / {breakdownTotal(s.totals.countedDays).en}:
        </p>
        <ul className="mt-1.5 space-y-1.5 text-sm">
          {BREAKDOWN_ORDER.map((l) => (
            <li key={l} className="flex items-center justify-between gap-3 border-l-2 border-stone-300 pl-3">
              <span>
                {BREAKDOWN_LABEL[l].hi} / {BREAKDOWN_LABEL[l].en}
              </span>
              <b className="tabular-nums">{s.totals.byLevel[l] ?? 0}</b>
            </li>
          ))}
          <li className="text-xs text-stone-500">
            {BREAKDOWN_NOTE.hi} / {BREAKDOWN_NOTE.en}
          </li>
          {upgradedDays > 0 && (
            <li className="flex items-center justify-between text-emerald-800" data-testid="verify-upgraded-since">
              <span>जारी होने के बाद पुष्टि / Confirmed since issue</span>
              <b className="tabular-nums">+{upgradedDays}</b>
            </li>
          )}
          <li className="flex items-center justify-between border-t border-stone-200 pt-1.5">
            <span>खुले संकेत (जारी करते समय) / Open flags at issue</span>
            <b className="tabular-nums">{s.flags.length}</b>
          </li>
          <li className="flex items-center justify-between">
            <span>बाद में उठे संकेत / Flags raised since</span>
            <b data-testid="verify-flags-since" className={`tabular-nums ${later.length ? 'text-amber-800' : ''}`}>
              {later.length}
            </b>
          </li>
        </ul>
        <div className="mt-3">
          <LiveFlags flags={later} testId="verify-live-flags" />
        </div>
      </section>

      <section className="card p-5">
        <h2 className="font-bold">
          हफ्ते <span className="en">/ Weeks</span>
        </h2>
        <ol data-testid={TID.verifyWeeks} className="mt-2 divide-y divide-stone-100 text-sm">
          {weeks.map((e, i) => (
            <li key={i} className={`flex items-start justify-between gap-2 py-2 ${e.counted ? '' : 'opacity-60'}`}>
              <div>
                <p className="font-semibold">
                  {fmtDate(e.weekStart)} – {fmtDate(e.weekEnd, true)}
                </p>
                <p className="text-stone-600">{[e.siteDistrict, stateName(e.siteState).en].filter(Boolean).join(', ') || '—'}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {upgradeOf(e.weekStart, e.level) ? (
                    <>
                      <LevelBadge level={upgradeOf(e.weekStart, e.level)!} compact />
                      <span className="text-xs text-emerald-800">जारी होने के बाद / since issue</span>
                    </>
                  ) : (
                    <LevelBadge level={e.level} compact />
                  )}
                </div>
              </div>
              <span className="text-lg font-bold tabular-nums">{e.days} d</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="card p-5 text-sm">
        <h2 className="font-bold">
          कॉल की तारीखें <span className="en">/ Call dates</span>
        </h2>
        <p className="mt-1 text-stone-700">{callDates.length ? callDates.map((d) => fmtDate(d, true)).join(' · ') : '—'}</p>
        <p className="mt-1 text-stone-500">{s.calls.count} recorded calls. Audio is never shown here.</p>
      </section>

      <section className="card p-5 text-sm">
        <h2 className="font-bold">
          रिकॉर्ड हैश <span className="en">/ Record hash (sha256)</span>
        </h2>
        <p data-testid={TID.verifyHash} className="mt-1 break-all font-mono text-[13px]">
          {rec.recordHash}
        </p>
        <p className="mt-1 text-stone-500">The first 12 characters are printed on the declaration. Issued {fmtDateTime(rec.createdAt)}.</p>
      </section>

      <p className="px-1 text-xs text-stone-500">
        Public summary: initials, last 4 digits and area only — no full name, phone number or audio. Sites are shown at district level.
      </p>
    </div>
  );
}
