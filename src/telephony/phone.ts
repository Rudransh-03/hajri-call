/**
 * Phone path (spec §12.3): the logic behind the /api/twilio/* webhooks. Route files stay thin
 * (503 when unconfigured, signature check) and import this module lazily, so a keyless boot never
 * loads the engine, STT or the DB for a Twilio request.
 *
 * One answer per turn:
 *   Digits (keypad)       → handleTurn({dtmf, stt:'dtmf'})
 *   SpeechResult (Gather) → handleTurn({text, stt:'twilio'})
 *   RecordingUrl (Record) → download 8 kHz WAV → decode → resample 16 kHz → encode
 *                           → stt.transcribe (Wispr → Sarvam) ‖ voicematch (weekly turns)
 *                           → handleTurn({text, stt, voice}); nothing usable → re-ask with Gather
 *   nothing / silent      → handleTurn({silence:true}) (E25)
 */
import type { CallPurpose, ISODate, TurnRequest, TurnResponse, VoiceMatch } from '@/contracts';
import { resample } from '@/audio/resample';
import { decodeWav, encodeWav } from '@/audio/wav';
import { repo } from '@/db/repo';
import { isLoggableWeek } from '@/domain/week';
import { now } from '@/lib/clock';
import { log } from '@/lib/logger';
import { normalizePhone } from '@/lib/phone';
import * as engineModule from '@/voice/engine';
import { stt } from '@/voice/stt';
import { signedUrl, sttKeysPresent } from './http';
import { CALLBACK_DELAY_MS } from './scheduler';
import * as store from './store';
import { kickSoon, startTicker, tick } from './ticker';
import {
  chooseInputMode,
  downloadRecording,
  hangup,
  publicBaseUrl,
  reject,
  response,
  sayAgainTwiml,
  sorryTwiml,
  turnTwiml,
  webhookUrl,
} from './twilio';
import { voicematch } from './voicematch';

const { engine } = engineModule;

export interface Form {
  get(name: string): string;
}

