import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, decodeWav, encodeWav, readWavInfo, wavDurationSec } from '@/audio/wav';
import { resample } from '@/audio/resample';
import { mulawDecode, mulawEncode } from '@/audio/mulaw';

const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));

describe('encodeWav', () => {
  it('writes a correct 44-byte PCM 16-bit mono header', () => {
    const wav = encodeWav(new Float32Array(1600), 16000);
    const v = new DataView(wav.buffer);
    expect(wav.length).toBe(44 + 3200);
    expect(ascii(wav, 0, 4)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(36 + 3200);
    expect(ascii(wav, 8, 4)).toBe('WAVE');
    expect(ascii(wav, 12, 4)).toBe('fmt ');
    expect(v.getUint32(16, true)).toBe(16);
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // mono
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint32(28, true)).toBe(32000);
    expect(v.getUint16(32, true)).toBe(2);
    expect(v.getUint16(34, true)).toBe(16);
    expect(ascii(wav, 36, 4)).toBe('data');
    expect(v.getUint32(40, true)).toBe(3200);
    expect(wavDurationSec(wav)).toBeCloseTo(0.1, 5);
  });

  it('round-trips float and int16 samples', () => {
    const f = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25]);
    const back = decodeWav(encodeWav(f, 8000));
    expect(back.sampleRate).toBe(8000);
    back.samples.forEach((s, i) => expect(s).toBeCloseTo(f[i], 3));
    const i16 = new Int16Array([0, 1000, -1000, 32767, -32768]);
    const b2 = decodeWav(encodeWav(i16, 16000));
    b2.samples.forEach((s, i) => expect(Math.round(s * 0x8000)).toBe(i16[i]));
  });

  it('clamps out-of-range floats', () => {
    const back = decodeWav(encodeWav(new Float32Array([2, -2]), 16000));
    expect(back.samples[0]).toBeCloseTo(1, 3);
    expect(back.samples[1]).toBe(-1);
  });

  it('base64 helpers round-trip', () => {
    const wav = encodeWav(new Float32Array([0.1, -0.2, 0.3]), 16000);
    expect(Array.from(base64ToBytes(bytesToBase64(wav)))).toEqual(Array.from(wav));
  });

  it('reads the generated Hindi fixture (16 kHz mono 16-bit)', () => {
    const bytes = new Uint8Array(readFileSync(path.resolve(__dirname, '../../fixtures/audio/hindi-sample.wav')));
    const info = readWavInfo(bytes);
    expect(info).toMatchObject({ format: 1, sampleRate: 16000, channels: 1, bitsPerSample: 16 });
    expect(info.durationSec).toBeGreaterThan(1);
    expect(info.durationSec).toBeLessThan(20);
  });

  it('rejects non-WAV input', () => {
    expect(() => readWavInfo(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toThrow(/WAV/);
  });
});

describe('resample', () => {
  it.each([
    [48000, 16000, 4800, 1600],
    [8000, 16000, 800, 1600],
    [44100, 16000, 44100, 16000],
    [16000, 16000, 123, 123],
  ])('%i → %i Hz keeps duration', (from, to, n, expected) => {
    expect(resample(new Float32Array(n), from, to).length).toBe(expected);
  });
  it('preserves a constant signal and interpolates when upsampling', () => {
    expect(Array.from(resample(new Float32Array(480).fill(0.5), 48000, 16000)).every((x) => Math.abs(x - 0.5) < 1e-6)).toBe(true);
    const up = resample(new Float32Array([0, 1]), 8000, 16000);
    expect(Array.from(up)).toEqual([0, 0.5, 1, 1]);
  });
});

describe('mulaw', () => {
  it('decodes silence and round-trips within G.711 error', () => {
    expect(mulawDecode(new Uint8Array([0xff]))[0]).toBe(0);
    const pcm = new Int16Array([0, 100, -100, 1000, -1000, 8000, -8000, 30000, -30000]);
    const back = mulawDecode(mulawEncode(pcm));
    pcm.forEach((s, i) => expect(Math.abs(back[i] - s)).toBeLessThanOrEqual(Math.max(8, Math.abs(s) * 0.07)));
  });
});
