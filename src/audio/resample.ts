/**
 * Sample-rate conversion (spec §12.2 step 3: 48 kHz mic → 16 kHz; §12.3 step 3: Twilio 8 kHz → 16 kHz).
 * Browser-safe. Linear interpolation; when downsampling, each output sample first averages the
 * input samples it covers (a cheap box low-pass filter) so speech doesn't alias badly.
 *
 * Output length is always round(input.length × toRate / fromRate).
 */
export function resample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (!(fromRate > 0) || !(toRate > 0)) throw new Error('resample: rates must be positive');
  const n = samples.length;
  if (fromRate === toRate || n === 0) return samples.slice();
  const outLen = Math.max(0, Math.round((n * toRate) / fromRate));
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate; // input samples per output sample

  if (ratio > 1) {
    // Downsample: average the window [i*ratio, (i+1)*ratio).
    for (let i = 0; i < outLen; i++) {
      const start = i * ratio;
      const end = Math.min(n, start + ratio);
      let a = Math.floor(start);
      const b = Math.max(a + 1, Math.ceil(end));
      let sum = 0;
      let count = 0;
      for (; a < b && a < n; a++) {
        sum += samples[a];
        count++;
      }
      out[i] = count ? sum / count : 0;
    }
    return out;
  }

  // Upsample: linear interpolation between neighbours.
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const a = Math.floor(pos);
    const frac = pos - a;
    const s0 = samples[Math.min(a, n - 1)];
    const s1 = samples[Math.min(a + 1, n - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

/** Convert float32 [-1, 1] to Int16 PCM. */
export function floatToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/** Convert Int16 PCM to float32 [-1, 1). */
export function int16ToFloat(samples: Int16Array): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] / 0x8000;
  return out;
}
