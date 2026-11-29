'use client';
/**
 * /call phone simulator (spec §12.2, §14). Talks to the call engine over HTTP only:
 *   POST /api/call/start (StartCallInput) → TurnResponse
 *   POST /api/turn ({ callId } & TurnRequest) → TurnResponse
 *   POST /api/stt ({ audio, hints }) → SttResult
 * Input paths per turn: server STT (Wispr/Sarvam) → browser SpeechRecognition (hi-IN) → typed.
 * Typed input and quick-reply buttons are always available while the call is live (E39–E41).
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from 'react';
import type {
  CallOutcome,
  Choice,
  EffectResult,
  Expect,
  PromptOut,
  StartCallInput,
  SttProvider,
  SttResult,
  TurnRequest,
  TurnResponse,
} from '@/contracts';
import { TID, WORK_TYPES } from '@/contracts';
import { encodeWav } from '@/audio/wav';
import { resample } from '@/audio/resample';
import { PhoneFrame } from '@/components/PhoneFrame';
import { ProgressBar } from '@/components/ProgressBar';
import { SttBadge } from '@/components/badges';
import { CheckIcon, CrossIcon, HangUpIcon, MicIcon, PauseIcon, PhoneIcon, PhoneMissedIcon, SendIcon, SpeakerIcon } from '@/components/icons';
import { GOAL_DAYS, OUTCOME_LABEL, WORK_TYPE_LABEL, fmtParsed, fmtWeek, initials } from '@/components/labels';
import {
  MicDeniedError,
  PcmRecorder,
  bytesToBase64,
  listenOnce,
  pickHindiVoice,
  speakPrompts,
  speechRecognitionCtor,
  stopSpeaking,
  ttsSupported,
  type SpeechRec,
} from './speech';

export interface SimWorker {
  id: string;
  name: string; // display name (Latin when known)
  nameSpoken: string;
  phoneMasked: string;
  countedDays: number;
  eligible: boolean;
}

/** A site + its latest contractor, for the simulated contractor batch call (§4.7). */
export interface SimContractor {
  siteId: string;
  siteName: string;
  contractorId: string;
  contractorName: string;
  trusted: boolean;
}

export interface SimWeek {
  value: 'current' | 'previous';
  weekStart: string;
}

type Status = 'idle' | 'live' | 'ended';
type CallKind = 'weekly' | 'onboarding' | 'contractor' | 'review';
type Heard = NonNullable<TurnResponse['heard']>;
type Bubble =
  | { id: number; kind: 'system'; prompt: PromptOut }
  | { id: number; kind: 'user'; text: string; stt: SttProvider; silence: boolean; heard?: Heard; pending: boolean }
  | { id: number; kind: 'note'; tone: 'info' | 'warn' | 'error'; text: string };

/** How the mic button turns speech into text on this browser. */
type MicMode = 'server' | 'browser' | 'none';
type MicState = 'off' | 'starting' | 'listening' | 'transcribing';
/** Why speech input is off (micMode 'none'): picks the one persistent banner shown while it stays off. */
type SpeechOff = 'missing' | 'blocked' | 'denied' | 'nomic';

/** E40: no usable speech recognition here (Firefox, Safari, no mic, mic denied). */
const NO_SPEECH_MSG = 'Bolne ke liye Google Chrome mein kholiye / To speak, open this page in Google Chrome — you can type or tap below';
const NO_MIC_MSG = 'Mic nahi mila — neeche likhiye ya button dabaiye / No microphone found: type or tap below';
const MIC_DENIED_MSG =
  'Mic ki ijazat nahi mili — address bar mein mic allow kijiye, ya neeche likhiye / Microphone blocked: allow it in the address bar (Google Chrome), or type or tap below';
const BLOCKED_BROWSER_MSG =
  'Is browser mein bolne ki suvidha band hai — Google Chrome mein kholiye / This browser (e.g. Brave) blocks speech recognition: open this page in Google Chrome. You can still type or tap the buttons.';

/** Browsers that ship webkitSpeechRecognition but block Google's speech backend (it fails with 'network'). */
function isBlockedSpeechBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  return !!(navigator as Navigator & { brave?: unknown }).brave;
}
const TAP_LATCH_MS = 350; // a quick tap keeps listening until 1.2 s of silence; a hold stops on release

class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => null)) as (T & { error?: string; detail?: string }) | null;
  if (!res.ok || data === null) {
    throw new ApiFailure(res.status, data?.error ?? `HTTP ${res.status} from ${url}`, data?.detail);
  }
  return data;
}

function describeError(e: unknown): string {
  if (e instanceof ApiFailure) return e.detail ? `${e.message} — ${e.detail}` : e.message;
  if (e instanceof TypeError) return 'Server se sampark nahi hua / Could not reach the server';
  return e instanceof Error ? e.message : String(e);
}

