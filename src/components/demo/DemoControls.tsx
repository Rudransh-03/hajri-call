'use client';
/** /demo controls (spec §14): time travel, simulated co-workers / contractor, fraud scenarios. */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fmtDateTime } from '@/components/labels';

interface LogLine {
  ok: boolean;
  text: string;
}

async function post(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !data) throw new Error(String(data?.error ?? `HTTP ${res.status}`) + (data?.detail ? ` — ${String(data.detail)}` : ''));
  return data;
}

export function DemoControls({ workers, now }: { workers: { id: string; name: string; days: number }[]; now: string }) {
  const router = useRouter();
  const [workerId, setWorkerId] = useState(workers[0]?.id ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [clock, setClock] = useState(now);
  const [log, setLog] = useState<LogLine[]>([]);

  const run = async (key: string, url: string, body: unknown, describe: (d: Record<string, unknown>) => string) => {
    setBusy(key);
    try {
      const d = await post(url, body);
      if (typeof d.now === 'string') setClock(d.now);
      setLog((l) => [{ ok: true, text: describe(d) }, ...l]);
      router.refresh();
    } catch (e) {
      setLog((l) => [{ ok: false, text: e instanceof Error ? e.message : String(e) }, ...l]);
    } finally {
      setBusy(null);
    }
  };

  const Btn = ({ k, children, onClick, tone = 'secondary' }: { k: string; children: React.ReactNode; onClick: () => void; tone?: 'primary' | 'secondary' | 'danger' }) => (
    <button type="button" onClick={onClick} disabled={busy !== null} className={`btn btn-${tone} w-full text-sm`} data-testid={`demo-${k}`}>
      {busy === k ? '…' : children}
    </button>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
      <div className="space-y-4">
        <section className="card space-y-3 p-5">
          <h2 className="font-bold">
            समय यात्रा <span className="en">/ Time travel</span>
          </h2>
          <p className="text-sm text-stone-700">
            App clock: <b data-testid="demo-clock">{fmtDateTime(clock)}</b> IST
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Btn k="advance" tone="primary" onClick={() => run('advance', '/api/demo/clock', { action: 'advance_week' }, (d) => `Clock +1 week → ${fmtDateTime(String(d.now))}`)}>
              +1 हफ्ता / +1 week
            </Btn>
            <Btn k="reset" onClick={() => run('reset', '/api/demo/clock', { action: 'reset' }, () => 'Clock reset to real time')}>
              असली समय / Reset
            </Btn>
          </div>
        </section>

        <section className="card space-y-3 p-5">
          <h2 className="font-bold">
            पुष्टि <span className="en">/ Confirmations</span>
          </h2>
          <label htmlFor="demo-worker" className="label">
            मज़दूर <span className="en">/ Worker</span>
          </label>
          <select id="demo-worker" value={workerId} onChange={(e) => setWorkerId(e.target.value)} className="field">
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} · {w.days}/90
              </option>
            ))}
          </select>
          <div className="grid gap-2 sm:grid-cols-2">
            <Btn k="coworkers" onClick={() => run('coworkers', '/api/demo/coworkers', { workerId }, (d) => `Co-worker entries created: ${String(d.created)}`)}>
              साथी एंट्री / Simulate co-workers
            </Btn>
            <Btn k="contractor" onClick={() => run('contractor', '/api/demo/contractor-yes', { workerId }, (d) => `Contractor said haan: ${String(d.upgraded)} worker-weeks upgraded`)}>
              ठेकेदार “हाँ” / Contractor yes
            </Btn>
          </div>
          {workerId && (
            <Link href={`/worker/${workerId}`} className="inline-block text-sm font-semibold text-brand-700 underline underline-offset-4">
              View worker →
            </Link>
          )}
        </section>

        <section className="card space-y-3 p-5">
          <h2 className="font-bold">
            धोखाधड़ी परीक्षण <span className="en">/ Fraud scenarios</span>
          </h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <Btn k="phone-cap" tone="danger" onClick={() => run('phone-cap', '/api/demo/fraud', { scenario: 'phone_cap' }, (d) => String(d.message))}>
              4th worker, same phone (F1)
            </Btn>
            <Btn k="voice-reuse" tone="danger" onClick={() => run('voice-reuse', '/api/demo/fraud', { scenario: 'voice_reuse' }, (d) => String(d.message))}>
              Same voice, 2 numbers (F2)
            </Btn>
          </div>
          <Link href="/dashboard?filter=flagged" className="inline-block text-sm font-semibold text-brand-700 underline underline-offset-4">
            See flagged workers →
          </Link>
        </section>
      </div>

      <section className="card p-5" aria-live="polite">
        <h2 className="font-bold">
          परिणाम <span className="en">/ Results</span>
        </h2>
        {log.length === 0 && <p className="mt-2 text-sm text-stone-500">Nothing run yet.</p>}
        <ol className="mt-2 space-y-2" data-testid="demo-log">
          {log.map((l, i) => (
            <li key={i} className={`rounded-lg px-3 py-2 text-sm ${l.ok ? 'bg-emerald-50 text-emerald-950' : 'bg-red-50 text-red-900'}`}>
              {l.text}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
