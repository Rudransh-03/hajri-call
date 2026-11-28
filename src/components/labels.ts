/**
 * Bilingual (Hindi first) labels and deterministic date formatting for the UI.
 * Pure and browser-safe: used by both server and client components. Dates are formatted by hand
 * in IST (fixed UTC+05:30) so server and client render identical text (no hydration drift).
 */
import type { CallOutcome, CallPurpose, FlagSeverity, FlagType, Level, SttProvider, VoiceMatch, WorkType } from '@/contracts';

export interface Bi {
  hi: string;
  en: string;
}

export const GOAL_DAYS = 90;

export const LEVEL_LABEL: Record<Level, Bi> = {
  self_declared: { hi: 'स्व-घोषित', en: 'Self-declared' },
  coworker_confirmed: { hi: 'साथी पुष्टि', en: 'Co-worker confirmed' },
  contractor_confirmed: { hi: 'ठेकेदार पुष्टि', en: 'Contractor confirmed' },
};

export const VOICE_LABEL: Record<VoiceMatch, Bi> = {
  match: { hi: 'आवाज़ मिली', en: 'Voice match' },
  mismatch: { hi: 'आवाज़ अलग', en: 'Voice mismatch' },
  unknown: { hi: 'आवाज़ जाँच बंद', en: 'Voice not checked' },
};

export const WORK_TYPE_LABEL: Record<WorkType, Bi> = {
  slab: { hi: 'स्लैब', en: 'Slab' },
  chunai: { hi: 'चुनाई', en: 'Brickwork' },
  plaster: { hi: 'प्लास्टर', en: 'Plaster' },
  painting: { hi: 'पेंटिंग', en: 'Painting' },
  tiles: { hi: 'टाइल्स', en: 'Tiles' },
  sariya: { hi: 'सरिया', en: 'Steel' },
  mitti: { hi: 'मिट्टी', en: 'Earthwork' },
  other: { hi: 'अन्य', en: 'Other' },
};

export const OUTCOME_LABEL: Record<CallOutcome, Bi> = {
  in_progress: { hi: 'चालू', en: 'In progress' },
  completed: { hi: 'पूरी हुई', en: 'Completed' },
  no_answer: { hi: 'नहीं उठाया', en: 'No answer' },
  dropped: { hi: 'कट गई', en: 'Dropped' },
  declined: { hi: 'मना किया', en: 'Declined' },
  someone_else: { hi: 'किसी और ने उठाया', en: 'Someone else' },
};

export const PURPOSE_LABEL: Record<CallPurpose, Bi> = {
  onboarding: { hi: 'जुड़ना', en: 'Onboarding' },
  weekly: { hi: 'साप्ताहिक', en: 'Weekly' },
  retry: { hi: 'दोबारा', en: 'Retry' },
  monthly: { hi: 'मासिक', en: 'Monthly' },
  merge: { hi: 'नया नंबर', en: 'Number change' },
  contractor: { hi: 'ठेकेदार', en: 'Contractor' },
  coworker_vouch: { hi: 'साथी पुष्टि', en: 'Co-worker vouch' },
  review: { hi: 'जाँच का नतीजा', en: 'Review result' },
};

export const FLAG_LABEL: Record<FlagType, Bi & { code?: string }> = {
  phone_overloaded: { hi: 'एक फ़ोन पर 3 से ज़्यादा', en: 'Phone overloaded', code: 'F1' },
  voice_reuse: { hi: 'एक आवाज़, कई मज़दूर', en: 'Same voice on many workers', code: 'F2' },
  closed_cluster: { hi: 'बंद समूह', en: 'Closed cluster', code: 'F5' },
  high_days_pattern: { hi: 'लगातार ज़्यादा दिन', en: 'High-days pattern', code: 'F6' },
  contractor_unverified: { hi: 'ठेकेदार नंबर अपुष्ट', en: 'Contractor number unverified', code: 'F8' },
  possible_duplicate: { hi: 'संभावित दोहरा रिकॉर्ड', en: 'Possible duplicate', code: 'F10' },
  voice_drift: { hi: 'आवाज़ बदल गई', en: 'Voice drift', code: 'F11' },
  code_abuse: { hi: 'कोड का दुरुपयोग', en: 'Code abuse', code: 'F12' },
  record_disputed: { hi: 'मज़दूर ने रिकॉर्ड पर आपत्ति की', en: 'Worker disputes record' },
  referral_source_disabled: { hi: 'रेफ़रल स्रोत बंद', en: 'Referral source disabled', code: 'F13' },
  contractor_unreliable: { hi: 'ठेकेदार अविश्वसनीय', en: 'Contractor unreliable', code: 'F14' },
  contractor_disputed: { hi: 'ठेकेदार ने मना किया', en: 'Contractor disputed' },
  voice_mismatch: { hi: 'आवाज़ मेल नहीं खाई', en: 'Voice mismatch' },
  non_construction: { hi: 'निर्माण कार्य नहीं', en: 'Non-construction work', code: 'F9' },
};

