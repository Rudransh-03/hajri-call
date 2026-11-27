# Decisions

This file records every decision the build spec (`HAJRI_CALL_BUILD_SPEC.md`) left open, and every place where the code deliberately differs from the spec. It is grouped by topic. Each agent keeps its own detailed log in [`docs/decisions/`](docs/decisions/) (`orchestrator.md`, `A.md` core & data, `B.md` voice, `C.md` UI, `D.md` telephony & voice match, `E.md` quality & docs). The tag after each bullet names the source.

## Deviations from the spec at a glance

| # | Spec says | We did | Why |
|---|---|---|---|
| 1 | `phones.number` is the primary key (§8) | Key is `(number, worker_id)`, plus a `pending` column | With one row per number, a family of 3 on one phone (E19) and the F1 cap of 3 workers per phone are impossible. [A] |
| 2 | Tables as listed in §8 | Extra tables/columns: `calls.session_json`, `workers.current_site_id/current_contractor_id/current_work_type`, `workers.contractor_consent_asked_at`, `contractors.unreliable`, `app_meta`, `do_not_call`, `contractor_confirmations`, `contractor_phone_claims` | Server-side call sessions, the demo clock, do-not-call marks, contractor answers and F8/F14 evidence need somewhere to live. All additive. [A][B] |
| 3 | Architecture tree in §11 | Added `src/contracts/` (types only) | Five parallel agents compile against one agreed interface. [O] |
| 4 | `dialog.step → { nextPrompt, … }` (§20) | Returns `prompts: PromptOut[]` | One turn often speaks several lines (saved → progress → goodbye). [O] |
| 5 | Co-worker confirmed = "at least 2 independent workers" logged the same site-week (§4.6) | ≥ 2 independent co-workers **besides the worker**, independent of him and of each other, at an established site (F4), with the same work type (F7) | The conservative reading; two people on one phone count once. [O][A] |
| 6 | F8 flags a number named by < 3 workers **or** equal to a worker phone | The `contractor_unverified` flag is raised only when the number is a worker's own phone. A number named by < 3 workers is simply not trusted (no contractor calls) | Otherwise every new contractor would be flagged. [A] |
| 7 | §4.1: consent → name … → age check → phone-sharing check | Phone cap (F1) is checked right after consent, before any personal question | No personal data is collected only to be thrown away. [B] |
| 8 | §4.1 step 4 asks home state | `ask_state` sets both home state and work state | The §6 prompt asks "Aap abhi kis rajya mein kaam kar rahe hain?", i.e. the state of work. [B] |
| 9 | §4.8: the 90-day summary reads how many days are co-worker/contractor confirmed | The spoken summary gives sites, contractors and total days only | Confirmed-day counts are not in `DialogContext`. The printed declaration and `/verify` show the per-level counts. [B] |
| 10 | §4.1 step 9: voice sample = the name answer plus one sentence; raw audio kept 12 months in a separate store | Only the `ask_name` recording is enrolled (phone path), as an embedding. **No raw audio is stored by the app at all** | Stricter than the spec on privacy. Twilio keeps its own copy of each `<Record>` recording in the Twilio account. [D] |
| 11 | §4.5 step 3: 1:1 voice check against merge candidates | `MergeCandidate.voice` is always `unknown`; the merge relies on name + father + village + last site/contractor | The engine has no per-candidate audio at that point. A sidecar hook can fill it later. [B] |
| 12 | §12.4 TTS chain: Sarvam Bulbul → browser / Twilio | Sarvam Bulbul TTS and the Sarvam LLM extractor are **not built**. TTS is browser `speechSynthesis` (hi-IN when available) or Twilio `<Say>` | Spec §20 cut order: Sarvam TTS and the LLM extractor go before core flows. Gemini extraction and Sarvam STT are built. [B][C] |
| 13 | F11 (voice drift) and F13 (referral source pumping) | Not implemented (TODO notes in `src/domain/fraud.ts`) | Time. Done: F1, F2, F3 (by design), F4, F5, F6, F7, F8, F9, F10, F12, F14. [A][B] |
| 14 | §14 `/csc` rate limit 10 tries / IP / 10 min | Implemented in process memory | Resets on restart; a multi-instance deploy would move it into SQLite. [C] |
| 15 | §4.3 "the system calls at his chosen slot" | Automatic weekly/monthly calls go only to workers who have already used the phone path (a missed call or an earlier real call) | Seeded and browser-only demo workers must never be auto-dialled. [D] |
| 16 | §12.3 missed call | Twilio `<Reject reason="busy"/>` | The caller hears a busy tone, the normal missed-call experience in India, and pays nothing. [D] |
| 17 | §12.1 send `language: ["hi"]` | Sent; a Wispr 400 is retried once with `properties: {language: "hi"}` | The OpenAPI spec lists the deprecated `properties` as required (§12.1). **Hindi quality is not yet validated against the live API** (`npm run wispr:check` needs a key). [B] |

