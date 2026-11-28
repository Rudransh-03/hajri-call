import Link from 'next/link';
import type { Metadata } from 'next';
import QRCode from 'qrcode';
import { TID } from '@/contracts';
import { logAccess, type DeclarationSnapshot } from '@/domain/declaration';
import { config } from '@/lib/config';
import { log } from '@/lib/logger';
import { LevelBadge } from '@/components/badges';
import { CodeProblem, CodeWithdrawn, LiveFlags } from '@/components/declaration/CodeProblem';
import { flagsRaisedSince, lookupCode } from '@/components/declaration/status';
import { PrintButton } from '@/components/declaration/PrintButton';
import { pageRequestInfo } from '@/components/declaration/request';
import { BREAKDOWN_LABEL, BREAKDOWN_NOTE, BREAKDOWN_ORDER, breakdownTotal } from '@/components/declaration/breakdown';
import { FLAG_LABEL, WORK_TYPE_LABEL, fmtDate, fmtDateTime, stateName } from '@/components/labels';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Declaration', robots: { index: false } };


export default async function DeclarationPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const code = decodeURIComponent(raw).trim().toUpperCase();
  const found = lookupCode(code);
  if (found.kind === 'withdrawn') return <CodeWithdrawn code={found.code} />;
  if (found.kind === 'not_found') return <CodeProblem code={found.code} />;
  const rec = found.rec;
  if (found.kind === 'expired') return <CodeProblem code={rec.code} expired expiredOn={fmtDateTime(rec.expiresAt)} />;
  const later = flagsRaisedSince(rec.workerId, rec.createdAt);

  const req = await pageRequestInfo();
  try {
    logAccess(rec.code, 'view', req.ip, req.ua);
  } catch (e) {
    log.warn('declaration.log_failed', { code: rec.code, error: String(e) });
  }

  const base = (config.publicBaseUrl || req.origin || '').replace(/\/+$/, '');
  const verifyUrl = `${base}/verify/${rec.code}`;
  const qrSvg = await QRCode.toString(verifyUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', width: 132 });
  const s = rec.snapshot;
  const cert = s.mode === 'contractor_certificate';

  return (
    <div className="space-y-4">
      <div className="no-print mx-auto flex max-w-[210mm] flex-wrap items-center justify-between gap-3">
        <Link href="/csc" className="font-semibold text-brand-700 underline-offset-4 hover:underline">
          ← CSC
        </Link>
        <p className="text-sm text-stone-600">
          केवल पढ़ने के लिए · हर देखना/प्रिंट दर्ज होता है <span className="en">/ Read-only · every view and print is logged</span>
        </p>
        <PrintButton code={rec.code} />
      </div>

      <article data-testid={TID.declarationPage} data-mode={s.mode} className="sheet mx-auto max-w-[210mm] bg-white p-6 text-[13px] leading-snug text-black shadow-lg ring-1 ring-stone-200 sm:p-[12mm]">
        {/* header */}
        <header className="flex flex-col gap-4 border-b-2 border-black pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            {cert ? (
              <>
                <h1 className="text-xl font-extrabold sm:text-2xl">रोज़गार प्रमाण पत्र: 90 दिन निर्माण कार्य</h1>
                <p className="text-base font-semibold">Certificate of Employment for 90 days of Construction Work</p>
              </>
            ) : (
              <>
                <h1 className="text-xl font-extrabold sm:text-2xl">स्व-घोषणा पत्र: 90 दिन निर्माण कार्य</h1>
                <p className="text-base font-semibold">Self-Declaration of 90 Days of Construction Work</p>
              </>
            )}
            <p className="mt-1 text-xs text-stone-700">
              भवन एवं अन्य सन्निर्माण कर्मकार अधिनियम, 1996, धारा 12 · BOCW Act 1996, Sec. 12 — {stateName(s.state).hi} / {stateName(s.state).en}
            </p>
            <p className="text-xs text-stone-700">
              दिनांक / As of: {fmtDate(s.asOf, true)} · 12 माह की अवधि / 12-month window: {fmtDate(s.windowStart, true)} – {fmtDate(s.asOf, true)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end">
            <div data-testid={TID.declarationQr} className="h-[132px] w-[132px]" aria-label={`QR code linking to ${verifyUrl}`} dangerouslySetInnerHTML={{ __html: qrSvg }} />
            <div className="sm:text-right">
              <p className="text-[10px] font-semibold uppercase tracking-wider">कोड / Code</p>
              <p className="font-mono text-3xl font-extrabold tracking-[0.15em]">{rec.code}</p>
              <p className="font-mono text-[10px]">Hash {rec.recordHash.slice(0, 12)}</p>
            </div>
          </div>
        </header>

        {/* worker */}
        <Section hi="कर्मकार का विवरण" en="Worker details">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
            <Field hi="नाम (जैसा बोला)" en="Name (as spoken)" value={<span className="text-base font-bold">{s.worker.nameSpoken}</span>} extra={s.worker.nameLatin && s.worker.nameLatin !== s.worker.nameSpoken ? s.worker.nameLatin : null} />
            <Field hi="पिता का नाम" en="Father's name" value={s.worker.fatherNameSpoken ?? '—'} />
            <Field hi="उम्र" en="Age (stated)" value={s.worker.age ?? '—'} />
            <Field hi="मोबाइल (आधार से जुड़ा)" en="Mobile (Aadhaar-linked)" value={<span className="font-mono text-base font-bold">{s.worker.phone ?? '—'}</span>} />
            <Field hi="गाँव" en="Village" value={s.worker.village ?? '—'} />
            <Field hi="ज़िला" en="District" value={s.worker.district ?? '—'} />
            <Field hi="गृह राज्य" en="Home state" value={stateLabel(s.worker.homeState)} />
            <Field hi="कार्य राज्य" en="Work state" value={stateLabel(s.worker.workState)} />
          </dl>
        </Section>

        {/* entries */}
        <Section hi="काम का रिकॉर्ड" en="Work record (from weekly phone calls)">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-y border-black bg-stone-100">
                  <Th hi="हफ्ता" en="Week (from–to)" />
                  <Th hi="साइट / जगह" en="Site / location" />
                  <Th hi="ठेकेदार" en="Contractor" />
                  <Th hi="काम" en="Work type" />
                  <Th hi="दिन" en="Days" right />
                  <Th hi="पुष्टि" en="Confirmation" />
                </tr>
              </thead>
              <tbody>
                {s.entries.map((e, i) => (
                  <tr key={i} className={`avoid-break border-b border-stone-300 align-top ${e.counted ? '' : 'text-stone-500'}`}>
                    <td className="whitespace-nowrap py-1.5 pr-2">
                      {fmtDate(e.weekStart)} – {fmtDate(e.weekEnd, true)}
                    </td>
                    <td className="py-1.5 pr-2">
                      {e.siteName ?? '—'}
                      {(e.siteDistrict || e.siteState) && (
                        <span className="block text-[11px] text-stone-600">{[e.siteDistrict, e.siteState].filter(Boolean).join(', ')}</span>
                      )}
                      {!e.counted && <span className="block text-[11px] font-semibold">{e.isConstruction ? 'Other state — not counted' : 'Not construction — not counted'}</span>}
                    </td>
                    <td className="py-1.5 pr-2">
                      {e.contractorName ?? '—'}
                      {e.contractorPhone && <span className="block font-mono text-[11px]">{e.contractorPhone}</span>}
                    </td>
                    <td className="py-1.5 pr-2">{e.workType ? `${WORK_TYPE_LABEL[e.workType]?.hi ?? e.workType} / ${WORK_TYPE_LABEL[e.workType]?.en ?? e.workType}` : '—'}</td>
                    <td className="py-1.5 pr-2 text-right font-bold tabular-nums">{e.days}</td>
                    <td className="py-1.5">
                      <LevelBadge level={e.level} compact />
                    </td>
                  </tr>
                ))}
                {s.entries.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-3 text-center">
                      No entries in the 12-month window.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Section>

        {/* totals */}
        <Section hi="कुल" en="Totals">
          <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
            <div className="rounded-lg border-2 border-black px-4 py-2 text-center">
              <p className="text-[11px] font-semibold">पिछले 12 माह में गिने गए दिन / Counted days, last 12 months</p>
              <p className="text-4xl font-extrabold tabular-nums">
                <span data-testid={TID.declarationTotal}>{s.totals.countedDays}</span>
              </p>
            </div>
            <div className="self-center">
              <p className="text-[12px] font-bold" data-testid="declaration-breakdown-total">
                {breakdownTotal(s.totals.countedDays).hi} / {breakdownTotal(s.totals.countedDays).en}:
              </p>
              <dl className="mt-0.5 space-y-0.5 border-l-2 border-black pl-3">
                {BREAKDOWN_ORDER.map((l) => (
                  <Row key={l} label={`${BREAKDOWN_LABEL[l].hi} / ${BREAKDOWN_LABEL[l].en}`} value={`${s.totals.byLevel[l] ?? 0} दिन / days`} />
                ))}
              </dl>
              <p className="mt-1 text-[10.5px] text-stone-700">
                {BREAKDOWN_NOTE.hi} / {BREAKDOWN_NOTE.en}
              </p>
              <dl className="mt-1.5 grid grid-cols-3 gap-x-4">
                <Row label="साइटें / Sites" value={s.totals.sites} />
                <Row label="ठेकेदार / Contractors" value={s.totals.contractors} />
                <Row label="हफ्ते / Weeks" value={s.totals.weeks} />
              </dl>
            </div>
          </div>
          {Object.keys(s.totals.byState).length > 1 && (
            <p className="mt-2 text-[12px]">
              राज्यवार / By state:{' '}
              {Object.entries(s.totals.byState)
                .map(([st, d]) => `${stateName(st).en} ${d}`)
                .join(' · ')}
              {s.countsOtherStates ? ' (this state counts days worked in other states)' : ''}
            </p>
          )}
          <p className="mt-1 text-[11px] text-stone-700">
            Trust levels: contractor confirmed = the contractor’s verified phone said yes; co-worker confirmed = 2+ independent workers logged the same site and week. The
            board officer decides eligibility.
          </p>
        </Section>

        {/* flags */}
        <Section hi="जाँच संकेत" en="Review flags">
          {s.flags.length === 0 ? (
            <p>कोई खुला संकेत नहीं / No open flags.</p>
          ) : (
            <ul className="list-disc pl-5">
              {s.flags.map((f, i) => (
                <li key={i}>
                  <b>{FLAG_LABEL[f.type as keyof typeof FLAG_LABEL]?.en ?? f.type}</b> ({f.severity}){f.detail ? `: ${f.detail}` : ''}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2">
            <LiveFlags flags={later} withDetail testId="declaration-live-flags" />
          </div>
        </Section>

        {/* declaration / certificate */}
        {cert ? <CertificateBlock s={s} /> : <SelfDeclarationBlock />}

        <footer className="mt-6 border-t border-black pt-2 text-[11px]">
          <p className="font-semibold">
            Generated by Hajri Call from {s.calls.count} recorded phone calls between {fmtDate(s.calls.first, true)} and {fmtDate(s.calls.last, true)}.
          </p>
          <p>
            Verify / सत्यापन: <span className="font-mono">{verifyUrl}</span> · Record hash <span className="font-mono">{rec.recordHash.slice(0, 12)}</span> · Valid until{' '}
            {fmtDateTime(rec.expiresAt)}
          </p>
          {s.ruleNotes && <p className="text-stone-600">State rule: {s.ruleNotes}</p>}
        </footer>
      </article>
    </div>
  );
}

function stateLabel(code: string | null): string {
  if (!code) return '—';
  const n = stateName(code);
  return `${n.hi} / ${n.en}`;
}

function Section({ hi, en, children }: { hi: string; en: string; children: React.ReactNode }) {
  return (
    <section className="avoid-break mt-4">
      <h2 className="mb-1.5 border-b border-stone-400 pb-0.5 text-[14px] font-bold">
        {hi} <span className="block text-[11px] font-semibold text-stone-600 sm:inline">/ {en}</span>
      </h2>
      {children}
    </section>
  );
}

function Field({ hi, en, value, extra }: { hi: string; en: string; value: React.ReactNode; extra?: string | null }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 border-b border-dotted border-stone-300 py-0.5">
      <dt className="text-[11px] text-stone-700">
        {hi} / {en}:
      </dt>
      <dd className="font-semibold">
        {value}
        {extra && <span className="ml-2 font-normal text-stone-600">({extra})</span>}
      </dd>
    </div>
  );
}

function Th({ hi, en, right }: { hi: string; en: string; right?: boolean }) {
  return (
    <th className={`py-1 pr-2 font-bold ${right ? 'text-right' : ''}`}>
      {hi}
      <span className="block text-[10px] font-semibold text-stone-600">{en}</span>
    </th>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-2 border-b border-dotted border-stone-300 text-[12px]">
      <dt>{label}</dt>
      <dd className="font-bold tabular-nums">{value}</dd>
    </div>
  );
}

function SignBox({ hi, en, tall }: { hi: string; en: string; tall?: boolean }) {
  return (
    <div className="flex flex-col">
      <div className={`${tall ? 'h-28' : 'h-14'} border-2 border-black`} />
      <p className="mt-1 text-[11px] font-semibold">
        {hi} / {en}
      </p>
    </div>
  );
}

function Line({ hi, en, value }: { hi: string; en: string; value?: string }) {
  return (
    <div>
      <p className="min-h-[1.5rem] border-b border-black pb-0.5 font-semibold">{value ?? ''}</p>
      <p className="mt-0.5 text-[11px]">
        {hi} / {en}
      </p>
    </div>
  );
}

function SelfDeclarationBlock() {
  return (
    <section className="avoid-break mt-5 rounded-lg border-2 border-black p-4">
      <h2 className="text-[14px] font-bold">घोषणा / Declaration</h2>
      <p className="mt-1 text-[14px] font-semibold">मैं घोषणा करता/करती हूँ कि ऊपर दी गई जानकारी सही है।</p>
      <p className="text-[13px]">I declare that the above information is true.</p>
      <div className="mt-4 grid grid-cols-[110px_1fr] gap-4 sm:grid-cols-[130px_1fr]">
        <SignBox hi="अंगूठे का निशान" en="Thumb impression" tall />
        <div className="grid content-end gap-4">
          <Line hi="हस्ताक्षर" en="Signature" />
          <div className="grid grid-cols-2 gap-4">
            <Line hi="दिनांक" en="Date" />
            <Line hi="स्थान" en="Place" />
          </div>
        </div>
      </div>
    </section>
  );
}

function CertificateBlock({ s }: { s: DeclarationSnapshot }) {
  const c = s.certificateContractor;
  const workerName = s.worker.nameLatin ? `${s.worker.nameSpoken} (${s.worker.nameLatin})` : s.worker.nameSpoken;
  return (
    <section className="avoid-break mt-5 space-y-4">
      <div className="rounded-lg border-2 border-black p-4">
        <h2 className="text-[14px] font-bold">ठेकेदार का प्रमाण / Contractor’s certificate</h2>
        <p className="mt-1 text-[13px]">
          मैं, <b>{c?.name ?? '________________'}</b>, प्रमाणित करता हूँ कि <b>{workerName}</b> ने ऊपर लिखी साइटों पर मेरे अधीन निर्माण कार्य किया।
        </p>
        <p className="text-[13px]">
          I, <b>{c?.name ?? '________________'}</b>, certify that <b>{workerName}</b> did construction work under me at the sites above
          {c ? ` for ${c.days} days` : ''} in the last 12 months.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Line hi="ठेकेदार का नाम" en="Contractor name" value={c?.name} />
          <Line hi="मोबाइल" en="Mobile" value={c?.phone ?? undefined} />
          <Line hi="ठेकेदार के हस्ताक्षर / मुहर" en="Contractor signature / seal" />
          <Line hi="दिनांक" en="Date" />
        </div>
      </div>
      <div className="rounded-lg border border-black p-4">
        <p className="text-[13px] font-semibold">मैं घोषणा करता/करती हूँ कि ऊपर दी गई जानकारी सही है। / I declare that the above information is true.</p>
        <div className="mt-3 grid grid-cols-[110px_1fr] gap-4">
          <SignBox hi="कर्मकार का अंगूठा" en="Worker’s thumb" tall />
          <div className="grid content-end gap-4">
            <div className="grid grid-cols-2 gap-4">
              <Line hi="दिनांक" en="Date" />
              <Line hi="स्थान" en="Place" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