/** Missed-call number → E.164 (+91 for 10-digit Indian mobiles). */
function toE164(raw: string): string | null {
  const s = raw.replace(/[\s\-()]/g, '');
  if (/^\+\d{10,15}$/.test(s)) return s;
  const d = s.replace(/\D/g, '');
  if (/^[6-9]\d{9}$/.test(d)) return `+91${d}`;
  if (/^0[6-9]\d{9}$/.test(d)) return `+91${d.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(d)) return `+${d}`;
  return null;
}

/** Buttons to show when the engine sent no `choices` for this question. */
function fallbackChoices(expects: Expect, promptKey: string | undefined): Choice[] {
  switch (expects) {
    case 'yesno':
      return [
        { value: 'haan', label: 'हाँ / Haan' },
        { value: 'nahi', label: 'नहीं / Nahi' },
      ];
    case 'number':
      if (promptKey === 'ask_age') return [];
      return Array.from({ length: 8 }, (_, i) => ({ value: String(i), label: String(i) }));
    case 'worktype':
      return WORK_TYPES.map((w) => ({ value: w, label: `${WORK_TYPE_LABEL[w].hi} / ${WORK_TYPE_LABEL[w].en}` }));
    case 'which_wrong':
      return [
        { value: 'din', label: 'दिन / Days' },
        { value: 'site', label: 'साइट / Site' },
        { value: 'thekedar', label: 'ठेकेदार / Contractor' },
      ];
    default:
      return [];
  }
}

function fmtClock(sec: number): string {
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

export function CallSimulator({
  workers,
  weeks,
  contractors = [],
  initialWorkerId,
  initialFlow,
  serverStt,
}: {
  workers: SimWorker[];
  weeks: SimWeek[];
  contractors?: SimContractor[];
  initialWorkerId?: string;
  /** 'review' (from /worker/[id] after a helper resolved a disputed record): offer the review-result call. */
  initialFlow?: 'review';
  serverStt: 'wispr' | 'sarvam' | null;
}) {
  const router = useRouter();

  // ── setup (idle) ──
  const [workerId, setWorkerId] = useState(initialWorkerId ?? workers[0]?.id ?? '');
  const [weekChoice, setWeekChoice] = useState<SimWeek['value']>('current');
  const [phone, setPhone] = useState('');
  const [contractorKey, setContractorKey] = useState(contractors[0] ? `${contractors[0].siteId}|${contractors[0].contractorId}` : '');
  const [connecting, setConnecting] = useState<null | CallKind>(null);
  const [callKind, setCallKind] = useState<CallKind>('weekly');
  const [callTitle, setCallTitle] = useState('Hajri Call');
  const [startError, setStartError] = useState<string | null>(null);

  // ── call ──
  const [status, setStatusState] = useState<Status>('idle');
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [expects, setExpects] = useState<Expect>('none');
  const [choices, setChoices] = useState<Choice[]>([]);
  const [busy, setBusyState] = useState(false);
  const [effects, setEffects] = useState<EffectResult[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [smsOpen, setSmsOpen] = useState(false);
  const [callWorker, setCallWorker] = useState<{ id: string; name: string } | null>(null);
  const [callPhone, setCallPhone] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CallOutcome | undefined>();
  const [weekStart, setWeekStart] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const selected = workers.find((w) => w.id === workerId) ?? null;
  const [progress, setProgress] = useState<number | null>(selected?.countedDays ?? null);

  // ── voice ──
  const [muted, setMuted] = useState(false);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [ttsOk, setTtsOk] = useState(false);
  const [micMode, setMicMode] = useState<MicMode>('none');
  const [micState, setMicState] = useState<MicState>('off');
  const [level, setLevel] = useState(0);
  const [interim, setInterim] = useState('');
  const [banner, setBanner] = useState<string | null>(null);
  const [speechOff, setSpeechOff] = useState<SpeechOff | null>(null); // null until detected after mount

  const callIdRef = useRef<string | null>(null);
  const hintsRef = useRef<string[]>([]);
  const statusRef = useRef<Status>('idle');
  const busyRef = useRef(false);
  const mutedRef = useRef(false);
  const idRef = useRef(0);
  const recorderRef = useRef<PcmRecorder | null>(null);
  const recRef = useRef<SpeechRec | null>(null);
  const pressRef = useRef<{ at: number; latched: boolean } | null>(null);
  const typedRef = useRef<HTMLInputElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);

  const nid = () => ++idRef.current;
  const setStatus = (s: Status) => {
    statusRef.current = s;
    setStatusState(s);
  };
  const setBusy = (b: boolean) => {
    busyRef.current = b;
    setBusyState(b);
  };
  const addNote = useCallback((tone: 'info' | 'warn' | 'error', text: string) => {
    const id = ++idRef.current;
    setBubbles((prev) => [...prev, { id, kind: 'note', tone, text }]);
  }, []);

  // Detect speech capabilities after mount (never during SSR → no hydration mismatch).
  useEffect(() => {
    // Brave (and some other Chromium builds) expose webkitSpeechRecognition but block Google's
    // speech service, so it always fails with 'network': treat it as unavailable there.
    const sr = !!speechRecognitionCtor() && !isBlockedSpeechBrowser();
    setMicMode(serverStt && PcmRecorder.supported() ? 'server' : sr ? 'browser' : 'none');
    setSpeechOff(isBlockedSpeechBrowser() ? 'blocked' : 'missing');
    try {
      const m = window.localStorage.getItem('hajri.muted') === '1';
      setMuted(m);
      mutedRef.current = m;
    } catch {
      /* storage blocked */
    }
    if (!ttsSupported()) return;
    setTtsOk(true);
    const update = () => setVoiceName(pickHindiVoice()?.name ?? null);
    update();
    window.speechSynthesis.addEventListener?.('voiceschanged', update);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', update);
  }, [serverStt]);

  // When a call goes live, put the cursor in the text box (it only exists once 'live' renders).
  // With no speech here (E40) typing is the only way to answer, so focus it on touch screens too.
  useEffect(() => {
    if (status !== 'live') return;
    const noSpeech = micMode === 'none' && speechOff !== null;
    if (noSpeech || window.matchMedia?.('(pointer: fine)').matches) typedRef.current?.focus();
  }, [status, micMode, speechOff]);

  // Idle: the progress panel follows the selected worker (server data, refreshed after each call).
  useEffect(() => {
    if (status === 'idle' && !connecting) setProgress(selected?.countedDays ?? null);
  }, [status, connecting, selected?.countedDays]);

  // Call timer.
  useEffect(() => {
    if (status !== 'live' || startedAt === null) return;
    const t = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(t);
  }, [status, startedAt]);

  // Keep the newest bubble in view.
  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [bubbles, interim, busy]);

  // Stop audio on unmount.
  useEffect(
    () => () => {
      stopSpeaking();
      recorderRef.current?.stop();
      recRef.current?.abort();
    },
    [],
  );

  const stopListening = useCallback(() => {
    recorderRef.current?.stop();
    recorderRef.current = null;
    recRef.current?.abort();
    recRef.current = null;
    pressRef.current = null;
    setMicState('off');
    setLevel(0);
    setInterim('');
  }, []);

  const focusTyped = () => {
    // Don't pop the on-screen keyboard on touch devices after every turn.
    if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches) typedRef.current?.focus();
  };

  /** Speech just turned out to be unusable here: one persistent banner (by cause) + focus the text box. */
  const showTypedFallback = (reason?: string) => {
    setBanner(null);
    setSpeechOff(reason === 'mic permission denied' ? 'denied' : reason === 'no microphone' || reason === 'audio-capture' ? 'nomic' : 'missing');
    typedRef.current?.focus();
  };

  const applyResponse = (r: TurnResponse, pendingId?: number) => {
    callIdRef.current = r.callId;
    hintsRef.current = Array.isArray(r.hints) ? r.hints : [];
    const sys: Bubble[] = (r.prompts ?? []).map((p) => ({ id: nid(), kind: 'system', prompt: p }));
    setBubbles((prev) => [
      ...prev.map((b) => (b.kind === 'user' && b.id === pendingId ? { ...b, pending: false, heard: r.heard ?? b.heard } : b)),
      ...sys,
    ]);
    setExpects(r.expects ?? 'none');
    setChoices(r.choices ?? []);
    if (r.progress) setProgress(r.progress.countedDays);
    if (r.worker) setCallWorker(r.worker);
    if (r.weekStart) setWeekStart(r.weekStart);
    const applied = r.applied ?? [];
    if (applied.length) setEffects((prev) => [...prev, ...applied]);
    const issued = applied.find((e) => e.type === 'generateDeclaration' && e.ok && typeof e.data?.code === 'string');
    if (issued) {
      setCode(String(issued.data?.code));
      setSmsOpen(true);
    }
    if (r.done) {
      setStatus('ended');
      setOutcome(r.outcome);
      stopListening();
    } else {
      setStatus('live');
    }
    if (!mutedRef.current) speakPrompts(r.prompts ?? []);
  };

  const resetCall = () => {
    stopSpeaking();
    stopListening();
    callIdRef.current = null;
    hintsRef.current = [];
    setBubbles([]);
    setExpects('none');
    setChoices([]);
    setEffects([]);
    setCode(null);
    setSmsOpen(false);
    setCallWorker(null);
    setCallPhone(null);
    setOutcome(undefined);
    setWeekStart(null);
    setTyped('');
    setBanner(null);
    setStartError(null);
    setElapsed(0);
    setStartedAt(null);
  };

  const startCall = async (input: StartCallInput, kind: CallKind, title: string) => {
    if (connecting || busyRef.current) return;
    resetCall();
    setConnecting(kind);
    setCallKind(kind);
    setCallTitle(title);
    if (kind !== 'weekly' && kind !== 'review') setProgress(null);
    try {
      const r = await postJson<TurnResponse>('/api/call/start', input);
      setStartedAt(Date.now());
      applyResponse(r);
      focusTyped();
    } catch (e) {
      setStatus('idle');
      setStartError(describeError(e));
    } finally {
      setConnecting(null);
    }
  };

  const startWeekly = () => {
    if (!workerId) {
      setStartError('पहले मज़दूर चुनिए / Pick a worker first');
      return;
    }
    const wk = weeks.find((w) => w.value === weekChoice);
    setCallPhone(selected?.phoneMasked ?? null);
    void startCall({ flow: 'weekly', workerId, weekStart: wk?.weekStart, channel: 'browser', direction: 'simulated' }, 'weekly', selected?.name ?? 'Worker');
  };

  const startReview = () => {
    if (!workerId) {
      setStartError('पहले मज़दूर चुनिए / Pick a worker first');
      return;
    }
    setCallPhone(selected?.phoneMasked ?? null);
    void startCall({ flow: 'review', workerId, channel: 'browser', direction: 'simulated', purpose: 'review' }, 'review', selected?.name ?? 'Worker');
  };

  const startMissedCall = () => {
    const e164 = toE164(phone);
    if (!e164) {
      setStartError('10 अंकों का मोबाइल नंबर लिखिए / Enter a 10-digit mobile number');
      return;
    }
    setCallPhone(e164);
    void startCall({ flow: 'onboarding', phone: e164, channel: 'browser', direction: 'simulated' }, 'onboarding', 'New caller / नया कॉलर');
  };

  const startContractorCall = () => {
    const c = contractors.find((x) => `${x.siteId}|${x.contractorId}` === contractorKey);
    if (!c) {
      setStartError('पहले साइट/ठेकेदार चुनिए / Pick a site and contractor first');
      return;
    }
    const wk = weeks.find((w) => w.value === weekChoice);
    setCallPhone(null);
    void startCall(
      { flow: 'contractor', contractorId: c.contractorId, siteId: c.siteId, weekStart: wk?.weekStart, channel: 'browser', direction: 'simulated' },
      'contractor',
      `${c.contractorName} (ठेकेदार) · ${c.siteName}`,
    );
  };

  const sendTurn = async (req: TurnRequest) => {
    const callId = callIdRef.current;
    if (!callId || busyRef.current || statusRef.current !== 'live') return;
    stopSpeaking(); // barge-in (E26)
    const id = nid();
    const silence = !!req.silence;
    setBubbles((prev) => [
      ...prev,
      { id, kind: 'user', text: silence ? '' : (req.text ?? req.dtmf ?? ''), stt: req.stt ?? (silence ? 'none' : 'typed'), silence, pending: true },
    ]);
    setBusy(true);
    try {
      const r = await postJson<TurnResponse>('/api/turn', { callId, ...req });
      applyResponse(r, id);
    } catch (e) {
      setBubbles((prev) => prev.map((b) => (b.kind === 'user' && b.id === id ? { ...b, pending: false } : b)));
      if (e instanceof ApiFailure && e.status === 409) {
        setStatus('ended');
        addNote('info', 'कॉल पहले ही खत्म हो चुकी है / This call has already ended');
      } else {
        addNote('error', describeError(e));
      }
    } finally {
      setBusy(false);
      focusTyped();
    }
  };

  const locked = busy || micState === 'transcribing' || status !== 'live';

  const onTypedSubmit = (e: FormEvent) => {
    e.preventDefault();
    const t = typed.trim();
    if (!t || locked) return;
    setTyped('');
    setBanner(null);
    void sendTurn({ text: t, stt: 'typed' });
  };

  const hangUp = async () => {
    stopSpeaking();
    stopListening();
    const id = callIdRef.current;
    setStatus('ended');
    setOutcome('dropped');
    addNote('info', 'आपने कॉल काटी: आखिरी "haan" के बाद का कुछ सेव नहीं हुआ / You hung up — nothing after the last "haan" was saved (E3)');
    if (!id) return;
    try {
      // B's endpoint; a 404 (not deployed yet) is ignored — the local end state already stands.
      const res = await fetch(`/api/call/${encodeURIComponent(id)}/hangup`, { method: 'POST' });
      if (res.ok) {
        const d = (await res.json().catch(() => null)) as { outcome?: CallOutcome } | null;
        if (d?.outcome) setOutcome(d.outcome);
      }
    } catch {
      /* offline: keep the local state */
    }
  };

  const startAgain = () => {
    resetCall();
    setStatus('idle');
    router.refresh(); // reload worker totals from the DB
  };

  const toggleMute = () => {
    const m = !mutedRef.current;
    mutedRef.current = m;
    setMuted(m);
    if (m) stopSpeaking();
    try {
      window.localStorage.setItem('hajri.muted', m ? '1' : '0');
    } catch {
      /* storage blocked */
    }
  };

  // ── speech input ──

  const finishServerRec = async (reason: 'release' | 'silence' | 'max' | 'no_speech') => {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    pressRef.current = null;
    const recording = rec.stop();
    setLevel(0);
    if (!recording.speechDetected || recording.samples.length < recording.sampleRate * 0.25) {
      setMicState('off');
      addNote(
        'warn',
        reason === 'no_speech'
          ? 'कुछ सुनाई नहीं दिया / Heard nothing — press the mic and speak'
          : 'बटन दबाकर बोलिए / Press the mic, then speak',
      );
      return;
    }
    setMicState('transcribing');
    try {
      const pcm = resample(recording.samples, recording.sampleRate, 16000);
      const wav = encodeWav(pcm, 16000);
      const r = await postJson<SttResult>('/api/stt', { audio: bytesToBase64(wav), hints: hintsRef.current });
      setMicState('off');
      if (r.provider === 'none') {
        const sr = !!speechRecognitionCtor() && !isBlockedSpeechBrowser();
        setMicMode(sr ? 'browser' : 'none');
        if (sr) addNote('warn', 'Wispr/Sarvam उपलब्ध नहीं — अब ब्राउज़र से सुनेंगे, माइक फिर दबाइए / Server speech unavailable: switched to browser speech, press the mic again');
        else showTypedFallback('server speech unavailable');
        return;
      }
      if (!r.text.trim()) {
        addNote('warn', 'समझ नहीं आया, दोबारा बोलिए / Could not make that out — please say it again');
        return;
      }
      await sendTurn({ text: r.text, stt: r.provider });
    } catch (e) {
      setMicState('off');
      addNote('error', `Speech-to-text failed: ${describeError(e)}`);
      showTypedFallback();
    }
  };

  const startBrowserRec = () => {
    setInterim('');
    setMicState('listening');
    const rec = listenOnce({
      onInterim: (t) => setInterim(t),
      onDone: ({ text, error }) => {
        recRef.current = null;
        pressRef.current = null;
        setMicState('off');
        setInterim('');
        if (text) {
          void sendTurn({ text, stt: 'browser' });
          return;
        }
        if (error === 'not-allowed' || error === 'service-not-allowed') {
          setMicMode('none');
          showTypedFallback('mic permission denied');
        } else if (error === 'network') {
          setMicMode('none');
          setBanner(null);
          setSpeechOff('blocked');
          typedRef.current?.focus();
        } else if (error === 'audio-capture' || error === 'language-not-supported') {
          setMicMode('none');
          showTypedFallback(error);
        } else if (error !== 'aborted') {
          addNote('warn', 'कुछ सुनाई नहीं दिया / Heard nothing — try again, or type below');
        }
      },
    });
    if (!rec) {
      setMicState('off');
      setMicMode('none');
      showTypedFallback();
      return;
    }
    recRef.current = rec;
  };

  const micDown = async () => {
    if (statusRef.current !== 'live' || busyRef.current) return;
    stopSpeaking(); // E26: talking stops playback
    // A second tap while latched = stop.
    if (pressRef.current?.latched) {
      micUp(true);
      return;
    }
    if (micMode === 'none') {
      showTypedFallback();
      return;
    }
    pressRef.current = { at: Date.now(), latched: false };
    setBanner(null);
    if (micMode === 'browser') {
      startBrowserRec();
      return;
    }
    const rec = new PcmRecorder(
      (reason) => void finishServerRec(reason),
      (rms) => setLevel(rms),
    );
    recorderRef.current = rec;
    setMicState('starting');
    try {
      await rec.start();
      if (recorderRef.current === rec) setMicState('listening');
    } catch (e) {
      if (recorderRef.current === rec) recorderRef.current = null;
      pressRef.current = null;
      setMicState('off');
      if (e instanceof MicDeniedError) {
        setMicMode('none');
        showTypedFallback('mic permission denied');
      } else if (speechRecognitionCtor()) {
        setMicMode('browser');
        addNote('warn', 'माइक नहीं मिला, ब्राउज़र से सुनेंगे / Mic capture failed: switched to browser speech');
      } else {
        setMicMode('none');
        showTypedFallback('no microphone');
      }
    }
  };

  const micUp = (force = false) => {
    const press = pressRef.current;
    if (!press) return;
    if (!force && !press.latched && Date.now() - press.at < TAP_LATCH_MS) {
      // Quick tap: keep listening; auto-stop after 1.2 s of silence (or tap again).
      press.latched = true;
      return;
    }
    if (micMode === 'browser') {
      recRef.current?.stop();
    } else {
      void finishServerRec('release');
    }
  };

  const onMicPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    void micDown();
  };
  const onMicKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      void micDown();
    }
  };
  const onMicKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      micUp();
    }
  };

  // ── derived ──
  const lastPrompt = [...bubbles].reverse().find((b): b is Extract<Bubble, { kind: 'system' }> => b.kind === 'system')?.prompt;
  // Answer buttons stay hidden while Chrome speech works, so the call feels like a real conversation.
  // They appear when speech is off in this browser, or once the dialog falls back to buttons after misheard answers.
  const speechWorks = micMode !== 'none' && speechOff === null;
  const lastUserIdx = bubbles.map((b) => b.kind).lastIndexOf('user');
  const inButtonFallback = bubbles
    .slice(lastUserIdx + 1)
    .some((b) => b.kind === 'system' && String(b.prompt?.key ?? '').startsWith('button_fallback'));
  const allChoices = choices.length > 0 ? choices : fallbackChoices(expects, lastPrompt?.key);
  // The call is answered by voice (or typed when speech is off); no answer buttons are shown.
  void speechWorks; void inButtonFallback; void allChoices;
  const shownChoices: typeof allChoices = [];
  const numberPad = shownChoices.length >= 6 && shownChoices.every((c) => /^\d+$/.test(c.value));
  const displayName = callWorker?.name ?? callTitle;
  const listening = micState === 'listening' || micState === 'starting';
  const speechOffMsg =
    micMode !== 'none' || speechOff === null
      ? null
      : speechOff === 'blocked'
        ? BLOCKED_BROWSER_MSG
        : speechOff === 'denied'
          ? MIC_DENIED_MSG
          : speechOff === 'nomic'
            ? NO_MIC_MSG
            : NO_SPEECH_MSG;
  const shownBanner = banner ?? speechOffMsg;
  const micLabel =
    micMode === 'server' ? (serverStt === 'sarvam' ? 'Sarvam' : 'Wispr') : micMode === 'browser' ? 'Browser hi-IN' : 'Typed only';

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:gap-10">
      <PhoneFrame
        status={
          <span
            data-testid={TID.callStatus}
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              status === 'live' ? 'bg-emerald-500 text-white' : status === 'ended' ? 'bg-stone-600 text-white' : 'bg-white/15 text-white'
            }`}
          >
            {status}
          </span>
        }
      >
        {status === 'idle' ? (
          <IdleScreen
            workers={workers}
            weeks={weeks}
            workerId={workerId}
            setWorkerId={setWorkerId}
            weekChoice={weekChoice}
            setWeekChoice={setWeekChoice}
            phone={phone}
            setPhone={setPhone}
            connecting={connecting}
            error={startError}
            onWeekly={startWeekly}
            onReview={initialFlow === 'review' ? startReview : undefined}
            onMissed={startMissedCall}
            contractors={contractors}
            contractorKey={contractorKey}
            setContractorKey={setContractorKey}
            onContractor={startContractorCall}
            notice={speechOffMsg}
          />
        ) : (
          <>
            {/* call header */}
            <div className="flex shrink-0 items-center gap-3 border-b border-stone-200 bg-stone-50 px-4 py-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-700 text-base font-bold text-white">
                {initials(displayName)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-bold leading-tight">{displayName}</p>
                <p className="truncate text-xs text-stone-600">
                  {weekStart ? `हफ्ता / Week ${fmtWeek(weekStart)}` : 'Hajri Call'}
                  {callPhone ? ` · ${callPhone}` : ''}
                </p>
              </div>
              <span className="font-mono text-sm tabular-nums text-stone-700" aria-label="Call duration">
                {fmtClock(elapsed)}
              </span>
            </div>
            {progress !== null && (
              <div className="shrink-0 border-b border-stone-200 px-4 py-2">
                <ProgressBar days={progress} size="sm" />
              </div>
            )}

            {code && smsOpen && (
              <div className="absolute inset-x-3 top-11 z-10 animate-bubble-in rounded-2xl bg-stone-900/95 p-3 text-white shadow-xl" role="status">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-300">SMS · HAJRICALL</p>
                  <button type="button" onClick={() => setSmsOpen(false)} className="-m-1 rounded p-1 text-stone-300 hover:text-white" aria-label="Close SMS">
                    <CrossIcon />
                  </button>
                </div>
                <p className="mt-1 text-sm leading-snug">
                  Aapka praman patra code: <b className="font-mono text-base tracking-widest">{code}</b>. Nazdeeki CSC par dikhayein.
                </p>
                <p className="text-xs text-stone-400">Your declaration code. Show it at any CSC.</p>
              </div>
            )}

            {/* transcript */}
            <div ref={transcriptRef} data-testid={TID.transcript} className="flex-1 space-y-2.5 overflow-y-auto bg-[#f4f1ea] px-3 py-4" aria-live="polite">
              {bubbles.map((b) => (
                <BubbleView key={b.id} b={b} />
              ))}
              {(busy || connecting) && (
                <div className="flex justify-start" aria-label="Waiting for reply">
                  <div className="flex gap-1 rounded-2xl rounded-bl-md bg-white px-4 py-3 shadow-sm">
                    {[0, 150, 300].map((d) => (
                      <span key={d} className="h-2 w-2 animate-bounce rounded-full bg-stone-400" style={{ animationDelay: `${d}ms` }} />
                    ))}
                  </div>
                </div>
              )}
              {interim && (
                <div className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-md border-2 border-dashed border-brand-600 bg-white px-3 py-2 text-stone-700">{interim}</p>
                </div>
              )}
            </div>

            {status === 'live' ? (
              <div className="shrink-0 space-y-2.5 border-t border-stone-200 bg-white px-3 pb-3 pt-2.5">
                {shownBanner && (
                  <p role="alert" data-testid="speech-banner" className="rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-950">
                    {shownBanner}
                  </p>
                )}
                {shownChoices.length > 0 && (
                  <div className={numberPad ? 'grid grid-cols-4 gap-2' : 'flex flex-wrap gap-2'} aria-label="Quick replies">
                    {shownChoices.map((c) => (
                      <ChoiceButton key={c.value} c={c} pad={numberPad} disabled={locked} onPick={() => void sendTurn({ text: c.value, stt: 'typed' })} />
                    ))}
                  </div>
                )}
                <form onSubmit={onTypedSubmit} className="flex gap-2">
                  <label htmlFor="typed-answer" className="sr-only">
                    Type your answer
                  </label>
                  <input
                    id="typed-answer"
                    ref={typedRef}
                    data-testid={TID.typedInput}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    placeholder="लिखकर जवाब दें / Type answer…"
                    autoComplete="off"
                    enterKeyHint="send"
                    className="field min-w-0 flex-1"
                  />
                  <button
                    type="submit"
                    data-testid={TID.typedSend}
                    disabled={locked || typed.trim() === ''}
                    className="btn btn-primary px-4"
                    aria-label="Send answer"
                  >
                    <SendIcon />
                  </button>
                </form>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid={TID.silenceButton}
                    onClick={() => void sendTurn({ silence: true })}
                    disabled={locked}
                    className="flex min-h-[48px] min-w-[64px] flex-col items-center justify-center rounded-xl px-2 text-[11px] font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-40"
                    title="Send silence (no answer) — E25"
                  >
                    <PauseIcon />
                    चुप / Silence
                  </button>
                  <div className="flex flex-col items-center">
                    <button
                      type="button"
                      data-testid={TID.micButton}
                      data-mode={micMode}
                      data-state={micState}
                      onPointerDown={onMicPointerDown}
                      onPointerUp={() => micUp()}
                      onPointerCancel={() => micUp(true)}
                      onKeyDown={onMicKeyDown}
                      onKeyUp={onMicKeyUp}
                      onContextMenu={(e) => e.preventDefault()}
                      disabled={busy || micState === 'transcribing'}
                      aria-pressed={listening}
                      aria-label={micMode === 'none' ? 'Microphone unavailable, please type' : 'Hold to talk'}
                      className={`ptt relative flex h-16 w-16 items-center justify-center rounded-full text-white shadow-lg transition disabled:opacity-60 ${
                        listening ? 'scale-110 bg-red-600' : micMode === 'none' ? 'bg-stone-400' : 'bg-brand-700 hover:bg-brand-800'
                      }`}
                    >
                      {listening && (
                        <span
                          className="pointer-events-none absolute inset-0 rounded-full bg-red-500/40"
                          style={{ transform: `scale(${1 + Math.min(0.6, level * 8)})`, transition: 'transform 80ms linear' }}
                          aria-hidden
                        />
                      )}
                      {micState === 'transcribing' ? (
                        <span className="h-6 w-6 animate-spin rounded-full border-[3px] border-white border-t-transparent" aria-hidden />
                      ) : (
                        <MicIcon className="relative h-7 w-7" />
                      )}
                    </button>
                    <span className="mt-1 text-[11px] font-semibold text-stone-600">
                      {micState === 'transcribing'
                        ? 'समझ रहे हैं… / Transcribing…'
                        : listening
                          ? 'सुन रहे हैं… / Listening…'
                          : `दबाकर बोलें / Hold to talk · ${micLabel}`}
                    </span>
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={toggleMute}
                      aria-pressed={muted}
                      className="flex h-12 w-12 items-center justify-center rounded-xl text-stone-700 hover:bg-stone-100"
                      title={muted ? 'Unmute voice' : 'Mute voice'}
                      aria-label={muted ? 'Unmute voice' : 'Mute voice'}
                    >
                      <SpeakerIcon muted={muted} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void hangUp()}
                      className="flex h-12 w-12 items-center justify-center rounded-full bg-red-600 text-white hover:bg-red-700"
                      title="Hang up / कॉल काटें"
                      aria-label="Hang up"
                    >
                      <HangUpIcon />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="shrink-0 space-y-3 border-t border-stone-200 bg-white p-4">
                <p className="text-center text-base font-bold">
                  कॉल समाप्त <span className="en">/ Call ended</span>
                  {outcome && (
                    <span className="ml-2 rounded-full bg-stone-100 px-2 py-0.5 text-sm font-semibold text-stone-700">
                      {OUTCOME_LABEL[outcome]?.hi ?? outcome} / {OUTCOME_LABEL[outcome]?.en ?? outcome}
                    </span>
                  )}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {callWorker || ((callKind === 'weekly' || callKind === 'review') && selected) ? (
                    <Link href={`/worker/${(callWorker ?? selected)!.id}`} className="btn btn-secondary text-sm">
                      मज़दूर देखें / View worker
                    </Link>
                  ) : (
                    <Link href="/dashboard" className="btn btn-secondary text-sm">
                      डैशबोर्ड / Dashboard
                    </Link>
                  )}
                  <button type="button" onClick={startAgain} className="btn btn-primary text-sm">
                    फिर से / Start again
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </PhoneFrame>

      <SidePanel
        progress={progress}
        workerName={callWorker?.name ?? (status === 'idle' ? selected?.name : undefined) ?? null}
        code={code}
        effects={effects}
        micMode={micMode}
        speechOff={speechOffMsg !== null}
        micLabel={micLabel}
        ttsOk={ttsOk}
        voiceName={voiceName}
        muted={muted}
        onToggleMute={toggleMute}
      />
    </div>
  );
}

// ───────────────────────── pieces ─────────────────────────

function IdleScreen(props: {
  workers: SimWorker[];
  weeks: SimWeek[];
  workerId: string;
  setWorkerId: (v: string) => void;
  weekChoice: SimWeek['value'];
  setWeekChoice: (v: SimWeek['value']) => void;
  phone: string;
  setPhone: (v: string) => void;
  connecting: null | CallKind;
  error: string | null;
  onWeekly: () => void;
  onReview?: () => void;
  onMissed: () => void;
  contractors: SimContractor[];
  contractorKey: string;
  setContractorKey: (v: string) => void;
  onContractor: () => void;
  notice: string | null;
}) {
  const { workers, weeks, connecting } = props;
  return (
    <div className="relative flex-1 overflow-y-auto bg-stone-50 px-4 py-5">
      <div className="text-center">
        <p className="text-2xl font-extrabold">हाजरी कॉल</p>
        <p className="text-sm text-stone-600">फ़ोन सिम्युलेटर / Phone simulator</p>
      </div>

      {props.notice && (
        <p role="alert" data-testid="speech-banner" className="mt-4 rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-950">
          {props.notice}
        </p>
      )}

      {props.onReview && (
        <div className="mt-5 space-y-2 rounded-2xl border-2 border-emerald-400 bg-emerald-50 p-4 shadow-sm">
          <h2 className="font-bold">
            जाँच का नतीजा <span className="en">/ Review result</span>
          </h2>
          <p className="text-sm text-stone-700">
            A helper resolved this worker’s disputed record. This short call tells him the result and, if he still has 90 days, reads the summary and gives his code.
          </p>
          <button type="button" onClick={props.onReview} disabled={!!connecting} className="btn btn-primary w-full" data-testid="start-review">
            <PhoneIcon />
            {connecting === 'review' ? 'कॉल लग रही है… / Calling…' : 'जाँच का नतीजा / Review result call'}
          </button>
        </div>
      )}

      <form
        className="mt-5 space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          props.onWeekly();
        }}
      >
        <h2 className="font-bold">
          साप्ताहिक कॉल <span className="en">/ Weekly call</span>
        </h2>
        <div>
          <label htmlFor="sim-worker" className="label">
            मज़दूर <span className="en">/ Worker</span>
          </label>
          <select
            id="sim-worker"
            data-testid={TID.workerSelect}
            value={props.workerId}
            onChange={(e) => props.setWorkerId(e.target.value)}
            className="field"
          >
            {workers.length === 0 && <option value="">— कोई मज़दूर नहीं / No workers —</option>}
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} · {w.countedDays}/90{w.eligible ? ' ✓' : ''} · {w.phoneMasked}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="sim-week" className="label">
            हफ्ता <span className="en">/ Week</span>
          </label>
          <select
            id="sim-week"
            data-testid={TID.weekSelect}
            value={props.weekChoice}
            onChange={(e) => props.setWeekChoice(e.target.value as SimWeek['value'])}
            className="field"
          >
            {weeks.map((w) => (
              <option key={w.value} value={w.value}>
                {w.value === 'current' ? 'यह हफ्ता / This week' : 'पिछला हफ्ता / Last week'} ({fmtWeek(w.weekStart)})
              </option>
            ))}
          </select>
        </div>
        <button type="submit" data-testid={TID.startWeekly} disabled={!!connecting || workers.length === 0} className="btn btn-primary w-full">
          <PhoneIcon />
          {connecting === 'weekly' ? 'कॉल लग रही है… / Calling…' : 'मौजूदा मज़दूर के रूप में कॉल करें / Call as existing worker'}
        </button>
      </form>

      <div className="my-4 flex items-center gap-3 text-sm font-semibold text-stone-500" aria-hidden>
        <span className="h-px flex-1 bg-stone-300" />
        या / or
        <span className="h-px flex-1 bg-stone-300" />
      </div>

      <form
        className="space-y-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault();
          props.onMissed();
        }}
      >
        <h2 className="font-bold">
          नया मज़दूर <span className="en">/ New worker</span>
        </h2>
        <div>
          <label htmlFor="sim-phone" className="label">
            मोबाइल नंबर <span className="en">/ Mobile number</span>
          </label>
          <input
            id="sim-phone"
            data-testid={TID.phoneInput}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="98765 43210"
            value={props.phone}
            onChange={(e) => props.setPhone(e.target.value)}
            className="field font-mono tracking-wide"
          />
        </div>
        <button type="submit" data-testid={TID.startMissedCall} disabled={!!connecting} className="btn btn-secondary w-full">
          <PhoneMissedIcon />
          {connecting === 'onboarding' ? 'वापस कॉल आ रही है… / Calling back…' : 'मिस्ड कॉल दें / Give a missed call'}
        </button>
        <p className="text-xs text-stone-500">Free for the worker: we call back, ask consent, then name, age, village and site.</p>
      </form>

      <details className="mt-4 rounded-2xl border border-stone-200 bg-white shadow-sm">
        <summary className="flex min-h-[48px] cursor-pointer items-center px-4 font-bold">
          ठेकेदार कॉल <span className="en ml-1">/ Contractor call (§4.7)</span>
        </summary>
        <form
          className="space-y-3 px-4 pb-4"
          onSubmit={(e) => {
            e.preventDefault();
            props.onContractor();
          }}
        >
          <div>
            <label htmlFor="sim-contractor" className="label">
              साइट · ठेकेदार <span className="en">/ Site · contractor</span>
            </label>
            <select id="sim-contractor" value={props.contractorKey} onChange={(e) => props.setContractorKey(e.target.value)} className="field">
              {props.contractors.length === 0 && <option value="">— none —</option>}
              {props.contractors.map((c) => (
                <option key={`${c.siteId}|${c.contractorId}`} value={`${c.siteId}|${c.contractorId}`}>
                  {c.siteName} · {c.contractorName}
                  {c.trusted ? ' ✓' : ''}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" data-testid={TID.startContractorCall} disabled={!!connecting || props.contractors.length === 0} className="btn btn-secondary w-full">
            <PhoneIcon />
            {connecting === 'contractor' ? 'कॉल लग रही है… / Calling…' : 'ठेकेदार के रूप में कॉल करें / Call as contractor (ठेकेदार)'}
          </button>
          <p className="text-xs text-stone-500">Names only, never days; he says who is wrong. Uses the week chosen above. ✓ = phone named by 3+ unrelated workers.</p>
        </form>
      </details>

      {props.error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-900">
          {props.error}
        </p>
      )}

      {connecting && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-stone-900/90 text-white" role="status">
          <span className="flex h-20 w-20 animate-ring items-center justify-center rounded-full bg-emerald-500">
            <PhoneIcon className="h-9 w-9" />
          </span>
          <p className="text-lg font-bold">{connecting === 'onboarding' ? 'वापस कॉल… / Calling you back…' : 'कॉल लग रही है… / Calling…'}</p>
        </div>
      )}
    </div>
  );
}

