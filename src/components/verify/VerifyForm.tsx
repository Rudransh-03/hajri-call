'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

const ALLOWED = /[A-HJ-NP-Z2-9]/; // codes never contain 0/O/1/I (E35)

/** Inspector code entry: normalises like /csc, then opens the public record at /verify/<CODE>. */
export function VerifyForm() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onChange = (raw: string) => {
    const up = raw.toUpperCase().replace(/[\s-]/g, '');
    setCode(Array.from(up).filter((ch) => ALLOWED.test(ch)).join('').slice(0, 6));
    setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) {
      setError('पूरा 6 अक्षर का कोड लिखिए / Enter the full 6-character code');
      return;
    }
    router.push(`/verify/${code}`);
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <label htmlFor="verify-code" className="label text-base">
        6 अक्षर का कोड <span className="en">/ 6-character code</span>
      </label>
      <input
        id="verify-code"
        data-testid="verify-input"
        value={code}
        onChange={(e) => onChange(e.target.value)}
        autoFocus
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={12}
        placeholder="HJ7K2P"
        aria-invalid={!!error}
        className="field min-h-[72px] text-center font-mono text-4xl font-extrabold uppercase tracking-[0.3em] placeholder:text-stone-300"
      />
      <button type="submit" data-testid="verify-submit" className="btn btn-primary min-h-[56px] w-full text-lg">
        रिकॉर्ड देखें / View record
      </button>
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-center text-base font-bold text-red-900">
          {error}
        </p>
      )}
    </form>
  );
}