export function baseUrl(req: Request): string {
  return publicBaseUrl() ?? new URL(signedUrl(req)).origin;
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

// ───────────────────────── TwiML for a turn ─────────────────────────

export function renderTurn(base: string, resp: TurnResponse): string {
  let retries = 0;
  if (!resp.done) {
    const s = safe(() => repo.loadSession(resp.callId), null);
    if (s) retries = s.retries?.[s.step] ?? 0;
  }
  const mode = chooseInputMode({ prompts: resp.prompts, expects: resp.expects, retries, sttAvailable: sttKeysPresent() });
  return turnTwiml({
    prompts: resp.prompts,
    done: resp.done,
    mode,
    expects: resp.expects,
    action: webhookUrl(base, 'answer', { callId: resp.callId }),
    silenceUrl: webhookUrl(base, 'answer', { callId: resp.callId, silence: 1 }),
    hints: resp.hints,
  });
}

// ───────────────────────── voice: call answered ─────────────────────────

const PURPOSES: CallPurpose[] = ['onboarding', 'weekly', 'retry', 'monthly', 'merge', 'contractor', 'coworker_vouch', 'review'];
function asPurpose(v: string | null, fallback: CallPurpose): CallPurpose {
  return v && (PURPOSES as string[]).includes(v) ? (v as CallPurpose) : fallback;
}

/** A week from the URL is used only while it is still loggable; else the engine picks the current week. */
function loggable(ws: string | null): ISODate | undefined {
  return ws && safe(() => isLoggableWeek(ws, now()), false) ? ws : undefined;
}

export async function handleVoice(req: Request, form: Form): Promise<string> {
  startTicker();
  const q = new URL(req.url).searchParams;
  const base = baseUrl(req);
  const scheduleId = q.get('scheduleId');
  const inbound = form.get('Direction') === 'inbound';
  const phone = normalizePhone(inbound ? form.get('From') : form.get('To') || form.get('Called')) ?? undefined;
  const direction = inbound ? 'inbound' : 'outbound';
  if (scheduleId) safe(() => store.onVoiceAnswered(scheduleId), undefined);

  let flow = q.get('flow');
  let workerId = q.get('workerId') ?? undefined;
  if (inbound && !flow) {
    // A real (answered) inbound call: known number → weekly, else onboarding.
    workerId = phone ? safe(() => repo.findWorkerByPhone(phone)?.id, undefined) : undefined;
    flow = workerId ? 'weekly' : 'onboarding';
  }

  let resp: TurnResponse;
  if (flow === 'contractor') {
    resp = await engine.startCall({
      flow: 'contractor',
      contractorId: q.get('contractorId') ?? undefined,
      siteId: q.get('siteId') ?? undefined,
      phone,
      channel: 'phone',
      direction,
      purpose: 'contractor',
      weekStart: loggable(q.get('weekStart')),
    });
  } else if (flow === 'onboarding' || !workerId) {
    resp = await engine.startCall({ flow: 'onboarding', phone, channel: 'phone', direction, purpose: 'onboarding' });
  } else if (flow === 'review') {
    resp = await engine.startCall({ flow: 'review', workerId, phone, channel: 'phone', direction, purpose: 'review' });
  } else {
    resp = await engine.startCall({
      flow: 'weekly',
      workerId,
      phone,
      channel: 'phone',
      direction,
      purpose: asPurpose(q.get('purpose'), 'weekly'),
      weekStart: loggable(q.get('weekStart')),
    });
  }
  log.info('twilio.voice', { callId: resp.callId, flow: flow ?? 'weekly', direction, scheduleId });
  return renderTurn(base, resp);
}

// ───────────────────────── answer: one turn ─────────────────────────

/** Onboarding voice sample (§4.1 step 9): the name answer, embedded now, stored once the worker exists. */
const pendingPrints = new Map<string, Promise<{ vector: number[]; model: string } | null>>();

function rememberPrint(callId: string, wav: Uint8Array): void {
  pendingPrints.set(callId, voicematch.embedDetailed(wav).catch(() => null));
  while (pendingPrints.size > 200) pendingPrints.delete(pendingPrints.keys().next().value as string);
}

function afterTurn(callId: string, resp: TurnResponse): void {
  const created = resp.applied.find((a) => a.type === 'createWorker' && a.ok && typeof a.data?.workerId === 'string');
  const pending = pendingPrints.get(callId);
  if (created && pending) {
    const workerId = created.data?.workerId as string;
    void pending.then((e) => {
      if (!e) return;
      try {
        voicematch.storeVoiceprint(workerId, e.vector, e.model);
        log.info('voicematch.enrolled', { workerId });
      } catch (err) {
        log.warn('voicematch.enroll_failed', { error: String(err) });
      }
    });
    pendingPrints.delete(callId);
  }
  if (resp.done) pendingPrints.delete(callId); // never keep a sample from a call that stored no worker (E17)
}

/** 8 kHz (any) WAV → 16 kHz mono 16-bit WAV, plus RMS for the silence check. */
export function to16k(bytes: Uint8Array): { wav: Uint8Array; rms: number; seconds: number } {
  const d = decodeWav(bytes);
  const samples = d.sampleRate === 16000 ? d.samples : resample(d.samples, d.sampleRate, 16000);
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
  return { wav: encodeWav(samples, 16000), rms, seconds: samples.length / 16000 };
}

const SILENCE_RMS = 0.004; // ≈ −48 dBFS
const MIN_SPEECH_SECONDS = 0.25;

function sttHints(workerId: string | undefined): string[] {
  if (!workerId) return [];
  return safe(
    () =>
      repo
        .knownSitesForWorker(workerId)
        .flatMap((k) => [k.siteName, k.siteNameLatin, k.contractorName ?? '', k.contractorNameLatin ?? ''])
        .filter(Boolean)
        .slice(0, 40),
    [] as string[],
  );
}

/** Build the turn input, or 'reask' when a recording exists but could not be understood. */
export async function turnInput(callId: string, form: Form, silenceFlag: boolean): Promise<TurnRequest | 'reask'> {
  const digits = form.get('Digits').trim();
  if (/^[0-9*#]+$/.test(digits)) return { dtmf: digits, stt: 'dtmf' };
  const speech = form.get('SpeechResult').trim();
  if (speech) return { text: speech, stt: 'twilio' };
  if (silenceFlag) return { silence: true };
  const recordingUrl = form.get('RecordingUrl');
  if (!recordingUrl) return { silence: true };
  const duration = Number(form.get('RecordingDuration') || 'NaN');
  if (Number.isFinite(duration) && duration <= 0) return { silence: true };

  const raw = await downloadRecording(recordingUrl);
  if (!raw) return 'reask';
  let audio: ReturnType<typeof to16k>;
  try {
    audio = to16k(raw);
  } catch (e) {
    log.warn('twilio.bad_recording', { callId, error: String(e) });
    return 'reask';
  }
  if (audio.seconds < MIN_SPEECH_SECONDS || audio.rms < SILENCE_RMS) return { silence: true };

  const session = safe(() => repo.loadSession(callId), null);
  const workerId = session?.workerId;
  if (session?.flow === 'onboarding' && session.step === 'ask_name') rememberPrint(callId, audio.wav);
  const wantVoice = session?.flow === 'weekly' && !!workerId;
  const [heard, voice] = await Promise.all([
    stt.transcribe(audio.wav, { hints: sttHints(workerId) }).catch((e: unknown) => {
      log.warn('twilio.stt_failed', { callId, error: String(e) });
      return null;
    }),
    wantVoice ? voicematch.matchWorker(workerId as string, audio.wav) : Promise.resolve<VoiceMatch>('unknown'),
  ]);
  if (!heard || !heard.text.trim()) return 'reask';
  return { text: heard.text, stt: heard.provider, ...(voice !== 'unknown' ? { voice } : {}) };
}

export async function handleAnswer(req: Request, form: Form): Promise<string> {
  startTicker();
  const q = new URL(req.url).searchParams;
  const callId = q.get('callId') ?? '';
  if (!callId) return sorryTwiml();
  const base = baseUrl(req);
  const input = await turnInput(callId, form, q.get('silence') === '1');
  if (input === 'reask') {
    const s = safe(() => repo.loadSession(callId), null);
    return sayAgainTwiml(webhookUrl(base, 'answer', { callId }), webhookUrl(base, 'answer', { callId, silence: 1 }), sttHints(s?.workerId));
  }
  try {
    const resp = await engine.handleTurn(callId, input);
    afterTurn(callId, resp);
    return renderTurn(base, resp);
  } catch (e) {
    if (e instanceof engineModule.CallEndedError) return response(hangup());
    throw e;
  }
}

// ───────────────────────── status, missed call, outbound, tick ─────────────────────────

/** E3: the line dropped mid-call → end the engine call (nothing saved without a prior "haan"). */
async function endEngineCall(callId: string): Promise<void> {
  const h = (engineModule as Record<string, unknown>).hangup;
  try {
    if (typeof h === 'function') await (h as (id: string) => Promise<unknown>)(callId);
    else repo.endCall(callId, 'dropped');
  } catch (e) {
    log.warn('twilio.end_call_failed', { callId, error: String(e) });
  }
}

export async function handleStatus(req: Request, form: Form): Promise<void> {
  startTicker();
  const q = new URL(req.url).searchParams;
  const res = store.onCallStatus({ scheduleId: q.get('scheduleId'), weekStart: q.get('weekStart'), status: form.get('CallStatus') }, now());
  if (res.danglingCallId) await endEngineCall(res.danglingCallId);
  log.info('twilio.status', { scheduleId: q.get('scheduleId'), status: form.get('CallStatus'), handled: res.handled });
}

/** Always returns <Reject/> TwiML: the scheduling result is logged, never surfaced to the caller. */
export function handleMissedCall(form: Form): string {
  startTicker();
  try {
    const r = store.onMissedCall(form.get('From'), now());
    if (r.scheduled) kickSoon(CALLBACK_DELAY_MS + 1_000);
    log.info('twilio.missed_call', r.scheduled ? { scheduleId: r.scheduleId, known: !!r.workerId } : { reason: r.reason });
  } catch (e) {
    log.error('twilio.missed_call_failed', { error: String(e) });
  }
  return response(reject());
}

export async function handleOutbound(body: store.PlaceNowRequest): Promise<store.PlaceNowResult> {
  startTicker();
  return store.placeNow(body, now());
}

export async function handleTick(): Promise<store.DueCall[]> {
  return tick();
}
