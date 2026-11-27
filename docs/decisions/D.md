# Agent D (telephony and voice match): decisions and deviations

## What D built
- `src/telephony/scheduler.ts`: pure cadence rules (§4.3, E1/E2/E5/E43). `store.ts` maps `call_schedule`, `calls` and `workers.call_mode` onto them and places calls.
- `src/telephony/twilio.ts`: TwiML builders (XML-escaped), REST create-call via `fetch` with basic auth, recording download, `X-Twilio-Signature` check. No Twilio SDK.
- `src/telephony/phone.ts`: webhook logic. The route files under `src/app/api/twilio/*` stay thin: 503 when unconfigured, a signature check, then a lazy import. So a keyless boot never loads the engine or the DB for a Twilio request.
- `src/telephony/contractor.ts`: §4.7 selection and enqueue. `voicematch.ts`: sidecar client. `ticker.ts`: drives `runDue`.
- `voicematch/`: FastAPI and Resemblyzer sidecar under the compose profile `voice`.

## Routes (`runtime='nodejs'`, `dynamic='force-dynamic'`)
| Route | What |
|---|---|
| `POST /api/twilio/voice` | Call answered → `engine.startCall({flow, workerId \| phone, channel:'phone', direction, purpose, weekStart, contractorId?, siteId?})` → TwiML |
| `POST /api/twilio/answer?callId=` | One answer → `engine.handleTurn` → next TwiML (or `<Say>…<Hangup/>`) |
| `POST /api/twilio/status?scheduleId=&weekStart=` | Final call status → retry, monthly or stop |
| `POST /api/twilio/missed-call` | The Twilio number's "A call comes in" webhook → `<Reject reason="busy"/>`, debounce, callback in about 30 s |
| `POST /api/twilio/outbound` | `{workerId}` \| `{phone}` \| `{purpose:'contractor', contractorId, siteId, weekStart?}` → place one call now |
| `POST /api/twilio/tick` | Dispatch due `call_schedule` rows → `{due, placed, calls}` |

- Every route returns **503** `{"error":"Twilio key not set — use the browser simulator at /call"}` without `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` + `TWILIO_FROM_NUMBER`. This is the same rule as A's `config.keys.twilio`. It applies to GET too.
- `outbound` also returns 503 without `PUBLIC_BASE_URL`. Webhook errors never 500: Twilio gets an apology `<Say>` and `<Hangup/>`.
- **Signatures** are always enforced (the token is always set when configured). They are checked against `PUBLIC_BASE_URL + path + query`, because behind cloudflared the request reaches us as `localhost`. Without `PUBLIC_BASE_URL`, `x-forwarded-proto/host` is used. Both `:443` and the port-less form are accepted. The test vector is Twilio's documented `L/OH5YylLD5NRKLltdqwSvS0BnU=`.

