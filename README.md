# Hajri Call (हाज़िरी कॉल)

> **"Bolo, aur aapka kaam darj ho jaaye."** ("Speak, and your work gets recorded.")

**Hajri Call is a voice-first work diary for India's construction workers.** A worker who can't read and owns only a basic phone gets a short Hindi call every week. He says how many days he worked, at which site and for which contractor. The system reads it back and saves it **only after he says "haan"**. When he reaches **90 days of construction work in the last 12 months**, Hajri Call produces his **self-declaration of 90 days of work**: the document state construction welfare boards require for a labour card (BOCW registration), and the #1 reason workers are excluded today. A QR code on the declaration lets any inspector check the real call record.

- **Hackathon:** Scaler × Wispr Flow "India Runs on Voice", Round 2 (27–30 Nov 2026). **Theme:** Livelihoods and small business (also public infrastructure and civic services).
- **Voice is the product:** Hindi speech in, a legal document out. **Wispr Flow's API is the primary speech-to-text engine** ([details](#wispr-flow-integration)).
- **One command, no keys:** `docker compose up` → http://localhost:3000. No `.env` file is needed; every key-dependent feature falls back to a keyless path and says so on screen.

| | |
|---|---|
| **Demo video (≤ 3 min)** | *link added at submission* · shot list and captions: [`docs/demo-video.md`](docs/demo-video.md) |
| **Pitch deck (PDF)** | [`docs/deck/Hajri-Call-deck.pdf`](docs/deck/Hajri-Call-deck.pdf) (source: [`docs/deck/deck.html`](docs/deck/deck.html)) |
| **Public repository** | https://github.com/Rudransh-03/hajri-call |
| **Design decisions and deviations from the spec** | [`DECISIONS.md`](DECISIONS.md) |

---

## Contents

