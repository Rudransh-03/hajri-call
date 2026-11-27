/**
 * WAV encode/decode (spec §12.2 step 3, §12.3 step 3). Browser-safe: no Buffer, no node: imports.
 * The browser simulator records float32 at the device rate, resamples to 16 kHz and encodes a
 * 16-bit PCM mono WAV with `encodeWav`; the server decodes Twilio/other WAVs with `decodeWav`.
 */

const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_IEEE_FLOAT = 3;
const WAVE_FORMAT_MULAW = 7;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

/** Encode mono samples as a 16-bit PCM WAV (44-byte header). Float input is clamped to [-1, 1]. */
export function encodeWav(samples: Float32Array | Int16Array, sampleRate: number): Uint8Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('encodeWav: bad sample rate');
  const n = samples.length;
  const dataBytes = n * 2;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  writeAscii(out, 0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  writeAscii(out, 8, 'WAVE');
  writeAscii(out, 12, 'fmt ');
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, WAVE_FORMAT_PCM, true);
  v.setUint16(22, 1, true); // channels
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  writeAscii(out, 36, 'data');
  v.setUint32(40, dataBytes, true);
  let off = 44;
  if (samples instanceof Int16Array) {
    for (let i = 0; i < n; i++, off += 2) v.setInt16(off, samples[i], true);
  } else {
    for (let i = 0; i < n; i++, off += 2) {
      const s = Math.max(-1, Math.min(1, samples[i] || 0));
      v.setInt16(off, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
    }
  }
  return out;
}

export interface WavInfo {
  format: number; // 1 PCM, 3 float, 7 mu-law
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataBytes: number;
  durationSec: number;
}

/** Parse the RIFF header and locate the data chunk. Throws on anything that isn't a WAV. */
export function readWavInfo(bytes: Uint8Array): WavInfo {
  if (bytes.length < 12 || readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') {
    throw new Error('Not a WAV file (missing RIFF/WAVE header)');
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 12;
  let fmt: { format: number; channels: number; sampleRate: number; bits: number } | null = null;
  while (off + 8 <= bytes.length) {
    const id = readAscii(bytes, off, 4);
    let size = v.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      const channels = v.getUint16(body + 2, true);
      const sampleRate = v.getUint32(body + 4, true);
      const bits = v.getUint16(body + 14, true);
      if (format === WAVE_FORMAT_EXTENSIBLE && size >= 26) format = v.getUint16(body + 24, true);
      fmt = { format, channels, sampleRate, bits };
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data chunk before fmt chunk');
      // Streaming writers sometimes leave the size as 0 or 0xFFFFFFFF: use what is actually there.
      if (size === 0 || size === 0xffffffff || body + size > bytes.length) size = bytes.length - body;
      const blockAlign = Math.max(1, fmt.channels * Math.ceil(fmt.bits / 8));
      const frames = Math.floor(size / blockAlign);
      return {
        format: fmt.format,
        sampleRate: fmt.sampleRate,
        channels: fmt.channels,
        bitsPerSample: fmt.bits,
        dataOffset: body,
        dataBytes: size,
        durationSec: fmt.sampleRate > 0 ? frames / fmt.sampleRate : 0,
      };
    }
    off = body + size + (size % 2); // chunks are word-aligned
  }
  throw new Error('WAV has no data chunk');
}

/** Decode a WAV (PCM 8/16/24/32-bit, float32, mu-law) to mono float32 (channels averaged). */
export function decodeWav(bytes: Uint8Array): { sampleRate: number; channels: number; samples: Float32Array } {
  const info = readWavInfo(bytes);
  const { format, channels, bitsPerSample: bits, dataOffset, dataBytes, sampleRate } = info;
  if (channels < 1) throw new Error('WAV has no channels');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bps = Math.ceil(bits / 8);
  const frames = Math.floor(dataBytes / (bps * channels));
  const out = new Float32Array(frames);
  const read = sampleReader(format, bits, v);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const base = dataOffset + f * bps * channels;
    for (let c = 0; c < channels; c++) sum += read(base + c * bps);
    out[f] = sum / channels;
  }
  return { sampleRate, channels, samples: out };
}

function sampleReader(format: number, bits: number, v: DataView): (off: number) => number {
  if (format === WAVE_FORMAT_PCM) {
    if (bits === 16) return (o) => v.getInt16(o, true) / 0x8000;
    if (bits === 8) return (o) => (v.getUint8(o) - 128) / 128;
    if (bits === 24)
      return (o) => {
        const x = v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getInt8(o + 2) << 16);
        return x / 0x800000;
      };
    if (bits === 32) return (o) => v.getInt32(o, true) / 0x80000000;
  }
  if (format === WAVE_FORMAT_IEEE_FLOAT && bits === 32) return (o) => v.getFloat32(o, true);
  if (format === WAVE_FORMAT_MULAW && bits === 8) return (o) => mulawByteToLinear(v.getUint8(o)) / 0x8000;
  throw new Error(`Unsupported WAV encoding (format ${format}, ${bits}-bit)`);
}

/** G.711 mu-law byte → 16-bit linear (duplicated from mulaw.ts so wav.ts has no imports). */
function mulawByteToLinear(b: number): number {
  const u = ~b & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const magnitude = (((mantissa << 3) + 0x84) << exponent) - 0x84;
  return sign ? -magnitude : magnitude;
}

/** Duration in seconds, from the header only (cheap; used for the 20 s cap, E42). */
export function wavDurationSec(bytes: Uint8Array): number {
  return readWavInfo(bytes).durationSec;
}

/** base64 helpers that work in both the browser and Node (atob/btoa are global in Node ≥ 16). */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function writeAscii(buf: Uint8Array, off: number, s: string): void {
  for (let i = 0; i < s.length; i++) buf[off + i] = s.charCodeAt(i);
}

function readAscii(buf: Uint8Array, off: number, len: number): string {
  let s = '';
  for (let i = 0; i < len && off + i < buf.length; i++) s += String.fromCharCode(buf[off + i]);
  return s;
}
