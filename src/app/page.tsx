import Link from 'next/link';
import type { ProviderStatus } from '@/contracts';
import { TID } from '@/contracts';
import { config } from '@/lib/config';
import { ProviderPanel } from '@/components/ProviderPanel';
import { PhoneIcon } from '@/components/icons';

// Reads env + pings the optional voice-match sidecar on every request.
export const dynamic = 'force-dynamic';

const STEPS = [
  {
    hi: 'मिस्ड कॉल',
    en: 'Missed call',
    body: 'Worker gives a free missed call. We call back, ask consent, and note name, village and site.',
  },
  {
    hi: 'हर हफ्ते हिंदी कॉल',
    en: 'Weekly Hindi call',
    body: '60–90 seconds: how many days, which site, which thekedar. Read back, saved only after “haan”.',
  },
  {
    hi: 'साथी पुष्टि करते हैं',
    en: 'Co-workers confirm',
    body: 'Independent workers at the same site and week confirm each other. The contractor can confirm too.',
  },
  {
    hi: '90 दिन का घोषणा पत्र',
    en: '90-day declaration',
    body: 'At 90 counted days: a self-declaration with a code and QR, printed at any CSC for the labour card.',
  },
];

export default async function Home() {
  let providers: ProviderStatus[] = [];
  let providerError: string | null = null;
  try {
    providers = await config.providerStatus();
  } catch {
    providerError = 'Provider status unavailable — the app still runs on its keyless fallbacks.';
  }
  const anySpeechKey = config.keys.wispr || config.keys.sarvam;

  return (
    <div className="space-y-10">
      <section className="grid items-center gap-8 lg:grid-cols-[1.25fr_1fr]">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full bg-amber-100 px-3 py-1 text-sm font-semibold text-amber-900">
            निर्माण मज़दूरों के लिए <span className="font-normal">/ for construction workers</span>
          </p>
          <h1 className="mt-4 text-3xl font-extrabold leading-tight sm:text-5xl">
            हर हफ्ते एक छोटी कॉल।
            <br />
            90 दिन का पक्का रिकॉर्ड।
          </h1>
          <p className="mt-3 text-lg text-stone-600 sm:text-xl">One short Hindi call a week builds the 90-day work record a labour card needs.</p>
          <p className="mt-5 max-w-2xl rounded-xl border-l-4 border-site-500 bg-white p-4 text-base text-stone-800 shadow-sm">
            <strong>लेबर कार्ड के लिए 90 दिन काम का सबूत चाहिए, पर ठेकेदार साइन नहीं करते।</strong>{' '}
            <span className="text-stone-600">
              BOCW welfare boards need proof of 90 days of construction work, and contractors rarely sign it — the leading reason workers
              are left out.
            </span>
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/call" data-testid={TID.startCallLink} className="btn btn-primary min-h-[56px] px-6 text-lg">
              <PhoneIcon className="h-6 w-6" />
              कॉल शुरू करें <span className="font-normal opacity-90">/ Start a call</span>
            </Link>
            <Link href="/dashboard" className="btn btn-secondary min-h-[56px] px-6 text-lg">
              डैशबोर्ड <span className="font-normal text-stone-600">/ Dashboard</span>
            </Link>
          </div>
          <p className="mt-3 text-sm text-stone-600">
            {anySpeechKey
              ? 'Speak through the browser mic, or type: both run the same call.'
              : 'No speech key set: speak in Google Chrome (its built-in Hindi speech recognition), or type / tap the answer buttons in any browser — same flow, same rules. Brave, Firefox and Safari block or lack browser speech recognition.'}
          </p>
        </div>

        <SampleCall />
      </section>

      <section aria-labelledby="how-title">
        <h2 id="how-title" className="mb-3 text-xl font-bold">
          कैसे काम करता है <span className="en">/ How it works</span>
        </h2>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.en} className="card relative flex gap-3 p-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-stone-900 text-base font-bold text-white">
                {i + 1}
              </span>
              <div>
                <h3 className="text-lg font-bold leading-snug">{s.hi}</h3>
                <p className="text-sm font-semibold text-stone-500">{s.en}</p>
                <p className="mt-2 text-sm text-stone-700">{s.body}</p>
              </div>
              {i < STEPS.length - 1 && (
                <span aria-hidden className="absolute -right-3 top-1/2 z-10 hidden h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-site-400 text-sm font-bold text-white lg:flex">
                  →
                </span>
              )}
            </li>
          ))}
        </ol>
      </section>

      <ProviderPanel providers={providers} error={providerError} />

      <section className="grid gap-4 sm:grid-cols-3">
        <Fact big="90 दिन" en="of construction work in 12 months are needed to register with a state BOCW board." />
        <Fact big="3 स्तर" en="of trust per week: self-declared, co-worker confirmed, contractor confirmed." />
        <Fact big="QR" en="on every declaration lets an inspector check the real call record." />
      </section>

      <p className="text-center">
        <Link href="/dashboard" className="font-semibold text-brand-700 underline underline-offset-4 hover:text-brand-800">
          मज़दूरों की प्रगति देखें / See workers’ progress on the dashboard →
        </Link>
      </p>
    </div>
  );
}

function Fact({ big, en }: { big: string; en: string }) {
  return (
    <div className="card p-5">
      <p className="text-3xl font-extrabold text-brand-700">{big}</p>
      <p className="mt-1 text-sm text-stone-700">{en}</p>
    </div>
  );
}

/** A static excerpt of the weekly call (exact §6 prompts) so the landing page shows the product is a voice call. */
function SampleCall() {
  const lines: { who: 'sys' | 'user'; text: string; en: string }[] = [
    { who: 'sys', text: 'Ramesh ji, namaste. Is hafte aapne kitne din kaam kiya?', en: 'How many days did you work this week?' },
    { who: 'user', text: 'Chhe din', en: 'Six days' },
    { who: 'sys', text: 'Is hafte: 6 din, Bailey Road wali site, Sharma thekedar, chunai ka kaam. Sahi hai? Haan ya na.', en: 'Read-back before saving' },
    { who: 'user', text: 'Haan', en: 'Yes' },
    { who: 'sys', text: 'Badhai ho! Aapke 90 din poore ho gaye.', en: 'Congratulations, 90 days done.' },
  ];
  return (
    <figure className="card mx-auto w-full max-w-md overflow-hidden" aria-label="Sample weekly call">
      <figcaption className="flex items-center justify-between bg-stone-900 px-4 py-3 text-white">
        <span className="font-semibold">साप्ताहिक कॉल / Weekly call</span>
        <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-xs font-semibold text-emerald-300">~90 sec</span>
      </figcaption>
      <div className="space-y-2.5 bg-stone-50 p-4">
        {lines.map((l, i) => (
          <div key={i} className={`flex ${l.who === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-3.5 py-2 ${
                l.who === 'user' ? 'rounded-br-md bg-brand-700 text-white' : 'rounded-bl-md border border-stone-200 bg-white'
              }`}
            >
              <p className="text-[15px] font-medium leading-snug">{l.text}</p>
              <p className={`text-xs ${l.who === 'user' ? 'text-emerald-100' : 'text-stone-500'}`}>{l.en}</p>
            </div>
          </div>
        ))}
      </div>
    </figure>
  );
}