1. [Quick start (one command, no keys)](#quick-start-one-command-no-keys)
2. [Demo walkthrough](#demo-walkthrough)
3. [The problem](#the-problem)
4. [The solution](#the-solution)
5. [Status: what works today](#status-what-works-today)
6. [What works with no keys](#what-works-with-no-keys)
7. [Adding keys](#adding-keys)
8. [Wispr Flow integration](#wispr-flow-integration)
9. [Trust and fraud](#trust-and-fraud)
10. [Privacy (DPDP)](#privacy-dpdp)
11. [Dependencies, cost and fallbacks](#dependencies-cost-and-fallbacks)
12. [Who it's for and how we launch](#who-its-for-and-how-we-launch)
13. [Questions a reviewer will ask](#questions-a-reviewer-will-ask)
14. [Prototype limits](#prototype-limits)
15. [Architecture](#architecture)
16. [Tests](#tests)
17. [Real phone calls (Twilio + cloudflared)](#real-phone-calls-twilio--cloudflared)
18. [Optional voice-match sidecar](#optional-voice-match-sidecar)
19. [Built by voice with Wispr Flow](#built-by-voice-with-wispr-flow)
20. [Sources](#sources)

---

## Quick start (one command, no keys)

Requirements: Docker with Compose v2. **No `.env` file and no API keys are needed.**

```bash
git clone <repository URL> hajri-call
cd hajri-call
docker compose up
```

Open **http://localhost:3000**. The first build takes a few minutes; later starts take seconds. The SQLite database is created in `./data` and seeded with Patna demo data on first boot. The image is `node:22-slim`, multi-stage, for amd64 and arm64, and downloads nothing at runtime.

- **Health check:** `curl http://localhost:3000/api/health` returns `{"ok":true,"db":"ok","providers":[…]}`. Docker uses the same endpoint.
- **Check the main flow from a terminal** while the app runs: `npm ci && npm run e2e:typed`. It runs a full typed weekly call over HTTP and prints the transcript.
- **Without Docker** (Node ≥ 20.11): `npm ci && npm run dev`, then open http://localhost:3000.
- **Start over with fresh demo data:** `docker compose down && rm -rf data/* && docker compose up`.

---

## Demo walkthrough

Everything below works with no keys, in typed mode, in any browser.

**1. Landing page `/`.** The provider status panel lists Wispr Flow, Sarvam, Gemini, Twilio and voice match. Without keys each row is grey and says **"Key not set — using fallback"** (voice match says "Service off"), with the fallback that is running instead.

**2. Weekly call `/call`: Ramesh 84 → 90.** Pick **Ramesh Kumar** (seeded mason in Patna, 84 counted days), keep "this week", press **"Call as existing worker"**, and type (or tap the quick-reply buttons):

| System says (romanised Hindi; English caption on screen) | You type |
|---|---|
| "Ramesh ji, namaste. Is hafte aapne kitne din kaam kiya?" (How many days did you work this week?) | `6` |
| "Kaunsi site par kaam kiya? Jagah ka naam boliye." (Which site?) | `Bailey Road` |
| "Bailey Road wali site, Sharma thekedar, wahi pichhle hafte wali?" (The same site as last week?) | `haan` |
| "Kya kisi aur site par bhi kaam kiya?" (Any other site?) | `nahi` |
| "Kya yeh building ya sadak banane ka kaam tha?" (Was it building or road work?) | `haan` |
| "Site par kya kaam chala? Slab, chunai, plaster, …?" (What work?) | `chunai` |
| **Read-back:** "Is hafte: 6 din, Bailey Road wali site, Sharma thekedar, chunai ka kaam. Sahi hai? Haan ya na." | `haan` |
| "Aapka hafta darj ho gaya. Pichhle 12 mahine mein aapke 90 din darj hain. Badhai ho! Aapke 90 din poore ho gaye. Aapke 2 site, 2 thekedar, aur kul 90 din darj hain. Kya yeh sab sahi hai?" | `haan` |
| "Aapka code hai: Q, 8, V, K, 4, L. Dobara: …" (the code, read twice) + an SMS mock in the phone frame | |

The counter moves **84 → 90**, and the **6-character declaration code** appears with a link to the declaration. Each of your bubbles carries an STT badge ("Typed"; "Wispr", "Browser" or "Keypad" on the other paths). The applied-effects log shows "saveEntry" and "generateDeclaration".

**3. Declaration `/declaration/<code>`.** An A4 print page in Hindi + English (spec §13): worker details, a week-by-week table with site, contractor, work type, days and trust level, totals by trust level, a QR code to `/verify/<code>`, the first 12 characters of the record hash, and a thumb-impression box. Print with the browser (Devanagari renders correctly).

**4. CSC operator `/csc`.** Type the code; case and spaces don't matter. It opens the same read-only declaration. A wrong or expired code shows **"code galat ya purana hai"**. Codes never contain 0/O/1/I. 10 tries per IP per 10 minutes. Every lookup, view and print is logged.

**5. Inspector `/verify/<code>`** (what the QR opens). Initials, last 4 digits of the mobile, district/state per week, trust level per week, flag count, call dates and the full sha256 record hash. **No full name, no phone number, no audio.**

**6. Demo controls `/demo`** (on by default; clearly labelled "Demo controls — time travel"):
- **advance the clock by one week**, or reset it;
- **simulate co-worker entries** for this week → the week can become *co-worker confirmed*;
- **simulate a contractor "haan"** → *contractor confirmed*;
- **fraud: a 4th worker on one phone** → blocked with a `phone_overloaded` flag (F1);
- **fraud: the same voice on two numbers** → `voice_reuse` flag (F2).

**7. Dashboard `/dashboard` and worker page `/worker/<id>`.** Workers with masked phones, a days/90 progress bar, the trust-level mix and flags, with filters (eligible, near 90, flagged); the sites table (established or not); the flags list. The worker page shows the week timeline with trust and voice-match badges, the call log with transcripts, **Generate declaration** and **Delete worker** (with a confirm step).

**Other flows on `/call`:** **Missed call** (enter a new number → onboarding with consent, age gate and phone cap; "Kya aap pehle Hajri Call se jude the?" leads to the number-change merge), and **Call a contractor** (the §4.7 yes/no batch call). Say `mera code` during a weekly call to hear the code again.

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

1. **Join with a missed call (free).** The system calls back and asks for consent (DPDP). Then, one question at a time with each answer read back: name, father's name, age, village and district, state, preferred call day and time, current site and work type. Under-18 callers are stopped and nothing is stored; a 4th worker on one phone is blocked.
2. **A 60–90 second Hindi call every week:** days → site (matched to his known sites and confirmed) → other sites? → construction work? → work type → **read-back** → saved **only after "haan"**. If the call drops first, nothing is saved. He hears his running total: "Pichhle 12 mahine mein aapke 90 din darj hain."
3. **Trust builds automatically.** When 2+ independent co-workers log the same established site and week with the same work type, his week becomes *co-worker confirmed*. A trusted contractor phone can confirm it in a weekly yes/no call (*contractor confirmed*).
4. **At 90 days:** "Badhai ho! Aapke 90 din poore ho gaye." He hears a summary, says "haan", and gets a **6-character code** read aloud twice (and shown as an SMS mock).
5. **At a CSC / cyber café:** the operator enters the code and prints the Hindi + English declaration with a QR code. Ramesh adds his thumb impression, and it is uploaded with the board's own application.
6. **Inspector check:** the QR opens `/verify/<code>`, a masked summary of the real call record.

**Rules implemented exactly (spec §5):** a week is Monday–Sunday IST; only the **current and previous week** can be logged; 0–7 days per week; multi-site days must add up to the week total; **counted days** = saved construction entries in the **last 365 days**; eligibility = age 18–60 **and** ≥ 90 counted days; totals per state, with per-state rules (`state_rules`: Bihar and Odisha self-declaration, Odisha also counting other states; Delhi, Punjab, UP and Haryana contractor-certificate). **The system never decides eligibility; the board officer does.**

---

## Status: what works today

As of 27 Nov 2026. "Tested" means covered by the automated tests in [Tests](#tests).

| Area | Status |
|---|---|
| Keyless `docker compose up`, `/api/health`, provider status panel | **Works, tested.** Verified in Docker on 27 Nov (e2e script + Playwright) |
| Weekly call in typed mode (read-back, save only after haan, multi-site loop, re-asks, silence, someone else answering, stop/delete by voice) | **Works, tested** (integration + dialog unit tests) |
| 90-day eligibility → declaration code → `/declaration` print page with QR → `/csc` lookup (rate-limited) → `/verify` public summary | **Works, tested** (Playwright smoke) |
| Onboarding by missed call (consent, age gate, phone cap of 3, read-back) | **Works, tested** (integration test, incl. under-18 stores nothing) |
| Merge on a new phone number (§4.5), contractor batch call (§4.7), code re-request (E34), hang-up | **Built, unit-tested** (dialog tests) |
| Trust levels (co-worker, contractor), established sites, independence and closed clusters | **Built, unit-tested** |
| Fraud rules F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F12, F14 | **Built, unit-tested.** F11 (voice drift) and F13 (referral-source pumping) are not implemented |
| Dashboard, worker timeline, delete worker, `/demo` time travel and fraud triggers | **Works** in the UI |
| Browser microphone: Chrome `SpeechRecognition` (hi-IN) with no keys; mic → 16 kHz WAV → `/api/stt` → Wispr with a key | **Built.** The Wispr path is covered by a mocked test; **not yet verified against the live Wispr API** |
| Wispr → Sarvam → none STT chain with hints; Gemini extractor with rule-parser fallback | **Built, tested with mocked APIs.** Live keys not yet verified |
| Twilio phone path (record → Wispr, `<Gather>` fallback, keypad, missed-call webhook, scheduler with retries and monthly mode, signatures) | **Built, unit-tested** (TwiML, signatures, scheduler). **Not yet verified with a live Twilio call** |
| Voice-match sidecar (Resemblyzer) under `docker compose --profile voice up` | **Built; the image has not been built or run yet** |
| Sarvam Bulbul TTS, Sarvam LLM extractor | **Not built** (cut per the spec's cut order). TTS uses the browser voice or Twilio `<Say>` |

---

## What works with no keys

| Capability | With no keys |
|---|---|
| Main screen, provider panel, every page | Works. Each provider row says "Key not set — using fallback" or "Service off". Nothing crashes, and no network call is made. |
| Speaking to the simulator | **Typed input** always works, in every browser (E39). In Chrome, the mic button uses the browser's own **`SpeechRecognition` (hi-IN)**. Without it (e.g. Firefox), a banner says "please type" and focuses the text box (E40). |
| Understanding answers | **Rule-based Hindi/Hinglish parser:** digits and Devanagari digits; Hindi number words 0–100 with spelling variants; ranges and vague answers ("teen-chaar", "pura hafta", "lagbhag") → "Theek-theek kitne din?"; haan/na variants; work-type synonyms; Indian state names; call day and time. |
| Hearing prompts | Romanised Hindi text bubbles with English captions; the browser's `speechSynthesis` reads the Devanagari version when a hi-IN voice exists. |
| Data | **Seeded Patna demo data** in local SQLite: sites Bailey Road (Sharma), Danapur (Yadav), Kankarbagh (Ansari); Ramesh Kumar at 84 days; a worker already at 96 days with a declaration; a phone with 3 workers plus a blocked 4th; a shared voiceprint. Works offline (E41). |

**Fallback chains (spec §12.4), tried in order within the same turn; the path used is logged per turn and shown as a badge:**

| Function | 1st | 2nd | 3rd | Always available |
|---|---|---|---|---|
| Speech-to-text | **Wispr Flow API** | Sarvam (`saarika:v2.5`, Hindi) | Browser `SpeechRecognition` / Twilio `<Gather input="speech">` | Typed input (browser) / keypad DTMF (phone) |
| Answer extraction | Gemini (4 s timeout, zod-validated JSON) | | | Rule-based Hindi parser |
| Text-to-speech | Browser `speechSynthesis` (hi-IN) / Twilio `<Say>` (`Polly.Aditi`, hi-IN) | | | On-screen text bubbles |
| Voice match | Optional sidecar | | | `unknown` (voice rules skipped; never blocks) |
| Telephony | Twilio | | | Browser phone simulator (`/call`) |

---

## Adding keys

Every key is optional. Add only what you have:

```bash
cp .env.example .env      # fill in values; blank lines change nothing
docker compose up         # or: npm run dev
```

1. **`WISPR_API_KEY` first.** It turns on the primary Hindi speech-to-text engine. Check it with **`npm run wispr:check`**: it sends a Hindi sample (`tests/fixtures/audio/hindi-sample.wav`) to Wispr and prints the transcript and latency, and never prints the key.
2. `SARVAM_API_KEY`: speech-to-text fallback if Wispr fails.
3. `GEMINI_API_KEY` (optional `GEMINI_MODEL`, default `gemini-2.5-flash`): LLM extractor for free-form answers. The rule parser runs without it.
4. `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `PUBLIC_BASE_URL` (optional `TWILIO_VOICE`): real phone calls ([below](#real-phone-calls-twilio--cloudflared)).

The provider panel on `/` (and `GET /api/health`) turns each provider green ("Active") once its key is set. [`.env.example`](.env.example) documents every variable the code reads, one line each. **Keys are read only on the server and never reach the browser.**

Note: `docker-compose.yml` passes every variable above into the `app` container with an empty default (`${VAR:-}`), including the tuning ones (`TWILIO_VOICE`, `TWILIO_TICK_MS`, `GEMINI_MODEL`, `SARVAM_STT_MODEL`, `VOICEMATCH_THRESHOLD`), so a missing `.env` never fails.

---

## Wispr Flow integration

Wispr Flow's REST API is Hajri Call's **primary speech-to-text engine** (spec §12; [API docs](https://api-docs.wisprflow.ai/rest_api_transcribe.md)). Code: `src/voice/stt/wispr.ts`, `src/voice/stt/index.ts`, `src/app/api/stt/route.ts`.

- **Endpoint:** `POST https://platform-api.wisprflow.ai/api/v1/dash/api` with `Authorization: Bearer <WISPR_API_KEY>`.
- **Audio:** base64 of a **16 kHz mono 16-bit PCM WAV**. The browser records, downsamples and encodes the WAV itself (`src/audio/wav.ts`, `resample.ts`); `/api/stt` converts any other WAV. Phone recordings (8 kHz PCM or mu-law) are resampled to 16 kHz. Each turn is capped at 20 s (Wispr allows 6 min / 25 MB).
- **Language:** `language: ["hi"]`. Callers speak Hindi, including Bhojpuri/Maithili-flavoured Hindi.
- **Hints:** `context.dictionary_context` carries this worker's known **site and contractor names** plus the work vocabulary (e.g. "Bailey Road", "Sharma", "chunai", "thekedar"), so local proper nouns come back spelled consistently. The call engine returns fresh hints with every turn (`TurnResponse.hints`).
- **The key never reaches the browser.** The browser posts audio to our own `POST /api/stt`; the server calls Wispr. A test asserts that the key never appears in the response.
- **Fallback in the same turn:** on an error or an 8 s timeout, `/api/stt` tries Sarvam, then returns `{ provider: "none" }`, and the browser switches to its own speech recognition or typed input. A Wispr 400 is retried once with `properties: {language: "hi"}` (the OpenAPI spec lists that field as required). Every attempt is returned in `attempts[]` and logged.
- **Phone path:** each recorded answer goes through the same chain, then Twilio's own `<Gather>` speech recognition, then the keypad.
- **Tests:** `tests/integration/stt.test.ts` pins the request format, the fallbacks and the no-key behaviour with a mocked Wispr.
- **Not yet done:** Wispr's Hindi quality on rural accents has not been measured with real samples (see [Prototype limits](#prototype-limits)).

---

## Trust and fraud

Every entry carries a trust level, and the declaration shows how many days sit at each level. **Voice match is never a block on its own**; it only raises flags and removes the weight of confirmations. Code: `src/domain/trust.ts`, `src/domain/fraud.ts`.

| Trust level | Meaning |
|---|---|
| `contractor_confirmed` | The entry's own contractor said "haan" from a **trusted phone**: named by 3+ mutually independent workers, and not any worker's own number. |
| `coworker_confirmed` | 2+ **independent** co-workers besides the worker logged the same site and week with the same work type, at an **established** site. |
| `self_declared` | Everything else: legally the same as today's self-declaration. |

**Independent** means: different phones never linked to each other, no voiceprint match, not onboarded within 10 minutes of each other from the same referral source, and not in a closed cluster.

| # | Fraud pattern (seen in India) | Detection and action | Status |
|---|---|---|---|
| F1 | Middleman registers many people on one phone (Punjab: 217 on one number) | > 3 active workers on a phone: the 4th is blocked, `phone_overloaded` (block) | Built |
| F2 | One person answers for many "workers" | Same voiceprint on 2+ workers → `voice_reuse`; their mutual confirmations stop counting | Built (needs voiceprints) |
| F3 | "Register today, claim 90 days" | Only the current and previous week can be logged: 90 days takes at least 13 real weeks | Built (by design) |
| F4 | Fake site invented by a group | A site needs 3+ independent workers across 2+ weeks before it can confirm anyone | Built |
| F5 | Ring of friends confirming each other | Closed clusters (confirm only each other, same referral source, joined within 7 days) are ignored, `closed_cluster` | Built |
| F6 | Inflated days | 7 days a week for 3+ weeks, or > 26 days in 4 weeks → `high_days_pattern` (info) | Built |
| F7 | Co-workers disagree on work type | No co-worker confirmation for that week | Built |
| F8 | Fake contractor number (a friend) | Contractor calls only to a number named by 3+ unrelated workers; a worker's own phone → `contractor_unverified` | Built |
| F9 | Non-construction work | Logged, not counted; the worker is told | Built |
| F10 | Same person on two numbers | Fuzzy name + father + village (+ voice) → `possible_duplicate`; only one record can generate a declaration | Built |
| F11 | Recycled number used by someone else | Voice mismatch 3+ weeks → `voice_drift` | **Not built** |
| F12 | CSC operator misuse | Codes are single-worker, read-only, expire in 30 days; every view logged; > 5 IPs → `code_abuse` | Built |
| F13 | Referral source pumping fake workers | Flag rate > 30% → source disabled | **Not built** |
| F14 | Contractor denies everyone to dodge compliance | Disputes > 50% of names → `contractor_unreliable`; his answers stop downgrading anyone; disputed entries are kept and flagged | Built |
| F15 | Coached real people lying steadily for months | **Not fully detectable remotely.** Stated openly; the QR record helps inspectors target checks | Residual risk |

---

## Privacy (DPDP)

- **Consent first**, spoken on the first call. "Na" ends the call and stores only a do-not-call mark.
- **No Aadhaar is stored.** The mobile number is the link (board portals send an Aadhaar OTP to it).
- **Minors are never stored:** an under-18 answer ends the call and wipes everything collected; no worker, phone link or name is written (tested).
- **Masking:** phone numbers are masked (`+91 98xxxxx321`) everywhere except the worker's own detail page and the printed declaration. `/verify` shows initials and the last 4 digits only.
- **No raw audio is stored by the app.** Audio is transcribed and discarded; only an optional voice embedding is kept. (On the phone path Twilio keeps its own copy of each recording in the Twilio account.)
- **Deletion on request (E31):** "mera data hatao" on a call (confirmed twice) or "Delete worker" on the dashboard removes personal data and keeps anonymised counts.
- **The contractor never hears days or what workers said**, only names, site and week, which protects workers from retaliation.
- **Every declaration view, print, CSC lookup and verify is logged** (who, when, IP).

---

## Dependencies, cost and fallbacks

| Dependency | Use | If it gets costly or stops working |
|---|---|---|
| Wispr Flow API | Hindi speech-to-text | Sarvam STT (₹30 per hour of audio, per Sarvam's pricing page; built) → Bhashini (government, free) → on-device/open models |
| LLM (Gemini) | Free-form answers to fields | Rule-based Hindi parser (built in, free, always on) |
| TTS (telephony voice / browser) | Speak prompts | Pre-recorded prompt audio (fixed scripts) |
| Telephony (Twilio for the demo → Exotel/Plivo in India) | Calls, missed calls | Any SIP/telephony provider; the browser simulator for assisted sign-up |
| SMS (DLT-registered) | Send the code | The code is already read aloud twice on the call |
| Voice match (open-source model on our own server) | Fraud signals | All other rules work without it; it only flags |

**Estimated cost per worker to reach 90 days** (an estimate, not a measurement): about 13–18 weekly calls × ~1.5 min; Indian telephony ~₹0.5–1/min + STT ~₹0.5/min + TTS ~₹0.5/call → roughly **₹35–60 per worker**, for a document that unlocks accident cover, scholarships and pension. **Workers are never charged.**

---

## Who it's for and how we launch

- **Users:** construction workers who can't get a 90-day certificate signed, especially labour-chowk, short-term and multi-contractor workers. 5.65 crore are registered, and the unregistered gap is large (Delhi/UP/Haryana: > 1 crore workers vs ~24 lakh active cards). Renewal needs 90 days every year, so use recurs.
- **Phase 1 (Bihar, 3 months):** Bihar accepts a self-declaration. One partner organisation already doing BOCW registration, plus a cement company's mason meets (UltraTech alone engages 20 lakh+ masons and contractors). Masons bring their crews, and co-worker confirmation makes workers invite each other.
- **Phase 2:** Odisha and other self-declaration states; the contractor-certificate mode (built) for the rest.
- **Phase 3:** offer the confirmed-record feed to boards for renewals (optional, not a dependency).
- **Funding:** CSR (Companies Act Sec. 135; worker welfare qualifies) and foundations. A plan, not a signed deal.
- **Metrics:** workers enrolled, % reaching 90 days, declarations printed, applications approved, fraud flags per 1,000.

---

## Questions a reviewer will ask

| Question | Answer |
|---|---|
| **Is voice essential or a gimmick?** | The users can't read or type and own basic phones. The whole interaction is a Hindi phone call: speech in, a legal document out. Nothing needs an app, typing or a smartphone. |
| **Does it run without keys?** | Yes. `docker compose up` with no `.env`; the provider panel shows "Key not set — using fallback"; typed input, browser speech, the rule parser and seeded data cover the full flow. Tested by `npm run smoke` and `npm run e2e:typed`. |
| **Self-reported data can be faked.** | Trust levels per entry, independence rules, established sites, 12 implemented fraud rules (table above), contractor confirmation from trusted phones only, a QR record for inspectors, and an honest residual risk (F15). |
| **Will the government accept it?** | Bihar's portal accepts a "self-declaration letter (with nature of work)". The CAG requires "full details of the sites, employer and number of days of work", which is exactly what our declaration lists. States that need employer attestation get the contractor-certificate layout (`state_rules`). |
| **The 90-day wait makes the demo fake.** | The 84 days are seeded history (15 weeks, mixed trust levels). `/demo` time travel is labelled "Demo controls — time travel". Logging is limited to the current and previous week by design, and renewals mean yearly reuse. |
| **What if Wispr or other APIs get expensive?** | See [Dependencies, cost and fallbacks](#dependencies-cost-and-fallbacks): every dependency has a built or named fallback, with rupee costs. |
| **Why won't workers ignore the calls?** | They start with a free missed call, pick their own day and time, get the same number every week, and hear their running total. After 3 empty weeks calls drop to monthly instead of nagging; any missed call restores weekly. |
| **Privacy / DPDP?** | Consent first, no Aadhaar, minors never stored, masking, no raw audio stored, deletion by voice or dashboard. See [Privacy](#privacy-dpdp). |
| **Scale?** | Crore-level user base; ₹35–60 per worker (estimate). Calls are stateless HTTP turns with the session in the DB, so app servers scale horizontally. SQLite is the prototype store; the repo layer (`src/db/repo.ts`) is the single place to swap in Postgres. |
| **Is this original code?** | Written during the hackathon (commit history from 27 Nov), in modules with agreed interfaces (`src/contracts/`), with 460+ automated tests (vitest) plus Playwright smoke tests. |
| **Is the launch plan vague?** | Named first state (Bihar), named channels (partner NGO, cement-company mason meets, co-worker referral), phased plan and metrics. |
| **What doesn't work yet?** | Listed plainly in [Status](#status-what-works-today) and [Prototype limits](#prototype-limits). |

---

## Prototype limits

Stated honestly (spec §21, plus what is not finished):

1. **Three or more real people lying together for months can't be fully detected remotely.** Trust levels and the QR record make inspectors' checks targeted.
2. **State rules differ.** Bihar (self-declaration) first; Odisha also counts days in other states; Delhi, Punjab, UP and Haryana get the contractor-certificate layout as a conservative default. UP requires migrants to register offline.
3. **Funding is a plan** (CSR, foundations), not a signed deal.
4. **Simulated in the prototype:** the missed-call number in the browser (a button; the Twilio missed-call webhook is built), SMS delivery of the code without keys (an on-screen mock; with Twilio keys a real SMS is sent, and a real launch in India needs a DLT-registered sender ID), and **time travel** on `/demo`.
5. **Twilio trial limits:** calls only to verified numbers, a trial announcement first, and a +1 (US) caller ID. A real launch needs an Indian provider with KYC.
6. **Voice matching over phone audio is imperfect** and only flags, never blocks. The sidecar image has not been built or calibrated yet; the threshold is the spec's 0.75 starting point.
7. **Wispr API quality for rural Hindi accents must be validated with real samples.** As of 27 Nov the Wispr path is tested only against a mocked API. If it underperforms, the chain falls back to Sarvam automatically.
8. **Not built:** Sarvam Bulbul TTS, the Sarvam LLM extractor, fraud rules F11 (voice drift) and F13 (referral-source pumping), and the 1:1 voice check during a number change (merges rely on name, father, village and last site).
9. **Single-node prototype:** SQLite; the CSC rate limit is in memory (resets on restart); the call scheduler ticks in-process (started at boot when Twilio keys are set), or via `POST /api/twilio/tick`.

---

## Architecture

**Stack:** Next.js 15 (App Router, TypeScript strict), Tailwind, better-sqlite3, zod, vitest, Playwright, `qrcode`. No cloud database and no SDKs for external APIs (plain `fetch`), so it runs with no keys and offline.

```
 Browser /call simulator                         Phone (Twilio)
 typed | Chrome speech | mic → 16 kHz WAV        missed call → callback; <Say> + <Record> / <Gather>
        │                    │                              │
        │            POST /api/stt ──► STT chain: Wispr → Sarvam → none (hints = known sites)
        │                    │                              │  (+ voicematch sidecar, optional)
        ▼                    ▼                              ▼
  POST /api/call/start · POST /api/turn          /api/twilio/{missed-call,voice,answer,status,outbound,tick}
  POST /api/call/:id/hangup                      signature check · scheduler: retry, monthly, stop
        └──────────────────────┬───────────────────────────┘
                               ▼
          Call engine  src/voice/engine.ts  (one engine for browser and phone)
            ├─ extractor: Gemini (4 s, zod) → rule parser          src/voice/extract, parse/
            ├─ dialog.step(): PURE state machine → prompts + effects   src/voice/dialog.ts
            │    weekly · onboarding · merge · contractor; session stored server-side
            └─ applyEffects(): saveEntry · createWorker · linkPhone · flag · scheduleCall ·
                               generateDeclaration · deleteWorker · contractorAnswer
                               ▼
          SQLite (better-sqlite3, ./data/hajri.db) via src/db/repo.ts
            week rules · 365-day counting · trust.recompute · fraud.evaluate · declarations (sha256 snapshot)
                               ▼
   Pages: /  ·  /call  ·  /dashboard  ·  /worker/[id]  ·  /declaration/[code]  ·  /csc  ·  /verify/[code]  ·  /demo
```

```
hajri-call/
├── docker-compose.yml       # app (+ voicematch under the "voice" profile)
├── Dockerfile               # node:22-slim, multi-stage, Next.js standalone, no runtime downloads
├── .env.example             # every variable optional, one line each
├── data/                    # SQLite file (Docker volume), created and seeded on boot
├── src/
│   ├── contracts/           # agreed interfaces between modules (types only)
│   ├── app/                 # Next.js pages + API routes
│   ├── components/          # UI: call simulator, provider panel, badges, declaration
│   ├── db/                  # schema + migrations, reference data, seed, repo
│   ├── domain/              # week, counting, trust, fraud, effects, declaration, demo
│   ├── voice/               # prompts.hi.ts, dialog, engine, contractor, parse/, stt/, extract/
│   ├── audio/               # WAV encode/decode, resample, mu-law
│   ├── telephony/           # Twilio TwiML + REST, webhooks, scheduler, ticker, voicematch client
│   └── lib/                 # config (keys present?), clock (demo offset), ids, hash, phone, logger
├── voicematch/              # optional Python sidecar (FastAPI + Resemblyzer)
├── scripts/                 # e2e-typed-call.mjs, wispr-check.ts, deck-pdf.mjs
├── docs/                    # deck/, demo-video.md, decisions/
└── tests/                   # unit/, integration/, smoke/ (Playwright), fixtures/
```

**HTTP API** (JSON errors; no route fails because a key is missing):

| Route | Purpose |
|---|---|
| `GET /api/health` | DB status, version, demo mode, clock, provider status (Docker healthcheck) |
| `GET /api/workers?filter=all\|eligible\|near90\|flagged` | Worker summaries with masked phone and progress |
| `POST /api/call/start`, `POST /api/turn`, `POST /api/call/:id/hangup` | Run a call: `weekly`, `onboarding`, `merge` or `contractor` |
| `POST /api/stt` | Base64 WAV → `{ text, provider, ms, attempts }` via Wispr → Sarvam → none |
| `POST /api/workers/:id/declaration`, `DELETE /api/workers/:id` | Issue a declaration code (409 if not eligible); delete personal data |
| `POST /api/csc/lookup`, `POST /api/declaration/:code/log` | CSC code lookup (10 / IP / 10 min); print logging |
| `POST /api/demo/{clock,coworkers,contractor-yes,fraud}` | Time travel and demo scenarios (404 unless `DEMO_MODE` is on) |
| `POST /api/twilio/*` | TwiML webhooks and outbound calls (503 "Twilio key not set" when unconfigured) |

**How it was built:** five parallel agents, each owning one area and coding against the shared interfaces in `src/contracts/`:

| Agent | Owns | Implements |
|---|---|---|
| A: Core & data | `src/db/`, `src/domain/`, `src/lib/`, `/api/health`, `/api/workers`, `/api/demo`, Docker | Schema, repo, week and counting rules, trust and fraud engine, effects, declarations, config, seed |
| B: Voice pipeline | `src/voice/`, `src/audio/`, `/api/stt`, `/api/turn`, `/api/call` | Prompts, dialog state machine, call engine, parsers, STT chain, extractor, WAV/resample |
| C: UI | `src/app/` pages, `src/components/`, `/api/csc`, `/api/declaration` | Landing + provider panel, `/call`, dashboard, worker page, declaration, CSC, verify, demo |
| D: Telephony & voice match | `src/telephony/`, `/api/twilio`, `voicematch/` | Twilio routes, scheduler, contractor scheduling, voice-match sidecar and client |
| E: Quality & docs | `tests/integration/`, `tests/smoke/`, `scripts/e2e-*.mjs`, README, `.env.example`, DECISIONS | Integration, smoke and e2e tests; docs |

---

## Tests

```bash
npm test                 # vitest: unit + integration, each file on a fresh in-memory SQLite DB, no network
npm run typecheck        # tsc --noEmit (TypeScript strict)

npx playwright install chromium      # once
npm run smoke                        # Playwright against a running app (BASE_URL, default http://localhost:3000)
E2E_START_SERVER=1 npm run smoke     # …or let Playwright start its own dev server on port 3105 with a throwaway DB

npm run e2e:typed        # plain-Node HTTP check of a full typed weekly call (BASE_URL, default http://localhost:3000)
npm run wispr:check      # live Wispr check with one Hindi sample (needs WISPR_API_KEY; exits 0 without it)
```

| Suite | What it proves |
|---|---|
| `tests/unit/**` | Number, yes/no, work-type, name and place parsers; IST week math, the allowed window and 365-day counting; trust levels with independence, closed clusters and established sites; fraud rules; effects; repo; the dialog (happy path, "na" at read-back, silence ×2, multi-site, under-18, merge, contractor batches, code request); WAV encoder and resampler; TwiML, Twilio signatures and the scheduler. |
| `tests/integration/stt.test.ts` | `/api/stt` with no keys returns `{ provider: "none" }` fast with no network call; with a mocked Wispr it returns Wispr's text and sends the exact §12.1 request (endpoint, Bearer key, `["hi"]`, WAV, dictionary hints); a Wispr 500 falls back to Sarvam or `none`, never a 500; the key never appears in the response. |
| `tests/integration/weekly-call.test.ts` | A full typed weekly call through the engine: nothing is saved before "haan"; then exactly 6 days at Bailey Road; Ramesh goes **84 → 90**; a 6-character code is issued; the transcript is stored on the call; logging the same week again replaces it (no double counting); no network without keys. |
| `tests/integration/onboarding-call.test.ts` | Missed-call onboarding: consent → "not a returning worker" → details → read-back → the worker is created and his phone linked. An under-18 caller ends the call and nothing about him is stored. |
| `tests/smoke/landing.spec.ts` | `/` renders with no keys; every provider row shows its status message; no browser errors. |
| `tests/smoke/weekly-call.spec.ts` | Clicked through in Chrome, typed mode: the weekly call (each answer badged "Typed") → the count reaches the server's number (≥ 90) → declaration page (total, QR to `/verify/<code>`, print button) → `/csc` with the code typed in lower case with a space → a bad code shows the error → `/verify` has no "+91" and no name, and its hash matches the printed one. Expected numbers are derived, not hard-coded, so re-runs pass. |
| `scripts/e2e-typed-call.mjs` | The same weekly call over HTTP against a running app (e.g. inside Docker), with a printed transcript and clear failure messages. |

---

## Real phone calls (Twilio + cloudflared)

*Built and unit-tested; not yet verified with a live Twilio call. The browser simulator at `/call` runs the same call engine and needs nothing.*

How it works (spec §12.3, code in `src/telephony/` and `src/app/api/twilio/`):

- **Missed call:** the worker rings the Twilio number. We reject it with a busy tone, so it costs him nothing, and call back in about 30 s (debounced to one callback per 10 minutes, E43).
- **Each answer is recorded, then transcribed:** `<Say language="hi-IN">` speaks the prompt (default voice `Polly.Aditi`; set `TWILIO_VOICE`) and `<Record>` captures the answer. The webhook downloads the 8 kHz recording, resamples it to 16 kHz and runs the Wispr → Sarvam chain with the worker's site/contractor hints.
- **Without a Wispr or Sarvam key**, the phone uses Twilio's own `<Gather input="speech" language="hi-IN">`. After two failed tries it switches to the **keypad**: digits 0–7 for days, 1 = haan, 2 = na.
- **Code by SMS:** With Twilio keys the code is also sent by SMS (trial accounts: verified numbers only). A real launch in India needs a DLT-registered sender ID; without keys the code is read twice on the call and shown as an on-screen SMS. (`src/telephony/sms.ts`, Twilio Messages REST API.)
- **Scheduler (§4.3):** the weekly call at the worker's chosen slot; a retry the next day; 3 empty weeks → monthly; 3 missed monthly calls → stop (the record is kept); any missed call → weekly again. Contractor batch calls go out once a week. Automatic calls only go to workers who have used the phone path themselves.
- **Security:** Twilio signatures are verified on every webhook. Recordings are fetched only from `*.twilio.com`. Every Twilio route returns HTTP 503 `"Twilio key not set — use the browser simulator at /call"` when unconfigured.

Steps:

1. **Tunnel:** `cloudflared tunnel --url http://localhost:3000` (or ngrok). Note the `https://<random>.trycloudflare.com` URL. A quick tunnel gets a new URL on every restart, so redo steps 2–3 each time.
2. **`.env`:** `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` (your Twilio number), `PUBLIC_BASE_URL=https://<random>.trycloudflare.com`, optionally `TWILIO_VOICE`. Restart the app; the Twilio row on `/` turns green.
3. **Twilio console** → Phone Numbers → your number → Voice → "A call comes in": **Webhook, HTTP POST**, `https://<random>.trycloudflare.com/api/twilio/missed-call`.
4. **Trial account:** add your own phone under **Verified Caller IDs**, and enable **India** under Voice → Settings → Geo permissions.
5. **Test:** give the Twilio number a missed call; the callback comes within about 30 s. Or call a known worker now:
   `curl -X POST -H 'Content-Type: application/json' -d '{"workerId":"<id>"}' $PUBLIC_BASE_URL/api/twilio/outbound`
6. **The scheduler** starts ticking at boot (every 20 s, `TWILIO_TICK_MS`) when the Twilio keys are set. To drive it yourself: `curl -s -X POST http://localhost:3000/api/twilio/tick` (or every minute from cron).

**Twilio trial limits:**
- calls go **only to verified numbers**;
- every call starts with Twilio's **trial announcement**, and the callee must press a key before our call begins;
- calls to India come from a **+1 (US) caller ID**, which some Indian operators flag or block;
- trial credit is limited.

That is fine for a demo to the builder's own phone. A real launch needs an Indian provider (Exotel or Plivo) with KYC and a local number.

---

## Optional voice-match sidecar

```bash
docker compose --profile voice up
```

This also builds and starts `voicematch` (Python, FastAPI, **Resemblyzer** GE2E speaker embeddings on CPU; the model weights ship inside the package, so nothing downloads at runtime). The app reaches it at `http://voicematch:8000`, and the provider panel shows "Voice match: Active".

- **Uses:** each weekly phone answer is compared with the worker's enrolled voice (`voice_match` on the entry; a mismatch adds a flag, never a block). The name answer at onboarding enrols the voice. Workers who share a voiceprint (F2) stop confirming each other.
- **Threshold:** cosine ≥ `VOICEMATCH_THRESHOLD` (default 0.75, the spec's starting point). First check (27 Nov, synthetic voices): two different sentences from the same voice scored **0.94** (match); two different voices scored **0.60–0.65** (no match). Calibration on real phone recordings is still to do.
- **Without the sidecar** (a plain `docker compose up`), every voice result is `unknown`, the panel says "Service off", and every other rule still works.
- **Status:** image built and run on Apple Silicon (arm64, ~1.1 GB, CPU torch); `/health`, `/embed` and `/compare` verified, and the provider panel shows "Voice match: Active". Details: [`voicematch/README.md`](voicematch/README.md).

---

## Built by voice with Wispr Flow

The hackathon is about building by voice. **The builder, Rudransh, dictates the prompts for the coding agents through Wispr Flow**, and his usage is tracked through his registered Wispr account. Separately, the product itself uses **Wispr Flow's speech-to-text API as its primary engine** for workers' Hindi answers ([details](#wispr-flow-integration)).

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

MIT (declared in `package.json`). Noto Sans Devanagari is under the SIL Open Font License (`public/fonts/OFL.txt`).
