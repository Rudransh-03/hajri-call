/**
 * IDs and human codes. Uses Web Crypto (global `crypto`), so it is safe in Node ≥ 20 and the browser.
 */

/** Code alphabet: no 0/O/1/I so codes survive being read aloud and typed at a CSC (E35). */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newId(): string {
  return crypto.randomUUID();
}

/** 6-character declaration code, e.g. 'HJ7K2P'. */
export function newCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = '';
  // 256 % 32 === 0, so the modulo is unbiased.
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

export function isValidCode(s: string): boolean {
  return /^[A-HJ-NP-Z2-9]{6}$/.test(s);
}