## Stack and build

- **better-sqlite3 is pinned to 12.9.0.** 12.10+ ships no prebuilt binary for darwin-x64 on Node 20, and the build laptop's Node runs under Rosetta. 12.9.0 has prebuilds for darwin-x64 (Node 20) and linux arm64/x64 (Node 22, the Docker image), so nothing compiles from source. [O]
- **vite is pinned to 6.4.6** so vitest 3 runs on Node 20.11 (vite 7 needs Node ≥ 20.19). Docker uses Node 22. [O]
- **The lockfile was regenerated with npm 10.9** (commit `516c034`), so plain `npm ci` works on Node 20 and 22. The Dockerfile falls back to installing a C++ toolchain only if `npm ci` fails. A's earlier `--legacy-peer-deps` workaround is no longer used. [A][O]
- **No `next/font/google`, no CDN.** Noto Sans Devanagari (SIL OFL) is self-hosted in `public/fonts/`, so the build and the app work offline (E41) and Linux machines without Indic fonts still render Hindi. [O][C]
- **No Twilio SDK.** Twilio is plain `fetch` plus `node:crypto` for signatures. No new npm dependencies were added during the build. [D]

## Architecture and interfaces

- **`src/contracts/`** holds the interfaces agreed in hour 1 (spec §20) as TypeScript types: domain shapes, the dialog, module export names, HTTP routes and shared `data-testid`s. Agents implement them and never redefine them. [O]
- **The dialog is a pure function**: `step(state, input, ctx) → { prompts, sessionState, effects }`. It never touches the DB or network. The call engine (`src/voice/engine.ts`) loads context, runs the extractor, calls `step`, applies effects, and persists the session. [O][B]
- **Session state is stored server-side** (`calls.session_json`), so a client can't skip the read-back by editing state. The browser simulator and the Twilio phone path share one engine. [O]
- **The DB opens lazily**, never at import time. Pages and routes that read it are `force-dynamic`. [O]
- **Twilio routes stay thin:** 503 when unconfigured, a signature check, then a lazy import of the webhook logic. A keyless boot never loads the engine or the DB for a Twilio request. [D]

## Data model, weeks and counting