function BubbleView({ b }: { b: Bubble }) {
  if (b.kind === 'note') {
    const tone =
      b.tone === 'error' ? 'bg-red-100 text-red-900' : b.tone === 'warn' ? 'bg-amber-100 text-amber-950' : 'bg-stone-200 text-stone-800';
    return (
      <p role={b.tone === 'error' ? 'alert' : undefined} className={`mx-auto w-fit max-w-[92%] animate-bubble-in rounded-lg px-3 py-1.5 text-center text-xs font-semibold ${tone}`}>
        {b.text}
      </p>
    );
  }
  if (b.kind === 'system') {
    return (
      <div className="flex animate-bubble-in justify-start">
        <div
          data-testid={TID.bubbleSystem}
          data-prompt-key={b.prompt.key}
          title={b.prompt.key}
          className="max-w-[88%] rounded-2xl rounded-bl-md bg-white px-3.5 py-2 shadow-sm"
        >
          <p className="text-[16px] font-medium leading-snug text-stone-900">{b.prompt.text}</p>
          {b.prompt.en && <p className="mt-0.5 text-xs leading-snug text-stone-500">{b.prompt.en}</p>}
        </div>
      </div>
    );
  }
  const heard = b.heard;
  const shownText = b.silence ? '(चुप / silence)' : heard?.text || b.text;
  return (
    <div className="flex animate-bubble-in justify-end">
      <div
        data-testid={TID.bubbleUser}
        className={`max-w-[85%] rounded-2xl rounded-br-md px-3.5 py-2 text-white shadow-sm ${b.silence ? 'bg-stone-500' : 'bg-brand-700'} ${
          b.pending ? 'opacity-80' : ''
        }`}
      >
        <p className="text-[16px] font-medium leading-snug">{shownText}</p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          <SttBadge testId={TID.sttBadge} provider={heard?.stt ?? b.stt} />
          {heard && !b.silence && (
            <>
              <span className="text-emerald-100">→</span>
              <span className="font-bold" title="Parsed value">
                {fmtParsed(heard.parsed)}
              </span>
              <span className="text-emerald-100/90" title="Extractor and confidence">
                {heard.via}
                {typeof heard.confidence === 'number' ? ` · ${Math.round(heard.confidence * 100)}%` : ''}
              </span>
            </>
          )}
          {b.pending && <span className="text-emerald-100">…</span>}
        </div>
      </div>
    </div>
  );
}

