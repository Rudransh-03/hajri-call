'use client';
/** /worker/[id] actions: generate declaration (POST) and delete worker (DELETE, in-page confirm modal). */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

async function readError(res: Response): Promise<string> {
  const data = (await res.json().catch(() => null)) as { error?: string; detail?: string } | null;
  return data?.error ? (data.detail ? `${data.error} — ${data.detail}` : data.error) : `HTTP ${res.status}`;
}

export function GenerateDeclaration({ workerId, states, eligible }: { workerId: string; states: string[]; eligible: boolean }) {
  const [state, setState] = useState(states[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/workers/${encodeURIComponent(workerId)}/declaration`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(state ? { state } : {}),
      });
      if (!res.ok) throw new Error(await readError(res));
      const data = (await res.json()) as { code: string };
      setCode(data.code);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {states.length > 1 && (
        <div>
          <label htmlFor="decl-state" className="label">
            राज्य <span className="en">/ State (one declaration per state)</span>
          </label>
          <select id="decl-state" value={state} onChange={(e) => setState(e.target.value)} className="field">
            {states.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      )}
      <button type="button" onClick={generate} disabled={busy} className="btn btn-primary w-full" data-testid="generate-declaration">
        {busy ? 'बन रहा है… / Generating…' : 'घोषणा पत्र बनाएँ / Generate declaration'}
      </button>
      {!eligible && !code && (
        <p className="text-xs text-stone-600">Not yet eligible (needs 90 counted days and age 18–60). The board officer decides; the server may refuse.</p>
      )}
      {code && (
        <div className="rounded-xl border-2 border-brand-600 bg-brand-50 p-4" role="status">
          <p className="text-xs font-bold uppercase tracking-wider text-brand-800">कोड / Code</p>
          <p className="font-mono text-4xl font-extrabold tracking-[0.18em]" data-testid="worker-declaration-code">
            {code}
          </p>
          <Link href={`/declaration/${code}`} className="mt-1 inline-block font-semibold text-brand-700 underline underline-offset-4">
            घोषणा पत्र खोलें / Open declaration →
          </Link>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-900">
          {error}
        </p>
      )}
    </div>
  );
}

export function DeleteWorker({ workerId, name }: { workerId: string; name: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy]);

  const del = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/workers/${encodeURIComponent(workerId)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await readError(res));
      setDone(true);
      setOpen(false);
      router.refresh();
      setTimeout(() => router.push('/dashboard'), 1200);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <p role="status" className="rounded-xl bg-stone-900 p-3 text-sm font-semibold text-white">
        डेटा हटा दिया गया / Personal data deleted. Returning to the dashboard…
      </p>
    );
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn btn-danger w-full" data-testid="delete-worker">
        मज़दूर हटाएँ / Delete worker
      </button>
      {error && (
        <p role="alert" className="mt-2 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-900">
          {error}
        </p>
      )}
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={() => !busy && setOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="del-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="del-title" className="text-xl font-bold">
              {name} का डेटा हटाएँ? <span className="block text-base font-semibold text-stone-500">Delete {name}’s personal data?</span>
            </h2>
            <p className="mt-3 text-sm text-stone-700">
              Calls stop and personal data is deleted (E31, DPDP). Only anonymised counts are kept. This cannot be undone.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button ref={cancelRef} type="button" onClick={() => setOpen(false)} disabled={busy} className="btn btn-secondary">
                नहीं / Cancel
              </button>
              <button type="button" onClick={del} disabled={busy} className="btn btn-danger" data-testid="confirm-delete">
                {busy ? 'हटा रहे हैं… / Deleting…' : 'हाँ, हटाएँ / Yes, delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
