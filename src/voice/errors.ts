/** Typed errors the API routes map to HTTP status codes. */
export class VoiceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** 400 */
export class BadRequestError extends VoiceError {
  constructor(code: string, message: string) {
    super(400, code, message);
  }
}

/** 404: unknown callId / workerId */
export class NotFoundError extends VoiceError {
  constructor(code: string, message: string) {
    super(404, code, message);
  }
}

/** 409: the call already ended */
export class CallEndedError extends VoiceError {
  constructor(code: string, message: string) {
    super(409, code, message);
  }
}

/** 413: audio longer than 20 s (E42) */
export class AudioTooLongError extends VoiceError {
  constructor(seconds: number, max: number) {
    super(413, 'audio_too_long', `Audio is ${seconds.toFixed(1)} s; the limit is ${max} s per turn`);
  }
}

/** Turn an error into { status, body } for a JSON response; unknown errors become 500. */
export function errorToHttp(err: unknown): { status: number; body: { error: string; detail?: string } } {
  if (err instanceof VoiceError) return { status: err.status, body: { error: err.code, detail: err.message } };
  return { status: 500, body: { error: 'internal_error', detail: err instanceof Error ? err.message : String(err) } };
}
