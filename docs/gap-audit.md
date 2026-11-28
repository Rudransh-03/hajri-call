# Gap audit: how the product behaves in practice, 28 Nov (keyless judge view)

**Method.** I built the working tree as `hajri-call:audit`. That tree includes uncommitted work in progress: the review workflow and the free-speech parser changes. I ran each actor's journey on a fresh container as real HTTP calls (`/api/call/start` and `/api/turn`, typed text the way Chrome speech returns it), time-travelling with `/api/demo/clock`. Page checks used Playwright (Chromium; desktop, a 390 px phone screen, and a browser with no speech recognition and no microphone). The "what happens now" column quotes real prompt keys and text, or the real HTTP result. Nothing here comes from reading code comments.

**Ranking.** Judges run the app **with no keys**. Section A covers what they can see on the keyless surfaces, in priority order: the /call simulator (Chrome speech and typed input), dashboard, worker page, /csc, the declaration print, /verify and /demo. Section B compares README and deck claims with actual keyless behaviour. Section C covers paths that need keys (Twilio, Wispr, Sarvam, SMS, the voicematch sidecar). Their keyless messages ("key not set" / "service off", 503 JSON) work and never crash, so everything in C is *keyed-only, nice*.
**Severity.** *blocker* = breaks the scripted 3-minute demo · *important* = a judge or real worker would hit it · *nice* = polish.
**No blocker on the scripted path** (sign-up by voice, then Ramesh 84 → 90 and his code, then /csc, /verify, the /demo fraud triggers and a keyless `docker compose up`). A1 and A2 are what a judge is most likely to hit first.

## A. Judge-visible with no keys (priority order)

