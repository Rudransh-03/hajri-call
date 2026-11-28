'use client';
/** /worker/[id]: the helper types a contractor/munshi number the worker gave (§4.7, F8 claim). */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function ContractorPhoneForm({ workerId, contractorId, name }: { workerId: string; contractorId: string; name: string }) {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/workers/${encodeURIComponent(workerId)}/contractor-phone`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contractorId, phone }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; trusted?: boolean; namedBy?: number };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setMsg({
        tone: 'ok',
        text: data.trusted
          ? `सेव / Saved — number now trusted (named by ${data.namedBy} independent workers)`
          : `सेव / Saved — named by ${data.namedBy ?? 1} so far; trusted after 3 independent workers (F8)`,
      });
      setPhone('');
      router.refresh();
    } catch (e) {
      setMsg({ tone: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        inputMode="tel"
        placeholder={`${name}: 98xxxxxxxx`}
        aria-label={`Phone number for contractor ${name}`}
        className="w-44 rounded-lg border border-stone-300 px-3 py-2 text-sm"
        data-testid={`contractor-phone-input-${contractorId}`}
      />
      <button type="button" onClick={save} disabled={busy || phone.replace(/\D/g, '').length < 10} className="btn btn-secondary text-sm" data-testid={`contractor-phone-save-${contractorId}`}>
        {busy ? '…' : 'नंबर जोड़ें / Add number'}
      </button>
      {msg && <p className={`w-full text-xs font-semibold ${msg.tone === 'ok' ? 'text-emerald-800' : 'text-red-800'}`}>{msg.text}</p>}
    </div>
  );
}
