import type { Metadata } from 'next';
import { repo } from '@/db/repo';
import { now } from '@/lib/clock';
import { config } from '@/lib/config';
import { DemoControls } from '@/components/demo/DemoControls';
import { isRamesh, workerDisplayName } from '@/components/labels';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Demo controls' };

export default function DemoPage() {
  if (!config.demoMode) {
    return (
      <div className="card mx-auto max-w-xl p-6">
        <h1 className="text-2xl font-extrabold">Demo controls are off</h1>
        <p className="mt-2 text-stone-700">Set DEMO_MODE=1 to enable time travel and simulated confirmations. The real app never needs them.</p>
      </div>
    );
  }
  const list = repo.listWorkerSummaries('all');
  const workers = [...list.filter((s) => isRamesh(s.worker)), ...list.filter((s) => !isRamesh(s.worker))].map((s) => ({
    id: s.worker.id,
    name: workerDisplayName(s.worker),
    days: s.progress.countedDays,
  }));
  return (
    <div className="space-y-5">
      <header className="rounded-2xl border-2 border-dashed border-site-500 bg-amber-50 p-5">
        <h1 className="text-2xl font-extrabold sm:text-3xl">
          डेमो नियंत्रण — समय यात्रा <span className="block text-xl font-bold text-stone-700 sm:inline">/ Demo controls — time travel</span>
        </h1>
        <p className="mt-2 text-stone-800">
          For the demo only (DEMO_MODE=1). Reaching 90 days takes at least 13 real weeks, so these buttons move the app clock and simulate other
          people’s calls. Every action here is labelled as simulated.
        </p>
      </header>
      <DemoControls workers={workers} now={now().toISOString()} />
    </div>
  );
}