function ChoiceButton({ c, pad, disabled, onPick }: { c: Choice; pad: boolean; disabled: boolean; onPick: () => void }) {
  const v = c.value.toLowerCase();
  const yes = /^(haan|ha|haa|yes|ji)$/.test(v);
  const no = /^(na|nahi|nahin|no)$/.test(v);
  const style = pad
    ? 'h-12 text-xl font-bold border-2 border-stone-300 bg-white text-stone-900 hover:border-stone-800'
    : yes
      ? 'min-h-[48px] px-5 bg-emerald-600 text-white hover:bg-emerald-700 border-2 border-emerald-600'
      : no
        ? 'min-h-[48px] px-5 bg-white text-red-800 border-2 border-red-300 hover:border-red-700'
        : 'min-h-[44px] px-4 bg-white text-stone-900 border-2 border-stone-300 hover:border-stone-800';
  return (
    <button
      type="button"
      data-testid={TID.choice(c.value)}
      disabled={disabled}
      onClick={onPick}
      className={`rounded-xl text-[15px] font-semibold transition disabled:opacity-40 ${style}`}
    >
      {yes && <CheckIcon className="mr-1 inline h-4 w-4" />}
      {c.label}
    </button>
  );
}

/** Count visibly from the previous value to the new one (84 → 90), one day at a time. */
function AnimatedCount({ value, testId }: { value: number; testId?: string }) {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (shown === value) return;
    if (Math.abs(value - shown) > 12) {
      setShown(value);
      return;
    }
    const t = setTimeout(() => setShown((s) => s + (value > s ? 1 : -1)), 140);
    return () => clearTimeout(t);
  }, [shown, value]);
  return (
    <span data-testid={testId} data-value={value}>
      {shown}
    </span>
  );
}

