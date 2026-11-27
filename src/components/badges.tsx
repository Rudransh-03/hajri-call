/** Small status badges shared by /call, /dashboard and /worker. Server-safe (no hooks). */
import type { ReactNode } from 'react';
import type { FlagSeverity, Level, SttProvider, VoiceMatch } from '@/contracts';
import { MicIcon } from './icons';
import { LEVEL_LABEL, SEVERITY_LABEL, STT_LABEL, VOICE_LABEL } from './labels';

const base = 'inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5';

const LEVEL_STYLE: Record<Level, string> = {
  contractor_confirmed: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  coworker_confirmed: 'border-sky-300 bg-sky-50 text-sky-900',
  self_declared: 'border-stone-300 bg-stone-100 text-stone-800',
};

const LEVEL_ICON: Record<Level, string> = {
  contractor_confirmed: '✓✓',
  coworker_confirmed: '✓',
  self_declared: '•',
};

export function LevelBadge({ level, compact = false }: { level: Level; compact?: boolean }) {
  const l = LEVEL_LABEL[level];
  return (
    <span className={`${base} ${LEVEL_STYLE[level]}`} title={l.en} data-level={level}>
      <span aria-hidden>{LEVEL_ICON[level]}</span>
      {l.hi}
      {!compact && <span className="font-normal opacity-75">/ {l.en}</span>}
    </span>
  );
}

const VOICE_STYLE: Record<VoiceMatch, string> = {
  match: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  mismatch: 'border-red-300 bg-red-50 text-red-900',
  unknown: 'border-stone-300 bg-white text-stone-600',
};

export function VoiceMatchBadge({ value, compact = false }: { value: VoiceMatch; compact?: boolean }) {
  const l = VOICE_LABEL[value];
  return (
    <span className={`${base} ${VOICE_STYLE[value]}`} title={l.en} data-voice={value}>
      <MicIcon className="h-3.5 w-3.5" />
      {compact ? l.en : `${l.hi} / ${l.en}`}
    </span>
  );
}

const STT_STYLE: Partial<Record<SttProvider, string>> = {
  wispr: 'border-violet-300 bg-violet-50 text-violet-900',
  sarvam: 'border-orange-300 bg-orange-50 text-orange-900',
  browser: 'border-sky-300 bg-sky-50 text-sky-900',
  twilio: 'border-rose-300 bg-rose-50 text-rose-900',
  typed: 'border-stone-400 bg-white text-stone-800',
  dtmf: 'border-amber-300 bg-amber-50 text-amber-900',
};

/** Text content is exactly the provider label ('Wispr', 'Typed', …), as the smoke tests expect. */
export function SttBadge({ provider, testId }: { provider: SttProvider; testId?: string }) {
  return (
    <span
      className={`${base} ${STT_STYLE[provider] ?? 'border-stone-300 bg-stone-100 text-stone-600'}`}
      data-testid={testId}
      data-stt={provider}
      title={`Speech-to-text: ${STT_LABEL[provider]}`}
    >
      {STT_LABEL[provider]}
    </span>
  );
}

const SEV_STYLE: Record<FlagSeverity, string> = {
  info: 'border-sky-300 bg-sky-50 text-sky-900',
  warn: 'border-amber-400 bg-amber-50 text-amber-900',
  block: 'border-red-400 bg-red-50 text-red-900',
};

export function SeverityBadge({ severity }: { severity: FlagSeverity }) {
  const l = SEVERITY_LABEL[severity];
  return (
    <span className={`${base} ${SEV_STYLE[severity]}`}>
      {l.hi} / {l.en}
    </span>
  );
}

/** Generic neutral chip. */
export function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'good' | 'warn' | 'bad' }) {
  const t =
    tone === 'good'
      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
      : tone === 'warn'
        ? 'border-amber-400 bg-amber-50 text-amber-900'
        : tone === 'bad'
          ? 'border-red-300 bg-red-50 text-red-900'
          : 'border-stone-300 bg-stone-100 text-stone-700';
  return <span className={`${base} ${t}`}>{children}</span>;
}
