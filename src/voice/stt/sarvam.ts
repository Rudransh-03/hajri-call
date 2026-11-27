/**
 * Sarvam speech-to-text adapter (spec §12.4 fallback). Best effort per Sarvam's public REST docs:
 * POST https://api.sarvam.ai/speech-to-text, multipart form (file, model, language_code),
 * header `api-subscription-key`; response { transcript, language_code }.
 */
export const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
export const SARVAM_DEFAULT_MODEL = 'saarika:v2.5';
export const SARVAM_TIMEOUT_MS = 8000;

export async function sarvamTranscribe(
  wav: Uint8Array,
  opts: { apiKey: string; model?: string; timeoutMs?: number; fetchImpl?: typeof fetch },
): Promise<{ text: string; language: string | null; ms: number }> {
  const t0 = Date.now();
  const form = new FormData();
  const copy = new Uint8Array(wav.byteLength);
  copy.set(wav);
  form.append('file', new Blob([copy.buffer], { type: 'audio/wav' }), 'turn.wav');
  form.append('model', opts.model || SARVAM_DEFAULT_MODEL);
  form.append('language_code', 'hi-IN');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? SARVAM_TIMEOUT_MS);
  try {
    const res = await (opts.fetchImpl ?? fetch)(SARVAM_STT_URL, {
      method: 'POST',
      headers: { 'api-subscription-key': opts.apiKey },
      body: form,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`sarvam_http_${res.status}`);
    const body = (await res.json()) as { transcript?: unknown; language_code?: unknown };
    return {
      text: typeof body.transcript === 'string' ? body.transcript.trim() : '',
      language: typeof body.language_code === 'string' ? body.language_code : null,
      ms: Date.now() - t0,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error('sarvam_timeout');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
