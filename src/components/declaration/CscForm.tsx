'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { TID } from '@/contracts';

const ALLOWED = /[A-HJ-NP-Z2-9]/; // no 0/O/1/I (E35)

export function CscForm() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onChange = (raw: string) => {
    const up = raw.toUpperCase().replace(/[\s-]/g, '');
    const kept = Array.from(up).filter((ch) => ALLOWED.test(ch)).join('').slice(0, 6);
    setHint(/[0O1I]/.test(up) ? 'कोड में 0, O, 1 या I नहीं होते / Codes never contain 0, O, 1 or I' : null);
    setError(null);
    setCode(kept);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (code.length !== 6) {
      setError('code galat ya purana hai / Code wrong or expired');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/csc/lookup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; code?: string; error?: string } | null;
      if (res.ok && data?.code) {
        router.push(`/declaration/${data.code}`);
        return;
      }
      // 429 (rate limit) and 410 (expired / withdrawn) carry a specific message; unknown codes stay generic (E35).
      setError((res.status === 429 || res.status === 410) && data?.error ? data.error : 'code galat ya purana hai / Code wrong or expired');
    } catch {
      setError('Server se sampark nahi hua / Could not reach the server');
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <label htmlFor="csc-code" className="label text-base">
        6 अक्षर का कोड <span className="en">/ 6-character code</span>
      </label>
      <input
        id="csc-code"
        data-testid={TID.cscInput}
        value={code}
        onChange={(e) => onChange(e.target.value)}
        autoFocus
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        inputMode="text"
        maxLength={12}
        placeholder="HJ7K2P"
        aria-describedby="csc-help"
        aria-invalid={!!error}
        className="field min-h-[72px] text-center font-mono text-4xl font-extrabold uppercase tracking-[0.3em] placeholder:text-stone-300"
      />
      <p id="csc-help" className="text-sm text-stone-600">
        {hint ?? 'Capital letters and digits 2–9. Spaces are removed automatically.'}
      </p>
      <button type="submit" data-testid={TID.cscSubmit} disabled={busy} className="btn btn-primary min-h-[56px] w-full text-lg">
        {busy ? 'खोज रहे हैं… / Looking up…' : 'घोषणा पत्र खोलें / Open declaration'}
      </button>
      {error && (
        <p role="alert" data-testid={TID.cscError} className="rounded-xl bg-red-50 p-3 text-center text-base font-bold text-red-900">
          {error}
        </p>
      )}
    </form>
  );
}
