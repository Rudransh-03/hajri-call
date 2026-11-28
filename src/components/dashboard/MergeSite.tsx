'use client';
/** Dashboard: a helper merges two site records that are the same place (moves entries, keeps the old name as an alias). */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function MergeSite({ siteId, siteName, others }: { siteId: string; siteName: string; others: { id: string; name: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [into, setInto] = useState(others[0]?.id ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (others.length === 0) return null;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/sites/merge', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fromSiteId: siteId, intoSiteId: into, note }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; detail?: string };
      if (!res.ok) throw new Error(data.detail ? `${data.error} — ${data.detail}` : (data.error ?? `HTTP ${res.status}`));
      setOpen(false);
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
        className="mt-1 rounded-lg border border-stone-300 px-2 py-1 text-xs font-semibold hover:bg-stone-100"
        data-testid={`merge-site-${siteId}`}
      >
        मिलाएँ / Merge…
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs">
      <p className="font-semibold">“{siteName}” इसी जगह का दूसरा नाम है / is the same place as:</p>
      <select value={into} onChange={(e) => setInto(e.target.value)} className="w-full rounded-lg border border-stone-300 px-2 py-1.5" data-testid={`merge-into-${siteId}`}>
        {others.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="कारण / Why (e.g. same address, same contractor)"
        className="w-full rounded-lg border border-stone-300 px-2 py-1.5"
        data-testid={`merge-note-${siteId}`}
      />
      {error && (
        <p role="alert" className="font-semibold text-red-800">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} disabled={busy} className="btn btn-secondary text-xs">
          रद्द / Cancel
        </button>
        <button type="button" onClick={submit} disabled={busy || !into || note.trim().length < 3} className="btn btn-primary text-xs" data-testid={`merge-confirm-${siteId}`}>
          {busy ? '…' : 'हाँ, मिलाएँ / Yes, merge'}
        </button>
      </div>
      <p className="text-stone-600">Entries move to the chosen site, the old name is kept as another name for it, and trust levels are recomputed. Logged.</p>
    </div>
  );
}
