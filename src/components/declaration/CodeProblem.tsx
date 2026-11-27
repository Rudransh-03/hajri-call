import Link from 'next/link';

/** Friendly page for an unknown or expired declaration code (E35); never a 500. */
export function CodeProblem({ code, expired, expiredOn }: { code: string; expired?: boolean; expiredOn?: string }) {
  return (
    <div className="card mx-auto max-w-lg p-6 text-center" role="alert">
      <p className="font-mono text-2xl font-bold tracking-[0.2em] text-stone-500">{code || '——————'}</p>
      <h1 className="mt-3 text-2xl font-extrabold">code galat ya purana hai</h1>
      <p className="text-lg font-semibold text-stone-600">कोड गलत या पुराना है / Code wrong or expired</p>
      <p className="mt-3 text-stone-700">
        {expired
          ? `This code expired${expiredOn ? ` on ${expiredOn}` : ''}. The worker can give a missed call and say “code” to get a fresh one.`
          : 'Check the 6 characters again. Codes never use 0, O, 1 or I.'}
      </p>
      <Link href="/csc" className="btn btn-primary mt-5">
        कोड दोबारा डालें / Enter code again
      </Link>
    </div>
  );
}
