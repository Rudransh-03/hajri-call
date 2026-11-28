'use client';
/**
 * Helper review on /worker/[id] (a worker disputed older weeks at the 90-day summary):
 *  - RemoveWeek: void one wrong week with a written reason (logged in review_log);
 *  - ResolveFlag: close a flag with a note; resolving `record_disputed` schedules a review call,
 *    which the helper can also run right away in the simulator.
 * Confirmation is in-page (no window.confirm: the artifact/embedded viewers block dialogs).
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

async function readError(res: Response): Promise<string> {
  const data = (await res.json().catch(() => null)) as { error?: string; detail?: string } | null;
  return data?.error ? (data.detail ? `${data.error} — ${data.detail}` : data.error) : `HTTP ${res.status}`;
}

export function RemoveWeek({ workerId, weekStart, label }: { workerId: string; weekStart: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/workers/${encodeURIComponent(workerId)}/void-week`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ weekStart, note }),
      });
      if (!res.ok) throw new Error(await readError(res));
      setOpen(false);
      setNote('');
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-700 hover:bg-stone-100"
        data-testid={`remove-week-${weekStart}`}
      >
        हफ़्ता हटाएँ / Remove week
      </button>
    );
  }
  return (
    <div className="w-full space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm" role="group" aria-label={`Remove week ${label}`}>
      <p className="font-semibold text-amber-900">
        यह हफ़्ता गिनती से हटेगा / This week ({label}) will be removed from the count. Write why (the worker told you on the phone, etc.):
      </p>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="कारण / Reason"
        className="w-full rounded-lg border border-stone-300 px-3 py-2"
        data-testid={`remove-week-note-${weekStart}`}
      />
      {error && <p role="alert" className="font-semibold text-red-800">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="btn btn-secondary text-sm">
          रद्द / Cancel
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={busy || note.trim().length < 3}
          className="btn btn-danger text-sm"
          data-testid={`remove-week-confirm-${weekStart}`}
        >
          {busy ? 'हटा रहे हैं… / Removing…' : 'हाँ, हटाएँ / Yes, remove'}
        </button>
      </div>
    </div>
  );
}

export function ResolveFlag({ flagId, workerId, type }: { flagId: string; workerId: string | null; type: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scheduled, setScheduled] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/flags/${encodeURIComponent(flagId)}/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      if (!res.ok) throw new Error(await readError(res));
      const data = (await res.json()) as { reviewCallScheduled?: boolean };
      setScheduled(!!data.reviewCallScheduled);
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (scheduled && workerId) return <ReviewCallLink workerId={workerId} />;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn btn-secondary mt-2 text-sm" data-testid={`resolve-flag-${flagId}`}>
        सुलझाएँ / Resolve
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-stone-300 bg-stone-50 p-3 text-sm">
      <p className="font-semibold">
        क्या जाँचा? / What did you check?
        {type === 'record_disputed' && (
          <span className="block font-normal text-stone-600">
            Phone the worker, remove any wrong week above, then resolve. He then gets a short call with the result.
          </span>
        )}
      </p>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="नोट / Note"
        className="w-full rounded-lg border border-stone-300 px-3 py-2"
        data-testid={`resolve-note-${flagId}`}
      />
      {error && <p role="alert" className="font-semibold text-red-800">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="btn btn-secondary text-sm">
          रद्द / Cancel
        </button>
        <button type="button" onClick={submit} disabled={busy || note.trim().length < 3} className="btn btn-primary text-sm" data-testid={`resolve-confirm-${flagId}`}>
          {busy ? '…' : 'सुलझ गया / Mark resolved'}
        </button>
      </div>
    </div>
  );
}

/** Shown when a review call is waiting: the helper can run it now in the simulator. */
export function ReviewCallLink({ workerId }: { workerId: string }) {
  return (
    <div className="mt-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm" role="status" data-testid="review-call-scheduled">
      <p className="font-semibold text-emerald-900">जाँच का कॉल तय / Review call scheduled — the worker will hear the result.</p>
      <Link href={`/call?worker=${encodeURIComponent(workerId)}&flow=review`} className="btn btn-primary mt-2 inline-flex text-sm" data-testid="review-call-link">
        अभी कॉल करें / Call worker now (simulator)
      </Link>
    </div>
  );
}