## Phone dialog choices (§12.3)
- **How an answer is captured:** `<Record>` when `WISPR_API_KEY` or `SARVAM_API_KEY` is set (B's STT chain can transcribe it). Otherwise `<Gather input="speech" language="hi-IN" speechTimeout="auto">` with `hints` = the engine's hint list.
- **Keypad:** when a prompt with key `keypad_fallback` appears (B emits it, including the yes/no variant), or when `session.retries[step] ≥ 2`, the turn uses `<Gather input="dtmf speech" numDigits="1">`. Digits go to the engine as `{dtmf, stt:'dtmf'}`: days 0–7, haan = 1, na = 2 (B's dialog maps them). Pressing a key during `<Record>` also ends it, and its `Digits` is used.
- **Recording → STT:** download `RecordingUrl + '.wav'` with basic auth, then `decodeWav` (PCM or mu-law, 8 kHz) → `resample` to 16 kHz → `encodeWav` → `stt.transcribe(wav, {hints: the worker's known sites and contractors})`.
  - If STT returns nothing, or the download or decoding fails: one re-ask with Twilio `<Gather input="speech">`. This is the §12.4 chain Wispr → Sarvam → Twilio, and the turn is not consumed.
  - Recordings are only fetched from `https://*.twilio.com`, so a forged `RecordingUrl` can't steal the credentials.
- **Silence (E25):** `RecordingDuration` 0, a recording under 0.25 s or quieter than about −48 dBFS, or the trailing `<Redirect …&silence=1>` that Twilio follows when Record/Gather got nothing → `{silence:true}`.
- **Barge-in (E26):** in Gather modes the prompts are nested inside `<Gather>`, so speaking interrupts them. `<Record>` can't be interrupted; that is a known limit of the record path.
- **Voice:** `<Say language="hi-IN" voice=$TWILIO_VOICE>` reads `deva ?? text`. The default is **`Polly.Aditi`**, a female hi-IN voice (§6, E20) that Twilio offers on every account. `Google.hi-IN-Standard-A` also works. Set `TWILIO_VOICE`.
- **Missed call:** `<Reject reason="busy"/>`, not the default `rejected`. The caller hears a busy tone, which is the normal missed-call experience in India, instead of "number not in service". Either way it costs nothing.
- **Inbound answered calls** (if the number's webhook points at `/voice` instead): known number → weekly, else onboarding, `direction:'inbound'`.

## Scheduler (§4.3)
- **`call_schedule.status` lifecycle (D's):**
  - `pending → placing → placed → answered → done | empty | no_answer`;
  - `pending → skipped` (no phone, do-not-call, deleted or stopped worker, F8) or `cancelled` (reset by a missed call).
  - A closed cycle is the row whose status is `done` (week logged) or `empty` (both attempts unanswered).
- **attempt = 0** marks a worker-initiated callback (missed call or "Call my phone"). It is not one of the 2 cycle attempts and is **not retried**: the worker can give another missed call.
  - A missed-call callback row **shares its id with the inbound `calls` row**, which holds the number. `call_schedule` has no phone column.
- **Empty week:** an answered call counts as logged only if `entries` now exist for the call's target week. So a call dropped before "haan" (E3) is retried next day like a no-answer. A REST failure (for example an unverified trial number) also counts as no-answer.
- **Modes:**
  - 3 consecutive empty weekly cycles → `monthly`, which repeats every 4 weeks at the preferred slot with the same 2 attempts.
  - 3 consecutive missed monthly cycles → `stopped`; the record is kept.
  - Any missed call, or an answered call that logs a week (also in monthly mode), → `weekly`.
  - The counts are derived from schedule history plus inbound missed calls, so no extra columns are needed.
- **Which week a call logs:**
  - a scheduled call logs the current week;
  - a next-day retry logs the original attempt's week while it is empty, so a Sunday call retried on Monday still logs Sunday's week;
  - a missed-call callback or "Call my phone" logs the previous week if it is empty, else the current week.
  The engine gets `weekStart` only while it is still loggable.
- **Safety gate:** automatic weekly/monthly calls go only to workers who already used the phone path (a missed call, or an earlier real call). Seed data and browser-only workers are never auto-dialled.
  - Do-not-call (A's `do_not_call`) is respected everywhere, including missed calls from a number that once said "na".
- **No double rows:** at most one open cadence row per worker. If the dialog already scheduled a retry (someone else answered, or a second silence), D doesn't add another.
- **Stale rows:** a placed call with no status callback after 2 h is settled as answered or unanswered. On status `completed`, an engine call still `in_progress` is ended as dropped. B's `hangup(callId)` is used if it is exported, else `repo.endCall(id, 'dropped')`.

## Contractor calls (§4.7)
- **Selection:** the tick enqueues them. A contractor qualifies when `contractors.phone_trusted = 1` (A maintains F8), the number is not on do-not-call, and at least one consenting worker (`contractor_call_consent = 1`) logged that site-week with them.
- **One call per contractor per week:** for the site with the most consenting workers. Names are sorted; B's dialog reads them in batches of 10.
- **Timing:** week W is called **Tuesday 11:00 IST of week W+1**, after every Sunday call and Monday retry, while W is still the engine's allowed "previous week". **B: the contractor prompt should say "pichhle hafte".**
- **Row id:** `ctr:<contractorId>:<weekStart>:<siteId>`, because `call_schedule` has no target columns. The prefix also enforces "once per week".
- **No answer** → nothing changes and there is no retry (§4.7).

## Voice match (§9.4)
- **Model:** Resemblyzer 0.1.4 (GE2E, 256-d). Its weights ship inside the wheel, so there is no runtime download (works offline). SpeechBrain ECAPA fetches its weights from Hugging Face, so it was not chosen.
- **Build:** CPU-only `torch==2.4.1` from the PyTorch CPU index. `resemblyzer` is installed `--no-deps`, with `webrtcvad-wheels` instead of the source-only `webrtcvad`, and scipy pinned to 1.13. Details and calibration notes are in `voicematch/README.md`.
- **Client contract:** `voicematch = {available, embed, matchWorker}`. Health is checked within 800 ms and cached (30 s up, 10 s down). The sidecar only embeds; matching is local cosine against `voiceprints` (A's `domain/voice.ts`), with threshold `VOICEMATCH_THRESHOLD` (default 0.75).
  - Every failure gives `null` / `'unknown'`. The embedding runs in parallel with STT, so it adds no latency.
- **Weekly phone turns** with a recording send `voice: 'match' | 'mismatch'` to `handleTurn`. Without the sidecar or a print, the field is omitted (= unknown).
- **Onboarding enrolment:** the recording answering `ask_name` is embedded immediately and stored in `voiceprints` once `createWorker` succeeds. It is dropped if the call ends without a worker (E17). Raw audio is never stored.
- **Compose:** `voicematch` under `profiles: ["voice"]`, `image: hajri-voicematch:local`, host port `${VOICEMATCH_PORT:-8000}`. A plain `docker compose up` never builds it.
- **Not done:** the image was **not built** (the one allowed `docker build` was refused by the sandbox permission check). `app.py` passes `python3 -m py_compile`, and every pinned version was checked on PyPI for py3.11 linux wheels.

## Driving the scheduler (tick)
- **In-process:** the first Twilio webhook starts a 20 s interval (`TWILIO_TICK_MS`, `0` disables), and each missed call adds one tick about 31 s later. Ticks never overlap.
- **External** (after a restart, before any webhook arrives):
  - one-off: `curl -s -X POST http://localhost:3000/api/twilio/tick`;
  - cron, every minute: `* * * * * curl -s -X POST http://localhost:3000/api/twilio/tick > /dev/null`;
  - shell loop for a demo: `while true; do curl -s -X POST localhost:3000/api/twilio/tick; echo; sleep 20; done`.
- **Request:** an `src/instrumentation.ts` calling `startTicker()` from `@/telephony/ticker` would start it at boot. That file is outside D's folders.

## Going live with Twilio (cloudflared) and trial limits
1. `cloudflared tunnel --url http://localhost:3000` → note the `https://<random>.trycloudflare.com` URL. A quick tunnel gets a new URL on every restart, so redo steps 2–3 each time.
2. `.env`: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` (your Twilio number), `PUBLIC_BASE_URL=https://<random>.trycloudflare.com`, optionally `TWILIO_VOICE`. Then restart the app.
3. Twilio console → Phone Numbers → your number → Voice → "A call comes in": **Webhook, HTTP POST**, `https://<random>.trycloudflare.com/api/twilio/missed-call`.
4. Trial account: add your own phone under **Verified Caller IDs**, and enable **India** under Voice → Settings → Geo permissions.
5. Test: give the Twilio number a missed call; the callback comes within about 30 s. Or `curl -X POST -H 'Content-Type: application/json' -d '{"workerId":"<id>"}' $PUBLIC_BASE_URL/api/twilio/outbound`.

**Trial limits (state them in the README):**
- calls only to verified numbers;
- every call starts with Twilio's trial announcement, and the callee must press a key before our TwiML runs;
- calls to India come from a +1 (US) caller ID, which some Indian operators flag or block;
- trial credit is limited.

A real launch needs an Indian provider (Exotel or Plivo) with KYC and a local number.

## Requests for other agents
- **Orchestrator / A (compose `app` service, which isn't D's):** pass `TWILIO_VOICE: ${TWILIO_VOICE:-}`, `VOICEMATCH_THRESHOLD: ${VOICEMATCH_THRESHOLD:-0.75}` and `TWILIO_TICK_MS: ${TWILIO_TICK_MS:-}` through to the app.
- **Schema (whoever owns it):** `call_schedule` would be cleaner with `phone TEXT` and `target_json TEXT` (week, contractor, site). Today they are encoded in the row id (see above), which works.
- **B:**
  - `engine.startCall` must accept `flow:'contractor'` with `contractorId`/`siteId`/`weekStart` (the voice route already passes them);
  - export `hangup(callId)` (used when present);
  - map dtmf `1`/`2` to haan/na on yes/no steps.

## Not testable without real keys
- live Twilio REST calls and real webhook signatures on live traffic;
- the format of real recordings (D's decoder handles PCM and mu-law);
- which hi-IN `<Say>` voices the account offers;
- Wispr accuracy on 8 kHz audio upsampled to 16 kHz;
- the sidecar's embeddings and threshold calibration.
- **Resolved (orchestrator, 27 Nov):** `src/instrumentation.ts` now starts the ticker at boot when Twilio is configured.
