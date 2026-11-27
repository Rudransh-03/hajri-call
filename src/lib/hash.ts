import { createHash } from 'node:crypto';

/** sha256 of a UTF-8 string, lowercase hex (declaration record_hash, §13). */
export function sha256Hex(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}