| id | actor | scenario (what the user does) | what happens now (observed) | what should happen practically | severity | suggested fix |
|---|---|---|---|---|---|---|
| A1 (G19) | Judge | Opens /call in Firefox or Safari, or with no mic | The voice panel says "Typed input / buttons (no speech service here)", but **no banner appears** (Playwright: banner null). The help text still says "Tap the mic and speak (stops after 1.2 s…)". The README promises a "please type" banner (B1). | One clear banner: "Bolne ke liye Google Chrome mein kholiye / To speak, open this page in Google Chrome — you can type or tap below". Hide the mic help when speech is off. | important | `src/components/call/CallSimulator.tsx` (mount effect + voice panel text) |
| A2 (G20) | Presenter / judge | /call on a 1280×800–900 laptop screen | The phone frame is taller than the screen, so the **mic and hang-up buttons are below the fold** (screenshot `scratchpad/audit/nospeech-call.png`) | Fit the phone frame to the viewport (max-height 100vh minus the header; only the transcript scrolls), so the mic is visible while recording | important (demo recording) | `src/components/PhoneFrame.tsx`, `CallSimulator.tsx` layout |
| A3 (G15) | Worker / judge | Irfan (already 96 days, holds a code) gets normal weekly calls; or Ramesh is called again after reaching 90 | **Every** call repeats "Badhai ho! Aapke 90 din poore ho gaye" + summary + confirm, and issues a **new code** each time: E77ZZL, then 62PH23 in the same week with unchanged entries. The snapshot hash includes the call count, so "same code if unchanged" (E34) never holds. | Congratulate once, on first crossing 90. Later calls: progress plus "Aapka code pehle se bana hai — 'code' boliye agar chahiye". Re-issue only on request, on expiry, or when entries changed. Leave the call count out of the hash. | important | `src/voice/dialog.ts` `afterProgress` (use `ctx.latestDeclaration`) + `src/domain/declaration.ts` hash input |
| A4 (G10) | Worker / judge | Asks common questions mid-call: "is call ka paisa lagega kya?", "praman patra kab milega?", "paise milenge kya?", "mera naam galat likha hai" | Every one gives `repeat_simpler` "Maaf kijiye, samajh nahi aaya. Sirf number boliye" | Short FAQ answers, then return to the question: "Yeh call bilkul muft hai", "90 din poore hone par code milega", "Hajri Call paise nahi deta; labour card se board ke laabh milte hain". The name fix goes to the helper (A9). | important | `src/voice/parse/intents.ts` + `prompts.hi.ts` + `dialog.ts` `handleIntent` |
| A5 (G11) | Worker | Keeps giving unclear answers at one question (a noisy site) | After 2 re-asks: `button_fallback` "Neeche button dabakar…", **repeated forever** (4 more turns observed; the call never ends) | After the button prompt fails twice, end politely and schedule a retry ("Abhi awaaz saaf nahi aa rahi, hum kal phir call karenge"), like silence (E8/E25) | important | `dialog.ts` `reask` cap |
| A6 (G01) | Worker / judge | Picks **"previous week"** in /call (or a retry call for last week) | The greeting is still "Is hafte aapne kitne din kaam kiya?" and the read-back "Is hafte: …" for the previous week | "Pichhle hafte (16–22 Nov) aapne kitne din kaam kiya?" and "Pichhle hafte: …". Otherwise he answers for the wrong week. | important | `prompts.hi.ts` (`week_days.prev`, `readback.prev`) + `dialog.ts` `greet`/`readbackPrompt` when `s.weekStart !== ctx.allowedWeeks[0]` |
| A7 (G08) | Contractor (simulator) | The contractor asks "kaun Ramesh? kitne din kaam kiya usne?" | `contractorAnswer` "1 name confirmed, 1 disputed": a **`contractor_disputed` flag on Ramesh** just because his name appeared in a question | Not a dispute: answer "Hum din nahi batate, sirf naam confirm karte hain", then re-ask. Dispute only on name + negative ("galat", "nahi aaya", "nahi jaanta"). | important | `src/voice/contractor.ts` |
| A8 (G13) | Inspector | The contractor disputes Ramesh's week **after** his code was issued; the inspector opens /verify | /verify shows "Open flags 0" and no dispute; the printed declaration doesn't show it either (frozen snapshot) | Spec E37 ("inspector sees both"): /verify adds flags raised after issue, e.g. "1 objection raised after this declaration: contractor disputed week 23 Nov" | important | `src/app/verify/[code]/page.tsx` (live flags with `created_at > declaration.created_at`) |
| A9 (G16) | Helper | The worker's name, father's name or village was misheard at sign-up (it gets printed on a legal document) | There's no way to fix it: `/api/workers/:id` PATCH/PUT → 405, no edit on the worker page, no voice intent. The only route is delete + sign up again, which loses all history. | A helper "Edit details" form (logged old → new) plus a voice intent "mera naam galat hai" → re-ask + read-back | important | new `PATCH /api/workers/[id]`, `src/domain`, worker page form |
| A10 (G06) | Worker / fraud | Ramesh (same name, father and village) signs up again on a new number and says "nahi" to "pehle jude the?" | A second Ramesh is created, then `possible_duplicate` is raised on **both** records, so the genuine Ramesh's declaration shows a fraud flag | When identity matches during sign-up, route to the merge check (last site) instead of creating a duplicate | important | `dialog.ts` onboarding after `ask_village` + `ctx.mergeCandidates` |
| A11 (G14) | Worker (shared phone) | Pooja's call; Deepak (another worker on that phone) answers "main Deepak bol raha hoon" | `repeat_simpler` "Sirf number boliye": not detected as someone else | Detect "main {name} bol raha/rahi hoon" and "woh ghar par nahi hain" (E4/E19). If {name} is another worker on this phone, offer to log his week, or ask for Pooja. | important | `parse/intents.ts` + `dialog.ts` (ctx: workers on this phone) |
| A12 (G04) | Worker / trust | Rajesh names "Sharma" for a **new** site (Kurji) | Linked to the existing Bailey Road Sharma (trusted phone); only one Sharma exists in `contractors` | Same surname is not the same person (E14). Match by name within the same site; otherwise confirm "Bailey Road wale Sharma ji?" or create a new contractor record. | important | `src/domain/resolve.ts` `resolveContractor` |
| A13 (G05) | Worker / declaration | Ramesh worked at "Noida sector 62 wali site" | The new site is stored as `state: 'BR'` (the worker's own), so the days count for Bihar | Infer the state from the place (known district → state), or ask "Yeh site kis zile / rajya mein hai?" (E27 per-state totals) | important | `resolve.ts` `resolveSite` + `parse/place.ts` district→state |
| A14 (G02) | Worker | Missed last week; this week's call comes (simulated with /demo advance) | Only this week is asked; the empty previous week is never mentioned and is then lost forever | After saving this week, if the previous week is empty and loggable: "Pichhle hafte ka bhi bataiye?" | important | `dialog.ts` `afterSave` + ctx `previousWeekEmpty` |
| A15 (G12) | Worker | Corrects himself: "chaar, nahi paanch" / "pehle teen bola tha, sahi mein chaar" | `exact_number` (treated as a vague range) | Take the number after the correction word (5 / 4) | nice | `parse/numbers.ts` (free-speech agent's area) |
| A16 (G18) | Helper / judge | /dashboard on a 390 px phone | The page scrolls sideways (scrollWidth 594 vs 390); the tables aren't in an overflow container | `overflow-x-auto` wrappers, or cards on small screens | nice | `src/app/dashboard/page.tsx` |
| A17 (G21) | Presenter | /demo "Simulate contractor haan" before Ramesh logs this week | `{upgraded: 0, message: 'No entry with a named contractor in the current or previous week'}` | Say "Log Ramesh's week first", or disable the button until then | nice | `src/components/demo/DemoControls.tsx` |
| A18 (G25) | Contractor (simulator) | "Call as contractor" for Yadav (phone **not** trusted) | The call starts (`contractor_none`) | Show "number not verified (F8)" instead, so the demo doesn't contradict F8 | nice | `engine.ts` contractor start guard / `CallSimulator` contractor list |
| A19 (G22) | Worker | First weekly call after sign-up, or after months away | "…, wahi pichhle hafte wali?" ("the same one as last week?") even when it wasn't last week | "wahi wali site?" unless it really was last week | nice | `prompts.hi.ts` `confirm_site` variants |
| A20 (G23) | Worker | Hears the code "8, Y, E, 9, 3, K" (browser TTS) | Bare English letters read by a Hindi voice | Spell each letter with a cue, or use a digit-heavy alphabet | nice | `prompts.hi.ts` `code_read` speller |
| A21 (G26) | Worker | Greeting for "Mohammad Irfan" | "Mohammad ji, namaste" | The name he is called by (ask at sign-up), or skip common prefixes (Mohammad, Md., Sri) | nice | `dialog.ts` `workerNames` |
| A22 (G27) | Worker | Delhi worker sign-up read-back | "…Narela, zila Delhi, Delhi." | Drop the repeated state or district | nice | `dialog.ts` `onboardReadback` |
| A23 (G28) | CSC | Views or prints a declaration | `access_log` keeps the IP and user agent only; no operator identity ("who", §4.9) | An optional operator name / CSC ID on /csc, logged | nice | `src/app/csc` + `access_log` |
| A24 (G03) | Worker / fraud | Any new sign-up | `workers.referral_source = NULL` for every new worker (seed only). Invisible to judges; F13 is not built anyway. | Capture the source: one question, or the dialled partner number | nice | `dialog.ts` onboarding + `NewWorker.referralSource` |

## B. README and deck claims vs actual keyless behaviour

| id | claim | where | actual | severity | fix |
|---|---|---|---|---|---|
| B1 | "Without it (e.g. Firefox), a banner says 'please type' and focuses the text box (E40)" | README:167 | No banner appears in a browser with no SpeechRecognition (see A1) | important | Fix A1, or correct the sentence |
| B2 | Contractor confirmation "from a trusted phone: named by 3+ mutually independent workers"; F8 "Built" | README:226, :241 | No worker can ever give a contractor's number (no question asks for it), so outside the seed no contractor can become trusted (known gap, being fixed) | important | Ship the contractor-phone capture, or state the limit in the README |
| B3 | "Voice-match sidecar … the image has not been built or run yet" | README:157, :319; DECISIONS:129 | It was built and verified on 27 Nov (arm64, /embed + /compare; same voice 0.94, different 0.60–0.65). The README voice section already says so, so these lines are stale and contradict it. | nice | Update the three lines |
| B4 | Deck slide 9: "Push-to-talk (Wispr through our server…)" | `docs/deck/deck.html:249` | Keyless judges get Chrome speech or typed input; Wispr runs only with a key | nice | Add "(with a key; Chrome speech or typing without)" |
| B5 | README speech section names Chrome and Firefox but not Brave | README:154, :167 | Brave exposes speech recognition but blocks it ('network'); the app now shows a Brave message (uncommitted work in progress) | nice | Add "Use Google Chrome; Brave blocks speech recognition" |

## C. Keyed-only paths: keyless messages verified OK, nice to fix

| id | scenario | observed | fix |
|---|---|---|---|
| C1 (G07) | Phone answers are Twilio recordings | Never deleted on Twilio (DPDP / E44) | Delete each recording after transcription (`src/telephony/phone.ts`) |
| C2 (G17) | A person who declined consent (or said "band karo") gives a missed call to rejoin | `store.ts:456` → `do_not_call`; never called back (spec §4.3). The simulator allows re-joining. | Clear the mark on a missed call from that number and ask consent again |
| C3 (G09) | Contractor says "abhi busy hoon, baad mein call karo" | Ends; nothing is rescheduled | One retry, never more than once a week |
| C4 (G24) | Browser sign-up | No voiceprint is enrolled (phone path only) | State in the README that voice match applies to phone calls |
| C5 | Keyless checks | All `/api/twilio/*` → 503 "Twilio key not set — use the browser simulator at /call"; `/api/stt` with 25 s of audio → 413 `audio_too_long`; the provider panel shows "Key not set — using fallback" / "Service off"; no crashes, no page errors | none |

### Already-known items, confirmed briefly
- **Contractor phone capture:** missing. "Sharma ji ka number likh lo 9876501234" at the days question gives `too_many_days`.
- **Second call in an already-logged week:** re-asks everything (A3's Irfan run).
- **No voice intent for "mere kitne din ho gaye?" or "call time badalna hai":** confirmed, both give `repeat_simpler`.
- **Deleted worker:** /verify and /declaration return 200 without personal data; /csc returns 404, which is correct.
- **Review workflow and free-speech parsing:** in progress in this tree, so not re-audited.
- **SMS:** committed in 7e292ac; keyless it reports `not_configured`.
- **Site aliases and the contractor-certificate CSC instruction:** not re-tested.

## Spec items that fail in practice (keyless)
- **E4 / E19, someone else on a shared phone:** only relation words are detected (A11).
- **E8 / E25, re-ask then end:** the button fallback loops forever (A5).
- **E14, two contractors with the same name:** merged into one record (A12).
- **E27, moved to another state:** the new site takes the worker's own state (A13).
- **E34, same code if unchanged:** a new code is issued on every eligible call (A3).
- **E37, inspector sees disputes:** disputes after issue are invisible on /verify (A8).
- **E40, no SpeechRecognition:** no explanatory banner (A1).
- **F8, fake contractor number:** unreachable in practice (B2).
- **F10, same person on two numbers:** the duplicate is created, then both records are flagged (A10).
- **F11 / F13:** not built (README).
- **Keyed-only:** E31 + §4.3 re-joining via missed call (C2) and E44 (C1). E1/E2/E5/E43 telephony timing is unit-tested only. Safari speech (E40) is unverified, because WebKit isn't installed here.
