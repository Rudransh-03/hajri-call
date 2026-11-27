/**
 * Wispr Flow speech-to-text adapter (spec §12.1). Server-side only: the key never reaches the browser.
 * No imports from other agents so scripts/wispr-check.ts can run it standalone.
 */
export const WISPR_URL = 'https://platform-api.wisprflow.ai/api/v1/dash/api';
export const WISPR_TIMEOUT_MS = 8000;

export interface WisprResult {
  text: string;
  detectedLanguage: string | null;
  ms: number;
  retriedWithProperties: boolean;
}

export class WisprError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'WisprError';
  }
}

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(bin);
}

export function wisprBody(audioB64: string, hints: string[], withProperties: boolean): Record<string, unknown> {
  return {
    audio: audioB64,
    language: ['hi'],
    context: {
      app: { name: 'Hajri Call', type: 'other' },
      dictionary_context: hints.slice(0, 100),
      textbox_contents: { before_text: '', selected_text: '', after_text: '' },
    },
    // The OpenAPI spec lists the deprecated `properties` field as required; prose says optional.
    ...(withProperties ? { properties: { language: 'hi' } } : {}),
  };
}

/**
 * Transcribe a 16 kHz mono 16-bit WAV. Throws WisprError on HTTP errors / timeout / bad JSON.
 * A 400 is retried once with `properties: { language: 'hi' }` (§12.1).
 */
export async function wisprTranscribe(
  wav: Uint8Array,
  opts: { apiKey: string; hints?: string[]; timeoutMs?: number; fetchImpl?: typeof fetch },
): Promise<WisprResult> {
  const t0 = Date.now();
  const audio = toBase64(wav);
  const doFetch = opts.fetchImpl ?? fetch;
  const call = async (withProperties: boolean) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? WISPR_TIMEOUT_MS);
    try {
      return await doFetch(WISPR_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(wisprBody(audio, opts.hints ?? [], withProperties)),
        signal: ctrl.signal,
      });
    } catch (err) {
      const aborted = err instanceof Error && err.name === 'AbortError';
      throw new WisprError(aborted ? 'wispr_timeout' : `wispr_network: ${err instanceof Error ? err.message : String(err)}`, null);
    } finally {
      clearTimeout(timer);
    }
  };
  let res = await call(false);
  let retried = false;
  if (res.status === 400) {
    retried = true;
    res = await call(true);
  }
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 200);
    } catch {
      /* ignore */
    }
    throw new WisprError(`wispr_http_${res.status}${detail ? `: ${detail}` : ''}`, res.status);
  }
  let body: { text?: unknown; detected_language?: unknown };
  try {
    body = (await res.json()) as typeof body;
  } catch {
    throw new WisprError('wispr_bad_json', res.status);
  }
  return {
    text: typeof body.text === 'string' ? body.text.trim() : '',
    detectedLanguage: typeof body.detected_language === 'string' ? body.detected_language : null,
    ms: Date.now() - t0,
    retriedWithProperties: retried,
  };
}
