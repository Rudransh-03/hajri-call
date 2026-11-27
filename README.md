# Hajri Call (हाज़िरी कॉल)

> **"Bolo, aur aapka kaam darj ho jaaye."** ("Speak, and your work gets recorded.")

**Hajri Call is a voice-first work diary for India's construction workers.** A worker who can't read and owns only a basic phone gets a short Hindi call every week. He says how many days he worked, at which site and for which contractor. The system reads it back and saves it **only after he says "haan"**. When he reaches **90 days of construction work in the last 12 months**, Hajri Call produces his **self-declaration of 90 days of work**: the document state construction welfare boards require for a labour card (BOCW registration), and the #1 reason workers are excluded today.

- **Hackathon:** Scaler × Wispr Flow "India Runs on Voice", Round 2 (27–30 Nov 2026).
- **Theme:** Livelihoods and small business (also public infrastructure and civic services).
- **Voice is the product:** speech in (Hindi), a legal document out. **Wispr Flow's API is the primary speech-to-text engine** (see [Wispr Flow integration](#wispr-flow-integration)).
- **Runs with no keys:** `docker compose up` starts the full app with typed input, browser speech, a rule-based Hindi parser and seeded demo data. No `.env` file is needed.

---

## Contents

1. [Status: what works today](#status-what-works-today)
2. [The problem](#the-problem)
3. [The solution](#the-solution)
4. [Quick start (one command)](#quick-start-one-command)
5. [What works with no keys](#what-works-with-no-keys)
6. [Adding keys](#adding-keys)
7. [Wispr Flow integration](#wispr-flow-integration)
8. [Real phone calls (Twilio + cloudflared)](#real-phone-calls-twilio--cloudflared)
9. [Trust and fraud](#trust-and-fraud)
10. [Privacy (DPDP)](#privacy-dpdp)
11. [Prototype limits](#prototype-limits)
12. [Architecture](#architecture)
13. [Tests](#tests)
14. [Built by voice with Wispr Flow](#built-by-voice-with-wispr-flow)
15. [Sources](#sources)

---

## Status: what works today

This README describes only what is in the repository. Anything not built yet is marked **planned (28–29 Nov)**.

| Area | Status |
|---|---|
| Interfaces between modules (`src/contracts/`) | Done (27 Nov) |
| SQLite schema, migrations, state rules with sources (BR, OD, DL, PB, UP, HR) | Done (27 Nov) |
| Config + provider status (every key optional, never throws) | Done (27 Nov) |
| Patna demo seed (Ramesh Kumar at 84 days + 9 other workers) | In progress (27 Nov) |
| Weekly call in **typed mode** through the shared call engine | In progress (27 Nov), target end of day |
| `/` landing page with provider status panel, `/call` phone simulator | In progress (27 Nov) |
| Docker image + `docker-compose.yml` that boot with no keys | In progress (27 Nov) |
| `/api/stt` with the Wispr → Sarvam → none fallback chain | In progress (27 Nov) |
| Tests: integration (`/api/stt`, full weekly call), Playwright smoke, HTTP e2e script | Written (27 Nov) |
| Browser microphone path (WAV → Wispr), onboarding flow, 90-day declaration print page, `/csc`, `/verify` QR, dashboard, trust + fraud rules | planned (28 Nov) |
| Twilio phone path, merge on new number, contractor batch call, voice-match sidecar | planned (29 Nov) |

---

## The problem

| Fact | Source |
|---|---|
| Construction workers aged 18–60 with **90+ days of construction work in the last 12 months** can register with their state welfare board (BOCW Act, Sec. 12). Registration lapses without 90 days each year, so the proof is needed again at every renewal. | Indus Action, *Innovations for Construction Worker Validation Protocols* (2024/25) |
| The 90-day certificate is **"a leading cause of exclusion"**. Employers, contractors, unions or officials must attest it, and workers often can't get that. Hardest hit: labour-chowk, short-term and multi-employer workers. Employers refuse because of short engagements, poor recall or fear of compliance issues. | Indus Action report |
| Over **5.65 crore** workers registered and **₹1.12 lakh crore** cess collected as of July 2024, with about **₹66,000 crore unspent**. | Indus Action report |
| Delhi + UP + Haryana: more than **1 crore** construction workers, but only about **24 lakh** hold an active BOCW certificate (MoLE estimate). | India Development Review (IDR) |
| A Bengaluru worker spent nearly **5 years** trying to get a labour card, rejected repeatedly over documentation. | Citizen Matters |
| Most workers without NGO help go to costly cyber cafés, and rejections mean lost money. | schemesandentitlements.org, *Making entitlements work* |
| **Bihar** accepts a "certificate of having worked for 90 days **or self-declaration letter** (with nature of work)". A missing 90-day certificate holds up applications. | bocw.bihar.gov.in; GramSuvidha |
| The CAG accepts self-certification, but it **"should contain full details of the sites, employer and number of days of work"**. | CAG audit report 2024, Ch. 2 |
| The Ministry of Labour and Employment has consistently advocated self-certification (2018 model scheme; 2020 Mission Mode Project). | Indus Action report |
| Fraud on the system side: Delhi ACB probe into **₹900 crore** of "bogus, fake and ghost registrations"; Punjab: **217 workers registered on a single phone number**; Karnataka: **1.5 lakh bogus labour cards**. | ThePrint/ANI (Nov 2022); The Tribune; Deccan Herald |
| Experts recommend **peer references** (registered co-workers or site staff attest) and a **hybrid digital employment diary** with employer confirmation by phone. Geo-tagged video is rated high-burden because workers lack smartphones. | Indus Action report |

**The insight:** experts already know the fix, a work diary confirmed by peers and the employer. Their version needs a smartphone, and these workers don't have one. **Hajri Call delivers that fix over a normal phone call.**

---

## The solution

Example: **Ramesh Kumar**, a mason in Patna with a basic phone. Co-workers Suresh and Ali; contractor Sharma ji; site "Bailey Road wali site".

1. **Join with a missed call (free).** The system calls back, asks for consent (DPDP) and then name, father's name, age, village and state, one question at a time, reading each answer back. Under-18s are stopped and nothing is stored. *(Onboarding: planned 28 Nov; the prototype's "missed call" is a button.)*
2. **A 60–90 second Hindi call every week.**
   > "Ramesh ji, namaste. Is hafte aapne kitne din kaam kiya?" → **"chhe"** (6)
   > "Kaunsi site par kaam kiya?" → **"Bailey Road"** … "Kya yeh building ya sadak banane ka kaam tha?" → **"haan"** … "Site par kya kaam chala?" → **"chunai"**
   > **Read-back:** "Is hafte: chhe din, Bailey Road site, Sharma thekedar, chunai ka kaam. Sahi hai? Haan ya na." → **"haan"**
   Saved **only after "haan"**. If the call drops first, nothing is saved.
3. **Trust builds automatically.** When 2+ independent co-workers log the same site and week with the same work type, his week becomes *co-worker confirmed*. A trusted contractor phone can confirm it too. *(planned 28–29 Nov)*
4. **At 90 days:** "Badhai ho! Aapke 90 din poore ho gaye." He hears a summary, says "haan", and gets a **6-character code** (e.g. `HJ7K2P`) read aloud twice. In the seeded demo, Ramesh starts at **84 days**, logs 6 more, and reaches 90 during the call.
5. **At a CSC / cyber café:** the operator enters the code, prints the Hindi + English declaration with a QR code, Ramesh adds his thumb impression, and it is uploaded with the board's own application. *(print page, `/csc`: planned 28 Nov)*
6. **Inspector check:** the QR opens `/verify/<code>`, a masked summary of the real call record. *(planned 28 Nov)*

Rules that are implemented exactly (spec §5): a week is Monday–Sunday IST; only the **current and previous week** can be logged; 0–7 days per week; multi-site days must add up to the week total; **counted days** = construction entries saved in the **last 365 days**; eligibility = age 18–60 **and** ≥ 90 counted days. The system never decides eligibility; the board officer does.

---

## Quick start (one command)

Requirements: Docker with Compose v2. **No `.env` file and no API keys are needed.**

```bash
git clone <this repo> hajri-call
cd hajri-call
docker compose up
```

Open **http://localhost:3000**. The first build takes a few minutes; after that the app starts in seconds. The SQLite database is created in `./data` and seeded with Patna demo data on first boot.

**Try the main flow (typed mode, no keys):**

1. On `/`, check the **provider status panel**: every provider without a key says "Key not set — using fallback".
2. Open **`/call`**, pick **Ramesh Kumar** (84 days), and press **"Call as existing worker"**.
3. Type the answers into the text box: `6` → `Bailey Road` → `haan` (same site) → `nahi` (no other site) → `haan` (construction) → `chunai` → `haan` (read-back) → `haan` (90-day summary).
4. The counter moves **84 → 90** and a **declaration code** appears.

Or check the same flow from a terminal while the app runs: `npm run e2e:typed`.

**Without Docker** (Node ≥ 20.11): `npm ci && npm run dev`, then open http://localhost:3000.

---

## What works with no keys

| Capability | With no keys |
|---|---|
| Main screen, provider panel, `/call` simulator | Works. Each provider shows a grey "Key not set — using fallback" or "Service off". Nothing crashes. |
| Speaking to the simulator | **Typed input** always works (every browser). Chrome's built-in `SpeechRecognition` (`hi-IN`) is the browser speech path *(planned 28 Nov)*. |
| Understanding answers | **Rule-based Hindi/Hinglish parser**: digits, Devanagari digits, Hindi number words and variants, ranges → "exact number?", haan/na variants, work-type synonyms. |
| Speaking prompts | Text bubbles in romanised Hindi; browser `speechSynthesis` when a `hi-IN` voice exists *(planned 28 Nov)*. |
| Data | **Seeded Patna demo data** in local SQLite: sites Bailey Road (Sharma), Danapur (Yadav), Kankarbagh (Ansari); Ramesh Kumar at 84 days. Works offline. |

**Fallback chains (spec §12.4), tried in order within the same turn; the provider used is logged per turn:**

| Function | 1st | 2nd | 3rd | Always available |
|---|---|---|---|---|
| Speech-to-text | **Wispr Flow API** | Sarvam (`saarika`/`saaras`, Hindi) | Browser `SpeechRecognition` / Twilio `<Gather>` | Typed input (browser) / keypad DTMF (phone) |
| Answer extraction | Gemini or Sarvam LLM (4 s timeout, zod-validated JSON) | | | Rule-based Hindi parser |
| Text-to-speech | Sarvam Bulbul | Browser `speechSynthesis` (`hi-IN`) / Twilio `<Say>` | | On-screen text bubbles |
| Voice match | Optional sidecar | | | `unknown` (rules that need it are skipped) |
| Telephony | Twilio | | | Browser phone simulator (`/call`) |

---

## Adding keys

Every key is optional. Add only what you have:

```bash
cp .env.example .env      # then fill in values
docker compose up         # or: npm run dev
```

1. **`WISPR_API_KEY` first.** It turns on the primary Hindi speech-to-text engine. Check it with `npm run wispr:check` *(script planned 27–28 Nov)*.
2. `SARVAM_API_KEY`: STT fallback, Bulbul TTS, and an LLM extractor option.
3. `GEMINI_API_KEY` (+ optional `GEMINI_MODEL`): LLM extractor. The rule parser runs without it.
4. `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `TWILIO_VOICE`, `PUBLIC_BASE_URL`: real phone calls (see below).

The provider panel on `/` (and `GET /api/health`) shows each provider turn green ("Active") once its key is set. [`.env.example`](.env.example) documents every variable in one line each. Keys are read only on the server and are never sent to the browser.

---

## Wispr Flow integration

Wispr Flow's REST API is Hajri Call's **primary speech-to-text engine** (spec §12; [API docs](https://api-docs.wisprflow.ai/rest_api_transcribe.md)).

- **Endpoint:** `POST https://platform-api.wisprflow.ai/api/v1/dash/api` with `Authorization: Bearer <WISPR_API_KEY>`.
- **Audio:** base64 of a **16 kHz mono 16-bit PCM WAV**. The browser records, downsamples and encodes the WAV itself; phone recordings (8 kHz) are resampled to 16 kHz. Each turn is capped at 20 s (Wispr's limit is 6 min / 25 MB).
- **Language:** `language: ["hi"]`, because the callers speak Hindi (including Bhojpuri/Maithili-flavoured Hindi).
- **Hints:** `context.dictionary_context` carries this worker's known **site and contractor names** plus the work-type vocabulary (e.g. "Bailey Road", "Sharma", "chunai", "thekedar"), so local proper nouns come back spelled consistently. The call engine returns these hints with every turn (`TurnResponse.hints`).
- **The key never reaches the browser.** The browser posts audio to our own `POST /api/stt`; the server calls Wispr.
- **Fallback in the same turn:** on HTTP 400/401/413/500 or an 8 s timeout, `/api/stt` falls back to Sarvam, then returns `{ provider: "none" }` so the UI switches to browser speech or typed input. Every attempt is returned and logged (`attempts[]`).
- **Check your key:** `npm run wispr:check` sends one Hindi sample to Wispr and prints the transcript and latency *(script planned 27–28 Nov)*.
- These behaviours are pinned by `tests/integration/stt.test.ts`.

---

## Real phone calls (Twilio + cloudflared)

*Status: **planned (29 Nov)**. The browser simulator at `/call` runs the same call engine and needs nothing.*

Design (spec §12.3): each answer is **recorded, then transcribed**. Twilio `<Say>` speaks the Hindi prompt, `<Record>` captures the answer, our webhook downloads the 8 kHz recording, resamples it to 16 kHz and sends it to Wispr. Without a Wispr key the phone path uses Twilio's built-in `<Gather input="speech" language="hi-IN">`, with a keypad fallback (`1` = haan, `2` = na, digits for days).

Steps:

1. Create a Twilio trial account, **verify your own phone number**, and get a Twilio number.
2. Set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, and a Hindi `TWILIO_VOICE` from your console's `hi-IN` voice list.
3. Expose the app: `cloudflared tunnel --url http://localhost:3000` (or ngrok). Put the printed `https://….trycloudflare.com` URL in `PUBLIC_BASE_URL`.
4. Restart the app. Twilio webhooks (`/api/twilio/*`) validate Twilio's signature when the auth token is set, and return a JSON "Twilio key not set" (HTTP 503) when it isn't.

**Twilio trial limits:** calls go **only to verified numbers**; a **trial message plays first**; calls to India go out from a **non-Indian (+1) caller ID**. That is fine for a demo to the builder's own phone. A real launch would use an Indian provider such as Exotel or Plivo, with KYC.

---

## Trust and fraud

Every entry carries a trust level, and the declaration shows how many days sit at each level. **Voice match is never a block on its own**; it only raises flags. *(Trust and fraud rules: **planned (28 Nov)**; the database tables for flags and levels exist today.)*

| Trust level | Meaning |
|---|---|
| `contractor_confirmed` | A trusted contractor phone (named by 3+ unrelated workers, not a worker's own number) said "haan" for that worker-week. |
| `coworker_confirmed` | 2+ **independent** co-workers logged the same site, an overlapping week and the same work type, at an established site. |
| `self_declared` | Everything else: legally the same as today's self-declaration. |

| # | Fraud pattern (seen in India) | How Hajri Call catches it |
|---|---|---|
| F1 | Middleman registers many people on one phone (Punjab: 217 on one number) | Max 3 active workers per phone; the 4th is blocked and flagged |
| F2 | One person answers for many "workers" | Same voiceprint on 2+ workers → `voice_reuse`; their mutual confirmations stop counting |
| F3 | "Register today, claim 90 days" | Only the current and previous week can be logged: 90 days takes at least 13 real weeks |
| F4 | Fake site invented by a group | A site needs 3+ independent workers across 2+ weeks before it can confirm anyone |
| F5 | Ring of friends confirming each other | Closed clusters (confirm only each other, joined together from one referral source) are ignored |
| F6 | Inflated days | 7 days a week for 3+ weeks, or > 26 days in 4 weeks → `high_days_pattern` |
| F8 | Fake contractor number | Used only when named by 3+ unrelated workers and not a worker phone |
| F9 | Non-construction work | Logged, not counted; the worker is told |
| F10 | Same person on two numbers | Fuzzy name + father + village (+ voice) → `possible_duplicate`; only one record can generate a declaration |
| F12 | CSC operator misuse | Codes are single-worker, read-only, expire in 30 days; every view is logged; > 5 IPs → `code_abuse` |
| F15 | Coached real people lying steadily for months | **Not fully detectable remotely.** Stated openly; the QR record helps inspectors target checks |

---

## Privacy (DPDP)

- **Consent first**, spoken on the first call; "na" stores nothing except a do-not-call mark.
- **No Aadhaar is stored.** The mobile number is the link (board portals send an Aadhaar OTP to it).
- **Minors are never stored**: under-18 answers end the call and delete everything collected.
- **Masking:** phone numbers are masked (`+91 98xxxxx321`) everywhere except the worker's own detail page; `/verify` shows initials and the last 4 digits only, no audio.
- **Retention:** raw audio is deleted after 12 months; only a voice embedding is kept in the main DB.
- **Deletion on request:** "mera data hatao" on a call (confirmed twice) or "Delete worker" on the dashboard removes personal data and keeps anonymised counts.

*(The consent, age gate, masking and deletion flows are planned (28 Nov); the data model already separates them.)*

---

## Prototype limits

Stated honestly (spec §21):

1. **Three or more real people lying together for months can't be fully detected remotely.** Trust levels and the QR record make inspectors' checks targeted.
2. **State rules differ.** The prototype supports self-declaration states (Bihar first; Odisha also counts days worked in other states) and a contractor-certificate mode for states that need employer attestation (Delhi, Punjab, UP, Haryana as a conservative default). UP requires migrants to register offline.
3. **Funding is a plan** (CSR, foundations), not a signed deal. Workers are never charged.
4. **Simulated in the prototype:** the missed-call number (a button in `/call`), SMS delivery of the code (an on-screen phone mock; real SMS to Indian numbers needs DLT registration), and **time travel** on `/demo` to show the 90-day flow without waiting 13 weeks (clearly labelled "Demo controls — time travel"). Twilio trial limits apply (verified numbers, +1 caller ID).
5. **Voice matching over phone audio is imperfect** and is only a flag, never a block. The sidecar is optional.
6. **Wispr API quality for rural Hindi accents must be validated with real samples.** If it underperforms, the chain switches to Sarvam automatically.
7. SQLite is used for a single-node prototype; a production deployment would swap in Postgres.

---

## Architecture

**Stack:** Next.js 15 (App Router, TypeScript strict), Tailwind, better-sqlite3, zod, vitest, Playwright, `qrcode`. No cloud database, so it runs with no keys and offline.

```
 Browser /call simulator                         Phone (Twilio, planned 29 Nov)
 typed text | browser speech | mic → 16 kHz WAV   <Say> + <Record> / <Gather>
        │                    │                              │
        │            POST /api/stt ──► STT chain: Wispr → Sarvam → none
        │                    │                              │
        ▼                    ▼                              ▼
  POST /api/call/start · POST /api/turn          /api/twilio/* (TwiML webhooks)
        └──────────────────────┬───────────────────────────┘
                               ▼
          Call engine  src/voice/engine.ts  (one engine for browser and phone)
            ├─ extractor: Gemini/Sarvam LLM (4 s, zod) → rule parser
            ├─ dialog.step(): PURE state machine → prompts + effects
            │    (session state stored server-side, so read-back can't be skipped)
            └─ applyEffects(): saveEntry · createWorker · flag · scheduleCall · generateDeclaration
                               ▼
          SQLite (better-sqlite3, ./data/hajri.db) via src/db/repo.ts
            trust.recompute · fraud.evaluate · 365-day counting · declarations + QR
                               ▼
   Pages: /  ·  /call  ·  /dashboard  ·  /worker/[id]  ·  /declaration/[code]  ·  /csc  ·  /verify/[code]  ·  /demo
```

```
hajri-call/
├── docker-compose.yml       # app service (+ optional voicematch under the "voice" profile)
├── Dockerfile               # node:22-slim, multi-stage, Next.js standalone
├── .env.example             # every key optional, one line each
├── data/                    # SQLite file (Docker volume), created on boot
├── src/
│   ├── contracts/           # agreed interfaces between modules (types only)
│   ├── app/                 # Next.js pages + API routes
│   ├── db/                  # schema, migrations, seed, repo
│   ├── domain/              # week rules, counting, trust levels, fraud rules, effects
│   ├── voice/               # prompts.hi.ts, dialog, engine, parsers, stt/, extract/, tts/
│   ├── audio/               # WAV encode/decode, resample, mu-law
│   ├── telephony/           # Twilio TwiML, scheduler
│   └── lib/                 # config (keys present?), clock, ids, hash, phone, logger
├── voicematch/              # optional Python sidecar (FastAPI), planned
├── scripts/                 # e2e-typed-call.mjs, wispr-check.ts
└── tests/                   # unit/, integration/, smoke/ (Playwright)
```

**HTTP API** (all routes return JSON errors and never fail because a key is missing):

| Route | Purpose |
|---|---|
| `GET /api/health` | DB status, version, demo mode, clock, provider status (Docker healthcheck) |
| `GET /api/workers?filter=all\|eligible\|near90\|flagged` | Worker summaries with masked phone and progress |
| `POST /api/call/start` | Start a weekly or onboarding call → first prompts |
| `POST /api/turn` | Send one answer (`text`, `dtmf` or `silence`) → next prompts, applied effects, progress |
| `POST /api/stt` | Base64 WAV → `{ text, provider, ms, attempts }` via Wispr → Sarvam → none |
| `POST /api/workers/:id/declaration`, `DELETE /api/workers/:id` | Declaration code; deletion (planned 28 Nov) |
| `POST /api/demo/*` | Time travel and fraud scenarios, only when `DEMO_MODE` is on (planned 28 Nov) |
| `POST /api/twilio/*` | TwiML webhooks (planned 29 Nov) |

**How it was built:** five parallel agents, each owning one area, coding against shared interfaces in `src/contracts/`:

| Agent | Owns | Implements |
|---|---|---|
| A: Core & data | `src/db/`, `src/domain/`, `src/lib/`, `/api/health`, `/api/demo`, Docker | Repo, week and counting rules, trust and fraud engine, effects, config, seed |
| B: Voice pipeline | `src/voice/`, `src/audio/`, `/api/stt`, `/api/turn`, `/api/call` | Prompts, dialog state machine, call engine, parsers, STT chain, extractor, WAV/resample |
| C: UI | `src/app/` pages, `src/components/` | Landing + provider panel, `/call`, dashboard, worker page, declaration, csc, verify, demo |
| D: Telephony & voice match | `src/telephony/`, `/api/twilio`, `voicematch/` | TwiML routes, scheduler, contractor batch call, Python sidecar |
| E: Quality & docs | `tests/integration/`, `tests/smoke/`, `scripts/e2e-*.mjs`, README, `.env.example`, DECISIONS | Tests, docs, clean-clone checks |

Design decisions and deviations from the spec are recorded in [`DECISIONS.md`](DECISIONS.md).

---

## Tests

```bash
npm test               # vitest: unit + integration tests, each file on a fresh in-memory SQLite DB
npm run typecheck      # tsc --noEmit (TypeScript strict)

npx playwright install chromium    # once
npm run smoke          # Playwright smoke tests against a running app (BASE_URL, default http://localhost:3000)
E2E_START_SERVER=1 npm run smoke   # …or let Playwright start its own dev server on port 3105

npm run e2e:typed      # plain-Node HTTP check of a full typed weekly call (BASE_URL, default http://localhost:3000)
```

| Suite | What it proves |
|---|---|
| `tests/integration/stt.test.ts` | `/api/stt` with no keys returns `{ provider: "none" }` fast and makes no network call; with a mocked Wispr it returns Wispr's text and sends the exact §12.1 request (endpoint, Bearer key, `["hi"]`, WAV, dictionary hints); a Wispr 500 falls back to Sarvam or `none`, never a 500; the key never appears in the response. |
| `tests/integration/weekly-call.test.ts` | A full typed weekly call through the call engine: nothing is saved before "haan"; after it, exactly 6 days are saved at Bailey Road; Ramesh goes **84 → 90**; a 6-character declaration code is issued; the transcript is stored on the call; logging the same week again replaces it instead of double counting; no network is used without keys. |
| `tests/smoke/landing.spec.ts` | `/` renders with no keys, the provider panel shows every provider with its status message, and the browser logs no uncaught errors. |
| `tests/smoke/weekly-call.spec.ts` | The same weekly call clicked through `/call` in typed mode: each answer shows a "Typed" badge, the call ends, the page shows ≥ 90 days and the declaration code. |
| `scripts/e2e-typed-call.mjs` | The same call over HTTP against a running app (e.g. inside Docker), with a printed transcript. |
| `tests/unit/**` | Parsers, week math, trust and fraud rules, dialog, WAV/resampler (written by each module's owner). |

---

## Built by voice with Wispr Flow

The hackathon is about building by voice. **The builder (Rudransh) dictates the prompts for the coding agents through Wispr Flow**, and his usage is tracked through his registered Wispr account. Separately, the product itself uses **Wispr Flow's speech-to-text API as its primary engine** for workers' Hindi answers (see [Wispr Flow integration](#wispr-flow-integration)).

---

## Sources

- Indus Action, *Innovations for Construction Worker Validation Protocols*: https://indusaction.org/wp-content/uploads/2025/11/Innovations_For_Construction_Worker_Validation_protocols_IApdf.pdf
- CAG audit, self-certification details requirement: https://cag.gov.in/uploads/download_audit_report/2024/7_Chapter-2-067b72307c89bc4.77120527.pdf
- Bihar BOCW registration requirements: https://bocw.bihar.gov.in/Website/LabourReg.aspx
- Bihar labour card guide (90-day certificate holds up applications; Aadhaar-mobile OTP): https://gramsuvidha.co.in/en/bocw-bihar-2026-labour-card-benefits-registration-and-status-check-by-aadhaar/
- Bengaluru worker rejected for 5 years: https://citizenmatters.in/karnataka-welfare-board-benefits-bengaluru-construction-workers-demands/
- Cyber café costs and rejections: https://schemesandentitlements.org/public/books/making-entitlements-work/page/step-1-getting-the-labour-card/revisions/477/changes
- Delhi ₹900 crore ghost registrations: https://theprint.in/india/delhis-labour-department-disbursed-funds-of-rs-900-crore-to-ghost-bogus-construction-workers-says-anti-corruption-branch-probe/1243293/
- Punjab 217 workers on one number: https://www.tribuneindia.com/news/punjab/probe-ordered-into-fake-registration-of-construction-workers-in-punjab-96024
- Karnataka 1.5 lakh bogus cards: https://www.deccanherald.com/amp/story/india%2Fkarnataka%2Fbogus-labour-cards-swell-to-15l-karnataka-govt-plans-crackdown-3211474
- Delhi/UP/Haryana registration gap: https://idronline.org/article/rights/improving-acces-tobuilding-and-other-construction-workers-bocw-cards/
- UltraTech engagement with masons: https://www.ultratechcement.com/about-us/media/features/ultratech-cement-s-skill-building-program
- Wispr Flow API (REST, API key): https://api-docs.wisprflow.ai/rest_api_transcribe.md
- Sarvam pricing: https://docs.sarvam.ai/api/getting-started/pricing
- Twilio India voice guidelines: https://www.twilio.com/en-us/guidelines/in/voice
- Twilio trial limits: https://support.twilio.com/hc/en-us/articles/360036052753

## License

MIT (see `package.json`).