- **DB open (`src/db/index.ts`):** if `DATA_DIR` isn't writable, it falls back to `os.tmpdir()/hajri-call/hajri.db`, then to `:memory:`, so the app always boots. Seed errors are logged, never thrown. [A]
- **Reference data** (`state_rules` with a source note per state, `referral_sources`) is inserted on every open, also when `HAJRI_SKIP_SEED=1`. An unknown state uses the conservative `contractor_certificate` layout. [A]
- **`saveEntry` carries every site line of a week and replaces that worker-week atomically.** Old rows are voided (`status='void'`), not deleted. A later call within the allowed window corrects the week instead of duplicating it. [O][A]
- **A 0-day week stores one 0-day row**, saved without a read-back, with `isConstruction: true` so no F9 flag is raised. [A][B]
- **Site and contractor matching on save:** exact match after normalisation (lowercase; filler words like "wali", "site", "ji", "thekedar" dropped). A site matches within the worker's district; a contractor matches at that site, then in the worker's history, else a new record (E14). [A]
- **`createWorker` refuses ages outside 18–60** (E17/E18) as a second guard behind the dialog, and clears a do-not-call mark (fresh consent). [A]
- **`linkPhone 'active'` deactivates the worker's other numbers; `'pending'`** sets the worker to `pending_merge`. [A]
- **Seed (§15):** 10 workers. Ramesh Kumar at 84 counted days (39 self-declared, 28 co-worker, 17 contractor-confirmed) over weeks −16…−2. Suresh and Ali have current-week Bailey Road chunai entries. Irfan has 96 days and a declaration. The family phone `+917654321098` has Lalan, Deepak and Pooja plus a blocked 4th sign-up (F1). Manoj and Rajesh share a voiceprint (F2), so Danapur isn't established. Deepak named a worker's phone for Ansari (F8). [A]
- **`listWorkerSummaries` orders oldest first** (Ramesh first). `near90` = 60–89 days. `findWorkerByPhone` on a shared phone returns the earliest-linked active worker. [A]

## Trust and fraud

