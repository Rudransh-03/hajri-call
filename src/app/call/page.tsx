import type { Metadata } from 'next';
import { repo } from '@/db/repo';
import { allowedWeeks } from '@/domain/week';
import { now } from '@/lib/clock';
import { config } from '@/lib/config';
import { CallSimulator, type SimContractor, type SimWeek, type SimWorker } from '@/components/call/CallSimulator';
import { isRamesh, workerDisplayName } from '@/components/labels';

// Reads the DB (workers) and the demo clock on every request.
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Call simulator' };

export default async function CallPage({ searchParams }: { searchParams: Promise<{ worker?: string | string[]; flow?: string | string[] }> }) {
  const sp = await searchParams;
  let workers: SimWorker[] = [];
  let loadError: string | null = null;
  try {
    const list = repo.listWorkerSummaries('all');
    const ordered = [...list.filter((s) => isRamesh(s.worker)), ...list.filter((s) => !isRamesh(s.worker))];
    workers = ordered.map((s) => ({
      id: s.worker.id,
      name: workerDisplayName(s.worker),
      nameSpoken: s.worker.nameSpoken,
      phoneMasked: s.phoneMasked,
      countedDays: s.progress.countedDays,
      eligible: s.progress.eligible,
    }));
  } catch (e) {
    loadError = `Could not load workers: ${e instanceof Error ? e.message : String(e)}`;
  }

  // Site → latest contractor pairs for the simulated contractor batch call (§4.7).
  const contractors: SimContractor[] = [];
  try {
    const districts = [...new Set(repo.listSites().map((s) => s.district).filter((d): d is string => !!d))];
    const seen = new Set<string>();
    for (const d of districts) {
      for (const k of repo.sitesInDistrict(d)) {
        if (!k.contractorId || seen.has(`${k.siteId}|${k.contractorId}`)) continue;
        seen.add(`${k.siteId}|${k.contractorId}`);
        contractors.push({
          siteId: k.siteId,
          siteName: k.siteNameLatin || k.siteName,
          contractorId: k.contractorId,
          contractorName: k.contractorNameLatin || k.contractorName || 'Thekedar',
          trusted: repo.getContractor(k.contractorId)?.phoneTrusted ?? false,
        });
      }
    }
  } catch {
    /* contractor list is optional */
  }

  const [current, previous] = allowedWeeks(now());
  const weeks: SimWeek[] = [
    { value: 'current', weekStart: current },
    { value: 'previous', weekStart: previous },
  ];
  const wanted = typeof sp.worker === 'string' ? sp.worker : undefined;
  const initialWorkerId = wanted && workers.some((w) => w.id === wanted) ? wanted : undefined;
  const serverStt = config.keys.wispr ? 'wispr' : config.keys.sarvam ? 'sarvam' : null;

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-extrabold sm:text-3xl">
          कॉल सिम्युलेटर <span className="font-semibold text-stone-500">/ Call simulator</span>
        </h1>
        <p className="mt-1 max-w-3xl text-stone-700">
          The same call engine as the real phone line. Speak, tap a button, or type: every answer is read back and saved only after
          “haan”.
        </p>
      </header>
      {loadError && <p className="rounded-xl bg-red-50 p-3 font-semibold text-red-900">{loadError}</p>}
      <CallSimulator
        workers={workers}
        weeks={weeks}
        contractors={contractors}
        initialWorkerId={initialWorkerId}
        initialFlow={sp.flow === 'review' && initialWorkerId ? 'review' : undefined}
        serverStt={serverStt}
      />
    </div>
  );
}
