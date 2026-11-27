/**
 * Browser speech helpers for the call simulator (spec §12.2, §12.4). Client-only: every function
 * touches `window` lazily, so importing this module during SSR is safe.
 *
 *  - TTS: speechSynthesis, preferring a hi-IN (ideally female) voice; speaks `deva ?? text`.
 *  - PcmRecorder: getUserMedia → ScriptProcessor float32 capture with RMS voice detection
 *    (auto-stop after 1.2 s of silence once speech was heard; 20 s cap, E42).
 *  - SpeechRecognition (webkit, hi-IN) wrapper for the keyless browser path.
 */
import type { PromptOut } from '@/contracts';

// ───────────────────────── TTS ─────────────────────────

const FEMALE_HINTS = ['lekha', 'kalpana', 'swara', 'female', 'google हिन्दी', 'google hindi', 'neerja', 'aditi', 'heera'];

export function ttsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

/** Best available voice: hi-IN (female names first), else null. */
export function pickHindiVoice(): SpeechSynthesisVoice | null {
  if (!ttsSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  const hindi = voices.filter((v) => v.lang?.toLowerCase().replace('_', '-').startsWith('hi'));
  if (hindi.length === 0) return null;
  const female = hindi.find((v) => FEMALE_HINTS.some((h) => v.name.toLowerCase().includes(h)));
  return female ?? hindi.find((v) => v.localService) ?? hindi[0];
}

export function stopSpeaking(): void {
  if (ttsSupported()) window.speechSynthesis.cancel();
}

/**
 * Queue the prompts. With a Hindi voice we read the Devanagari line (hi-IN voices read it far
 * better); without one we read the romanised line with the default voice. Returns false when no
 * TTS is available (the bubbles are enough then).
 */
export function speakPrompts(prompts: PromptOut[]): boolean {
  if (!ttsSupported() || prompts.length === 0) return false;
  const synth = window.speechSynthesis;
  const voice = pickHindiVoice();
  for (const p of prompts) {
    const u = new SpeechSynthesisUtterance(voice ? (p.deva ?? p.text) : p.text);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = 'hi-IN';
    }
    u.rate = 0.95;
    synth.speak(u);
  }
  return true;
}

// ───────────────────────── PCM recorder ─────────────────────────

export const SILENCE_STOP_MS = 1200;
export const MAX_RECORD_MS = 20_000; // E42
const NO_SPEECH_STOP_MS = 8_000;
const RMS_THRESHOLD = 0.015;

export interface Recording {
  samples: Float32Array;
  sampleRate: number;
  speechDetected: boolean;
  durationMs: number;
}

export class MicDeniedError extends Error {}
export class MicUnavailableError extends Error {}

type AudioCtor = typeof AudioContext;

export class PcmRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private proc: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private chunks: Float32Array[] = [];
  private startedAt = 0;
  private lastVoiceAt = 0;
  private speech = false;
  private stopped = false;
  private autoStopped = false;

  constructor(
    private readonly onAutoStop: (reason: 'silence' | 'max' | 'no_speech') => void,
    private readonly onLevel?: (rms: number) => void,
  ) {}

  static supported(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof window !== 'undefined' && !!getAudioCtor();
  }

  /** Must be called from a user gesture (pointerdown/keydown) so the AudioContext may start. */
  async start(): Promise<void> {
    const Ctor = getAudioCtor();
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) throw new MicUnavailableError('No audio capture in this browser');
    this.ctx = new Ctor();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      this.cleanup();
      const name = (e as { name?: string })?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') throw new MicDeniedError(String(name));
      throw new MicUnavailableError(String(name ?? e));
    }
    if (this.stopped) {
      // Released before permission resolved.
      this.cleanup();
      return;
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => undefined);
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.proc = this.ctx.createScriptProcessor(4096, 1, 1);
    this.sink = this.ctx.createGain();
    this.sink.gain.value = 0; // ScriptProcessor only runs when connected to the destination; keep it silent.
    this.startedAt = performance.now();
    this.lastVoiceAt = this.startedAt;
    this.proc.onaudioprocess = (ev) => this.onAudio(ev.inputBuffer.getChannelData(0));
    this.source.connect(this.proc);
    this.proc.connect(this.sink);
    this.sink.connect(this.ctx.destination);
  }

  private onAudio(input: Float32Array) {
    if (this.stopped) return;
    this.chunks.push(new Float32Array(input));
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const rms = Math.sqrt(sum / input.length);
    this.onLevel?.(rms);
    const t = performance.now();
    if (rms >= RMS_THRESHOLD) {
      this.speech = true;
      this.lastVoiceAt = t;
    }
    const reason =
      t - this.startedAt >= MAX_RECORD_MS
        ? 'max'
        : this.speech && t - this.lastVoiceAt >= SILENCE_STOP_MS
          ? 'silence'
          : !this.speech && t - this.startedAt >= NO_SPEECH_STOP_MS
            ? 'no_speech'
            : null;
    if (reason && !this.autoStopped) {
      this.autoStopped = true;
      this.onAutoStop(reason);
    }
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? 48000;
  }

  /** Stop capture and return everything recorded so far. Idempotent. */
  stop(): Recording {
    const sampleRate = this.sampleRate;
    const durationMs = this.startedAt ? performance.now() - this.startedAt : 0;
    this.stopped = true;
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const samples = new Float32Array(total);
    let off = 0;
    for (const c of this.chunks) {
      samples.set(c, off);
      off += c.length;
    }
    this.chunks = [];
    const speechDetected = this.speech;
    this.cleanup();
    return { samples, sampleRate, speechDetected, durationMs };
  }

  private cleanup() {
    try {
      if (this.proc) this.proc.onaudioprocess = null;
      this.source?.disconnect();
      this.proc?.disconnect();
      this.sink?.disconnect();
    } catch {
      /* already disconnected */
    }
    this.stream?.getTracks().forEach((t) => t.stop());
    if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.proc = null;
    this.sink = null;
  }
}

function getAudioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** Uint8Array → base64 without blowing the call stack on large buffers. */
export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CHUNK)));
  }
  return btoa(bin);
}

// ───────────────────────── SpeechRecognition (keyless browser path) ─────────────────────────

interface SRAlternative {
  transcript: string;
}
interface SRResult {
  isFinal: boolean;
  0: SRAlternative;
  length: number;
}
interface SREvent {
  resultIndex: number;
  results: { length: number; [i: number]: SRResult };
}
interface SRErrorEvent {
  error: string;
}
export interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: SRErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SRCtor = new () => SpeechRec;

export function speechRecognitionCtor(): SRCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * One push-to-talk utterance through the browser's recogniser (hi-IN). `onDone` gets the final
 * text ('' if nothing was recognised) or an error code ('not-allowed', 'no-speech', 'network', …).
 */
export function listenOnce(handlers: {
  onInterim: (text: string) => void;
  onDone: (result: { text: string; error?: string }) => void;
}): SpeechRec | null {
  const Ctor = speechRecognitionCtor();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = 'hi-IN';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let finalText = '';
  let error: string | undefined;
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
      else interim += r[0].transcript;
    }
    handlers.onInterim((finalText + ' ' + interim).trim());
  };
  rec.onerror = (e) => {
    error = e.error;
  };
  rec.onend = () => handlers.onDone({ text: finalText.trim(), error: finalText.trim() ? undefined : error });
  try {
    rec.start();
  } catch {
    return null;
  }
  return rec;
}