- **Established site (F4):** a greedy set of ≥ 3 mutually independent workers with entries at the site, plus entries in ≥ 2 distinct weeks. When `established` flips, every week of that site is re-levelled. [A]
- **Closed cluster (F5):** the worker plus everyone who ever shared a site-week with him, where ≥ 3 members share only with each other, all have the same non-null referral source, and all joined within 7 days. [A]
- **Voice independence** compares stored voiceprints directly (cosine ≥ 0.75), so it works while the sidecar is off. [A]
- **Deleted workers** no longer confirm anyone; their own entries stay, anonymised. [A]
- **contractor_confirmed** needs a "yes" from the **entry's own contractor**, whose phone is trusted (named by ≥ 3 mutually independent workers and not any worker's phone). [A]
- **Flags are de-duplicated** (an identical open flag isn't raised twice), except blocked sign-ups, which are logged on every attempt. [A]
- **F12:** `logAccess` raises `code_abuse` when one code is opened from > 5 IPs. [A]
- **F14:** once a contractor has disputed > 50% of all names read to him (minimum 3 names), he is marked unreliable and a `contractor_unreliable` flag is raised. From then on, including the batch that tipped it, his disputes raise no flags. [B]
- **Disputes keep the entry** (E37): one `contractor_disputed` warn flag per disputed worker, with the entry id. [B]

## Declarations, CSC and verify

- **Generation requires eligibility in that state** (age 18–60, ≥ 90 counted days per the state rule); otherwise the route returns 409. [A]
- **Same content while a code is still valid → the same code** (E34). F10: refused if a possible duplicate already has a declaration. [A]
- **`/declaration/[code]`** is a server-rendered A4 sheet with print CSS. The QR is an inline SVG pointing to `PUBLIC_BASE_URL/verify/<code>`, else the request origin. It renders the frozen snapshot only, never live entries. Contractor-certificate mode uses the same data with the contractor's name and phone pre-filled and his signature line. [C]
- **`/verify/[code]`:** initials, last 4 digits, district/state, snapshot weeks and levels, flag count, completed-call dates and the full sha256. An **expired** code still shows the issued record under a red "expired" banner, because inspectors scan old printouts. An unknown code shows a friendly page. [C]
- **`/api/csc/lookup`:** every try counts toward the limit, success or not. A bad format, unknown code or expired code all return 404 "code galat ya purana hai". [C]
- **Access logging:** the pages log `view`/`verify` on render; the API logs `csc_lookup` and `print`. A logging failure never breaks the page. [C]

## Voice: dialog (`src/voice/dialog.ts`)

- **Prompt keys with variants:** `prompt('week_days.short')` returns `key: 'week_days'`, so a step is always identifiable. **The last prompt of every live turn is the question.** `SessionState.step` is the logical step (also `TurnLog.q`). [B]
- **`off_topic` is split into two bubbles** (the fixed line, then the repeated question), keeping "last prompt = question". The audio is identical to the §6 template. [B]
- **Code read-out (§4.8):** the dialog emits `generateDeclaration` then `goodbye`; the engine inserts `code_read` from the issued code before `goodbye`, or `declaration_failed` if the effect failed. [B]
- **Weekly flow:** `week_more_sites` is asked only when total days > 1. Per-site days that don't sum to the total give `sites_mismatch`; a second mismatch restarts from the total. [B]
- **Read-back "na" (E24):** at most 2 correction loops, each re-asking only the named field (also "kaam" for work type). A third "na" ends the call `dropped` with nothing saved. [B]
- **Retries:** day questions re-ask twice (`repeat_simpler` / `exact_number` / `too_many_days`), then `button_fallback` (browser) or `keypad_fallback` (phone). Yes/no re-asks once, then the button/keypad hint. [B]
- **Silence (E25):** a second consecutive silence ends the call `dropped` and schedules a retry (+24 h) for weekly calls. [B]
- **Someone else answers (§4.4):** the draft is wiped and their answers are never logged. "haan" hands over and restarts the week; otherwise a better time is asked once and a retry is scheduled. [B]
- **Stop / delete by voice (E31):** confirmed twice. Weekly calls emit `deleteWorker`; onboarding emits `doNotCall` because nothing is stored yet. At the consent question these phrases count as "na". [B]
- **Onboarding:** each answer is echoed back, then one summary read-back before `createWorker`. Ages under 10 or over 110 are treated as mishearing and re-asked. Under 18 → `under_18`; over 60 → `over_60`; either way the call ends, the draft is wiped and there are no effects. Onboarding turns are held in the session and written to the transcript only after `createWorker` succeeds; otherwise one PII-free turn is logged. [B]
- **Known limit:** an onboarding call abandoned mid-way (browser closed) keeps its partial draft in `calls.session_json` until stale sessions are purged; the `calls` row keeps the caller's phone even after a "na". [B]
- **Merge on a new number (§4.5):** after consent, onboarding asks `ask_prior`. "haan" asks name → father → village (no age), then the last site/contractor. Candidates use the F10 `similar()` rule (Levenshtein ≥ 0.8); the last-site answer must match (Jaro-Winkler ≥ 0.85). Nothing about any candidate is spoken before a match. No match → onboarding continues at the age question, keeping the answers. [B]
- **Contractor batch call (§4.7):** full names, 10 per batch, never days. "haan" confirms all; a spoken name disputes that worker and confirms the rest; "sab galat" disputes all; "pata nahi", refusal or 2 silences change nothing. Anger or abuse → apology + `doNotCall`, and that contractor can't be called again. [B]
- **Worker consent for contractor calls** is asked once, after the save and progress, only when his contractor has a trusted phone. Seeded Ramesh has already consented. [B]
- **E34 code request:** "code" / "mera code" in a weekly call reads the latest valid code, regenerates an expired one, or says there is none. [B]
- **Hang-up:** `POST /api/call/:id/hangup` marks the call `dropped` with no effects (E3) and wipes an onboarding draft. [B]

## Voice: speech-to-text, extraction and parsers

- **STT and extractor read keys from `process.env` at call time** (not `config.keys`), so tests can stub them. Keys are never logged. [B]
- **`/api/stt`** accepts any WAV and converts it to 16 kHz mono 16-bit (decode → resample → encode). Audio over 20 s → 413 `audio_too_long` (E42); non-WAV → 400 `bad_audio`. [B]
- **Gemini extractor:** REST `generateContent` with the key in the `x-goog-api-key` header (never in the URL), JSON response, temperature 0, zod-validated per field, 4 s timeout → rules. If the rules see a range or vague count, the result stays ambiguous even when the LLM gives a number ("never guess"). [B]
- **Sarvam STT** (`saarika:v2.5`, multipart, `hi-IN`) is implemented but untested against the real API. [B]
- **Parsers:** "saath" means 7 only directly before "din" in a day count (it is also "with" and 60). Spellings that clash with common words (`tera`, `bara`, `asi`, `sao`, `no`) are removed. Fractions (dedh, dhai, aadha) and "lagbhag/karib/shayad" are ambiguous. "road" is not "rod". Unmatched work types are `other` with confidence 0.5. [B]

## UI (`src/app`, `src/components`)

- **Labels are Hindi first, then "/ English".** Font stack: Noto Sans Devanagari, Nirmala UI, Mangal, system-ui. [C]
- **Quick replies:** `TurnResponse.choices` are rendered; when absent, buttons are derived from `expects`. Buttons send `{ text: value, stt: 'typed' }`. [C]
- **Mic:** tap to latch (auto-stop after 1.2 s of RMS silence, 20 s cap) or hold to talk. Mode picked after mount: server STT (Wispr/Sarvam key + mic) → Chrome `webkitSpeechRecognition` hi-IN → typed only. If `/api/stt` returns `provider:'none'`, the next press uses browser speech. Mic denied or no recogniser → a "please type" banner (E39/E40). [C]
- **TTS:** `speechSynthesis` reads `deva ?? text` with a hi-IN voice (female names first); every user action cancels playback (E26). [C]
- **The STT badge on each user bubble** says which path produced the text (Wispr / Sarvam / Browser / Typed / Keypad / Twilio). [C]
- **The declaration code** is shown large plus a simulated SMS toast in the phone frame (§4.8; real SMS needs DLT registration). [C]
- **Phone numbers are masked everywhere except `/worker/[id]`** (E45). Dates are formatted by hand in IST so server and client match. [C]
- **`/demo`** renders controls only when `DEMO_MODE` is on, labelled "Demo controls — time travel". [C]

## Telephony (`src/telephony`, `src/app/api/twilio`)

- **Answer capture:** `<Record>` when a Wispr or Sarvam key is set; otherwise `<Gather input="speech" language="hi-IN">` with the engine's hints. Keypad `<Gather input="dtmf speech">` after a `keypad_fallback` prompt or 2 retries (days 0–7, haan = 1, na = 2). [D]
- **Recording → STT:** download `RecordingUrl.wav` (only from `https://*.twilio.com`), decode PCM or mu-law 8 kHz, resample to 16 kHz, then the STT chain with hints. If STT returns nothing: one re-ask with Twilio `<Gather input="speech">` (the §12.4 chain Wispr → Sarvam → Twilio). [D]
- **Signatures are always enforced**, against `PUBLIC_BASE_URL + path + query` (behind cloudflared the request arrives as localhost). Webhook errors never 500: Twilio gets an apology `<Say>` and `<Hangup/>`. [D]
- **Voice:** `<Say language="hi-IN">` with `TWILIO_VOICE`, default `Polly.Aditi` (female hi-IN, §6/E20). [D]
- **Scheduler (§4.3):** 2 attempts per week (next-day retry); 3 empty weekly cycles → monthly; 3 missed monthly cycles → stopped; any missed call → weekly. A call dropped before "haan" counts as empty and is retried. A missed-call callback is not retried; the worker can give another. [D]
- **Which week a call logs:** scheduled calls log the current week; a next-day retry logs the original week while empty; a missed-call callback logs the previous week if empty, else the current week. [D]
- **Contractor calls:** one per contractor per week, for the site with the most consenting workers, placed Tuesday 11:00 IST for the previous week (after all Sunday calls and Monday retries). No answer → nothing changes and no retry. [D]
- **Ticker:** `src/instrumentation.ts` starts a 20 s in-process tick at boot when Twilio keys are set (`TWILIO_TICK_MS`, 0 disables); any Twilio webhook also starts it, and `POST /api/twilio/tick` (cron or curl) can drive it externally. [D, orchestrator]
- **`call_schedule` encodes targets in the row id** (e.g. `ctr:<contractorId>:<weekStart>:<siteId>`) because the table has no phone/target columns. [D]

## Voice match sidecar (`voicematch/`)

- **Model: Resemblyzer 0.1.4 (GE2E, 256-d).** Its weights ship inside the wheel, so nothing is downloaded at runtime. SpeechBrain ECAPA was not chosen because it fetches weights from Hugging Face. [D]
- **Build:** CPU-only `torch==2.4.1`, `resemblyzer --no-deps` with `webrtcvad-wheels`, scipy 1.13. **The image has not been built in this environment** (`app.py` compiles; versions were checked on PyPI). [D]
- **The sidecar only embeds;** matching is local cosine against stored voiceprints with `VOICEMATCH_THRESHOLD` (default 0.75, not yet calibrated on recorded samples). Health is checked within 800 ms and cached. Every failure gives `unknown`. [D]
- **Compose:** `profiles: ["voice"]`, so a plain `docker compose up` never builds it. [D]

## Docker and configuration

- **`docker-compose.yml` uses `${VAR:-}` defaults**, so a missing `.env` never fails. `DEMO_MODE` defaults to on; `VOICEMATCH_URL` defaults to `http://voicematch:8000` (without the `voice` profile the health check fails in ≤ 800 ms and the panel shows "Service off"). [A]
- **The Docker runner runs as root**, so a `./data` bind mount owned by any host uid stays writable. [A]
- **`.dockerignore` excludes `tests/` and `scripts/`**, because `next build` type-checks everything in tsconfig's `include`, and an in-progress test must never break the judges' `docker compose up`. Type errors in `src/` still fail the build. [A]
- **Config never throws.** Twilio counts as configured only when SID, token and from-number are all set (the same rule in `config.keys` and the Twilio routes). [A][D]
- **`.env.example` leaves secrets blank and comments out settings that have defaults**, so `cp .env.example .env` changes nothing until a value is filled in. An empty `PORT=` or `DATA_DIR=` could otherwise confuse `next dev`. [E]
- **Open:** the compose `app` service does not yet pass `TWILIO_VOICE`, `TWILIO_TICK_MS`, `VOICEMATCH_THRESHOLD`, `GEMINI_MODEL` or `SARVAM_STT_MODEL`, so inside Docker those use their defaults even if set in `.env`. [D][E]

## Testing

- **Each module owner wrote unit tests** (`tests/unit/**`: parsers, week math, counting, trust, fraud, effects, repo, dialog, audio, Twilio, scheduler). [A][B][D]
- **One scripted answer table** (`tests/integration/answers.ts`) drives the vitest integration tests and the Playwright smoke test. `scripts/e2e-typed-call.mjs` keeps a plain-JS copy because it must run with no build step. Answers key off the LAST prompt of each turn, then off `expects`. [E]
- **No hard-coded 90:** the e2e script and the smoke test derive the expected count from `/api/workers` before and after the call. If the week was already logged, the count moves by `6 − previous days`; the e2e script then logs the same week again and asserts the count doesn't move (no double counting). The integration test uses `repo.getProgress(id, { excludeWeek }) + 6` and also asserts 84 → 90 on the fresh seed. [E]
- **Keyless integration tests stub `fetch` to throw** and assert it was never called: a typed call with no keys must not touch the network (E41). [E]
- **The `/api/stt` test** builds a `NextRequest` and re-imports the route after `vi.resetModules()` for each env setup. It pins §12.1: the exact Wispr URL, `Authorization: Bearer`, `language: ["hi"]`, WAV audio, hints in `context.dictionary_context`, the key never echoed. The no-key latency bound is 250 ms (contract target 50 ms; headroom for a cold worker). [E]
- **Playwright:** chromium only, one worker, the weekly-call file in serial mode (call → declaration → `/csc` → `/verify` share the issued code). The suite resets the demo clock first. With `E2E_START_SERVER=1`, Playwright starts its own dev server on port 3105 with `.next-e` and a throwaway database in the OS temp folder, never `./data`. [E]

## Documentation

- **The README claims only what exists in the repo.** Anything unverified (live Wispr quality, live Twilio calls, the voicematch image) is labelled as such. [E]
