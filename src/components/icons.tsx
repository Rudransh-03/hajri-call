/** Inline SVG icons (no icon font, no network). All decorative: aria-hidden. */
type P = { className?: string };
const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export function MicIcon({ className = 'h-4 w-4' }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

export function PhoneIcon({ className = 'h-5 w-5' }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common}>
      <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
    </svg>
  );
}

export function PhoneMissedIcon({ className = 'h-5 w-5' }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common}>
      <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />
      <path d="M16 3l5 5M21 3l-5 5" />
    </svg>
  );
}

export function HangUpIcon({ className = 'h-5 w-5' }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common}>
      <path d="M3 15c5-4.5 13-4.5 18 0l-2 3-3.5-1.5v-2.5a10 10 0 0 0-5 0v2.5L7 18z" />
    </svg>
  );
}

export function SendIcon({ className = 'h-5 w-5' }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common}>
      <path d="M4 12l16-8-6 16-2-6z" />
    </svg>
  );
}

export function SpeakerIcon({ muted = false, className = 'h-5 w-5' }: P & { muted?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common}>
      <path d="M4 9h4l5-4v14l-5-4H4z" />
      {muted ? <path d="M17 9l4 6M21 9l-4 6" /> : <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}
    </svg>
  );
}

export function CheckIcon({ className = 'h-4 w-4' }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common} strokeWidth={3}>
      <path d="M5 12.5l4.5 4.5L19 7" />
    </svg>
  );
}

export function CrossIcon({ className = 'h-4 w-4' }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common} strokeWidth={3}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function PauseIcon({ className = 'h-5 w-5' }: P) {
  return (
    <svg viewBox="0 0 24 24" className={className} {...common}>
      <path d="M8 5v14M16 5v14" />
    </svg>
  );
}

export function LogoMark({ className = 'h-9 w-9' }: P) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <rect width="40" height="40" rx="11" fill="#065f46" />
      <path d="M12 10h5l2.5 6-3 1.8a13 13 0 0 0 6 6L24 21l6 2.5v5a2.5 2.5 0 0 1-2.5 2.5A19 19 0 0 1 9.5 12.5 2.5 2.5 0 0 1 12 10" fill="#fff" />
      <circle cx="29" cy="11" r="6" fill="#f59e0b" />
      <path d="M26.3 11.2l1.8 1.8 3.4-3.6" stroke="#fff" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
