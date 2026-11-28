import Link from 'next/link';
import { FLAG_LABEL, fmtDateTime } from '@/components/labels';
import type { LiveFlag } from './status';

/** Friendly page for an unknown or expired declaration code (E35); never a 500. */
export function CodeProblem({ code, expired, expiredOn }: { code: string; expired?: boolean; expiredOn?: string }) {
  return (
    <div className="card mx-auto max-w-lg p-6 text-center" role="alert" data-code-state={expired ? 'expired' : 'not_found'}>
      <p className="font-mono text-2xl font-bold tracking-[0.2em] text-stone-500">{code || '——————'}</p>
      {expired ? (
        <>
          <h1 className="mt-3 text-2xl font-extrabold">कोड की मियाद ख़त्म हो गई</h1>
          <p className="text-lg font-semibold text-stone-600">Code expired{expiredOn ? ` on ${expiredOn}` : ''}</p>
          <p className="mt-3 text-stone-700">
            कोड 30 दिन चलता है। नया कोड कर्मकार की अगली हफ़्ते की कॉल पर मिलेगा, या किसी भी कॉल पर “code” बोलने पर।
          </p>
          <p className="mt-1 text-stone-700">
            Codes are valid for 30 days. The worker gets a new code on his next weekly call, or by saying “code” on any call (a missed call
            starts one). His record is safe; only the code expired.
          </p>
        </>
      ) : (
        <>
          <h1 className="mt-3 text-2xl font-extrabold">code galat ya purana hai</h1>
          <p className="text-lg font-semibold text-stone-600">कोड गलत या पुराना है / Code wrong or expired</p>
          <p className="mt-3 text-stone-700">Check the 6 characters again. Codes never use 0, O, 1 or I.</p>
        </>
      )}
      <Link href="/csc" className="btn btn-primary mt-5">
        कोड दोबारा डालें / Enter code again
      </Link>
    </div>
  );
}

/** The worker withdrew consent (E31): his personal data is deleted, so nothing personal is shown. */
export function CodeWithdrawn({ code }: { code: string }) {
  return (
    <div className="card mx-auto max-w-lg p-6 text-center" role="alert" data-code-state="withdrawn">
      <p className="font-mono text-2xl font-bold tracking-[0.2em] text-stone-500">{code || '——————'}</p>
      <h1 className="mt-3 text-2xl font-extrabold">रिकॉर्ड कर्मकार ने वापस ले लिया है</h1>
      <p className="text-lg font-semibold text-stone-600">Record withdrawn by the worker</p>
      <p className="mt-3 text-stone-700">
        कर्मकार के कहने पर उसकी निजी जानकारी हटा दी गई है। यह घोषणा पत्र अब मान्य नहीं है।
      </p>
      <p className="mt-1 text-stone-700">
        At the worker’s request his personal data was deleted (DPDP). This declaration is no longer valid and no personal details are
        shown.
      </p>
      <Link href="/csc" className="btn btn-secondary mt-5">
        ← CSC
      </Link>
    </div>
  );
}

/**
 * Flags raised after the declaration was issued (E37). `withDetail` shows the flag text (print view,
 * which already carries full personal data); /verify shows only the type and date.
 */
export function LiveFlags({ flags, withDetail, testId }: { flags: LiveFlag[]; withDetail?: boolean; testId?: string }) {
  if (flags.length === 0) return null;
  return (
    <div data-testid={testId} className="rounded-lg border-2 border-amber-400 bg-amber-50 p-3 text-amber-950">
      <p className="font-bold">
        इस घोषणा के बाद उठे संकेत <span className="font-semibold">/ Flags raised after this declaration was issued</span> ({flags.length})
      </p>
      <ul className="mt-1.5 space-y-1">
        {flags.map((f, i) => (
          <li key={i}>
            <b>
              {FLAG_LABEL[f.type as keyof typeof FLAG_LABEL]?.hi ?? f.type} / {FLAG_LABEL[f.type as keyof typeof FLAG_LABEL]?.en ?? f.type}
            </b>{' '}
            · {fmtDateTime(f.createdAt)}
            {withDetail && f.detail ? <span className="block text-sm text-amber-900">{f.detail}</span> : null}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs">
        The printed record is frozen at issue; these came later. The board officer decides — an objection does not delete any entry.
      </p>
    </div>
  );
}
