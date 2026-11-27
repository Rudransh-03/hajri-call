/**
 * Runtime configuration (spec §11). Every key is optional; nothing here ever throws.
 * Values are read lazily through getters so tests (and late env injection) see the current env.
 */
import type { ConfigApi, ProviderId, ProviderStatus } from '@/contracts';

export const APP_VERSION = '0.1.0';

function env(name: string): string {
  const v = process.env[name];
  return typeof v === 'string' ? v.trim() : '';
}

function has(name: string): boolean {
  return env(name).length > 0;
}

export const MSG_ACTIVE = 'Active';
export const MSG_NO_KEY = 'Key not set — using fallback';
export const MSG_OFF = 'Service off';

interface ProviderMeta {
  label: string;
  role: string;
  fallback: string;
}

const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  wispr: {
    label: 'Wispr Flow (speech-to-text)',
    role: 'Primary Hindi speech-to-text for browser and phone audio',
    fallback: 'Sarvam → browser speech recognition → typed input',
  },
  sarvam: {
    label: 'Sarvam AI (speech-to-text)',
    role: 'Backup Hindi speech-to-text when Wispr fails or has no key',
    fallback: 'Browser speech recognition / Twilio speech → typed or keypad input',
  },
  gemini: {
    label: 'Gemini (answer extractor)',
    role: 'Understands free-form answers (days, sites, names)',
    fallback: 'Rule-based Hindi parser (always on)',
  },
  twilio: {
    label: 'Twilio (real phone calls)',
    role: 'Places and receives real phone calls',
    fallback: 'Browser phone simulator at /call',
  },
  voicematch: {
    label: 'Voice match (optional sidecar)',
    role: 'Checks the caller is the same person each week',
    fallback: "Voice match marked 'unknown'; voice rules skipped",
  },
};

async function voicematchUp(url: string): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 800);
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/health`, { signal: ctrl.signal, cache: 'no-store' });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function row(id: ProviderId, active: boolean, inactiveMessage: string): ProviderStatus {
  const m = PROVIDERS[id];
  return { id, label: m.label, role: m.role, fallback: m.fallback, active, message: active ? MSG_ACTIVE : inactiveMessage };
}

export const config = {
  get keys() {
    return {
      wispr: has('WISPR_API_KEY'),
      sarvam: has('SARVAM_API_KEY'),
      gemini: has('GEMINI_API_KEY'),
      twilio: has('TWILIO_ACCOUNT_SID') && has('TWILIO_AUTH_TOKEN') && has('TWILIO_FROM_NUMBER'),
    };
  },
  /** DEMO_MODE defaults to on; '0', 'false', 'no', 'off' turn it off. */
  get demoMode(): boolean {
    const v = env('DEMO_MODE').toLowerCase();
    if (!v) return true;
    return !['0', 'false', 'no', 'off'].includes(v);
  },
  get publicBaseUrl(): string | null {
    return env('PUBLIC_BASE_URL').replace(/\/+$/, '') || null;
  },
  get voicematchUrl(): string | null {
    return env('VOICEMATCH_URL').replace(/\/+$/, '') || null;
  },
  async providerStatus(): Promise<ProviderStatus[]> {
    const k = config.keys;
    const vmUrl = config.voicematchUrl;
    const vm = vmUrl ? await voicematchUp(vmUrl) : false;
    return [
      row('wispr', k.wispr, MSG_NO_KEY),
      row('sarvam', k.sarvam, MSG_NO_KEY),
      row('gemini', k.gemini, MSG_NO_KEY),
      row('twilio', k.twilio, MSG_NO_KEY),
      row('voicematch', vm, MSG_OFF),
    ];
  },
} satisfies ConfigApi;