function SidePanel(props: {
  progress: number | null;
  workerName: string | null;
  code: string | null;
  effects: EffectResult[];
  micMode: MicMode;
  speechOff: boolean;
  micLabel: string;
  ttsOk: boolean;
  voiceName: string | null;
  muted: boolean;
  onToggleMute: () => void;
}) {
  const { progress, code, effects } = props;
  const done = progress !== null && progress >= GOAL_DAYS;
  return (
    <div className="space-y-4">
      <section className={`card p-5 ${done ? 'border-2 border-brand-600' : ''}`} aria-labelledby="sim-progress">
        <h2 id="sim-progress" className="text-sm font-bold uppercase tracking-wider text-stone-500">
          प्रगति / Progress {props.workerName ? `· ${props.workerName}` : ''}
        </h2>
        {progress === null ? (
          <p className="mt-2 text-stone-600">Worker not known yet — the record is created after consent.</p>
        ) : (
          <>
            <p className="mt-1 flex items-baseline gap-2">
              <span className={`text-6xl font-extrabold tabular-nums ${done ? 'text-brand-700' : 'text-stone-900'}`}>
                <AnimatedCount value={progress} testId={TID.progressDays} />
              </span>
              <span className="text-xl font-semibold text-stone-500">/ {GOAL_DAYS} दिन / days</span>
            </p>
            <div className="mt-3">
              <ProgressBar days={progress} size="lg" showLabel={false} />
            </div>
            <p className="mt-2 text-sm text-stone-700">
              {done ? (
                <strong className="text-brand-700">बधाई हो! 90 दिन पूरे / 90 days reached — eligible for the declaration</strong>
              ) : (
                <>
                  {GOAL_DAYS - progress} दिन और चाहिए <span className="en">/ {GOAL_DAYS - progress} more days needed (last 12 months)</span>
                </>
              )}
            </p>
          </>
        )}
      </section>

      {code && (
        <section className="card animate-bubble-in border-2 border-brand-600 bg-brand-50 p-5" aria-labelledby="sim-code">
          <h2 id="sim-code" className="text-sm font-bold uppercase tracking-wider text-brand-800">
            घोषणा कोड / Declaration code
          </h2>
          <p data-testid={TID.declarationCode} className="mt-1 break-all font-mono text-5xl font-extrabold tracking-[0.18em] text-stone-900 sm:text-6xl">
            {code}
          </p>
          <p className="mt-2 text-sm text-stone-700">
            CSC या साइबर कैफ़े पर यह कोड दिखाएँ <span className="en">/ Show this code at a CSC or cyber café · valid 30 days</span>
          </p>
          <Link href={`/declaration/${code}`} data-testid={TID.declarationLink} className="mt-3 inline-flex font-semibold text-brand-700 underline underline-offset-4">
            घोषणा पत्र खोलें / Open declaration →
          </Link>
        </section>
      )}

      <section className="card p-5" aria-labelledby="sim-effects">
        <h2 id="sim-effects" className="text-sm font-bold uppercase tracking-wider text-stone-500">
          क्या दर्ज हुआ / Effect log
        </h2>
        <ol data-testid={TID.effectLog} className="mt-2 space-y-1.5">
          {effects.map((e, i) => (
            <li key={i} className="flex items-start gap-2 text-sm">
              <span
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${e.ok ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}
                aria-label={e.ok ? 'ok' : 'failed'}
              >
                {e.ok ? <CheckIcon className="h-3 w-3" /> : <CrossIcon className="h-3 w-3" />}
              </span>
              <span>
                <code className="mr-1 rounded bg-stone-100 px-1 py-0.5 text-xs text-stone-600">{e.type}</code>
                {e.message}
              </span>
            </li>
          ))}
        </ol>
        {effects.length === 0 && <p className="text-sm text-stone-500">अभी कुछ नहीं — “haan” के बाद ही सेव होता है / Nothing yet: saved only after “haan”.</p>}
      </section>

      <section className="card p-5 text-sm" aria-labelledby="sim-voice">
        <h2 id="sim-voice" className="text-sm font-bold uppercase tracking-wider text-stone-500">
          आवाज़ / Voice
        </h2>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          <dt className="font-semibold">Speech-to-text</dt>
          <dd>
            {props.micMode === 'server'
              ? `${props.micLabel} on the server → browser → typed`
              : props.micMode === 'browser'
                ? 'Browser speech recognition (hi-IN) → typed'
                : 'Typed input / buttons (no speech service here)'}
          </dd>
          <dt className="font-semibold">Voice out</dt>
          <dd className="flex flex-wrap items-center gap-2">
            {!props.ttsOk ? 'No speech synthesis — read the bubbles' : props.voiceName ? `Hindi voice: ${props.voiceName}` : 'No Hindi voice installed — reading romanised text'}
            {props.ttsOk && (
              <button type="button" onClick={props.onToggleMute} className="rounded-lg border border-stone-300 px-2 py-1 text-xs font-semibold hover:bg-stone-100">
                {props.muted ? 'Unmute / आवाज़ चालू' : 'Mute / आवाज़ बंद'}
              </button>
            )}
          </dd>
        </dl>
        {props.speechOff ? (
          <p className="mt-3 text-stone-600" data-testid="speech-off-help">
            Speech input is off in this browser: type the answer or tap a quick button (same flow, same rules). To speak, open this page in
            Google Chrome.
          </p>
        ) : (
          <p className="mt-3 text-stone-600" data-testid="mic-help">
            Tap the mic and speak (stops after 1.2 s of quiet), or hold it while talking. You can also type your answer.
          </p>
        )}
        <details className="mt-3">
          <summary className="cursor-pointer font-semibold text-stone-800">Example typed answers (Ramesh, weekly)</summary>
          <p className="mt-2 font-mono text-xs leading-6 text-stone-700">6 → Bailey Road → haan → nahi → haan → chunai → haan → haan</p>
        </details>
      </section>
    </div>
  );
}