export const SEVERITY_LABEL: Record<FlagSeverity, Bi> = {
  info: { hi: 'सूचना', en: 'Info' },
  warn: { hi: 'चेतावनी', en: 'Warning' },
  block: { hi: 'रोका गया', en: 'Blocked' },
};

/** Badge text for the STT path. These exact strings are what the smoke tests read (TID.sttBadge). */
export const STT_LABEL: Record<SttProvider, string> = {
  wispr: 'Wispr',
  sarvam: 'Sarvam',
  browser: 'Browser',
  twilio: 'Twilio',
  typed: 'Typed',
  dtmf: 'Keypad',
  none: 'None',
};

const STATE_NAME: Record<string, Bi> = {
  BR: { hi: 'बिहार', en: 'Bihar' },
  OD: { hi: 'ओडिशा', en: 'Odisha' },
  DL: { hi: 'दिल्ली', en: 'Delhi' },
  PB: { hi: 'पंजाब', en: 'Punjab' },
  UP: { hi: 'उत्तर प्रदेश', en: 'Uttar Pradesh' },
  HR: { hi: 'हरियाणा', en: 'Haryana' },
  JH: { hi: 'झारखंड', en: 'Jharkhand' },
  WB: { hi: 'पश्चिम बंगाल', en: 'West Bengal' },
  MH: { hi: 'महाराष्ट्र', en: 'Maharashtra' },
  KA: { hi: 'कर्नाटक', en: 'Karnataka' },
};

export function stateName(code: string | null | undefined): Bi {
  if (!code) return { hi: '—', en: 'Unknown state' };
  return STATE_NAME[code.toUpperCase()] ?? { hi: code, en: code };
}

// ───────────── dates (IST, deterministic) ─────────────

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;

function parseIsoDate(d: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
}

/** 'YYYY-MM-DD' → '24 Nov' (or '24 Nov 2026' with year). */
export function fmtDate(iso: string | null | undefined, withYear = false): string {
  if (!iso) return '—';
  const d = parseIsoDate(iso);
  if (!d) return iso;
  const s = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return withYear ? `${s} ${d.getUTCFullYear()}` : s;
}

/** Week starting Monday `weekStart` → '24 Nov – 30 Nov'. */
export function fmtWeek(weekStart: string): string {
  const d = parseIsoDate(weekStart);
  if (!d) return weekStart;
  const end = new Date(d.getTime() + 6 * DAY_MS);
  const endIso = end.toISOString().slice(0, 10);
  return `${fmtDate(weekStart)} – ${fmtDate(endIso)}`;
}

/** ISO timestamp → IST '27 Nov 2026, 7:05 PM'. */
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const d = new Date(t + IST_MS);
  let h = d.getUTCHours();
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${h}:${min} ${ampm}`;
}

/** Render an extracted value compactly for transcript bubbles and call logs. */
export function fmtParsed(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (v === true) return 'haan ✓';
  if (v === false) return 'na ✗';
  if (typeof v === 'number' || typeof v === 'string') return String(v);
  try {
    const s = JSON.stringify(v);
    return s.length > 80 ? `${s.slice(0, 77)}…` : s;
  } catch {
    return String(v);
  }
}

/** First letters of a name, for avatars. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((p) => Array.from(p)[0] ?? '').join('') || '?').toUpperCase();
}

/** Display name: Latin form when stored (searchable, camera-friendly), else as spoken. */
export function workerDisplayName(w: { nameLatin: string | null; nameSpoken: string }): string {
  return (w.nameLatin && w.nameLatin.trim()) || w.nameSpoken;
}

/** True for the seeded demo worker Ramesh Kumar (listed first in /call, spec §15). */
export function isRamesh(w: { nameLatin: string | null; nameSpoken: string }): boolean {
  return /ramesh\s*kumar/i.test(w.nameLatin ?? '') || /ramesh\s*kumar|रमेश\s*कुमार/i.test(w.nameSpoken);
}
