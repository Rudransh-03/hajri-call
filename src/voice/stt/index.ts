/**
 * STT fallback chain (spec §12.4): Wispr → Sarvam → { provider: 'none', text: '' }.
 * With no keys it returns immediately (< 50 ms) and the browser falls back to its own speech
 * recognition or typed input. Audio over 20 s is rejected (E42). Keys are never logged.
 */
import type { SttApi, SttResult } from '@/contracts';
import { decodeWav, encodeWav, readWavInfo } from '@/audio/wav';
import { resample } from '@/audio/resample';
import { log } from '@/lib/logger';
import { AudioTooLongError, BadRequestError } from '../errors';
import { sarvamTranscribe } from './sarvam';
import { wisprTranscribe } from './wispr';

export const MAX_TURN_SECONDS = 20;
const TARGET_RATE = 16000;

/** Validate and, if needed, convert any WAV to 16 kHz mono 16-bit PCM. */
export function prepareWav(wav: Uint8Array): Uint8Array {
  let info;
  try {
    info = readWavInfo(wav);
  } catch (err) {
    throw new BadRequestError('bad_audio', err instanceof Error ? err.message : 'Audio is not a WAV file');
  }
  if (info.durationSec > MAX_TURN_SECONDS + 0.05) throw new AudioTooLongError(info.durationSec, MAX_TURN_SECONDS);
  if (info.format === 1 && info.sampleRate === TARGET_RATE && info.channels === 1 && info.bitsPerSample === 16) return wav;
  try {
    const d = decodeWav(wav);
    return encodeWav(resample(d.samples, d.sampleRate, TARGET_RATE), TARGET_RATE);
  } catch (err) {
    throw new BadRequestError('bad_audio', err instanceof Error ? err.message : 'Unsupported WAV');
  }
}

async function transcribe(wav: Uint8Array, opts: { hints?: string[] } = {}): Promise<SttResult> {
  const t0 = Date.now();
  const audio = prepareWav(wav);
  const wisprKey = process.env.WISPR_API_KEY?.trim();
  const sarvamKey = process.env.SARVAM_API_KEY?.trim();
  const attempts: SttResult['attempts'] = [];
  if (!wisprKey && !sarvamKey) return { text: '', provider: 'none', ms: Date.now() - t0, attempts };

  if (wisprKey) {
    const a0 = Date.now();
    try {
      const r = await wisprTranscribe(audio, { apiKey: wisprKey, hints: opts.hints });
      attempts.push({ provider: 'wispr', ok: true, ms: Date.now() - a0 });
      log.info('stt.wispr', { ms: r.ms, lang: r.detectedLanguage, chars: r.text.length, retriedWithProperties: r.retriedWithProperties });
      if (r.text) return { text: r.text, provider: 'wispr', ms: Date.now() - t0, attempts };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      attempts.push({ provider: 'wispr', ok: false, ms: Date.now() - a0, error });
      log.warn('stt.wispr_failed', { ms: Date.now() - a0, error });
    }
  }
  if (sarvamKey) {
    const a0 = Date.now();
    try {
      const r = await sarvamTranscribe(audio, { apiKey: sarvamKey, model: process.env.SARVAM_STT_MODEL?.trim() || undefined });
      attempts.push({ provider: 'sarvam', ok: true, ms: Date.now() - a0 });
      log.info('stt.sarvam', { ms: r.ms, chars: r.text.length });
      if (r.text) return { text: r.text, provider: 'sarvam', ms: Date.now() - t0, attempts };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      attempts.push({ provider: 'sarvam', ok: false, ms: Date.now() - a0, error });
      log.warn('stt.sarvam_failed', { ms: Date.now() - a0, error });
    }
  }
  return { text: '', provider: 'none', ms: Date.now() - t0, attempts };
}

export const stt = { transcribe } satisfies SttApi;
