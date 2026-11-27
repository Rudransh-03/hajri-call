/**
 * Voiceprint helpers (§9.4). Embeddings are float32 vectors stored as BLOBs in `voiceprints`.
 * Comparing two stored vectors is plain cosine similarity, so F2 and the independence rule
 * work on stored prints even while the sidecar is off.
 */
import { getDb } from '@/db';

export const VOICE_MATCH_THRESHOLD = 0.75;

export function vectorToBlob(v: ArrayLike<number>): Buffer {
  const f = Float32Array.from(v as ArrayLike<number>);
  return Buffer.from(f.buffer, f.byteOffset, f.byteLength);
}

export function blobToVector(b: Uint8Array): Float32Array {
  const copy = new Uint8Array(b.byteLength);
  copy.set(b);
  return new Float32Array(copy.buffer, 0, Math.floor(copy.byteLength / 4));
}

export function cosine(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

export function voiceprintsOf(workerId: string): Float32Array[] {
  const rows = getDb().prepare('SELECT embedding FROM voiceprints WHERE worker_id = ?').all(workerId) as { embedding: Buffer }[];
  return rows.map((r) => blobToVector(r.embedding));
}

/** Best cosine between any print of a and any print of b (null when either has none). */
export function bestCosine(a: Float32Array[], b: Float32Array[]): number | null {
  if (!a.length || !b.length) return null;
  let best = -1;
  for (const x of a) for (const y of b) best = Math.max(best, cosine(x, y));
  return best;
}
