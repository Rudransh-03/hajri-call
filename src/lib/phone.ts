/**
 * Phone helpers. Numbers are stored as E.164; Indian numbers as '+91XXXXXXXXXX'.
 * Safe for the browser (no node: imports).
 */

/**
 * Normalise user/telephony input to E.164.
 * '98765 43210', '09876543210', '919876543210', '+91-98765-43210' → '+919876543210'.
 * Other '+<cc>' numbers (8–15 digits) are kept as-is (Twilio caller IDs). Anything else → null.
 */
export function normalizePhone(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const plus = trimmed.startsWith('+') || trimmed.startsWith('00');
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('00')) digits = digits.slice(2);
  if (plus) {
    if (digits.startsWith('91') && digits.length === 12) return isIndianMobile(digits.slice(2)) ? `+${digits}` : null;
    if (digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0')) return `+${digits}`;
    return null;
  }
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 10 && isIndianMobile(digits)) return `+91${digits}`;
  return null;
}

/** 10 digits, not starting with 0 (lenient: test numbers like 5550001111 are allowed). */
function isIndianMobile(ten: string): boolean {
  return /^[1-9]\d{9}$/.test(ten);
}

/** Masked for lists and dashboards (E45): '+919876543321' → '+91 98xxxxx321'. */
export function maskPhone(e164: string): string {
  if (!e164) return '';
  const m = /^\+91(\d{10})$/.exec(e164);
  if (m) {
    const d = m[1];
    return `+91 ${d.slice(0, 2)}xxxxx${d.slice(7)}`;
  }
  const digits = e164.replace(/\D/g, '');
  if (digits.length <= 5) return 'x'.repeat(digits.length);
  return `+${digits.slice(0, 2)}${'x'.repeat(digits.length - 5)}${digits.slice(-3)}`;
}

/** Last 4 digits, for the public verify page (§4.10). */
export function last4(e164: string): string {
  const digits = (e164 || '').replace(/\D/g, '');
  return digits.slice(-4);
}
